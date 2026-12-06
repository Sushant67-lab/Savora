import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  addDoc,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Timestamp,
} from 'firebase/firestore';
import { Camera, Clock, Loader2, X } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { auth, db, handleFirestoreError, OperationType } from './firebase';
import type {
  LanguageCode,
  MedicineCategory,
  MedicineComparisonResult,
} from './types/medicine';
import { TRANSLATIONS } from './i18n/translations';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthGate } from './components/AuthGate';
import { TopBar } from './components/TopBar';
import { SearchHero } from './components/SearchHero';
import { ComparisonResults } from './components/ComparisonResults';
import { CameraScannerModal } from './components/CameraScannerModal';
import { searchOfflineCatalog } from './utils/offlineCatalog';

export type ThemeMode = 'light' | 'dark';

interface RecentSearchItem {
  id: string;
  query: string;
  medicineName: string;
  officialMrp: number;
  createdAtMs: number;
}

const STORAGE_LANG_KEY = 'medrate_language';
const STORAGE_THEME_KEY = 'medrate_theme';
const STORAGE_MEDIA_PERM_TIME_KEY = 'savora_media_perm_prompted_at';
const PERMISSION_COOLDOWN_MS = 24 * 60 * 60 * 1000; // 24-hour window

function getInitialLanguage(): LanguageCode {
  try {
    const saved = window.localStorage.getItem(STORAGE_LANG_KEY) as LanguageCode | null;
    if (saved && saved in TRANSLATIONS) {
      return saved;
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 'en';
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = window.localStorage.getItem(STORAGE_THEME_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
    if (window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches) {
      return 'dark';
    }
  } catch {
    // Ignore storage access restrictions
  }
  return 'light';
}

function SavoraApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profileReady, setProfileReady] = useState(false);
  const [recentSearches, setRecentSearches] = useState<RecentSearchItem[]>([]);

  const [language, setLanguage] = useState<LanguageCode>(getInitialLanguage);
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme);
  const [queryText, setQueryText] = useState('');
  const [category, setCategory] = useState<MedicineCategory>('all');
  const [result, setResult] = useState<MedicineComparisonResult | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastSearchedQuery, setLastSearchedQuery] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);
  const [showPermissionPrompt, setShowPermissionPrompt] = useState(false);

  const activeRequestId = useRef(0);
  const t = TRANSLATIONS[language];

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_LANG_KEY, language);
    } catch {
      // Ignore storage access restrictions
    }
    document.documentElement.lang = language;
  }, [language]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      window.localStorage.setItem(STORAGE_THEME_KEY, theme);
    } catch {
      // Ignore storage access restrictions
    }
  }, [theme]);

  // Listen to Firebase authentication state
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfileReady(false);
        setRecentSearches([]);
        setResult(null);
        setLastSearchedQuery('');
        setQueryText('');
        setError(null);
      }
    });
    return () => unsubscribe();
  }, []);

  // Sync verified user profile & load private recent searches
  useEffect(() => {
    if (!user || !user.emailVerified || !user.email || user.email.length < 3) {
      setProfileReady(false);
      setRecentSearches([]);
      return;
    }

    let cancelled = false;
    const currentUser = user;
    const verifiedEmail: string = user.email;

    async function syncUserProfileAndHistory() {
      const userPath = `users/${currentUser.uid}`;
      const userDocRef = doc(db, 'users', currentUser.uid);

      const safeDisplayName = (
        currentUser.displayName?.trim() ||
        verifiedEmail.split('@')[0] ||
        'Savora User'
      ).slice(0, 100);

      try {
        const snapshot = await getDoc(userDocRef);
        if (!snapshot.exists()) {
          await setDoc(userDocRef, {
            uid: currentUser.uid,
            displayName: safeDisplayName,
            email: verifiedEmail.slice(0, 254),
            preferredLanguage: language,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          });
        } else {
          const data = snapshot.data() as { preferredLanguage?: LanguageCode };
          if (data.preferredLanguage && data.preferredLanguage in TRANSLATIONS && !cancelled) {
            setLanguage(data.preferredLanguage);
          }
          await updateDoc(userDocRef, {
            displayName: safeDisplayName,
            updatedAt: serverTimestamp(),
          });
        }
        if (!cancelled) {
          setProfileReady(true);
        }
      } catch (err: unknown) {
        handleFirestoreError(err, OperationType.WRITE, userPath);
      }

      const historyPath = `users/${currentUser.uid}/recentSearches`;
      try {
        const historyQuery = query(
          collection(db, 'users', currentUser.uid, 'recentSearches'),
          where('userId', '==', currentUser.uid),
          limit(15)
        );
        const querySnap = await getDocs(historyQuery);
        if (!cancelled) {
          const items: RecentSearchItem[] = querySnap.docs
            .map((docSnap) => {
              const raw = docSnap.data() as {
                query?: string;
                medicineName?: string;
                officialMrp?: number;
                createdAt?: Timestamp;
              };
              return {
                id: docSnap.id,
                query: raw.query ?? '',
                medicineName: raw.medicineName ?? '',
                officialMrp: typeof raw.officialMrp === 'number' ? raw.officialMrp : 0,
                createdAtMs: raw.createdAt?.toMillis?.() ?? 0,
              };
            })
            .filter((item) => item.medicineName.length >= 2)
            .sort((a, b) => b.createdAtMs - a.createdAtMs)
            .slice(0, 5);
          setRecentSearches(items);
        }
      } catch (err: unknown) {
        handleFirestoreError(err, OperationType.LIST, historyPath);
      }
    }

    void syncUserProfileAndHistory();
    return () => {
      cancelled = true;
    };
  }, [user]);

  // Check camera & media permission on first authenticated open within 24h window
  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    async function checkFirstOpenPermissions() {
      let lastPrompted = 0;
      try {
        const raw = window.localStorage.getItem(STORAGE_MEDIA_PERM_TIME_KEY);
        if (raw) lastPrompted = Number.parseInt(raw, 10) || 0;
      } catch {
        // Ignore storage restrictions
      }

      if (Date.now() - lastPrompted < PERMISSION_COOLDOWN_MS) {
        return;
      }

      try {
        if (navigator.permissions && navigator.permissions.query) {
          const status = await navigator.permissions.query({
            name: 'camera' as PermissionName,
          });
          if (status.state === 'granted') {
            try {
              window.localStorage.setItem(STORAGE_MEDIA_PERM_TIME_KEY, String(Date.now()));
            } catch {
              // Ignore storage restrictions
            }
            return;
          }
        }
      } catch {
        // Ignore Permissions API fallback differences
      }

      if (!cancelled) {
        setShowPermissionPrompt(true);
      }
    }

    void checkFirstOpenPermissions();
    return () => {
      cancelled = true;
    };
  }, [user]);

  const saveRecentSearch = useCallback(
    async (searchTerm: string, searchResult: MedicineComparisonResult) => {
      if (!user || !user.emailVerified || !profileReady) return;
      const cleanedQuery = searchTerm.trim().slice(0, 120);
      const medName = searchResult.medicineName.trim().slice(0, 200);
      const mrp = searchResult.officialMrp;
      if (cleanedQuery.length < 2 || medName.length < 2 || typeof mrp !== 'number' || mrp < 0 || mrp > 1000000) {
        return;
      }

      const historyPath = `users/${user.uid}/recentSearches`;
      try {
        const docRef = await addDoc(collection(db, 'users', user.uid, 'recentSearches'), {
          userId: user.uid,
          query: cleanedQuery,
          medicineName: medName,
          officialMrp: mrp,
          createdAt: serverTimestamp(),
        });
        setRecentSearches((prev) => {
          const filtered = prev.filter(
            (item) => item.medicineName.toLowerCase() !== medName.toLowerCase()
          );
          return [
            {
              id: docRef.id,
              query: cleanedQuery,
              medicineName: medName,
              officialMrp: mrp,
              createdAtMs: Date.now(),
            },
            ...filtered,
          ].slice(0, 5);
        });
      } catch (err: unknown) {
        handleFirestoreError(err, OperationType.CREATE, historyPath);
      }
    },
    [user, profileReady]
  );

  const executeSearch = useCallback(
    async (
      searchTerm: string,
      selectedCategory: MedicineCategory,
      selectedLang: LanguageCode,
      forceRefresh = false
    ) => {
      const cleaned = searchTerm.trim();
      if (cleaned.length < 2) return;

      const requestId = ++activeRequestId.current;
      setLastSearchedQuery(cleaned);
      setIsLoading(true);
      setError(null);

      let serverReturnedJson = false;
      try {
        const response = await fetch('/api/medicines/search', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: cleaned,
            category: selectedCategory,
            language: selectedLang,
            forceRefresh,
          }),
        });

        const contentType = response.headers.get('content-type') || '';
        if (!contentType.includes('application/json')) {
          const fallback = searchOfflineCatalog(cleaned, selectedCategory);
          if (requestId !== activeRequestId.current) return;
          if (!fallback) {
            throw new Error(
              `No match found in the 285-medicine catalogue for "${cleaned}". Please check the spelling.`
            );
          }
          setResult(fallback);
          if (!forceRefresh) {
            void saveRecentSearch(cleaned, fallback);
          }
          return;
        }

        serverReturnedJson = true;
        const data = (await response.json()) as MedicineComparisonResult & {
          error?: string;
        };

        if (requestId !== activeRequestId.current) return;

        if (!response.ok) {
          throw new Error(data.error || 'Failed to fetch verified pharmacy pricing.');
        }

        setResult(data);
        if (!forceRefresh) {
          void saveRecentSearch(cleaned, data);
        }
      } catch (err: unknown) {
        if (requestId !== activeRequestId.current) return;
        if (!serverReturnedJson) {
          const fallback = searchOfflineCatalog(cleaned, selectedCategory);
          if (fallback) {
            setResult(fallback);
            if (!forceRefresh) {
              void saveRecentSearch(cleaned, fallback);
            }
            return;
          }
        }
        const message =
          err instanceof Error
            ? err.message
            : 'Unable to fetch verified medicine pricing.';
        setError(message);
      } finally {
        if (requestId === activeRequestId.current) {
          setIsLoading(false);
        }
      }
    },
    [saveRecentSearch]
  );

  function handleSearch(searchTerm: string, cat: MedicineCategory = category) {
    executeSearch(searchTerm, cat, language, false);
    const compareSection = document.getElementById('compare');
    if (compareSection) {
      compareSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleLanguageChange(newLang: LanguageCode) {
    setLanguage(newLang);
    if (user && user.emailVerified && profileReady) {
      const userPath = `users/${user.uid}`;
      void updateDoc(doc(db, 'users', user.uid), {
        preferredLanguage: newLang,
        updatedAt: serverTimestamp(),
      }).catch((err: unknown) => {
        handleFirestoreError(err, OperationType.UPDATE, userPath);
      });
    }
    if (lastSearchedQuery) {
      executeSearch(lastSearchedQuery, category, newLang, false);
    }
  }

  function handleToggleTheme() {
    setTheme((prev) => (prev === 'light' ? 'dark' : 'light'));
  }

  function recordPermissionHandled() {
    try {
      window.localStorage.setItem(STORAGE_MEDIA_PERM_TIME_KEY, String(Date.now()));
    } catch {
      // Ignore storage restrictions
    }
  }

  function handleDismissPermissionPrompt() {
    recordPermissionHandled();
    setShowPermissionPrompt(false);
  }

  async function handleAllowPermissions() {
    recordPermissionHandled();
    setShowPermissionPrompt(false);

    if (navigator.mediaDevices && navigator.mediaDevices.getUserMedia) {
      try {
        const stream = await Promise.race([
          navigator.mediaDevices.getUserMedia({ video: true, audio: false }),
          new Promise<never>((_, reject) =>
            window.setTimeout(() => reject(new Error('timeout')), 3500)
          ),
        ]);
        stream.getTracks().forEach((track) => track.stop());
      } catch {
        // Permission denied or timed out; user can still pick saved media inside scanner
      }
    }
  }

  async function handleSignOut() {
    await signOut(auth);
  }

  if (!authReady) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300">
        <Loader2 className="w-7 h-7 animate-spin text-teal-700 dark:text-teal-400" />
      </div>
    );
  }

  if (!user) {
    return (
      <AuthGate
        language={language}
        onLanguageChange={handleLanguageChange}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        t={t}
      />
    );
  }

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 transition-colors duration-150">
        <TopBar
          language={language}
          onLanguageChange={handleLanguageChange}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenCamera={() => setCameraOpen(true)}
          userName={user.displayName || user.email}
          onSignOut={() => void handleSignOut()}
          t={t}
        />

        <AnimatePresence>
          {showPermissionPrompt && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              transition={{ duration: 0.18 }}
              className="bg-teal-50 dark:bg-teal-950/60 border-b border-teal-200 dark:border-teal-900 overflow-hidden"
            >
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start sm:items-center gap-3 min-w-0">
                  <div className="p-2 bg-white dark:bg-slate-900 border border-teal-200 dark:border-teal-800 rounded-lg shrink-0">
                    <Camera className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {t.permissionBannerTitle}
                    </p>
                    <p className="text-xs text-slate-600 dark:text-slate-300 leading-snug">
                      {t.permissionBannerDesc}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleAllowPermissions()}
                    className="px-4 py-2 min-h-[36px] bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t.permissionAllowButton}
                  </button>
                  <button
                    type="button"
                    onClick={handleDismissPermissionPrompt}
                    className="px-3 py-2 min-h-[36px] text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white text-xs font-medium rounded-lg transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t.permissionLaterButton}
                  </button>
                  <button
                    type="button"
                    onClick={handleDismissPermissionPrompt}
                    aria-label="Dismiss"
                    className="p-1.5 text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-white rounded-md cursor-pointer"
                  >
                    <X className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </motion.div>
          )}
        </AnimatePresence>

        <main className="flex-1">
          <SearchHero
            query={queryText}
            onQueryChange={setQueryText}
            category={category}
            onCategoryChange={setCategory}
            onSearch={handleSearch}
            onOpenCamera={() => setCameraOpen(true)}
            isLoading={isLoading}
            t={t}
          />

          {recentSearches.length > 0 && (
            <motion.section
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25, ease: [0.16, 1, 0.3, 1] }}
              className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6"
            >
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 dark:text-slate-400 mr-1">
                  <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>{t.recentChecksTitle}:</span>
                </span>
                {recentSearches.map((item, idx) => (
                  <motion.button
                    key={item.id}
                    type="button"
                    initial={{ opacity: 0, scale: 0.94 }}
                    animate={{ opacity: 1, scale: 1 }}
                    transition={{ duration: 0.2, delay: idx * 0.04 }}
                    whileHover={{ y: -2 }}
                    whileTap={{ scale: 0.97 }}
                    onClick={() => {
                      setQueryText(item.medicineName);
                      handleSearch(item.medicineName, category);
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 hover:border-teal-300 dark:hover:border-teal-700 text-slate-700 dark:text-slate-200 rounded-xl transition-colors cursor-pointer"
                  >
                    <span className="truncate max-w-[180px]">{item.medicineName}</span>
                    <span className="text-teal-700 dark:text-teal-400 font-semibold">
                      ₹{item.officialMrp.toFixed(2)}
                    </span>
                  </motion.button>
                ))}
              </div>
            </motion.section>
          )}

          <ComparisonResults
            result={result}
            isLoading={isLoading}
            error={error}
            lastSearchedQuery={lastSearchedQuery}
            language={language}
            onRefresh={() => {
              if (lastSearchedQuery) {
                executeSearch(lastSearchedQuery, category, language, true);
              }
            }}
            onRetry={() => {
              if (lastSearchedQuery) {
                executeSearch(lastSearchedQuery, category, language, true);
              }
            }}
            t={t}
          />
        </main>

        <CameraScannerModal
          isOpen={cameraOpen}
          onClose={() => setCameraOpen(false)}
          onMedicineIdentified={(medicineName) => {
            setQueryText(medicineName);
            handleSearch(medicineName, category);
          }}
          t={t}
        />

        <footer className="bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 py-8 transition-colors duration-150">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 text-xs text-slate-500 dark:text-slate-400">
            <p className="max-w-2xl leading-relaxed">{t.footerNote}</p>
            <p className="whitespace-nowrap shrink-0">© {new Date().getFullYear()} Savora</p>
          </div>
        </footer>
      </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <SavoraApp />
      </ErrorBoundary>
    </MotionConfig>
  );
}
