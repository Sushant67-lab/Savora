import "dotenv/config";
import express from "express";
import fs from "fs";
import http from "http";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type {
  MedicineCatalogRecord,
  MedicineCategory,
  MedicineClinicalGuide,
  MedicineComparisonResult,
  PharmacyListing,
  GroundingSource,
  GenericAlternative,
} from "./src/types/medicine.ts";
import {
  browseCatalogEntries,
  findExactBrandCatalogMatch,
  getCatalogStats,
  initSelfLearningCatalog,
  learnFromLiveVerification,
  suggestCatalogEntries,
} from "./server/selfLearningCatalog.ts";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const CACHE_TTL_MS = 10 * 60 * 1000; // 10-minute live verification cache
const FETCH_TIMEOUT_MS = 8000;

const LANGUAGE_NAMES: Record<string, string> = {
  en: "English",
  hi: "Hindi (हिन्दी)",
  bn: "Bengali (বাংলা)",
  te: "Telugu (తెలుగు)",
  mr: "Marathi (मराठी)",
  ta: "Tamil (தமிழ்)",
  gu: "Gujarati (ગુજરાતી)",
  kn: "Kannada (ಕನ್ನಡ)",
  ml: "Malayalam (മലയാളം)",
  pa: "Punjabi (ਪੰਜਾਬੀ)",
};

interface CacheEntry {
  expiresAt: number;
  data: MedicineComparisonResult;
}

interface RawPharmacyCandidate {
  pharmacyName: string;
  productName: string;
  sellingPrice: number;
  mrp: number;
  discountPercent: number;
  inStock: boolean;
  packNote: string;
  packCount: number | null;
  manufacturer: string;
  composition: string;
  rxRequired: boolean;
  orderUrl: string;
  verifiedSource: string;
  deliveryEstimate: string;
  substitute?: {
    name: string;
    sellingPrice: number;
    mrp: number;
    slug: string;
  };
}

const searchCache = new Map<string, CacheEntry>();

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    return null;
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function toNum(val: unknown, fallback = 0): number {
  if (typeof val === "number" && Number.isFinite(val)) return Math.round(val * 100) / 100;
  if (typeof val === "string") {
    const parsed = Number.parseFloat(val.replace(/[^0-9.]/g, ""));
    if (Number.isFinite(parsed)) return Math.round(parsed * 100) / 100;
  }
  return fallback;
}

function isLabOrNonMedicine(name: string, query: string): boolean {
  const lower = name.toLowerCase();
  const qLower = query.toLowerCase();
  const labWords = ["profile", "package", "checkup", "blood test", "panel", "screening"];
  return labWords.some((w) => lower.includes(w) && !qLower.includes(w));
}

