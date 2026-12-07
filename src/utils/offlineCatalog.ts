import type {
  CatalogSuggestion,
  LanguageCode,
  MedicineCatalogRecord,
  MedicineCategory,
  MedicineComparisonResult,
} from '../types/medicine';
import { TRANSLATIONS } from '../i18n/translations';
import { buildMasterCatalogueSeed } from '../../server/masterCatalogueSeed';

let cachedRecords: MedicineCatalogRecord[] | null = null;

function getRecords(): MedicineCatalogRecord[] {
  if (!cachedRecords) {
    cachedRecords = buildMasterCatalogueSeed();
  }
  return cachedRecords;
}

function normalizeText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function matchesCategoryFilter(
  record: MedicineCatalogRecord,
  category: MedicineCategory
): boolean {
  if (category === 'all') return true;
  if (category === 'allopathic') return record.medicineSystem === 'Allopathic';
  if (category === 'ayurvedic') return record.medicineSystem === 'Ayurvedic';
  if (category === 'homeopathic') return record.medicineSystem === 'Homeopathic';
  if (category === 'unani') return record.medicineSystem === 'Unani';
  if (category === 'siddha') return record.medicineSystem === 'Siddha';
  if (category === 'otc') {
    return (
      record.medicineSystem === 'Other' ||
      record.prescriptionRequired === 'No' ||
      record.productCategory.toLowerCase().includes('supplement') ||
      record.productCategory.toLowerCase().includes('vitamin') ||
      record.productCategory.toLowerCase().includes('protein')
    );
  }
  if (category === 'generic') {
    const reg = record.regulatoryClassification.toLowerCase();
    const mfg = record.manufacturer.toLowerCase();
    return (
      reg.includes('dpco') ||
      reg.includes('pharmacopoeia') ||
      mfg.includes('generic') ||
      mfg.includes('jan aushadhi') ||
      record.brandName.toLowerCase() === record.genericMedicineName.toLowerCase()
    );
  }
  return true;
}

function scoreRecordMatch(
  record: MedicineCatalogRecord,
  rawQuery: string,
  category: MedicineCategory
): number {
  const qNorm = normalizeText(rawQuery);
  if (!qNorm) return 0;

  const qTokens = qNorm.split(' ').filter(Boolean);
  const brandNorm = normalizeText(record.brandName);
  const genericNorm = normalizeText(record.genericMedicineName);
  const ingNorm = normalizeText(record.activeIngredients);
  const strengthNorm = normalizeText(record.strength);
  const idNorm = normalizeText(record.productId);

  if (idNorm === qNorm) return 1000;

  let score = 0;

  if (brandNorm === qNorm) {
    score += 500;
  } else if (brandNorm.startsWith(qNorm)) {
    score += 320;
  } else if (brandNorm.includes(qNorm)) {
    score += 220;
  }

  const brandEqualsGeneric = brandNorm === genericNorm;
  if (genericNorm === qNorm) {
    score += brandEqualsGeneric ? 420 : 110;
  } else if (genericNorm.includes(qNorm)) {
    score += brandEqualsGeneric ? 240 : 80;
  }

  const combined = `${brandNorm} ${strengthNorm} ${genericNorm} ${ingNorm}`;
  const combinedWords = new Set(combined.split(' ').filter(Boolean));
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

  if (category !== 'all' && matchesCategoryFilter(record, category)) {
    score += 65;
  }

  return score;
}

