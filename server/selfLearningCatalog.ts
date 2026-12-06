import fs from "fs";
import path from "path";
import type {
  CatalogSuggestion,
  DosageForm,
  MedicineCatalogRecord,
  MedicineCategory,
  MedicineComparisonResult,
  MedicineSystem,
} from "../src/types/medicine.ts";
import { buildMasterCatalogueSeed } from "./masterCatalogueSeed.ts";

const DATA_DIR = path.resolve(process.cwd(), "data");
const CATALOG_FILE_PATH = path.join(DATA_DIR, "medicine-catalog.json");

interface PersistedCatalogFile {
  version: number;
  lastSelfLearningSync: string;
  records: MedicineCatalogRecord[];
}

let catalogRecords: MedicineCatalogRecord[] = [];
let initialized = false;

function todayIsoDate(): string {
  return new Date().toISOString().slice(0, 10);
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function matchesCategoryFilter(
  record: MedicineCatalogRecord,
  category: MedicineCategory
): boolean {
  if (category === "all") return true;
  if (category === "allopathic") return record.medicineSystem === "Allopathic";
  if (category === "ayurvedic") return record.medicineSystem === "Ayurvedic";
  if (category === "homeopathic") return record.medicineSystem === "Homeopathic";
  if (category === "unani") return record.medicineSystem === "Unani";
  if (category === "siddha") return record.medicineSystem === "Siddha";
  if (category === "otc") {
    return (
      record.medicineSystem === "Other" ||
      record.prescriptionRequired === "No" ||
      record.productCategory.toLowerCase().includes("supplement") ||
      record.productCategory.toLowerCase().includes("vitamin") ||
      record.productCategory.toLowerCase().includes("protein")
    );
  }
  if (category === "generic") {
    const reg = record.regulatoryClassification.toLowerCase();
    const mfg = record.manufacturer.toLowerCase();
    return (
      reg.includes("dpco") ||
      reg.includes("pharmacopoeia") ||
      mfg.includes("generic") ||
      mfg.includes("jan aushadhi") ||
      record.brandName.toLowerCase() === record.genericMedicineName.toLowerCase()
    );
  }
  return true;
}

function saveCatalogToDisk(): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    const payload: PersistedCatalogFile = {
      version: 1,
      lastSelfLearningSync: new Date().toISOString(),
      records: catalogRecords,
    };
    const tempPath = `${CATALOG_FILE_PATH}.tmp`;
    fs.writeFileSync(tempPath, JSON.stringify(payload, null, 2), "utf-8");
    fs.renameSync(tempPath, CATALOG_FILE_PATH);
  } catch (err) {
    console.error("Failed to persist self-learning catalog:", err);
  }
}

export function initSelfLearningCatalog(): void {
  if (initialized) return;

  const seed = buildMasterCatalogueSeed();
  if (fs.existsSync(CATALOG_FILE_PATH)) {
    try {
      const raw = fs.readFileSync(CATALOG_FILE_PATH, "utf-8");
      const parsed = JSON.parse(raw) as Partial<PersistedCatalogFile>;
      if (Array.isArray(parsed.records) && parsed.records.length > 0) {
        const existingMap = new Map<string, MedicineCatalogRecord>();
        for (const rec of parsed.records) {
          if (rec && typeof rec.productId === "string") {
            existingMap.set(rec.productId, rec);
          }
        }
        // Ensure all 285 master seed entries are present without overwriting self-learned updates
        for (const seedRec of seed) {
          if (!existingMap.has(seedRec.productId)) {
            existingMap.set(seedRec.productId, seedRec);
          }
        }
        catalogRecords = Array.from(existingMap.values());
        initialized = true;
        return;
      }
    } catch (err) {
      console.error("Error reading existing medicine-catalog.json, re-seeding:", err);
    }
  }

  catalogRecords = seed;
  initialized = true;
  saveCatalogToDisk();
}

