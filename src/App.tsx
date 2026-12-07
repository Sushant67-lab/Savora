import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, sendEmailVerification, signOut, type User } from 'firebase/auth';
import type { Timestamp } from 'firebase/firestore';
import { Camera, Clock, Loader2, MailCheck, X } from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import { auth, getDb, handleFirestoreError, OperationType } from './firebase';
import type {
  LanguageCode,
  MedicineCategory,
  MedicineComparisonResult,
} from './types/medicine';
import { TRANSLATIONS } from './i18n/translations';
import { ErrorBoundary } from './components/ErrorBoundary';
import { TopBar } from './components/TopBar';
import { SearchHero } from './components/SearchHero';

const AuthGate = lazy(() =>
  import('./components/AuthGate').then((mod) => ({ default: mod.AuthGate }))
);
const ComparisonResults = lazy(() =>
  import('./components/ComparisonResults').then((mod) => ({
    default: mod.ComparisonResults,
  }))
);
const CameraScannerModal = lazy(() =>
  import('./components/CameraScannerModal').then((mod) => ({
    default: mod.CameraScannerModal,
  }))
);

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
const AUTH_INIT_FALLBACK_MS = 3500;
const API_SEARCH_TIMEOUT_MS = 9000;

function isStaticGitHubPagesHost(): boolean {
  if (typeof window === 'undefined') return false;
  const host = window.location.hostname.toLowerCase();
  return host.endsWith('.github.io');
}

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

function ScreenFallback() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300">
      <Loader2 className="w-7 h-7 animate-spin text-teal-700 dark:text-teal-400" />
    </div>
  );
}

function SavoraApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [userDisplayName, setUserDisplayName] = useState<string | null>(null);
  const [verificationBusy, setVerificationBusy] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [loginCount, setLoginCount] = useState<number | null>(null);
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
  const apiUnavailableRef = useRef(isStaticGitHubPagesHost());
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

  // Listen to Firebase authentication state with a safety fallback so slow mobile storage never hangs on spinner
  useEffect(() => {
    const fallbackTimer = window.setTimeout(() => {
      setAuthReady(true);
    }, AUTH_INIT_FALLBACK_MS);

    const unsubscribe = onAuthStateChanged(
      auth,
      (firebaseUser) => {
        window.clearTimeout(fallbackTimer);
        setUser(firebaseUser);
        setEmailVerified(Boolean(firebaseUser?.emailVerified));
        setUserDisplayName(firebaseUser?.displayName || firebaseUser?.email || null);
        setVerificationSent(false);
        setAuthReady(true);
        if (!firebaseUser) {
          setLoginCount(null);
          setProfileReady(false);
          setRecentSearches([]);
          setResult(null);
          setLastSearchedQuery('');
          setQueryText('');
          setError(null);
          setCameraOpen(false);
          setShowPermissionPrompt(false);
        }
      },
      () => {
        window.clearTimeout(fallbackTimer);
        setAuthReady(true);
      }
    );

    return () => {
      window.clearTimeout(fallbackTimer);
      unsubscribe();
    };
  }, []);

  const refreshEmailVerificationStatus = useCallback(async () => {
    const activeUser = auth.currentUser;
    if (!activeUser) return;
    setVerificationBusy(true);
    try {
      await activeUser.reload();
      const reloadedUser = auth.currentUser;
      const isNowVerified = Boolean(reloadedUser?.emailVerified);
      if (isNowVerified && reloadedUser) {
        await reloadedUser.getIdToken(true);
      }
      setEmailVerified(isNowVerified);
      setUserDisplayName(reloadedUser?.displayName || reloadedUser?.email || null);
    } catch {
      // Ignore transient network errors when polling verification
    } finally {
      setVerificationBusy(false);
    }
  }, []);

  // Re-check email verification quietly when user returns to this tab after clicking email link
  useEffect(() => {
    if (!user || emailVerified) return;

    function handleFocusOrVisible() {
      if (document.visibilityState === 'visible') {
        void refreshEmailVerificationStatus();
      }
    }

    window.addEventListener('focus', handleFocusOrVisible);
    document.addEventListener('visibilitychange', handleFocusOrVisible);
    return () => {
      window.removeEventListener('focus', handleFocusOrVisible);
      document.removeEventListener('visibilitychange', handleFocusOrVisible);
    };
  }, [user, emailVerified, refreshEmailVerificationStatus]);

  // Preload offline 285-medicine catalog quietly when signed in so searches are instant on GitHub Pages / mobile
  useEffect(() => {
    if (!user) return;
    const timer = window.setTimeout(() => {
      void import('./utils/offlineCatalog').catch(() => undefined);
    }, 1200);
    return () => window.clearTimeout(timer);
  }, [user]);

  // Sync verified user profile & load private recent searches lazily without blocking UI
  useEffect(() => {
    if (!user || !emailVerified || !user.email || user.email.length < 3) {
      setProfileReady(false);
      setRecentSearches([]);
      return;
    }

    let cancelled = false;
    const currentUser = user;
    const verifiedEmail: string = user.email;

    async function syncUserProfileAndHistory() {
      const userPath = `users/${currentUser.uid}`;
      const historyPath = `users/${currentUser.uid}/recentSearches`;

      try {
        const [
          db,
          {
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
          },
        ] = await Promise.all([getDb(), import('firebase/firestore')]);

        if (cancelled) return;

        const userDocRef = doc(db, 'users', currentUser.uid);
        const safeDisplayName = (
          auth.currentUser?.displayName?.trim() ||
          currentUser.displayName?.trim() ||
          verifiedEmail.split('@')[0] ||
          'Savora User'
        ).slice(0, 100);
        const currentSignInTime = (
          auth.currentUser?.metadata?.lastSignInTime ||
          currentUser.metadata?.lastSignInTime ||
          new Date().toUTCString()
        ).slice(0, 100);
        const providerId = (
          auth.currentUser?.providerData?.[0]?.providerId ||
          currentUser.providerData?.[0]?.providerId ||
          'password'
        ).slice(0, 50);

        try {
          const snapshot = await getDoc(userDocRef);
          if (!snapshot.exists()) {
            await setDoc(userDocRef, {
              uid: currentUser.uid,
              displayName: safeDisplayName,
              email: verifiedEmail.slice(0, 254),
              preferredLanguage: language,
              loginCount: 1,
              reloginCount: 0,
              lastSignInTime: currentSignInTime,
              lastLoginAt: serverTimestamp(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            await addDoc(collection(db, 'users', currentUser.uid, 'loginHistory'), {
              userId: currentUser.uid,
              email: verifiedEmail.slice(0, 254),
              provider: providerId,
              loginNumber: 1,
              createdAt: serverTimestamp(),
            });
            if (!cancelled) {
              setLoginCount(1);
            }
          } else {
            const data = snapshot.data() as {
              preferredLanguage?: LanguageCode;
              loginCount?: number;
              reloginCount?: number;
              lastSignInTime?: string;
              lastLoginAt?: Timestamp;
            };
            if (data.preferredLanguage && data.preferredLanguage in TRANSLATIONS && !cancelled) {
              setLanguage(data.preferredLanguage);
            }

            const hasValidExistingCount =
              typeof data.loginCount === 'number' &&
              Number.isInteger(data.loginCount) &&
              data.loginCount >= 1 &&
              Boolean(data.lastLoginAt);

            if (!hasValidExistingCount) {
              await updateDoc(userDocRef, {
                displayName: safeDisplayName,
                loginCount: 1,
                reloginCount: 0,
                lastSignInTime: currentSignInTime,
                lastLoginAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              await addDoc(collection(db, 'users', currentUser.uid, 'loginHistory'), {
                userId: currentUser.uid,
                email: verifiedEmail.slice(0, 254),
                provider: providerId,
                loginNumber: 1,
                createdAt: serverTimestamp(),
              });
              if (!cancelled) {
                setLoginCount(1);
              }
            } else if (data.lastSignInTime !== currentSignInTime) {
              const nextLoginCount = (data.loginCount as number) + 1;
              const nextReloginCount = nextLoginCount - 1;
              await updateDoc(userDocRef, {
                displayName: safeDisplayName,
                loginCount: nextLoginCount,
                reloginCount: nextReloginCount,
                lastSignInTime: currentSignInTime,
                lastLoginAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              await addDoc(collection(db, 'users', currentUser.uid, 'loginHistory'), {
                userId: currentUser.uid,
                email: verifiedEmail.slice(0, 254),
                provider: providerId,
                loginNumber: nextLoginCount,
                createdAt: serverTimestamp(),
              });
              if (!cancelled) {
                setLoginCount(nextLoginCount);
              }
            } else {
              await updateDoc(userDocRef, {
                displayName: safeDisplayName,
                loginCount: data.loginCount,
                reloginCount: (data.loginCount as number) - 1,
                lastSignInTime: data.lastSignInTime || currentSignInTime,
                lastLoginAt: data.lastLoginAt,
                updatedAt: serverTimestamp(),
              });
              if (!cancelled) {
                setLoginCount(data.loginCount as number);
              }
            }
          }
          if (!cancelled) {
            setProfileReady(true);
          }
        } catch (err: unknown) {
          handleFirestoreError(err, OperationType.WRITE, userPath);
        }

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
      } catch (err: unknown) {
        handleFirestoreError(err, OperationType.GET, userPath);
      }
    }

    void syncUserProfileAndHistory();
    return () => {
      cancelled = true;
    };
  }, [user, emailVerified]);

  const handleOpenCamera = useCallback(async () => {
    let lastPrompted = 0;
    try {
      const raw = window.localStorage.getItem(STORAGE_MEDIA_PERM_TIME_KEY);
      if (raw) lastPrompted = Number.parseInt(raw, 10) || 0;
    } catch {
      // Ignore storage restrictions
    }

    let permissionState: PermissionState | 'unknown' = 'unknown';
    try {
      if (navigator.permissions && navigator.permissions.query) {
        const status = await navigator.permissions.query({
          name: 'camera' as PermissionName,
        });
        permissionState = status.state;
      }
    } catch {
      // Ignore Permissions API fallback differences
    }

    if (permissionState === 'granted' || Date.now() - lastPrompted < PERMISSION_COOLDOWN_MS) {
      setShowPermissionPrompt(false);
      setCameraOpen(true);
      return;
    }

    setShowPermissionPrompt(true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const saveRecentSearch = useCallback(
    async (searchTerm: string, searchResult: MedicineComparisonResult) => {
      if (!user || !emailVerified || !profileReady) return;
      const cleanedQuery = searchTerm.trim().slice(0, 120);
      const medName = searchResult.medicineName.trim().slice(0, 200);
      const mrp = searchResult.officialMrp;
      if (
        cleanedQuery.length < 2 ||
        medName.length < 2 ||
        typeof mrp !== 'number' ||
        mrp < 0 ||
        mrp > 1000000
      ) {
        return;
      }

      const historyPath = `users/${user.uid}/recentSearches`;
      try {
        const [db, { addDoc, collection, serverTimestamp }] = await Promise.all([
          getDb(),
          import('firebase/firestore'),
        ]);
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
    [user, emailVerified, profileReady]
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
        if (!apiUnavailableRef.current) {
          const controller = new AbortController();
          const timeoutId = window.setTimeout(() => controller.abort(), API_SEARCH_TIMEOUT_MS);

          try {
            const response = await fetch('/api/medicines/search', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              signal: controller.signal,
              body: JSON.stringify({
                query: cleaned,
                category: selectedCategory,
                language: selectedLang,
                forceRefresh,
              }),
            });
            window.clearTimeout(timeoutId);

            const contentType = response.headers.get('content-type') || '';
            if (contentType.includes('application/json')) {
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
              return;
            }

            apiUnavailableRef.current = true;
          } catch (fetchErr: unknown) {
            window.clearTimeout(timeoutId);
            if (serverReturnedJson) {
              throw fetchErr;
            }
          }
        }

        const { searchOfflineCatalog } = await import('./utils/offlineCatalog');
        const fallback = searchOfflineCatalog(cleaned, selectedCategory, selectedLang);
        if (requestId !== activeRequestId.current) return;
        if (!fallback) {
          const langStrings = TRANSLATIONS[selectedLang] ?? TRANSLATIONS.en;
          throw new Error(langStrings.noMatchErrorText.replace('{query}', cleaned));
        }
        setResult(fallback);
        if (!forceRefresh) {
          void saveRecentSearch(cleaned, fallback);
        }
      } catch (err: unknown) {
        if (requestId !== activeRequestId.current) return;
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
    void executeSearch(searchTerm, cat, language, false);
    const compareSection = document.getElementById('compare');
    if (compareSection) {
      compareSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }

  function handleLanguageChange(newLang: LanguageCode) {
    setLanguage(newLang);
    if (user && emailVerified && profileReady) {
      const userPath = `users/${user.uid}`;
      void Promise.all([getDb(), import('firebase/firestore')])
        .then(([db, { doc, serverTimestamp, updateDoc }]) =>
          updateDoc(doc(db, 'users', user.uid), {
            preferredLanguage: newLang,
            updatedAt: serverTimestamp(),
          })
        )
        .catch((err: unknown) => {
          handleFirestoreError(err, OperationType.UPDATE, userPath);
        });
    }
    if (lastSearchedQuery) {
      void executeSearch(lastSearchedQuery, category, newLang, false);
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
    setCameraOpen(true);
  }

  async function handleResendVerification() {
    const activeUser = auth.currentUser;
    if (!activeUser) return;
    setVerificationBusy(true);
    try {
      await sendEmailVerification(activeUser);
      setVerificationSent(true);
    } catch {
      // Ignore rate-limit errors silently if sent repeatedly
    } finally {
      setVerificationBusy(false);
    }
  }

  async function handleSignOut() {
    await signOut(auth);
  }

  if (!authReady) {
    return <ScreenFallback />;
  }

  if (!user) {
    return (
      <Suspense fallback={<ScreenFallback />}>
        <AuthGate
          language={language}
          onLanguageChange={handleLanguageChange}
          theme={theme}
          onToggleTheme={handleToggleTheme}
          t={t}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-slate-50 text-slate-900 dark:bg-slate-950 dark:text-slate-100 transition-colors duration-150">
      <TopBar
        language={language}
        onLanguageChange={handleLanguageChange}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        onOpenCamera={() => void handleOpenCamera()}
        userName={userDisplayName || user.displayName || user.email}
        userEmail={user.email}
        loginCount={loginCount}
        onSignOut={() => void handleSignOut()}
        t={t}
      />

      {!emailVerified && (
        <div className="bg-amber-50 dark:bg-amber-950/50 border-b border-amber-200 dark:border-amber-900">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start sm:items-center gap-3 min-w-0">
              <div className="p-2 bg-white dark:bg-slate-900 border border-amber-200 dark:border-amber-800 rounded-lg shrink-0">
                <MailCheck className="w-4 h-4 text-amber-700 dark:text-amber-400" aria-hidden="true" />
              </div>
              <div className="min-w-0 space-y-0.5">
                <p className="text-xs sm:text-sm font-medium text-amber-950 dark:text-amber-100 leading-snug">
                  {t.emailNotVerifiedBanner}
                  {user.email ? ` (${user.email})` : ''}
                </p>
                {verificationSent && (
                  <p className="text-xs text-teal-800 dark:text-teal-300 font-medium">
                    {t.verificationSentNote}
                  </p>
                )}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={verificationBusy}
                onClick={() => void handleResendVerification()}
                className="px-3.5 py-2 min-h-[36px] bg-white dark:bg-slate-900 hover:bg-amber-100/70 dark:hover:bg-slate-800 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 text-xs font-medium rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {t.resendVerificationButton}
              </button>
              <button
                type="button"
                disabled={verificationBusy}
                onClick={() => void refreshEmailVerificationStatus()}
                className="px-3.5 py-2 min-h-[36px] bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
              >
                {t.refreshVerificationButton}
              </button>
            </div>
          </div>
        </div>
      )}

      <AnimatePresence>
        {showPermissionPrompt && (
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -6 }}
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
          onOpenCamera={() => void handleOpenCamera()}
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
              {recentSearches.map((item) => (
                <button
                  key={item.id}
                  type="button"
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
                </button>
              ))}
            </div>
          </motion.section>
        )}

        <Suspense
          fallback={
            <section id="compare" className="py-10 lg:py-14">
              <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
                <div className="h-28 rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 animate-pulse" />
              </div>
            </section>
          }
        >
          <ComparisonResults
            result={result}
            isLoading={isLoading}
            error={error}
            lastSearchedQuery={lastSearchedQuery}
            language={language}
            onRefresh={() => {
              if (lastSearchedQuery) {
                void executeSearch(lastSearchedQuery, category, language, true);
              }
            }}
            onRetry={() => {
              if (lastSearchedQuery) {
                void executeSearch(lastSearchedQuery, category, language, true);
              }
            }}
            t={t}
          />
        </Suspense>
      </main>

      {cameraOpen && (
        <Suspense fallback={null}>
          <CameraScannerModal
            isOpen={cameraOpen}
            onClose={() => setCameraOpen(false)}
            onMedicineIdentified={(medicineName) => {
              setQueryText(medicineName);
              handleSearch(medicineName, category);
            }}
            t={t}
          />
        </Suspense>
      )}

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
