import { useEffect, useRef, useState } from 'react';
import {
  Globe,
  ChevronDown,
  Check,
  Sun,
  Moon,
  Camera,
  LogOut,
  X,
  ShieldCheck,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { LanguageCode } from '../types/medicine';
import type { ThemeMode } from '../App';
import { INDIAN_LANGUAGES, type TranslationStrings } from '../i18n/translations';

interface TopBarProps {
  language: LanguageCode;
  onLanguageChange: (code: LanguageCode) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onOpenCamera: () => void;
  userName?: string | null;
  userEmail?: string | null;
  loginCount?: number | null;
  onSignOut?: () => void;
  t: TranslationStrings;
}

function SavoraMark() {
  return (
    <svg viewBox="0 0 64 64" fill="none" className="w-8 h-8 shrink-0" aria-hidden="true">
      <rect
        x="2"
        y="2"
        width="60"
        height="60"
        rx="18"
        className="fill-white stroke-slate-200 dark:stroke-slate-700"
        strokeWidth="2"
      />
      <path
        d="M27 16C27 14.8954 27.8954 14 29 14H35C36.1046 14 37 14.8954 37 16V25H46C47.1046 25 48 25.8954 48 27V33C48 34.1046 47.1046 35 46 35H37V44C37 45.1046 36.1046 46 35 46H29C27.8954 46 27 45.1046 27 44V35H18C16.8954 35 16 34.1046 16 33V27C16 25.8954 16.8954 25 18 25H27V16Z"
        fill="#0D9488"
        stroke="#0F172A"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M41.5 32.5L45.5 36.5"
        stroke="#0F172A"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <path
        d="M44.2 36.2L49.5 36.5L54.2 41.2C54.9 41.9 54.9 43 54.2 43.7L50.7 47.2C50 47.9 48.9 47.9 48.2 47.2L43.5 42.5L44.2 36.2Z"
        fill="#14B8A6"
        stroke="#0F172A"
        strokeWidth="1.8"
        strokeLinejoin="round"
      />
      <circle cx="46.8" cy="39.2" r="1.1" fill="#FFFFFF" />
    </svg>
  );
}

export function TopBar({
  language,
  onLanguageChange,
  theme,
  onToggleTheme,
  onOpenCamera,
  userName,
  userEmail,
  loginCount,
  onSignOut,
  t,
}: TopBarProps) {
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const langMenuRef = useRef<HTMLDivElement>(null);

  const currentLang =
    INDIAN_LANGUAGES.find((item) => item.code === language) ?? INDIAN_LANGUAGES[0];

  const userInitial = (userName?.trim().charAt(0) || 'S').toUpperCase();

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      const target = event.target as Node;
      if (langMenuRef.current && !langMenuRef.current.contains(target)) {
        setLangMenuOpen(false);
      }
    }
    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        setLangMenuOpen(false);
        setDrawerOpen(false);
      }
    }
    document.addEventListener('mousedown', handleOutsideClick);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handleOutsideClick);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, []);

  useEffect(() => {
    if (drawerOpen) {
      document.body.style.overflow = 'hidden';
      return () => {
        document.body.style.overflow = '';
      };
    }
  }, [drawerOpen]);

  return (
    <>
      <header className="sticky top-0 z-40 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 transition-colors duration-150">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-3 sm:gap-6">
          {/* Zone 1: Brand Logo & Wordmark */}
          <motion.a
            href="#top"
            whileHover={{ scale: 1.03 }}
            whileTap={{ scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 400, damping: 25 }}
            className="inline-flex items-center gap-2.5 font-display text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-50 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 rounded-xl px-1"
          >
            <SavoraMark />
            <span>Savora</span>
          </motion.a>

          {/* Zone 2: Indian Language Selector + Polished Rounded Hamburger Trigger */}
          <div className="flex items-center gap-2.5 shrink-0">
            <div className="relative shrink-0" ref={langMenuRef}>
              <motion.button
                type="button"
                whileHover={{ y: -1 }}
                whileTap={{ scale: 0.97 }}
                onClick={() => {
                  setLangMenuOpen((prev) => !prev);
                  setDrawerOpen(false);
                }}
                aria-expanded={langMenuOpen}
                aria-haspopup="listbox"
                aria-label={t.languageButtonLabel}
                className="inline-flex items-center gap-1.5 sm:gap-2 px-3.5 sm:px-4 py-2 min-h-[40px] text-sm font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-full transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 cursor-pointer"
              >
                <Globe
                  className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                  aria-hidden="true"
                />
                <span>{currentLang.nativeName}</span>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 dark:text-slate-400 transition-transform duration-150 shrink-0 ${
                    langMenuOpen ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </motion.button>

              <AnimatePresence>
                {langMenuOpen && (
                  <motion.div
                    initial={{ opacity: 0, y: 6, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, y: 4, scale: 0.98 }}
                    transition={{ duration: 0.16, ease: [0.16, 1, 0.3, 1] }}
                    role="listbox"
                    aria-label={t.languageButtonLabel}
                    className="absolute right-0 mt-2 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-2xl shadow-lg py-1.5 z-50 max-h-[75vh] overflow-y-auto"
                  >
                    {INDIAN_LANGUAGES.map((lang) => {
                      const isSelected = lang.code === language;
                      return (
                        <button
                          key={lang.code}
                          type="button"
                          role="option"
                          aria-selected={isSelected}
                          onClick={() => {
                            onLanguageChange(lang.code);
                            setLangMenuOpen(false);
                          }}
                          className={`w-full px-4 py-2.5 text-left flex items-center justify-between gap-3 text-sm transition-colors cursor-pointer ${
                            isSelected
                              ? 'bg-teal-50 dark:bg-teal-950/60 text-teal-900 dark:text-teal-200 font-medium'
                              : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800/80'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium truncate">{lang.nativeName}</div>
                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                              {lang.englishName} · {lang.regionLabel}
                            </div>
                          </div>
                          {isSelected && (
                            <Check
                              className="w-4 h-4 text-teal-700 dark:text-teal-400 shrink-0"
                              aria-hidden="true"
                            />
                          )}
                        </button>
                      );
                    })}
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            {/* Polished Rounded Hamburger Trigger with Smooth Rolling Animation */}
            <motion.button
              type="button"
              whileHover={{ scale: 1.06 }}
              whileTap={{ scale: 0.92 }}
              onClick={() => {
                setDrawerOpen((prev) => !prev);
                setLangMenuOpen(false);
              }}
              aria-expanded={drawerOpen}
              aria-label={t.menuButtonLabel}
              title={t.menuButtonLabel}
              className="inline-flex items-center justify-center w-10 h-10 bg-slate-100 dark:bg-slate-800 hover:bg-teal-50 dark:hover:bg-teal-950/60 border border-slate-200 dark:border-slate-700 hover:border-teal-300 dark:hover:border-teal-700 rounded-2xl shadow-xs transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 group"
            >
              <motion.span
                animate={{ rotate: drawerOpen ? 180 : 0 }}
                transition={{ duration: 0.42, ease: [0.22, 1, 0.36, 1] }}
                className="relative flex flex-col items-center justify-center w-[18px] h-[14px]"
                aria-hidden="true"
              >
                <motion.span
                  animate={{
                    y: drawerOpen ? 6 : 0,
                    rotate: drawerOpen ? 45 : 0,
                  }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute top-0 w-[18px] h-[2px] rounded-full bg-slate-700 dark:bg-slate-200 group-hover:bg-teal-700 dark:group-hover:bg-teal-400 transition-colors"
                />
                <motion.span
                  animate={{
                    opacity: drawerOpen ? 0 : 1,
                    scaleX: drawerOpen ? 0 : 1,
                  }}
                  transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                  className="w-[14px] h-[2px] rounded-full bg-teal-600 dark:bg-teal-400 transition-all group-hover:w-[18px]"
                />
                <motion.span
                  animate={{
                    y: drawerOpen ? -6 : 0,
                    rotate: drawerOpen ? -45 : 0,
                  }}
                  transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
                  className="absolute bottom-0 w-[18px] h-[2px] rounded-full bg-slate-700 dark:bg-slate-200 group-hover:bg-teal-700 dark:group-hover:bg-teal-400 transition-colors"
                />
              </motion.span>
            </motion.button>
          </div>
        </div>
      </header>

      {/* Left-Side Slide-Over Hamburger Drawer */}
      <AnimatePresence>
        {drawerOpen && (
          <div className="fixed inset-0 z-50 flex">
            {/* Backdrop */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              onClick={() => setDrawerOpen(false)}
              className="fixed inset-0 bg-slate-950/50"
              aria-hidden="true"
            />

            {/* Drawer Panel rolling smoothly in from Left */}
            <motion.aside
              role="dialog"
              aria-modal="true"
              aria-label={t.menuButtonLabel}
              initial={{ x: '-100%', opacity: 0.7 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: '-100%', opacity: 0.7 }}
              transition={{ duration: 0.38, ease: [0.22, 1, 0.36, 1] }}
              className="relative z-10 w-80 max-w-[84vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 rounded-r-3xl shadow-2xl flex flex-col overflow-hidden"
            >
              {/* Drawer Header */}
              <div className="px-5 py-4 border-b border-slate-100 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2.5 font-display text-lg font-semibold tracking-tight text-slate-900 dark:text-slate-50">
                  <SavoraMark />
                  <span>Savora</span>
                </div>
                <motion.button
                  type="button"
                  whileHover={{ rotate: 90, scale: 1.05 }}
                  whileTap={{ scale: 0.92 }}
                  transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
                  onClick={() => setDrawerOpen(false)}
                  aria-label="Close menu"
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-600 dark:text-slate-300 transition-colors cursor-pointer"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </motion.button>
              </div>

              {/* Drawer Content */}
              <div className="flex-1 overflow-y-auto overscroll-contain scroll-smooth px-4 py-5 space-y-3">
                {userName && (
                  <motion.div
                    initial={{ opacity: 0, x: -18 }}
                    animate={{ opacity: 1, x: 0 }}
                    transition={{ duration: 0.28, delay: 0.08, ease: [0.22, 1, 0.36, 1] }}
                    className="p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200/80 dark:border-slate-700/80 flex items-center gap-3 mb-2"
                  >
                    <div className="w-10 h-10 rounded-full bg-teal-700 dark:bg-teal-600 text-white font-semibold text-sm flex items-center justify-center shrink-0">
                      {userInitial}
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
                        {userName}
                      </div>
                      {userEmail && userEmail !== userName && (
                        <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                          {userEmail}
                        </div>
                      )}
                      <div className="inline-flex items-center gap-1.5 text-[11px] text-teal-700 dark:text-teal-400 font-medium mt-0.5">
                        <ShieldCheck className="w-3 h-3 shrink-0" aria-hidden="true" />
                        <span>{t.verifiedMrpAccess}</span>
                        {typeof loginCount === 'number' && loginCount > 0 && (
                          <span className="text-slate-500 dark:text-slate-400">
                            · {t.loginCountLabel}: {loginCount}
                          </span>
                        )}
                      </div>
                    </div>
                  </motion.div>
                )}

                {/* Scan Photo Action */}
                <motion.button
                  type="button"
                  initial={{ opacity: 0, x: -18 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.28, delay: 0.13, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ x: 3 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => {
                    setDrawerOpen(false);
                    onOpenCamera();
                  }}
                  className="w-full p-3.5 rounded-2xl bg-teal-50/70 dark:bg-teal-950/40 hover:bg-teal-100/80 dark:hover:bg-teal-900/50 border border-teal-200/80 dark:border-teal-800/80 flex items-center gap-3.5 text-left transition-colors cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-xl bg-teal-700 dark:bg-teal-600 text-white flex items-center justify-center shrink-0">
                    <Camera className="w-5 h-5" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {t.scanButtonLabel}
                    </div>
                    <div className="text-xs text-slate-600 dark:text-slate-400 truncate">
                      {t.cameraModalTitle}
                    </div>
                  </div>
                </motion.button>

                {/* Theme Mode Switcher */}
                <motion.button
                  type="button"
                  initial={{ opacity: 0, x: -18 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ duration: 0.28, delay: 0.18, ease: [0.22, 1, 0.36, 1] }}
                  whileHover={{ x: 3 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={onToggleTheme}
                  className="w-full p-3.5 rounded-2xl bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700/80 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3.5 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 flex items-center justify-center shrink-0">
                      {theme === 'dark' ? (
                        <Sun className="w-5 h-5 text-amber-400" aria-hidden="true" />
                      ) : (
                        <Moon className="w-5 h-5 text-slate-700" aria-hidden="true" />
                      )}
                    </div>
                    <div className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                      {theme === 'dark' ? t.lightModeLabel : t.darkModeLabel}
                    </div>
                  </div>

                  {/* Pill indicator */}
                  <div
                    className={`w-11 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                      theme === 'dark' ? 'bg-teal-600 justify-end' : 'bg-slate-300 justify-start'
                    }`}
                    aria-hidden="true"
                  >
                    <motion.span
                      layout
                      transition={{ type: 'spring', stiffness: 500, damping: 32 }}
                      className="w-5 h-5 rounded-full bg-white shadow-xs"
                    />
                  </div>
                </motion.button>
              </div>

              {/* Drawer Footer with Sign Out */}
              <div className="p-4 border-t border-slate-100 dark:border-slate-800 space-y-3">
                {onSignOut && (
                  <motion.button
                    type="button"
                    whileHover={{ scale: 1.01 }}
                    whileTap={{ scale: 0.98 }}
                    onClick={() => {
                      setDrawerOpen(false);
                      onSignOut();
                    }}
                    className="w-full px-4 py-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 hover:bg-rose-100 dark:hover:bg-rose-950/70 border border-rose-200/80 dark:border-rose-900/80 text-rose-700 dark:text-rose-300 text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                  >
                    <LogOut className="w-4 h-4 shrink-0" aria-hidden="true" />
                    <span>{t.signOutButton}</span>
                  </motion.button>
                )}
                <p className="text-[11px] text-center text-slate-400 dark:text-slate-500">
                  {t.drawerFooterTagline}
                </p>
              </div>
            </motion.aside>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