function extractPackCount(text: string): number | null {
  const lower = text.toLowerCase();
  // 1. Explicit apostrophe count e.g. "15's" or "10'S"
  const apostropheMatch = lower.match(/\b(\d+)\s*'s\b/);
  if (apostropheMatch) {
    const n = Number.parseInt(apostropheMatch[1], 10);
    if (Number.isFinite(n) && n > 0 && n <= 200) return n;
  }
  // 2. "Strip Of 15 Tablets" / "Bottle of 100"
  const stripMatch = lower.match(/(?:strip|pack|bottle)\s+of\s+(\d+)\b/);
  if (stripMatch) {
    const n = Number.parseInt(stripMatch[1], 10);
    if (Number.isFinite(n) && n > 0 && n <= 500) return n;
  }
  // 3. "15 Tablet(s) in Strip"
  const unitInStrip = lower.match(/\b(\d+)\s*(?:tablet|tab|capsule|cap)\(s\)/);
  if (unitInStrip) {
    const n = Number.parseInt(unitInStrip[1], 10);
    if (Number.isFinite(n) && n > 0 && n <= 500) return n;
  }
  // 4. Standalone trailing "15 Tablet" / "10s" (only if count <= 200, avoiding 500/650mg strength)
  const trailingMatch = lower.match(/\b(\d+)\s*(?:tablets?|tabs?|capsules?|caps?|s)\b\s*$/);
  if (trailingMatch) {
    const n = Number.parseInt(trailingMatch[1], 10);
    if (Number.isFinite(n) && n > 0 && n <= 200) return n;
  }
  return null;
}

function extractStrengthToken(name: string): string | null {
  const match = name
    .toLowerCase()
    .match(/\b(\d+(?:\.\d+)?)\s*(?:mg|mcg|g|gm|ml|iu|ch|c)\b/);
  if (match) return match[1];
  // Check standalone strength numbers like "Dolo 650" or "Pan 40" or "Paracip-500"
  const numMatch = name.toLowerCase().match(/(?:^|[\s-])(\d{2,4})(?:[\s]|mg|ml|$)/);
  return numMatch ? numMatch[1] : null;
}

function getBrandRootToken(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .trim();
  const words = cleaned.split(/\s+/).filter(Boolean);
  const genericPrefixes = new Set(["dr", "sbl", "himalaya", "cipla", "sun", "dabur", "patanjali"]);
  if (words.length > 1 && genericPrefixes.has(words[0])) {
    return words[1];
  }
  return words[0] || "";
}

function cleanDisplayProductName(rawName: string): string {
  return rawName
    .replace(/\b(\d+)\s*'S\b/gi, "($1 Tablets)")
    .replace(/\b(\d+)\s*s\b/g, "($1 Pack)")
    .replace(/(\d)(Mg|Mcg|Ml)\b/g, "$1 $2")
    .replace(/\bMg\b/g, "mg")
    .replace(/\bMl\b/g, "ml")
    .replace(/\bMcg\b/g, "mcg")
    .replace(/\bOf\b/g, "of")
    .replace(/\bCh\b/g, "CH")
    .replace(/\s+/g, " ")
    .trim();
}

function scoreAnchorCandidate(candidate: RawPharmacyCandidate, query: string): number {
  const qNorm = query.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim();
  const qTokens = qNorm.split(/\s+/).filter(Boolean);
  const nameNorm = candidate.productName.toLowerCase().replace(/[^a-z0-9\s]/g, " ").trim();
  const nameWords = nameNorm.split(/\s+/).filter(Boolean);

  let score = 0;

  if (nameNorm === qNorm) score += 300;
  if (nameNorm.startsWith(qNorm)) score += 180;
  if (nameNorm.includes(qNorm)) score += 120;

  for (const token of qTokens) {
    const isNum = /^\d+$/.test(token);
    if (nameWords.includes(token)) {
      score += isNum ? 90 : 75;
    } else if (nameNorm.includes(token)) {
      score += isNum ? 70 : 45;
    } else if (isNum) {
      // Penalize mismatched strength if user explicitly gave a strength number
      score -= 100;
    }
  }

  // Prefer single-ingredient tablet/capsule matches over unrelated combo products when user searched 1 word
  if (qTokens.length === 1 && !qTokens[0].match(/^\d+$/)) {
    const firstWord = nameWords[0];
    if (firstWord === qTokens[0]) {
      score += 100;
    }
  }

  // Mild preference for standard oral solid forms over pediatric suspensions unless requested
  const wantsLiquid = /\b(syrup|suspension|drops|liquid|gel|cream|ointment)\b/i.test(query);
  if (!wantsLiquid && /\b(tablet|capsule)\b/i.test(candidate.productName)) {
    score += 12;
  }

  if (candidate.inStock) score += 8;
  return score;
}

function matchesAnchor(
  candidate: RawPharmacyCandidate,
  anchor: RawPharmacyCandidate,
  query: string
): boolean {
  const anchorBrand = getBrandRootToken(anchor.productName);
  const candNameLower = candidate.productName.toLowerCase();
  const anchorStrength = extractStrengthToken(anchor.productName);
  const candStrength = extractStrengthToken(candidate.productName);

  // Must share the exact brand / molecule root word
  if (anchorBrand && !candNameLower.includes(anchorBrand)) {
    return false;
  }

  // Also ensure if query specifies a main word present in anchor, candidate has it too
  const mainQueryWord = query
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .find((w) => w.length >= 3 && !/^\d+$/.test(w));
  if (mainQueryWord && anchor.productName.toLowerCase().includes(mainQueryWord)) {
    if (!candNameLower.includes(mainQueryWord)) {
      return false;
    }
  }

  // Strength must match if anchor has a numeric strength
  if (anchorStrength && candStrength && anchorStrength !== candStrength) {
    return false;
  }

  // Pack count must match if both have explicit tablet/capsule pack counts
  if (anchor.packCount && candidate.packCount && anchor.packCount !== candidate.packCount) {
    return false;
  }

  return true;
}

async function fetchPharmEasyCandidates(query: string): Promise<RawPharmacyCandidate[]> {
  const url = `https://pharmeasy.in/api/search/search/?intent_id=&q=${encodeURIComponent(query)}&page=1`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      Accept: "application/json",
    },
  });
  if (!res.ok) return [];
  const json = (await res.json()) as { data?: { products?: Array<Record<string, unknown>> } };
  const products = Array.isArray(json?.data?.products) ? json.data.products : [];

  const results: RawPharmacyCandidate[] = [];
  for (const p of products.slice(0, 15)) {
    const productName = typeof p.name === "string" ? p.name.trim() : "";
    if (!productName || isLabOrNonMedicine(productName, query)) continue;

    const sellingPrice = toNum(p.salePriceDecimal);
    const mrp = Math.max(sellingPrice, toNum(p.mrpDecimal, sellingPrice));
    if (sellingPrice <= 0) continue;

    const slug = typeof p.slug === "string" ? p.slug : "";
    const orderUrl = slug
      ? `https://pharmeasy.in/online-medicine-order/${slug}`
      : `https://pharmeasy.in/search/all?name=${encodeURIComponent(query)}`;

    const comps = Array.isArray(p.compositions)
      ? (p.compositions as Array<{ name?: string }>)
          .map((c) => c?.name)
          .filter(Boolean)
          .join(" + ")
      : "";

    const availFlags = p.productAvailabilityFlags as { isAvailable?: boolean } | undefined;
    const subAttr = p.productSubstitutionAttributes as
      | { substituteProduct?: Record<string, unknown> }
      | undefined;
    const subProd = subAttr?.substituteProduct;

    const packNote =
      typeof p.measurementUnit === "string" && p.measurementUnit
        ? p.measurementUnit
        : typeof p.subtitleText === "string"
          ? p.subtitleText
          : "Standard pack";

    results.push({
      pharmacyName: "PharmEasy",
      productName,
      sellingPrice,
      mrp,
      discountPercent: mrp > 0 ? Math.max(0, Math.round(((mrp - sellingPrice) / mrp) * 100)) : 0,
      inStock: availFlags?.isAvailable !== false,
      packNote,
      packCount: extractPackCount(packNote) || extractPackCount(productName),
      manufacturer: typeof p.manufacturer === "string" ? p.manufacturer : "",
      composition: comps || (typeof p.moleculeName === "string" ? p.moleculeName : ""),
      rxRequired: Boolean(p.isRxRequired),
      orderUrl,
      verifiedSource: "pharmeasy.in",
      deliveryEstimate: "1–2 days",
      substitute:
        subProd && toNum(subProd.salePriceDecimal) > 0
          ? {
              name: typeof subProd.name === "string" ? subProd.name : "Generic Substitute",
              sellingPrice: toNum(subProd.salePriceDecimal),
              mrp: toNum(subProd.mrpDecimal, toNum(subProd.salePriceDecimal)),
              slug: typeof subProd.slug === "string" ? subProd.slug : "",
            }
          : undefined,
    });
  }
  return results;
}