function scoreRecordMatch(
  record: MedicineCatalogRecord,
  rawQuery: string,
  category: MedicineCategory
): number {
  const qNorm = normalizeText(rawQuery);
  if (!qNorm) return 0;

  const qTokens = qNorm.split(" ").filter(Boolean);
  const brandNorm = normalizeText(record.brandName);
  const genericNorm = normalizeText(record.genericMedicineName);
  const ingNorm = normalizeText(record.activeIngredients);
  const strengthNorm = normalizeText(record.strength);
  const idNorm = normalizeText(record.productId);

  if (idNorm === qNorm) return 1000;

  let score = 0;

  // Brand matches (highest priority)
  if (brandNorm === qNorm) {
    score += 500;
  } else if (brandNorm.startsWith(qNorm)) {
    score += 320;
  } else if (brandNorm.includes(qNorm)) {
    score += 220;
  }

  // Generic matches
  const brandEqualsGeneric = brandNorm === genericNorm;
  if (genericNorm === qNorm) {
    // If query is strictly generic (e.g. "paracetamol") and this entry is a branded product like "Dolo 650",
    // give moderate score unless brand equals generic (like "Cetirizine").
    score += brandEqualsGeneric ? 420 : 110;
  } else if (genericNorm.includes(qNorm)) {
    score += brandEqualsGeneric ? 240 : 80;
  }

  // Token coverage across brand + strength + generic + ingredients
  const combined = `${brandNorm} ${strengthNorm} ${genericNorm} ${ingNorm}`;
  const combinedWords = new Set(combined.split(" ").filter(Boolean));
  let matchedTokens = 0;

  for (const token of qTokens) {
    const isNum = /^\d+$/.test(token);
    if (combinedWords.has(token)) {
      matchedTokens++;
      score += isNum ? 75 : 55;
    } else if (combined.includes(token)) {
      matchedTokens++;
      score += isNum ? 45 : 30;
    } else if (isNum) {
      score -= 80;
    }
  }

  if (qTokens.length > 1 && matchedTokens === qTokens.length) {
    score += 120;
  }

  // Boost when category matches selected tab
  if (category !== "all" && matchesCategoryFilter(record, category)) {
    score += 65;
  }

  return score;
}

export function findExactBrandCatalogMatch(
  query: string,
  category: MedicineCategory = "all"
): MedicineCatalogRecord | null {
  initSelfLearningCatalog();
  const qNorm = normalizeText(query);
  if (qNorm.length < 2) return null;

  let best: MedicineCatalogRecord | null = null;
  let bestScore = 0;

  for (const rec of catalogRecords) {
    if (category !== "all" && !matchesCategoryFilter(rec, category)) {
      continue;
    }
    const score = scoreRecordMatch(rec, query, category);
    if (score > bestScore) {
      bestScore = score;
      best = rec;
    }
  }

  // Require a strong brand/ID/exact-product match (>= 220) so pure generic searches
  // like "paracetamol" don't wrongly lock onto a single brand like Dolo 650!
  if (best && bestScore >= 220) {
    return best;
  }

  // Also allow strong multi-token match (>= 180) for non-allopathic systems (Ayurvedic, Unani, Siddha, Homeopathic)
  if (
    best &&
    bestScore >= 170 &&
    best.medicineSystem !== "Allopathic"
  ) {
    return best;
  }

  return null;
}

export function suggestCatalogEntries(
  query: string,
  category: MedicineCategory = "all",
  maxItems = 8
): CatalogSuggestion[] {
  initSelfLearningCatalog();
  const qNorm = normalizeText(query);

  const pool =
    category === "all"
      ? catalogRecords
      : catalogRecords.filter((r) => matchesCategoryFilter(r, category));

  if (!qNorm) {
    return pool.slice(0, maxItems).map((r) => ({
      productId: r.productId,
      brandName: r.brandName,
      genericMedicineName: r.genericMedicineName,
      strength: r.strength,
      medicineSystem: r.medicineSystem,
      dosageForm: r.dosageForm,
      packSize: r.packSize,
      mrpInr: r.mrpInr,
    }));
  }

  const scored = pool
    .map((rec) => ({ rec, score: scoreRecordMatch(rec, query, category) }))
    .filter((entry) => entry.score >= 55)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxItems);

  return scored.map(({ rec }) => ({
    productId: rec.productId,
    brandName: rec.brandName,
    genericMedicineName: rec.genericMedicineName,
    strength: rec.strength,
    medicineSystem: rec.medicineSystem,
    dosageForm: rec.dosageForm,
    packSize: rec.packSize,
    mrpInr: rec.mrpInr,
  }));
}