export function suggestOfflineCatalog(
  query: string,
  category: MedicineCategory = 'all',
  maxItems = 8
): CatalogSuggestion[] {
  const records = getRecords();
  const qNorm = normalizeText(query);
  const pool =
    category === 'all'
      ? records
      : records.filter((r) => matchesCategoryFilter(r, category));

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

  return pool
    .map((rec) => ({ rec, score: scoreRecordMatch(rec, query, category) }))
    .filter((entry) => entry.score >= 55)
    .sort((a, b) => b.score - a.score)
    .slice(0, maxItems)
    .map(({ rec }) => ({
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

export function searchOfflineCatalog(
  query: string,
  category: MedicineCategory = 'all',
  language: LanguageCode = 'en'
): MedicineComparisonResult | null {
  const records = getRecords();
  const qNorm = normalizeText(query);
  if (qNorm.length < 2) return null;

  let best: MedicineCatalogRecord | null = null;
  let bestScore = 0;

  for (const rec of records) {
    if (category !== 'all' && !matchesCategoryFilter(rec, category)) {
      continue;
    }
    const score = scoreRecordMatch(rec, query, category);
    if (score > bestScore) {
      bestScore = score;
      best = rec;
    }
  }

  if (!best || bestScore < 55) {
    return null;
  }

  const tr = TRANSLATIONS[language] ?? TRANSLATIONS.en;
  const rxRequired = best.prescriptionRequired === 'Yes';
  const displayName =
    best.strength &&
    best.strength !== 'Standard' &&
    !best.brandName.toLowerCase().includes(best.strength.toLowerCase())
      ? `${best.brandName} (${best.strength})`
      : best.brandName;

  const composition = best.activeIngredients || best.genericMedicineName;

  const whyToTake = tr.whyToTakeFallbackNote
    .replace('{name}', displayName)
    .replace('{composition}', composition)
    .replace('{category}', best.productCategory);

  const description = tr.descriptionFallbackNote
    .replace('{name}', displayName)
    .replace('{dosageForm}', best.dosageForm)
    .replace('{packSize}', best.packSize)
    .replace('{system}', best.medicineSystem);

  return {
    medicineName: displayName,
    genericComposition: composition,
    medicineType: `${best.medicineSystem} · ${best.productCategory}`,
    manufacturer: best.manufacturer,
    packSize: best.packSize,
    officialMrp: best.mrpInr,
    nppaCeilingNote: best.regulatoryClassification,
    prescriptionRequired: rxRequired,
    shortSummary: best.priceComparison,
    clinicalGuide: {
      whyToTake,
      description,
      ageWiseDosage: [
        {
          ageGroup: tr.childrenAgeLabel,
          dosage: tr.childrenDosageFallback,
        },
        {
          ageGroup: tr.adultsAgeLabel,
          dosage: rxRequired ? tr.adultsDosageRxFallback : tr.adultsDosageOtcFallback,
        },
        {
          ageGroup: tr.seniorsAgeLabel,
          dosage: tr.seniorsDosageFallback,
        },
      ],
      safetyNote: tr.safetyNoteFallback,
    },
    catalogRecord: best,
    genericAlternative: null,
    listings: [
      {
        pharmacyName: best.retailerName,
        productTitle: displayName,
        sellingPrice: best.retailSellingPriceInr,
        mrp: best.mrpInr,
        discountPercent:
          best.mrpInr > 0
            ? Math.max(
                0,
                Math.round(((best.mrpInr - best.retailSellingPriceInr) / best.mrpInr) * 100)
              )
            : 0,
        inStock: best.availability.toLowerCase().includes('available'),
        deliveryEstimate: 'Pan-India',
        packNote: best.packSize,
        orderUrl: best.retailerProductUrl,
        isJanAushadhi: false,
        verifiedSource: best.manufacturerProductUrl,
      },
    ],
    sources: [
      ...(best.manufacturerProductUrl
        ? [
            {
              title: `${best.manufacturer} — Official Reference`,
              uri: best.manufacturerProductUrl,
            },
          ]
        : []),
      ...(best.retailerProductUrl
        ? [
            {
              title: `${best.brandName} — Verified Indian MRP Reference`,
              uri: best.retailerProductUrl,
            },
          ]
        : []),
    ],
    verifiedAt: new Date().toISOString(),
    cached: false,
    selfLearnedUpdate: false,
  };
}