async function fetchNetmedsCandidates(query: string): Promise<RawPharmacyCandidate[]> {
  const url = `https://www.netmeds.com/ext/search/application/api/v1.0/products?q=${encodeURIComponent(query)}`;
  const res = await fetch(url, {
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      Accept: "application/json",
    },
  });
  if (!res.ok) return [];
  const json = (await res.json()) as { items?: Array<Record<string, unknown>> };
  const items = Array.isArray(json?.items) ? json.items : [];

  const results: RawPharmacyCandidate[] = [];
  for (const item of items.slice(0, 15)) {
    const name = typeof item.name === "string" ? item.name.trim() : "";
    if (!name || isLabOrNonMedicine(name, query)) continue;

    const priceObj = item.price as
      | { effective?: { min?: number }; marked?: { min?: number } }
      | undefined;
    const sellingPrice = toNum(priceObj?.effective?.min);
    const mrp = Math.max(sellingPrice, toNum(priceObj?.marked?.min, sellingPrice));
    if (sellingPrice <= 0) continue;

    const slug = typeof item.slug === "string" ? item.slug : "";
    const orderUrl = slug
      ? `https://www.netmeds.com/product/${slug}`
      : `https://www.netmeds.com/catalogsearch/result/${encodeURIComponent(query)}/all`;

    const attrs = item.attributes as Record<string, unknown> | undefined;
    const packMatch =
      name.match(/(\d+\s*'s)\b/i) ||
      name.match(/(\d+\s*(?:ml|gm|g|tablets?|capsules?))\s*$/i);
    const packCount = extractPackCount(name);
    const packNote =
      typeof attrs?.pack_size === "string" && attrs.pack_size
        ? attrs.pack_size
        : packCount
          ? `${packCount} Tablets`
          : packMatch
            ? packMatch[1]
            : "Standard pack";

    results.push({
      pharmacyName: "Netmeds",
      productName: name,
      sellingPrice,
      mrp,
      discountPercent: mrp > 0 ? Math.max(0, Math.round(((mrp - sellingPrice) / mrp) * 100)) : 0,
      inStock: item.sellable !== false,
      packNote,
      packCount: packCount || extractPackCount(packNote),
      manufacturer: typeof attrs?.manufacturer === "string" ? attrs.manufacturer : "",
      composition: typeof attrs?.salt_composition === "string" ? attrs.salt_composition : "",
      rxRequired: Boolean(attrs?.rx_required),
      orderUrl,
      verifiedSource: "netmeds.com",
      deliveryEstimate: "1–3 days",
    });
  }
  return results;
}

async function fetchApolloCandidates(query: string): Promise<RawPharmacyCandidate[]> {
  const res = await fetch("https://search.apollo247.com/v4/fullSearch", {
    method: "POST",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    headers: {
      "Content-Type": "application/json",
      "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36",
      Authorization: "OAuth 30829c3a7d8a4b2189",
    },
    body: JSON.stringify({
      query,
      page: 1,
      productsPerPage: 15,
      selSortBy: "relevance",
      filters: [],
      pincode: "",
    }),
  });
  if (!res.ok) return [];
  const json = (await res.json()) as {
    data?: { productDetails?: { products?: Array<Record<string, unknown>> } };
  };
  const products = Array.isArray(json?.data?.productDetails?.products)
    ? json.data.productDetails.products
    : [];

  const results: RawPharmacyCandidate[] = [];
  for (const p of products.slice(0, 15)) {
    const name = typeof p.name === "string" ? p.name.trim() : "";
    if (!name || isLabOrNonMedicine(name, query)) continue;

    const mrp = toNum(p.price);
    const special = toNum(p.specialPrice, mrp);
    const sellingPrice = special > 0 ? Math.min(special, mrp || special) : mrp;
    if (sellingPrice <= 0) continue;

    const effectiveMrp = Math.max(mrp, sellingPrice);
    const urlKey = typeof p.urlKey === "string" ? p.urlKey : "";
    const orderUrl = urlKey
      ? `https://www.apollopharmacy.in/otc/${urlKey}`
      : `https://www.apollopharmacy.in/search-medicines/${encodeURIComponent(query)}`;

    const packNote =
      typeof p.unitSize === "string" && p.unitSize ? p.unitSize : "Standard pack";

    results.push({
      pharmacyName: "Apollo Pharmacy",
      productName: name,
      sellingPrice,
      mrp: effectiveMrp,
      discountPercent:
        effectiveMrp > 0
          ? Math.max(0, Math.round(((effectiveMrp - sellingPrice) / effectiveMrp) * 100))
          : 0,
      inStock: p.status === "in-stock",
      packNote,
      packCount: extractPackCount(packNote) || extractPackCount(name),
      manufacturer: typeof p.brand === "string" ? p.brand : "",
      composition: "",
      rxRequired: Boolean(p.isPrescriptionRequired),
      orderUrl,
      verifiedSource: "apollopharmacy.in",
      deliveryEstimate: "Same day – Tomorrow",
    });
  }
  return results;
}

async function normalizeSearchQueryWithGemini(rawQuery: string): Promise<string | null> {
  const ai = createGeminiClient();
  if (!ai) return null;
  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: `Convert this Indian medicine query into a concise standard English medicine or brand name suitable for an Indian pharmacy search bar (2-4 words max, no punctuation). Input: "${rawQuery}"`,
    });
    const text = response.text?.trim();
    return text && text.length >= 2 && text.length <= 60 ? text : null;
  } catch {
    return null;
  }
}

