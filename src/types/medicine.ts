export type LanguageCode =
  | 'en'
  | 'hi'
  | 'bn'
  | 'te'
  | 'mr'
  | 'ta'
  | 'gu'
  | 'kn'
  | 'ml'
  | 'pa';

export type MedicineCategory =
  | 'all'
  | 'allopathic'
  | 'generic'
  | 'ayurvedic'
  | 'homeopathic'
  | 'unani'
  | 'siddha'
  | 'otc';

export type MedicineSystem =
  | 'Allopathic'
  | 'Ayurvedic'
  | 'Homeopathic'
  | 'Unani'
  | 'Siddha'
  | 'Other';

export type DosageForm =
  | 'Tablet'
  | 'Capsule'
  | 'Syrup'
  | 'Cream'
  | 'Gel'
  | 'Lotion'
  | 'Shampoo'
  | 'Powder'
  | 'Drops'
  | 'Injection'
  | 'Other';

export type PrescriptionStatus = 'Yes' | 'No' | 'Verify';

export interface MedicineCatalogRecord {
  productId: string;
  genericMedicineName: string;
  brandName: string;
  manufacturer: string;
  medicineSystem: MedicineSystem;
  productCategory: string;
  activeIngredients: string;
  strength: string;
  dosageForm: DosageForm;
  packSize: string;
  mrpInr: number;
  retailSellingPriceInr: number;
  retailerName: string;
  retailerProductUrl: string;
  manufacturerProductUrl: string;
  priceVerificationDate: string;
  prescriptionRequired: PrescriptionStatus;
  regulatoryClassification: string;
  barcodeGtin: string;
  availability: string;
  priceComparison: string;
  lastUpdatedDate: string;
  sourceOrigin?: 'master-285' | 'self-learned';
  verificationCount?: number;
}

export interface CatalogSuggestion {
  productId: string;
  brandName: string;
  genericMedicineName: string;
  strength: string;
  medicineSystem: MedicineSystem;
  dosageForm: DosageForm;
  packSize: string;
  mrpInr: number;
}

export interface PharmacyListing {
  pharmacyName: string;
  productTitle?: string;
  sellingPrice: number;
  mrp: number;
  discountPercent: number;
  inStock: boolean;
  deliveryEstimate: string;
  packNote: string;
  unitPriceLabel?: string;
  orderUrl: string;
  isJanAushadhi: boolean;
  verifiedSource: string;
}

export interface GenericAlternative {
  name: string;
  estimatedPrice: number;
  savingsPercent: number;
  source: string;
}

export interface GroundingSource {
  title: string;
  uri: string;
}

export interface AgeDosageItem {
  ageGroup: string;
  dosage: string;
}

export interface MedicineClinicalGuide {
  whyToTake: string;
  description: string;
  ageWiseDosage: AgeDosageItem[];
  safetyNote: string;
}

export interface MedicineComparisonResult {
  medicineName: string;
  genericComposition: string;
  medicineType: string;
  manufacturer: string;
  packSize: string;
  officialMrp: number;
  nppaCeilingNote: string;
  prescriptionRequired: boolean;
  shortSummary: string;
  clinicalGuide?: MedicineClinicalGuide;
  catalogRecord?: MedicineCatalogRecord;
  genericAlternative?: GenericAlternative | null;
  listings: PharmacyListing[];
  sources: GroundingSource[];
  verifiedAt: string;
  cached: boolean;
  selfLearnedUpdate?: boolean;
}

export interface PopularMedicinePreset {
  id: string;
  name: string;
  salt: string;
  category: Exclude<MedicineCategory, 'all'>;
  packLabel: string;
}
