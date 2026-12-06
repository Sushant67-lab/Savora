import { useEffect, useState } from 'react';
import {
  RefreshCw,
  ExternalLink,
  AlertCircle,
  Search,
  ShieldCheck,
  FileText,
  ChevronDown,
  Stethoscope,
  Users,
  ShieldAlert,
  Database,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type {
  MedicineComparisonResult,
  LanguageCode,
} from '../types/medicine';
import type { TranslationStrings } from '../i18n/translations';

interface ComparisonResultsProps {
  result: MedicineComparisonResult | null;
  isLoading: boolean;
  error: string | null;
  lastSearchedQuery: string;
  language: LanguageCode;
  onRefresh: () => void;
  onRetry: () => void;
  t: TranslationStrings;
}

function formatInr(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function formatTimestamp(isoString: string, language: LanguageCode): string {
  try {
    const localeMap: Record<LanguageCode, string> = {
      en: 'en-IN',
      hi: 'hi-IN',
      bn: 'bn-IN',
      te: 'te-IN',
      mr: 'mr-IN',
      ta: 'ta-IN',
      gu: 'gu-IN',
      kn: 'kn-IN',
      ml: 'ml-IN',
      pa: 'pa-IN',
    };
    return new Intl.DateTimeFormat(localeMap[language] || 'en-IN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(isoString));
  } catch {
    return isoString;
  }
}

function computeUnitRate(mrp: number, packSize: string): string | null {
  const match = packSize.match(/\b(\d+)\b/);
  if (!match) return null;
  const count = Number.parseInt(match[1], 10);
  if (!Number.isFinite(count) || count <= 1 || count > 500) return null;
  return formatInr(mrp / count);
}

export function ComparisonResults({
  result,
  isLoading,
  error,
  lastSearchedQuery,
  language,
  onRefresh,
  onRetry,
  t,
}: ComparisonResultsProps) {
  const [showGuide, setShowGuide] = useState(false);
  const [showRecord, setShowRecord] = useState(false);

  useEffect(() => {
    setShowGuide(false);
    setShowRecord(false);
  }, [result?.medicineName, result?.verifiedAt]);

  const unitRate = result ? computeUnitRate(result.officialMrp, result.packSize) : null;
  const clinicalGuide = result?.clinicalGuide;
  const catalogRecord = result?.catalogRecord;

  return (
    <section id="compare" className="py-10 lg:py-14">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <AnimatePresence mode="wait">
          {isLoading ? (
            <motion.div
              key="loading"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={{ duration: 0.18 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-10 transition-colors"
            >
              <div className="flex items-center gap-3 mb-3">
                <RefreshCw
                  className="w-5 h-5 text-teal-700 dark:text-teal-400 animate-spin shrink-0"
                  aria-hidden="true"
                />
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.loadingTitle}
                </h2>
              </div>
              <p className="text-sm text-slate-600 dark:text-slate-400 mb-6">
                {t.loadingDesc}
                {lastSearchedQuery ? ` (${lastSearchedQuery})` : ''}
              </p>
              <div className="h-24 rounded-xl bg-slate-100 dark:bg-slate-800 animate-pulse" />
            </motion.div>
          ) : error ? (
            <motion.div
              key="error"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
              className="bg-white dark:bg-slate-900 border border-rose-200 dark:border-rose-900/70 rounded-2xl p-8 transition-colors"
            >
              <div className="flex items-start gap-3">
                <AlertCircle
                  className="w-5 h-5 text-rose-600 dark:text-rose-400 shrink-0 mt-0.5"
                  aria-hidden="true"
                />
                <div className="flex-1">
                  <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                    {t.errorTitle}
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 mb-4">
                    {error}
                  </p>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="px-4 py-2 min-h-[40px] bg-slate-900 dark:bg-slate-100 hover:bg-slate-800 dark:hover:bg-white text-white dark:text-slate-900 text-sm font-medium rounded-lg transition-colors cursor-pointer"
                  >
                    {t.retryButton}
                  </button>
                </div>
              </div>
            </motion.div>
          ) : !result ? (
            <motion.div
              key="empty"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.18 }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 sm:p-10 flex items-start gap-4 transition-colors"
            >
              <motion.div
                animate={{ scale: [1, 1.06, 1] }}
                transition={{ duration: 3.2, repeat: Infinity, ease: 'easeInOut' }}
                className="p-3 bg-teal-50 dark:bg-teal-950/60 border border-teal-100 dark:border-teal-900 rounded-xl shrink-0"
              >
                <Search
                  className="w-5 h-5 text-teal-700 dark:text-teal-400"
                  aria-hidden="true"
                />
              </motion.div>
              <div>
                <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-slate-100">
                  {t.emptyTitle}
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-xl">
                  {t.emptyDesc}
                </p>
              </div>
            </motion.div>
          ) : (
            <motion.div
              key={result.medicineName + result.verifiedAt}
              initial={{ opacity: 0, y: 14, scale: 0.99 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 sm:p-8 shadow-xs transition-colors"
            >
              <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-6">
                <div className="space-y-2 max-w-3xl">
                  {/* Unboxed Metadata Kicker */}
                  <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-500 dark:text-slate-400">
                    <span className="text-teal-700 dark:text-teal-400">
                      {result.medicineType}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{result.packSize}</span>
                    <span aria-hidden="true">·</span>
                    <span>
                      {result.prescriptionRequired ? t.rxRequired : t.otcAvailable}
                    </span>
                  </div>

                  <h2 className="font-display text-2xl sm:text-3xl font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                    {result.medicineName}
                  </h2>

                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-slate-600 dark:text-slate-300">
                    <span>
                      <strong className="font-medium text-slate-800 dark:text-slate-100">
                        {t.compositionLabel}:
                      </strong>{' '}
                      {result.genericComposition}
                    </span>
                    <span className="text-slate-300 dark:text-slate-700" aria-hidden="true">
                      |
                    </span>
                    <span>
                      <strong className="font-medium text-slate-800 dark:text-slate-100">
                        {t.manufacturerLabel}:
                      </strong>{' '}
                      {result.manufacturer}
                    </span>
                  </div>

                  {result.shortSummary && (
                    <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed pt-1">
                      {result.shortSummary}
                    </p>
                  )}
                </div>

                {/* Refresh Action & Timestamp */}
                <div className="flex flex-col sm:flex-row lg:flex-col items-start lg:items-end gap-3 shrink-0">
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.03 }}
                    whileTap={{ scale: 0.96 }}
                    onClick={onRefresh}
                    disabled={isLoading}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                  >
                    <RefreshCw
                      className={`w-3.5 h-3.5 text-teal-700 dark:text-teal-400 ${
                        isLoading ? 'animate-spin' : ''
                      }`}
                      aria-hidden="true"
                    />
                    <span>{isLoading ? t.refreshingPrices : t.refreshPrices}</span>
                  </motion.button>
                  <p className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                    {t.verifiedAtLabel}: {formatTimestamp(result.verifiedAt, language)}
                  </p>
                </div>
              </div>

              {/* Single Verified All-India Price Display */}
              <div className="mt-6 pt-6 border-t border-slate-200 dark:border-slate-800 grid sm:grid-cols-3 gap-6 items-start">
                <motion.div
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.25, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                >
                  <div className="inline-flex items-center gap-1.5 text-xs font-medium text-teal-700 dark:text-teal-400">
                    <ShieldCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{t.officialMrpLabel}</span>
                  </div>
                  <div className="font-mono tabular-nums text-3xl font-bold text-slate-900 dark:text-slate-50 mt-1.5">
                    {formatInr(result.officialMrp)}
                  </div>
                  <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                    {result.packSize}
                  </div>
                </motion.div>

                {unitRate && (
                  <motion.div
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ duration: 0.25, delay: 0.14, ease: [0.16, 1, 0.3, 1] }}
                  >
                    <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                      {t.perUnitLabel}
                    </div>
                    <div className="font-mono tabular-nums text-xl font-semibold text-slate-800 dark:text-slate-200 mt-1.5">
                      {unitRate}
                    </div>
                    <div className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                      {t.allIndiaUniformLabel}
                    </div>
                  </motion.div>
                )}

                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
                >
                  <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
                    {t.regulationLabel}
                  </div>
                  <p className="text-xs text-slate-600 dark:text-slate-300 mt-1.5 leading-relaxed">
                    {result.nppaCeilingNote}
                  </p>
                </motion.div>
              </div>

              {/* Interactive Buttons for Usage & Age Dosage + Full Catalogue Record */}
              {(clinicalGuide || catalogRecord) && (
                <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-3">
                    {clinicalGuide && (
                      <motion.button
                        type="button"
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setShowGuide((prev) => !prev)}
                        aria-expanded={showGuide}
                        className="inline-flex items-center gap-2.5 px-5 py-2.5 min-h-[44px] bg-teal-50 dark:bg-teal-950/60 hover:bg-teal-100/80 dark:hover:bg-teal-900/60 text-teal-800 dark:text-teal-200 border border-teal-200 dark:border-teal-800 text-sm font-medium rounded-2xl transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        <Stethoscope className="w-4 h-4 shrink-0" aria-hidden="true" />
                        <span>{showGuide ? t.hideDetailsButton : t.viewDetailsButton}</span>
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                            showGuide ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </motion.button>
                    )}

                    {catalogRecord && (
                      <motion.button
                        type="button"
                        whileHover={{ y: -1 }}
                        whileTap={{ scale: 0.98 }}
                        onClick={() => setShowRecord((prev) => !prev)}
                        aria-expanded={showRecord}
                        className="inline-flex items-center gap-2.5 px-5 py-2.5 min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-sm font-medium rounded-2xl transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                      >
                        <Database className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0" aria-hidden="true" />
                        <span>{showRecord ? t.hideRecordButton : t.viewRecordButton}</span>
                        <ChevronDown
                          className={`w-4 h-4 shrink-0 transition-transform duration-200 ${
                            showRecord ? 'rotate-180' : ''
                          }`}
                          aria-hidden="true"
                        />
                      </motion.button>
                    )}
                  </div>

                  <AnimatePresence initial={false}>
                    {showGuide && clinicalGuide && (
                      <motion.div
                        key="clinical-guide"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="mt-5 space-y-5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
                          {/* Why to Take & Medicine Description */}
                          <div className="grid md:grid-cols-2 gap-5">
                            <div className="space-y-1.5">
                              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                                <Stethoscope
                                  className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                                  aria-hidden="true"
                                />
                                <h3>{t.whyToTakeTitle}</h3>
                              </div>
                              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                {clinicalGuide.whyToTake}
                              </p>
                            </div>

                            <div className="space-y-1.5">
                              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                                <FileText
                                  className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                                  aria-hidden="true"
                                />
                                <h3>{t.medicineDescriptionTitle}</h3>
                              </div>
                              <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                {clinicalGuide.description}
                              </p>
                            </div>
                          </div>

                          {/* Age-Wise Dosage Guide */}
                          <div className="pt-4 border-t border-slate-200 dark:border-slate-800">
                            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100 mb-3">
                              <Users
                                className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                                aria-hidden="true"
                              />
                              <h3>{t.ageWiseDosageTitle}</h3>
                            </div>
                            <div className="grid sm:grid-cols-3 gap-3.5">
                              {clinicalGuide.ageWiseDosage.map((item, idx) => (
                                <motion.div
                                  key={item.ageGroup}
                                  initial={{ opacity: 0, y: 10 }}
                                  animate={{ opacity: 1, y: 0 }}
                                  transition={{ duration: 0.2, delay: idx * 0.06, ease: [0.16, 1, 0.3, 1] }}
                                  whileHover={{ y: -2 }}
                                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 transition-colors hover:border-teal-300 dark:hover:border-teal-700"
                                >
                                  <div className="text-xs font-semibold text-teal-700 dark:text-teal-400 mb-1.5">
                                    {item.ageGroup}
                                  </div>
                                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                                    {item.dosage}
                                  </p>
                                </motion.div>
                              ))}
                            </div>
                          </div>

                          {/* Safety & Precaution */}
                          <div className="pt-3 border-t border-slate-200 dark:border-slate-800 flex items-start gap-2.5 text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                            <ShieldAlert
                              className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5"
                              aria-hidden="true"
                            />
                            <div>
                              <span className="font-semibold text-slate-800 dark:text-slate-200">
                                {t.safetyNoteTitle}:{' '}
                              </span>
                              <span>{clinicalGuide.safetyNote}</span>
                            </div>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>

                  <AnimatePresence initial={false}>
                    {showRecord && catalogRecord && (
                      <motion.div
                        key="catalog-record"
                        initial={{ opacity: 0, height: 0 }}
                        animate={{ opacity: 1, height: 'auto' }}
                        exit={{ opacity: 0, height: 0 }}
                        transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="mt-5 bg-slate-50 dark:bg-slate-950/60 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6 space-y-4">
                          <div className="flex items-center justify-between gap-3">
                            <div className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-slate-100">
                              <Database
                                className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                                aria-hidden="true"
                              />
                              <h3>{t.catalogRecordTitle}</h3>
                            </div>
                            <span className="font-mono text-xs font-semibold text-teal-800 dark:text-teal-300 bg-teal-50 dark:bg-teal-950/70 border border-teal-200 dark:border-teal-800 px-2.5 py-1 rounded-md">
                              {catalogRecord.productId}
                            </span>
                          </div>

                          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3.5 text-xs">
                            {[
                              { label: t.brandNameLabel, value: catalogRecord.brandName, mono: false },
                              { label: t.genericNameLabel, value: catalogRecord.genericMedicineName, mono: false },
                              {
                                label: t.medicineSystemLabel,
                                value: `${catalogRecord.medicineSystem} · ${catalogRecord.productCategory}`,
                                mono: false,
                              },
                              { label: t.dosageFormLabel, value: catalogRecord.dosageForm, mono: false },
                              { label: t.strengthLabel, value: catalogRecord.strength, mono: false },
                              {
                                label: t.regulatoryLabel,
                                value: catalogRecord.regulatoryClassification,
                                mono: false,
                              },
                              { label: t.availabilityLabel, value: catalogRecord.availability, mono: false },
                              { label: t.barcodeLabel, value: catalogRecord.barcodeGtin, mono: true },
                              { label: t.lastUpdatedLabel, value: catalogRecord.lastUpdatedDate, mono: true },
                            ].map((field, idx) => (
                              <motion.div
                                key={field.label}
                                initial={{ opacity: 0, y: 8 }}
                                animate={{ opacity: 1, y: 0 }}
                                transition={{ duration: 0.18, delay: idx * 0.03, ease: [0.16, 1, 0.3, 1] }}
                                whileHover={{ y: -2 }}
                                className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 transition-colors hover:border-teal-300 dark:hover:border-teal-700"
                              >
                                <div className="text-slate-500 dark:text-slate-400">{field.label}</div>
                                <div
                                  className={`${
                                    field.mono ? 'font-mono' : 'font-medium'
                                  } text-slate-900 dark:text-slate-100 mt-0.5`}
                                >
                                  {field.value}
                                </div>
                              </motion.div>
                            ))}
                          </div>

                          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg p-3 text-xs">
                            <span className="font-semibold text-slate-800 dark:text-slate-200">
                              {t.priceComparisonLabel}:{' '}
                            </span>
                            <span className="text-slate-600 dark:text-slate-300">
                              {catalogRecord.priceComparison}
                            </span>
                          </div>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Verification Reference Sources & Anti-Fraud Comparison-Only Notice */}
              <div className="mt-6 pt-5 border-t border-slate-100 dark:border-slate-800 space-y-3">
                {result.sources.length > 0 && (
                  <div>
                    <h3 className="text-xs font-semibold text-slate-600 dark:text-slate-300 mb-1.5">
                      {t.sourcesTitle}
                    </h3>
                    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs">
                      {result.sources.map((src) => (
                        <a
                          key={src.uri}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-teal-700 dark:text-teal-400 hover:text-teal-900 dark:hover:text-teal-300 hover:underline underline-offset-2"
                        >
                          <span className="truncate max-w-[260px]">{src.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                        </a>
                      ))}
                    </div>
                  </div>
                )}

                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed">
                  {t.comparisonOnlyNotice}
                </p>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  );
}