interface GeminiEnrichment {
  cleanMedicineName?: string;
  cleanPackSize?: string;
  cleanComposition?: string;
  cleanManufacturer?: string;
  medicineType?: string;
  nppaCeilingNote?: string;
  shortSummary?: string;
  whyToTake?: string;
  detailedDescription?: string;
  ageWiseDosage?: Array<{ ageGroup?: string; dosage?: string }>;
  safetyNote?: string;
  genericAlternativeName?: string;
  genericEstimatedPrice?: number;
}

async function enrichMedicineMetadata(
  anchorName: string,
  packNote: string,
  composition: string,
  manufacturer: string,
  mrp: number,
  rxRequired: boolean,
  category: MedicineCategory,
  language: string
): Promise<GeminiEnrichment | null> {
  const ai = createGeminiClient();
  if (!ai) return null;
  const targetLanguage = LANGUAGE_NAMES[language] || "English";

  try {
    const response = await ai.models.generateContent({
      model: "gemini-3.1-flash-lite",
      contents: `Format and enrich clinical details for this exact Indian medicine:
Raw product name: "${anchorName}"
Raw pack note: "${packNote}"
Known composition: "${composition || "unknown"}"
Raw manufacturer: "${manufacturer || "unknown"}"
Official All-India MRP: ₹${mrp}
Prescription required: ${rxRequired ? "Yes" : "No"}
Category hint: "${category}"

Instructions:
1. "cleanMedicineName": Write a clean, properly capitalized Indian medicine name keeping the exact brand/molecule and strength (for example: "Paracetamol 500 mg Tablet" or "Dolo 650 mg Tablet"). Never switch a generic name to a different brand name!
2. "cleanPackSize": Clean pack size (for example: "Strip of 10 Tablets" or "Bottle of 30 ml").
3. "cleanComposition": Clean active salt composition with strength (for example: "Paracetamol (500 mg)").
4. "cleanManufacturer": Clean title-case manufacturer name (or "Standard Generic Formulation" if unbranded/unknown).
5. Write ALL descriptive fields below in ${targetLanguage}:
   - "medicineType": Medicine class/type (e.g. "Analgesic & Antipyretic" or "Allopathic").
   - "nppaCeilingNote": Pan-India NPPA / DPCO MRP regulation note if applicable.
   - "shortSummary": 1 concise sentence summarizing what the medicine is.
   - "whyToTake": 2-3 clear sentences explaining why patients take this medicine and what conditions/symptoms it treats.
   - "detailedDescription": 2-3 clear sentences explaining how the medicine works in the body and practical administration notes (e.g. with water, before or after food).
   - "ageWiseDosage": Exactly 3 objects covering:
     1) Children (Under 12 years) — clarify whether this exact tablet/form strength is unsuitable or needs pediatric weight-based medical advice (or standard pediatric dose if it is a pediatric syrup/drops).
     2) Teens & Adults (12–64 years) — typical standard reference dosage and daily ceiling where established for OTC, or "Take strictly as prescribed by a doctor" for prescription drugs.
     3) Senior Citizens (65+ years) — typical elderly dosing guidance and kidney/liver precaution.
   - "safetyNote": 1-2 sentences covering key precautions (avoid exceeding max daily dose, pregnancy/liver/kidney caution, consult a registered doctor).
6. If a PMBJP Jan Aushadhi generic price is lower than ₹${mrp}, provide "genericAlternativeName" and realistic "genericEstimatedPrice" (< ${mrp}). Otherwise leave empty/0.`,
      config: {
        responseMimeType: "application/json",
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            cleanMedicineName: { type: Type.STRING },
            cleanPackSize: { type: Type.STRING },
            cleanComposition: { type: Type.STRING },
            cleanManufacturer: { type: Type.STRING },
            medicineType: { type: Type.STRING },
            nppaCeilingNote: { type: Type.STRING },
            shortSummary: { type: Type.STRING },
            whyToTake: { type: Type.STRING },
            detailedDescription: { type: Type.STRING },
            ageWiseDosage: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  ageGroup: { type: Type.STRING },
                  dosage: { type: Type.STRING },
                },
              },
            },
            safetyNote: { type: Type.STRING },
            genericAlternativeName: { type: Type.STRING },
            genericEstimatedPrice: { type: Type.NUMBER },
          },
        },
      },
    });

    const rawText = (response.text ?? "{}").trim();
    return JSON.parse(rawText) as GeminiEnrichment;
  } catch {
    return null;
  }
}

function buildClinicalGuide(
  enrichment: GeminiEnrichment | null,
  medicineName: string,
  composition: string,
  rxRequired: boolean
): MedicineClinicalGuide {
  const validDosages = Array.isArray(enrichment?.ageWiseDosage)
    ? enrichment.ageWiseDosage
        .filter((item) => item?.ageGroup?.trim() && item?.dosage?.trim())
        .map((item) => ({
          ageGroup: item.ageGroup!.trim(),
          dosage: item.dosage!.trim(),
        }))
    : [];

  return {
    whyToTake:
      enrichment?.whyToTake?.trim() ||
      `${medicineName}${composition ? ` (${composition})` : ""} is used to treat conditions indicated by its active formulation. Confirm the exact therapeutic purpose with a licensed doctor or pharmacist.`,
    description:
      enrichment?.detailedDescription?.trim() ||
      enrichment?.shortSummary?.trim() ||
      `${medicineName} is a ${rxRequired ? "prescription" : "standard"} pharmaceutical formulation containing ${composition || medicineName}. Follow the label instructions and take doses at evenly spaced intervals.`,
    ageWiseDosage:
      validDosages.length > 0
        ? validDosages
        : [
            {
              ageGroup: "Children (Under 12 years)",
              dosage:
                "Consult a pediatrician for weight-based dosing; adult-strength tablets or capsules are generally not intended for young children unless specifically prescribed.",
            },
            {
              ageGroup: "Teens & Adults (12–64 years)",
              dosage: rxRequired
                ? "Take strictly in the dose and duration prescribed by a licensed physician."
                : "Follow the standard printed strip dosage instructions and do not exceed the recommended daily limit.",
            },
            {
              ageGroup: "Senior Citizens (65+ years)",
              dosage:
                "Use under medical guidance, especially if there is any history of kidney, liver, or cardiovascular conditions.",
            },
          ],
    safetyNote:
      enrichment?.safetyNote?.trim() ||
      "Do not exceed the recommended dose or duration. Consult a registered doctor before use if pregnant, breastfeeding, or taking other medicines.",
  };
}