export function browseCatalogEntries(options: {
  category?: MedicineCategory;
  query?: string;
  limit?: number;
  offset?: number;
}): { total: number; items: MedicineCatalogRecord[] } {
  initSelfLearningCatalog();
  const category = options.category ?? "all";
  const q = options.query?.trim() ?? "";
  const limit = Math.min(Math.max(options.limit ?? 30, 1), 300);
  const offset = Math.max(options.offset ?? 0, 0);

  let filtered =
    category === "all"
      ? catalogRecords
      : catalogRecords.filter((r) => matchesCategoryFilter(r, category));

  if (q.length >= 1) {
    filtered = filtered
      .map((rec) => ({ rec, score: scoreRecordMatch(rec, q, category) }))
      .filter((entry) => entry.score >= 45)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.rec);
  }

  return {
    total: filtered.length,
    items: filtered.slice(offset, offset + limit),
  };
}

function inferMedicineSystem(medicineType: string, category: MedicineCategory): MedicineSystem {
  const lower = medicineType.toLowerCase();
  if (lower.includes("ayurved") || category === "ayurvedic") return "Ayurvedic";
  if (lower.includes("homeopath") || category === "homeopathic") return "Homeopathic";
  if (lower.includes("unani") || category === "unani") return "Unani";
  if (lower.includes("siddha") || category === "siddha") return "Siddha";
  if (
    lower.includes("supplement") ||
    lower.includes("vitamin") ||
    lower.includes("protein") ||
    lower.includes("nutra") ||
    category === "otc"
  ) {
    return "Other";
  }
  return "Allopathic";
}

function inferDosageForm(name: string, packSize: string): DosageForm {
  const combined = `${name} ${packSize}`.toLowerCase();
  if (/\b(tablet|tab)\b/.test(combined)) return "Tablet";
  if (/\b(capsule|cap|softgel)\b/.test(combined)) return "Capsule";
  if (/\b(syrup|suspension|tonic|kwath|arishta)\b/.test(combined)) return "Syrup";
  if (/\b(cream|ointment)\b/.test(combined)) return "Cream";
  if (/\b(gel)\b/.test(combined)) return "Gel";
  if (/\b(lotion|solution)\b/.test(combined)) return "Lotion";
  if (/\b(shampoo)\b/.test(combined)) return "Shampoo";
  if (/\b(powder|churna|chooranam|sachet|granules)\b/.test(combined)) return "Powder";
  if (/\b(drops|dilution)\b/.test(combined)) return "Drops";
  if (/\b(injection|ampoule|vial)\b/.test(combined)) return "Injection";
  return "Other";
}

function inferStrength(name: string, composition: string): string {
  const match = `${name} ${composition}`.match(
    /\b(\d+(?:\.\d+)?\s*(?:mg|mcg|g|gm|ml|iu|%|c|ch))\b/i
  );
  return match ? match[1] : "Standard";
}

/**
 * Self-learning update:
 * - If an existing record matches, updates verified MRP / selling reference / source / timestamp.
 * - If no record matches, automatically learns and persists a new product entry (SAV-0286+).
 */
