import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Search, ShieldCheck, IndianRupee, Scale, Pill, Camera } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import type { CatalogSuggestion, MedicineCategory } from '../types/medicine';
import type { TranslationStrings } from '../i18n/translations';
import { suggestOfflineCatalog } from '../utils/offlineCatalog';

interface SearchHeroProps {
  query: string;
  onQueryChange: (val: string) => void;
  category: MedicineCategory;
  onCategoryChange: (cat: MedicineCategory) => void;
  onSearch: (searchTerm: string, cat?: MedicineCategory) => void;
  onOpenCamera: () => void;
  isLoading: boolean;
  t: TranslationStrings;
}

const CATEGORY_KEYS: MedicineCategory[] = [
  'all',
  'allopathic',
  'generic',
  'ayurvedic',
  'homeopathic',
  'unani',
  'siddha',
  'otc',
];

export function SearchHero({
  query,
  onQueryChange,
  category,
  onCategoryChange,
  onSearch,
  onOpenCamera,
  isLoading,
  t,
}: SearchHeroProps) {
  const [imageError, setImageError] = useState(false);
  const [suggestions, setSuggestions] = useState<CatalogSuggestion[]>([]);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    return () => document.removeEventListener('mousedown', handleOutsideClick);
  }, []);

  useEffect(() => {
    const trimmed = query.trim();
    const controller = new AbortController();

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/medicines/suggest?q=${encodeURIComponent(trimmed)}&category=${encodeURIComponent(
            category
          )}`,
          { signal: controller.signal }
        );
        const contentType = res.headers.get('content-type') || '';
        if (!res.ok || !contentType.includes('application/json')) {
          setSuggestions(suggestOfflineCatalog(trimmed, category, 8));
          return;
        }
        const data = (await res.json()) as { suggestions?: CatalogSuggestion[] };
        if (Array.isArray(data.suggestions)) {
          setSuggestions(data.suggestions);
        }
      } catch (err: unknown) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setSuggestions(suggestOfflineCatalog(trimmed, category, 8));
      }
    }, 150);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [query, category]);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = query.trim();
    if (!trimmed) return;
    setDropdownOpen(false);
    onSearch(trimmed, category);
  }

  function handleSelectSuggestion(item: CatalogSuggestion) {
    const searchLabel =
      item.strength &&
      item.strength !== 'Standard' &&
      item.strength.length <= 15 &&
      !item.brandName.toLowerCase().includes(item.strength.toLowerCase())
        ? `${item.brandName} ${item.strength}`
        : item.brandName;
    onQueryChange(searchLabel);
    setDropdownOpen(false);
    onSearch(searchLabel, category);
  }

  return (
    <section
      id="top"
      className="bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 transition-colors duration-150"
    >
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10 lg:py-14">
        <div className="grid lg:grid-cols-12 gap-8 lg:gap-10 items-stretch">
          {/* Left Column: Focused Search Anchor */}
          <div className="lg:col-span-7 min-w-0 flex flex-col justify-center">
            <motion.h1
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, ease: [0.16, 1, 0.3, 1] }}
              className="font-display font-medium tracking-[-0.02em] text-slate-900 dark:text-slate-50 leading-[1.2] max-w-lg mb-5"
              style={{
                fontSize: 'clamp(1.6rem, 2.5vw, 2.25rem)',
                textWrap: 'balance',
              }}
            >
              {t.heroTitle}
            </motion.h1>

            {/* Medicine Type Filter Tabs — Inner-only single-row horizontal scroll with sliding indicator */}
            <motion.div
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.06, ease: [0.16, 1, 0.3, 1] }}
              className="w-full max-w-full min-w-0 mb-5"
            >
              <div
                role="tablist"
                aria-label="Medicine category"
                className="flex flex-nowrap items-center gap-1.5 p-1.5 bg-slate-100 dark:bg-slate-800/90 rounded-2xl w-full sm:w-fit max-w-full overflow-x-auto no-scrollbar scroll-smooth touch-pan-x"
              >
                {CATEGORY_KEYS.map((key) => {
                  const active = category === key;
                  return (
                    <button
                      key={key}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => onCategoryChange(key)}
                      className={`relative px-3.5 py-1.5 min-h-[36px] text-xs font-medium rounded-xl transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                        active
                          ? 'text-slate-900 dark:text-slate-50'
                          : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {active && (
                        <motion.span
                          layoutId="categoryActivePill"
                          transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                          className="absolute inset-0 bg-white dark:bg-slate-950 rounded-xl shadow-sm"
                          aria-hidden="true"
                        />
                      )}
                      <span className="relative z-10">{t.categories[key]}</span>
                    </button>
                  );
                })}
              </div>
            </motion.div>

            {/* Primary Rounded Search Form with 285+ Catalogue Autocomplete */}
            <motion.form
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.35, delay: 0.12, ease: [0.16, 1, 0.3, 1] }}
              onSubmit={handleSubmit}
              className="flex flex-col sm:flex-row gap-3"
            >
              <div className="relative flex-1" ref={wrapperRef}>
                <Search
                  className="w-5 h-5 text-slate-400 dark:text-slate-500 absolute left-5 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={query}
                  onFocus={() => setDropdownOpen(true)}
                  onChange={(e) => {
                    onQueryChange(e.target.value);
                    setDropdownOpen(true);
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setDropdownOpen(false);
                    }
                  }}
                  placeholder={t.searchPlaceholder}
                  aria-label={t.searchPlaceholder}
                  aria-autocomplete="list"
                  className="w-full min-h-[52px] pl-12 pr-13 py-3 text-base text-slate-900 dark:text-slate-100 bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-full focus:outline-none focus:ring-2 focus:ring-teal-600 focus:border-teal-600 dark:focus:ring-teal-500 dark:focus:border-teal-500 placeholder:text-slate-400 dark:placeholder:text-slate-500 transition-shadow"
                />
                <motion.button
                  type="button"
                  whileHover={{ scale: 1.08 }}
                  whileTap={{ scale: 0.94 }}
                  onClick={onOpenCamera}
                  aria-label={t.scanButtonLabel}
                  title={t.scanButtonLabel}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-2 text-slate-500 dark:text-slate-400 hover:text-teal-700 dark:hover:text-teal-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
                >
                  <Camera className="w-4 h-4" aria-hidden="true" />
                </motion.button>

                <AnimatePresence>
                  {dropdownOpen && suggestions.length > 0 && (
                    <motion.div
                      initial={{ opacity: 0, y: 6, scale: 0.98 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: 4, scale: 0.98 }}
                      transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                      role="listbox"
                      aria-label="Catalogue suggestions"
                      className="absolute left-0 right-0 mt-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-lg py-1.5 z-30 max-h-72 overflow-y-auto"
                    >
                      {suggestions.map((item, idx) => (
                        <motion.button
                          key={item.productId}
                          type="button"
                          role="option"
                          initial={{ opacity: 0, x: -6 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ duration: 0.14, delay: idx * 0.025 }}
                          whileHover={{ x: 3 }}
                          whileTap={{ scale: 0.99 }}
                          onClick={() => handleSelectSuggestion(item)}
                          className="w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 hover:bg-teal-50/70 dark:hover:bg-slate-800/80 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                              {item.brandName}
                              {item.strength && item.strength !== 'Standard'
                                ? ` · ${item.strength}`
                                : ''}
                            </div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {item.genericMedicineName} · {item.medicineSystem} · {item.packSize}
                            </div>
                          </div>
                          <span className="font-mono text-xs font-semibold text-teal-700 dark:text-teal-400 shrink-0">
                            ₹{item.mrpInr.toFixed(2)}
                          </span>
                        </motion.button>
                      ))}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              <motion.button
                type="submit"
                disabled={isLoading || query.trim().length < 2}
                whileHover={{ scale: 1.02 }}
                whileTap={{ scale: 0.97 }}
                transition={{ duration: 0.14 }}
                className="min-h-[52px] px-7 py-3 bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 dark:disabled:text-slate-500 disabled:cursor-not-allowed text-white font-medium text-sm rounded-full transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-teal-600 dark:focus-visible:ring-offset-slate-900"
              >
                {isLoading ? t.searchingButton : t.searchButton}
              </motion.button>
            </motion.form>
          </div>

          {/* Right Column: Unified Green-Bordered Hero Illustration with Caption Inside Picture */}
          <motion.div
            initial={{ opacity: 0, scale: 0.96, y: 12 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            transition={{ duration: 0.42, delay: 0.1, ease: [0.16, 1, 0.3, 1] }}
            className="lg:col-span-5 flex"
          >
            <motion.div
              whileHover={{ y: -3 }}
              transition={{ type: 'spring', stiffness: 320, damping: 24 }}
              className="relative w-full min-h-[290px] lg:min-h-[340px] rounded-3xl overflow-hidden border-2 border-emerald-500 dark:border-emerald-400 bg-white flex items-center justify-center p-4 sm:p-6 pb-20 shadow-sm"
            >
              {/* Soft ambient glow behind illustration */}
              <motion.div
                aria-hidden="true"
                animate={{ scale: [1, 1.06, 1], opacity: [0.35, 0.55, 0.35] }}
                transition={{ duration: 5.5, repeat: Infinity, ease: 'easeInOut' }}
                className="absolute w-56 h-56 rounded-full bg-emerald-100/70 blur-2xl pointer-events-none"
              />

              {!imageError ? (
                <motion.img
                  src="./assets/aistudio/image_a6aa46f4.png"
                  alt="Medicine capsules blister strip, amber syrup bottle, vial, and pill container illustration"
                  referrerPolicy="no-referrer"
                  onError={() => setImageError(true)}
                  animate={{ y: [0, -7, 0] }}
                  transition={{
                    duration: 4.5,
                    repeat: Infinity,
                    ease: 'easeInOut',
                  }}
                  whileHover={{ scale: 1.03 }}
                  className="relative z-10 w-full max-h-[225px] lg:max-h-[250px] object-contain select-none"
                />
              ) : (
                <div className="relative z-10 w-full h-full min-h-[200px] flex flex-col items-center justify-center p-6 text-slate-600">
                  <Pill className="w-12 h-12 text-emerald-600 mb-2" aria-hidden="true" />
                </div>
              )}

              {/* Integrated Caption Overlay Inside the Picture */}
              <motion.div
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.35, delay: 0.22, ease: [0.16, 1, 0.3, 1] }}
                className="absolute inset-x-0 bottom-0 z-20 pt-10 pb-4 px-5 bg-gradient-to-t from-slate-950/85 via-slate-950/55 to-transparent pointer-events-none"
              >
                <p className="text-xs sm:text-sm font-medium text-white leading-snug text-center drop-shadow-xs">
                  {t.heroImageCaption}
                </p>
              </motion.div>
            </motion.div>
          </motion.div>
        </div>

        {/* Full-width 3-Column Trust & Verification Strip */}
        <div className="grid sm:grid-cols-3 gap-6 mt-10 pt-8 border-t border-slate-200 dark:border-slate-800">
          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.16, ease: [0.16, 1, 0.3, 1] }}
            whileHover={{ y: -3 }}
            className="flex items-start gap-3 rounded-2xl p-2 -m-2 transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
          >
            <ShieldCheck
              className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.trust1Title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                {t.trust1Desc}
              </p>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.22, ease: [0.16, 1, 0.3, 1] }}
            whileHover={{ y: -3 }}
            className="flex items-start gap-3 rounded-2xl p-2 -m-2 transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
          >
            <Scale
              className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.trust2Title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                {t.trust2Desc}
              </p>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: 0.28, ease: [0.16, 1, 0.3, 1] }}
            whileHover={{ y: -3 }}
            className="flex items-start gap-3 rounded-2xl p-2 -m-2 transition-colors hover:bg-slate-50/80 dark:hover:bg-slate-800/40"
          >
            <IndianRupee
              className="w-5 h-5 text-teal-700 dark:text-teal-400 shrink-0 mt-0.5"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {t.trust3Title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 leading-relaxed">
                {t.trust3Desc}
              </p>
            </div>
          </motion.div>
        </div>
      </div>
    </section>
  );
}