async function searchLiveIndianPharmacies(
  query: string,
  category: MedicineCategory,
  language: string
): Promise<MedicineComparisonResult | null> {
  let effectiveQuery = query;

  if (/[^\x00-\x7F]/.test(query)) {
    const normalized = await normalizeSearchQueryWithGemini(query);
    if (normalized) effectiveQuery = normalized;
  }

  let [peRes, nmRes, apRes] = await Promise.allSettled([
    fetchPharmEasyCandidates(effectiveQuery),
    fetchNetmedsCandidates(effectiveQuery),
    fetchApolloCandidates(effectiveQuery),
  ]);

  let peList = peRes.status === "fulfilled" ? peRes.value : [];
  let nmList = nmRes.status === "fulfilled" ? nmRes.value : [];
  let apList = apRes.status === "fulfilled" ? apRes.value : [];

  if (peList.length === 0 && nmList.length === 0 && apList.length === 0) {
    const corrected = await normalizeSearchQueryWithGemini(query);
    if (corrected && corrected.toLowerCase() !== effectiveQuery.toLowerCase()) {
      effectiveQuery = corrected;
      [peRes, nmRes, apRes] = await Promise.allSettled([
        fetchPharmEasyCandidates(effectiveQuery),
        fetchNetmedsCandidates(effectiveQuery),
        fetchApolloCandidates(effectiveQuery),
      ]);
      peList = peRes.status === "fulfilled" ? peRes.value : [];
      nmList = nmRes.status === "fulfilled" ? nmRes.value : [];
      apList = apRes.status === "fulfilled" ? apRes.value : [];
    }
  }

  const allCandidates = [...peList, ...nmList, ...apList];
  if (allCandidates.length === 0) {
    return null;
  }

  // Pick the highest-scoring exact match across ALL 3 pharmacies (never blindly peList[0])
  const sortedAnchors = [...allCandidates].sort(
    (a, b) => scoreAnchorCandidate(b, effectiveQuery) - scoreAnchorCandidate(a, effectiveQuery)
  );
  const anchor = sortedAnchors[0];

  // Strictly match each pharmacy against the exact anchor medicine, strength, and pack size
  const pickMatchingFromList = (list: RawPharmacyCandidate[]): RawPharmacyCandidate | null => {
    const valid = list.filter((c) => matchesAnchor(c, anchor, effectiveQuery));
    if (valid.length === 0) return null;
    return valid.sort(
      (a, b) => scoreAnchorCandidate(b, effectiveQuery) - scoreAnchorCandidate(a, effectiveQuery)
    )[0];
  };

  let selectedCandidates = [
    pickMatchingFromList(peList),
    pickMatchingFromList(nmList),
    pickMatchingFromList(apList),
  ].filter((c): c is RawPharmacyCandidate => c !== null);

  if (selectedCandidates.length === 0) {
    selectedCandidates = [anchor];
  }

  // Keep consistent Pan-India MRP anchored to the primary verified product (or median/anchor MRP)
  const officialMrp = anchor.mrp;

  const listings: PharmacyListing[] = selectedCandidates
    .map((c) => {
      const unitCount = c.packCount || anchor.packCount;
      const unitPriceLabel =
        unitCount && unitCount > 1
          ? `₹${(c.sellingPrice / unitCount).toFixed(2)} / unit`
          : undefined;
      return {
        pharmacyName: c.pharmacyName,
        productTitle: cleanDisplayProductName(c.productName),
        sellingPrice: c.sellingPrice,
        mrp: c.mrp,
        discountPercent: c.discountPercent,
        inStock: c.inStock,
        deliveryEstimate: c.deliveryEstimate,
        packNote: c.packNote,
        unitPriceLabel,
        orderUrl: c.orderUrl,
        isJanAushadhi: false,
        verifiedSource: c.verifiedSource,
      };
    })
    .sort((a, b) => a.sellingPrice - b.sellingPrice);

  const sources: GroundingSource[] = selectedCandidates.map((c) => ({
    title: `${c.pharmacyName} — ${cleanDisplayProductName(c.productName)}`,
    uri: c.orderUrl,
  }));

  const fallbackComposition =
    selectedCandidates.find((c) => c.composition)?.composition || "";
  const rawManufacturer =
    selectedCandidates.find(
      (c) =>
        c.manufacturer &&
        c.manufacturer.trim().toLowerCase() !== effectiveQuery.trim().toLowerCase() &&
        c.manufacturer.trim().toLowerCase() !== fallbackComposition.trim().toLowerCase()
    )?.manufacturer || "";
  const fallbackManufacturer = rawManufacturer;

  const rxRequired = selectedCandidates.some((c) => c.rxRequired);
  const enrichment = await enrichMedicineMetadata(
    anchor.productName,
    anchor.packNote,
    fallbackComposition,
    fallbackManufacturer,
    officialMrp,
    rxRequired,
    category,
    language
  );

  let genericAlternative: GenericAlternative | null = null;
  if (anchor.substitute && anchor.substitute.sellingPrice < officialMrp) {
    const savingsPercent = Math.max(
      1,
      Math.round(((officialMrp - anchor.substitute.sellingPrice) / officialMrp) * 100)
    );
    genericAlternative = {
      name: cleanDisplayProductName(anchor.substitute.name),
      estimatedPrice: anchor.substitute.sellingPrice,
      savingsPercent,
      source: "Verified Generic Substitute (PharmEasy)",
    };
  } else if (
    enrichment?.genericAlternativeName &&
    enrichment.genericEstimatedPrice &&
    enrichment.genericEstimatedPrice > 0 &&
    enrichment.genericEstimatedPrice < officialMrp
  ) {
    const est = Math.round(enrichment.genericEstimatedPrice * 100) / 100;
    genericAlternative = {
      name: enrichment.genericAlternativeName,
      estimatedPrice: est,
      savingsPercent: Math.max(1, Math.round(((officialMrp - est) / officialMrp) * 100)),
      source: "PMBJP Jan Aushadhi Equivalent (All-India Govt. Kendra)",
    };
  }

  const finalMedicineName =
    enrichment?.cleanMedicineName?.trim() || cleanDisplayProductName(anchor.productName);
  const finalComposition =
    enrichment?.cleanComposition?.trim() ||
    fallbackComposition ||
    cleanDisplayProductName(anchor.productName);

  return {
    medicineName: finalMedicineName,
    genericComposition: finalComposition,
    medicineType:
      enrichment?.medicineType?.trim() ||
      (category !== "all" ? category.charAt(0).toUpperCase() + category.slice(1) : "Medicine"),
    manufacturer:
      enrichment?.cleanManufacturer?.trim() ||
      fallbackManufacturer ||
      "Standard Indian Manufacturer",
    packSize: enrichment?.cleanPackSize?.trim() || anchor.packNote,
    officialMrp,
    nppaCeilingNote:
      enrichment?.nppaCeilingNote?.trim() || "All-India Uniform MRP (NPPA / DPCO Standard)",
    prescriptionRequired: rxRequired,
    shortSummary: enrichment?.shortSummary?.trim() || "",
    clinicalGuide: buildClinicalGuide(
      enrichment,
      finalMedicineName,
      finalComposition,
      rxRequired
    ),
    genericAlternative,
    listings,
    sources,
    verifiedAt: new Date().toISOString(),
    cached: false,
  };
}