export function learnFromLiveVerification(
  query: string,
  category: MedicineCategory,
  liveResult: MedicineComparisonResult,
  matchedRecord: MedicineCatalogRecord | null
): { record: MedicineCatalogRecord; learnedUpdate: boolean } {
  initSelfLearningCatalog();
  const today = todayIsoDate();
  const bestListing = liveResult.listings[0];
  const refPrice = bestListing?.sellingPrice || liveResult.officialMrp;
  const refUrl =
    bestListing?.orderUrl ||
    liveResult.sources[0]?.uri ||
    `https://pharmeasy.in/search/all?name=${encodeURIComponent(liveResult.medicineName)}`;

  if (matchedRecord) {
    const idx = catalogRecords.findIndex((r) => r.productId === matchedRecord.productId);
    if (idx !== -1) {
      const current = catalogRecords[idx];
      // Sanity check: only update MRP if live MRP is positive and within reasonable pack range (0.25x..4x)
      const mrpWithinPackRange =
        liveResult.officialMrp > 0 &&
        (current.mrpInr <= 0 ||
          (liveResult.officialMrp >= current.mrpInr * 0.25 &&
            liveResult.officialMrp <= current.mrpInr * 4));

      const nextMrp = mrpWithinPackRange ? liveResult.officialMrp : current.mrpInr;
      const changed =
        nextMrp !== current.mrpInr ||
        current.priceVerificationDate !== today ||
        (bestListing && bestListing.orderUrl !== current.retailerProductUrl);

      const updated: MedicineCatalogRecord = {
        ...current,
        mrpInr: nextMrp,
        retailSellingPriceInr:
          refPrice > 0 && refPrice <= nextMrp ? refPrice : current.retailSellingPriceInr,
        retailerName: bestListing?.pharmacyName || current.retailerName,
        retailerProductUrl: refUrl || current.retailerProductUrl,
        priceVerificationDate: today,
        lastUpdatedDate: today,
        availability:
          liveResult.listings.some((l) => l.inStock) || current.availability === "Pan-India Available"
            ? "Pan-India Available"
            : "Limited Stock",
        priceComparison: `Verified Uniform Pan-India MRP ₹${nextMrp.toFixed(2)} (${current.packSize}) — Live cross-checked on ${today}`,
        verificationCount: (current.verificationCount ?? 1) + 1,
      };

      catalogRecords[idx] = updated;
      if (changed) {
        saveCatalogToDisk();
      }
      return { record: updated, learnedUpdate: changed };
    }
  }

  // Check if a self-learned entry with the exact same normalized brandName already exists
  const normLiveName = normalizeText(liveResult.medicineName);
  const existingAuto = catalogRecords.find(
    (r) => normalizeText(r.brandName) === normLiveName
  );
  if (existingAuto) {
    return learnFromLiveVerification(query, category, liveResult, existingAuto);
  }

  // Learn new product automatically!
  const nextNumber = catalogRecords.length + 1;
  const newProductId = `SAV-${String(nextNumber).padStart(4, "0")}`;
  const cleanBrand = liveResult.medicineName.trim().slice(0, 140);
  const cleanGeneric = liveResult.genericComposition.trim().slice(0, 160) || cleanBrand;

  const newRecord: MedicineCatalogRecord = {
    productId: newProductId,
    genericMedicineName: cleanGeneric,
    brandName: cleanBrand,
    manufacturer: liveResult.manufacturer || "Standard Indian Manufacturer",
    medicineSystem: inferMedicineSystem(liveResult.medicineType, category),
    productCategory: "Auto-Learned Verified Products",
    activeIngredients: cleanGeneric,
    strength: inferStrength(cleanBrand, cleanGeneric),
    dosageForm: inferDosageForm(cleanBrand, liveResult.packSize),
    packSize: liveResult.packSize || "Standard Pack",
    mrpInr: liveResult.officialMrp,
    retailSellingPriceInr: refPrice > 0 ? refPrice : liveResult.officialMrp,
    retailerName: bestListing?.pharmacyName || "Verified Indian Pharmacy Benchmark",
    retailerProductUrl: refUrl,
    manufacturerProductUrl: liveResult.sources[0]?.uri || "https://www.cdsco.gov.in",
    priceVerificationDate: today,
    prescriptionRequired: liveResult.prescriptionRequired ? "Yes" : "No",
    regulatoryClassification: liveResult.nppaCeilingNote || "Verified Pan-India Standard",
    barcodeGtin: "GS1 India 890 (Verify printed pack barcode)",
    availability: "Pan-India Available",
    priceComparison: `Verified Uniform Pan-India MRP ₹${liveResult.officialMrp.toFixed(2)} (${liveResult.packSize}) — Auto-learned on ${today}`,
    lastUpdatedDate: today,
    sourceOrigin: "self-learned",
    verificationCount: 1,
  };

  catalogRecords.push(newRecord);
  saveCatalogToDisk();
  return { record: newRecord, learnedUpdate: true };
}

export function getCatalogStats(): {
  totalProducts: number;
  masterSeedCount: number;
  selfLearnedCount: number;
} {
  initSelfLearningCatalog();
  const selfLearnedCount = catalogRecords.filter(
    (r) => r.sourceOrigin === "self-learned"
  ).length;
  return {
    totalProducts: catalogRecords.length,
    masterSeedCount: catalogRecords.length - selfLearnedCount,
    selfLearnedCount,
  };
}