interface ImageIdentificationResult {
  found: boolean;
  medicineName: string;
  reason?: string;
}

async function identifyMedicineFromImage(
  imageBase64: string,
  mimeType: string
): Promise<ImageIdentificationResult> {
  const ai = createGeminiClient();
  if (!ai) {
    throw new Error("Image recognition service is currently unavailable.");
  }

  const imagePart = {
    inlineData: {
      mimeType,
      data: imageBase64,
    },
  };
  const textPart = {
    text: `Inspect this photo of an Indian medicine strip, bottle, box, tube, syrup, or prescription.
Identify the exact primary medicine brand name or generic salt name and strength (e.g. "Dolo 650", "Paracetamol 500 mg", "Augmentin 625 Duo", "Pan-D", "Ashwagandha").
Rules:
- Return ONLY the concise searchable name + strength (2 to 5 words max) in "medicineName". Do NOT include pack counts like "15 tablets" or manufacturer names unless part of the brand.
- Set "found" to true if a medicine name is readable; otherwise set "found" to false and explain briefly in "reason".`,
  };

  const modelsToTry = ["gemini-3.1-flash-lite", "gemini-4-hydrogen"];
  let lastError: unknown = null;

  for (const model of modelsToTry) {
    try {
      const response = await ai.models.generateContent({
        model,
        contents: { parts: [imagePart, textPart] },
        config: {
          ...(model === "gemini-4-hydrogen"
            ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
            : {}),
          responseMimeType: "application/json",
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              found: { type: Type.BOOLEAN },
              medicineName: { type: Type.STRING },
              reason: { type: Type.STRING },
            },
          },
        },
      });
      const parsed = JSON.parse((response.text ?? "{}").trim()) as Partial<ImageIdentificationResult>;
      return {
        found: Boolean(parsed.found && parsed.medicineName && parsed.medicineName.trim().length >= 2),
        medicineName: (parsed.medicineName ?? "").trim(),
        reason: parsed.reason?.trim(),
      };
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Could not analyze the medicine photo right now.");
}

const sessionBackgroundChecked = new Set<string>();

async function buildResultFromCatalogRecord(
  record: MedicineCatalogRecord,
  category: MedicineCategory,
  language: string
): Promise<MedicineComparisonResult> {
  const rxRequired = record.prescriptionRequired === "Yes";
  const displayName =
    record.strength &&
    record.strength !== "Standard" &&
    !record.brandName.toLowerCase().includes(record.strength.toLowerCase())
      ? `${record.brandName} (${record.strength})`
      : record.brandName;

  const enrichment = await enrichMedicineMetadata(
    displayName,
    record.packSize,
    record.activeIngredients,
    record.manufacturer,
    record.mrpInr,
    rxRequired,
    category,
    language
  );

  const sources: GroundingSource[] = [];
  if (record.manufacturerProductUrl) {
    sources.push({
      title: `${record.manufacturer} — Official Reference`,
      uri: record.manufacturerProductUrl,
    });
  }
  if (record.retailerProductUrl) {
    sources.push({
      title: `${record.brandName} — Verified Indian MRP Reference`,
      uri: record.retailerProductUrl,
    });
  }

  return {
    medicineName: displayName,
    genericComposition:
      record.activeIngredients || record.genericMedicineName,
    medicineType: `${record.medicineSystem} · ${record.productCategory}`,
    manufacturer: record.manufacturer,
    packSize: record.packSize,
    officialMrp: record.mrpInr,
    nppaCeilingNote: record.regulatoryClassification,
    prescriptionRequired: rxRequired,
    shortSummary: enrichment?.shortSummary?.trim() || record.priceComparison,
    clinicalGuide: buildClinicalGuide(
      enrichment,
      displayName,
      record.activeIngredients || record.genericMedicineName,
      rxRequired
    ),
    catalogRecord: record,
    genericAlternative: null,
    listings: [
      {
        pharmacyName: record.retailerName,
        productTitle: displayName,
        sellingPrice: record.retailSellingPriceInr,
        mrp: record.mrpInr,
        discountPercent:
          record.mrpInr > 0
            ? Math.max(
                0,
                Math.round(
                  ((record.mrpInr - record.retailSellingPriceInr) / record.mrpInr) *
                    100
                )
              )
            : 0,
        inStock: record.availability.toLowerCase().includes("available"),
        deliveryEstimate: "Pan-India",
        packNote: record.packSize,
        orderUrl: record.retailerProductUrl,
        isJanAushadhi: false,
        verifiedSource: record.manufacturerProductUrl,
      },
    ],
    sources,
    verifiedAt: new Date().toISOString(),
    cached: false,
    selfLearnedUpdate: false,
  };
}

async function verifyCatalogRecordLiveAndLearn(
  record: MedicineCatalogRecord,
  category: MedicineCategory,
  language: string
): Promise<{ result: MedicineComparisonResult; learned: boolean } | null> {
  const liveQuery =
    record.strength &&
    record.strength !== "Standard" &&
    record.strength.length <= 20 &&
    !record.brandName.toLowerCase().includes(record.strength.toLowerCase())
      ? `${record.brandName} ${record.strength}`
      : record.brandName;

  const live = await searchLiveIndianPharmacies(liveQuery, category, language);
  if (!live || live.listings.length === 0) {
    return null;
  }

  // Ensure live match actually matches the catalog medicine's root brand/generic token
  const brandRoot = getBrandRootToken(record.brandName);
  const genericRoot = getBrandRootToken(record.genericMedicineName);
  const liveLower = live.medicineName.toLowerCase();
  const matchesSeed =
    (brandRoot.length >= 3 && liveLower.includes(brandRoot)) ||
    (genericRoot.length >= 3 && liveLower.includes(genericRoot));

  if (!matchesSeed) {
    return null;
  }

  const { record: updatedRecord, learnedUpdate } = learnFromLiveVerification(
    record.brandName,
    category,
    live,
    record
  );

  // Use the updated catalog record's safe verified MRP & metadata
  const mergedResult: MedicineComparisonResult = {
    ...live,
    medicineName:
      record.strength &&
      record.strength !== "Standard" &&
      !record.brandName.toLowerCase().includes(record.strength.toLowerCase())
        ? `${record.brandName} (${record.strength})`
        : record.brandName,
    officialMrp: updatedRecord.mrpInr,
    packSize: updatedRecord.packSize,
    manufacturer: updatedRecord.manufacturer,
    nppaCeilingNote: updatedRecord.regulatoryClassification,
    catalogRecord: updatedRecord,
    selfLearnedUpdate: learnedUpdate,
  };

  return { result: mergedResult, learned: learnedUpdate };
}

async function startServer() {
  initSelfLearningCatalog();
  const app = express();
  const httpServer = http.createServer(app);
  app.use(express.json({ limit: "6mb" }));

  app.get("/api/health", (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString(), catalog: getCatalogStats() });
  });

  app.get("/api/medicines/suggest", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const rawCat = typeof req.query.category === "string" ? req.query.category : "all";
    const category = (
      ["all", "allopathic", "generic", "ayurvedic", "homeopathic", "unani", "siddha", "otc"].includes(
        rawCat
      )
        ? rawCat
        : "all"
    ) as MedicineCategory;

    const suggestions = suggestCatalogEntries(q, category, 8);
    res.json({ suggestions });
  });

  app.get("/api/medicines/catalog", (req, res) => {
    const q = typeof req.query.q === "string" ? req.query.q.trim() : "";
    const rawCat = typeof req.query.category === "string" ? req.query.category : "all";
    const category = (
      ["all", "allopathic", "generic", "ayurvedic", "homeopathic", "unani", "siddha", "otc"].includes(
        rawCat
      )
        ? rawCat
        : "all"
    ) as MedicineCategory;
    const limit = Number.parseInt(String(req.query.limit ?? "30"), 10) || 30;
    const offset = Number.parseInt(String(req.query.offset ?? "0"), 10) || 0;

    const result = browseCatalogEntries({ category, query: q, limit, offset });
    res.json({ ...result, stats: getCatalogStats() });
  });

  app.post("/api/medicines/identify-image", async (req, res) => {
    try {
      const body = req.body as {
        imageBase64?: unknown;
        mimeType?: unknown;
      };

      const rawBase64 = typeof body?.imageBase64 === "string" ? body.imageBase64.trim() : "";
      const mimeType =
        typeof body?.mimeType === "string" &&
        /^image\/(jpeg|jpg|png|webp|heic|heif)$/i.test(body.mimeType.trim())
          ? body.mimeType.trim()
          : "image/jpeg";

      const cleanBase64 = rawBase64.replace(/^data:image\/[a-zA-Z0-9+.-]+;base64,/, "");
      if (!cleanBase64 || cleanBase64.length < 100) {
        res.status(400).json({ error: "Please capture or upload a valid medicine photo." });
        return;
      }

      const identified = await identifyMedicineFromImage(cleanBase64, mimeType);
      if (!identified.found) {
        res.status(422).json({
          error:
            identified.reason ||
            "Could not read a clear medicine name from this photo. Please try again with better lighting.",
        });
        return;
      }

      res.json({ medicineName: identified.medicineName });
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to recognize medicine from image.";
      console.error("Image identification error:", message);
      res.status(500).json({ error: message });
    }
  });

  app.post("/api/medicines/search", async (req, res) => {
    try {
      const body = req.body as {
        query?: unknown;
        category?: unknown;
        language?: unknown;
        forceRefresh?: unknown;
      };

      const rawQuery = typeof body?.query === "string" ? body.query.trim() : "";
      if (rawQuery.length < 2 || rawQuery.length > 120) {
        res.status(400).json({
          error: "Please enter a valid medicine name (2 to 120 characters).",
        });
        return;
      }

      const category = (
        typeof body?.category === "string" &&
        [
          "all",
          "allopathic",
          "generic",
          "ayurvedic",
          "homeopathic",
          "unani",
          "siddha",
          "otc",
        ].includes(body.category)
          ? body.category
          : "all"
      ) as MedicineCategory;

      const language =
        typeof body?.language === "string" && LANGUAGE_NAMES[body.language]
          ? body.language
          : "en";

      const forceRefresh = Boolean(body?.forceRefresh);
      const cacheKey = `${rawQuery.toLowerCase()}::${category}::${language}`;

      if (!forceRefresh) {
        const cachedEntry = searchCache.get(cacheKey);
        if (cachedEntry && cachedEntry.expiresAt > Date.now()) {
          res.json({ ...cachedEntry.data, cached: true });
          return;
        }
      }

      // 1. Check the 285+ Self-Learning Master Catalogue first
      const catalogMatch = findExactBrandCatalogMatch(rawQuery, category);
      if (catalogMatch) {
        const today = new Date().toISOString().slice(0, 10);
        const needsSync =
          forceRefresh ||
          catalogMatch.priceVerificationDate !== today ||
          !sessionBackgroundChecked.has(catalogMatch.productId);

        if (forceRefresh || catalogMatch.priceVerificationDate !== today) {
          const liveAttempt = await verifyCatalogRecordLiveAndLearn(
            catalogMatch,
            category,
            language
          );
          if (liveAttempt) {
            sessionBackgroundChecked.add(catalogMatch.productId);
            searchCache.set(cacheKey, {
              expiresAt: Date.now() + CACHE_TTL_MS,
              data: liveAttempt.result,
            });
            res.json(liveAttempt.result);
            return;
          }
        } else if (needsSync) {
          // Non-blocking background self-learning check so user gets instant verified response
          sessionBackgroundChecked.add(catalogMatch.productId);
          void verifyCatalogRecordLiveAndLearn(catalogMatch, category, language).catch(
            () => undefined
          );
        }

        const catalogResult = await buildResultFromCatalogRecord(
          catalogMatch,
          category,
          language
        );
        searchCache.set(cacheKey, {
          expiresAt: Date.now() + CACHE_TTL_MS,
          data: catalogResult,
        });
        res.json(catalogResult);
        return;
      }

      // 2. Live search for medicines not yet in catalogue + automatic self-learning persistence
      const liveResult = await searchLiveIndianPharmacies(rawQuery, category, language);
      if (!liveResult || liveResult.listings.length === 0) {
        res.status(404).json({
          error: `No live pharmacy pricing found for "${rawQuery}". Please check the spelling or try a medicine name from the 285+ catalogue.`,
        });
        return;
      }

      const { record: learnedRecord, learnedUpdate } = learnFromLiveVerification(
        rawQuery,
        category,
        liveResult,
        null
      );

      const finalResult: MedicineComparisonResult = {
        ...liveResult,
        catalogRecord: learnedRecord,
        selfLearnedUpdate: learnedUpdate,
      };

      searchCache.set(cacheKey, {
        expiresAt: Date.now() + CACHE_TTL_MS,
        data: finalResult,
      });

      res.json(finalResult);
    } catch (err: unknown) {
      const message =
        err instanceof Error ? err.message : "Failed to fetch live medicine pricing.";
      console.error("Medicine search error:", message);
      res.status(500).json({ error: message });
    }
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const hmrDisabled = process.env.DISABLE_HMR === "true";
    const vite = await createViteServer({
      plugins: [
        {
          name: "savora-vite-client-ws-fix",
          enforce: "post",
          transform(code, id) {
            if (!id.includes("vite/dist/client/client.mjs")) return;
            if (hmrDisabled) {
              return {
                code: code
                  .replace(
                    'console.debug("[vite] connecting...");',
                    'console.debug("[vite] HMR disabled.");'
                  )
                  .replace(
                    "transport.connect(createHMRHandler(handleMessage));",
                    "Promise.resolve();"
                  ),
                map: null,
              };
            }
            return {
              code: code
                .replace(
                  /console\.error\(`\[vite\] failed to connect to websocket \(\$\{e\}\)\. `\);\s*throw e;/,
                  'console.debug(`[vite] HMR websocket unavailable (${e}).`);\n\t\t\t\treturn;'
                )
                .replace(
                  /console\.error\(`\[vite\] failed to connect to websocket\.[\s\S]*?`\);/,
                  'console.debug("[vite] HMR websocket unavailable in proxy.");'
                )
                .replace(
                  "transport.connect(createHMRHandler(handleMessage));",
                  "transport.connect(createHMRHandler(handleMessage)).catch(() => {});"
                ),
              map: null,
            };
          },
        },
      ],
      server: {
        middlewareMode: true,
        ws: hmrDisabled ? false : { server: httpServer },
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, "dist");
    if (fs.existsSync(distPath)) {
      app.use(express.static(distPath));
      app.get("*", (_req, res) => {
        res.sendFile(path.join(distPath, "index.html"));
      });
    }
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Savora server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
