import { useCallback, useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  X,
  ImagePlus,
  RefreshCw,
  SwitchCamera,
  AlertCircle,
  Loader2,
  ExternalLink,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { TranslationStrings } from '../i18n/translations';

interface CameraScannerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onMedicineIdentified: (medicineName: string) => void;
  t: TranslationStrings;
}

const CAMERA_START_TIMEOUT_MS = 12000;

async function compressImageToJpegBase64(
  source: HTMLVideoElement | HTMLImageElement,
  naturalWidth: number,
  naturalHeight: number
): Promise<{ base64: string; dataUrl: string }> {
  const maxDim = 960;
  let targetW = naturalWidth || 960;
  let targetH = naturalHeight || 720;

  if (targetW > maxDim || targetH > maxDim) {
    if (targetW >= targetH) {
      targetH = Math.round((targetH / targetW) * maxDim);
      targetW = maxDim;
    } else {
      targetW = Math.round((targetW / targetH) * maxDim);
      targetH = maxDim;
    }
  }

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Could not initialize image canvas.');
  }
  ctx.drawImage(source, 0, 0, targetW, targetH);

  const dataUrl = canvas.toDataURL('image/jpeg', 0.8);
  const base64 = dataUrl.replace(/^data:image\/jpeg;base64,/, '');
  return { base64, dataUrl };
}

function getUserMediaWithTimeout(
  constraints: MediaStreamConstraints,
  timeoutMs: number
): Promise<MediaStream> {
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        reject(new Error('Camera permission request timed out.'));
      }
    }, timeoutMs);

    navigator.mediaDevices
      .getUserMedia(constraints)
      .then((stream) => {
        window.clearTimeout(timer);
        if (settled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        settled = true;
        resolve(stream);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        if (!settled) {
          settled = true;
          reject(err);
        }
      });
  });
}

export function CameraScannerModal({
  isOpen,
  onClose,
  onMedicineIdentified,
  t,
}: CameraScannerModalProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const nativeCameraInputRef = useRef<HTMLInputElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const startRequestId = useRef(0);

  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraLoading, setCameraLoading] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [isIframeBlocked, setIsIframeBlocked] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const stopCamera = useCallback(() => {
    startRequestId.current += 1;
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraReady(false);
    setCameraLoading(false);
  }, []);

  const startCamera = useCallback(
    async (mode: 'environment' | 'user') => {
      stopCamera();
      const reqId = ++startRequestId.current;
      setCameraError(null);
      setIsIframeBlocked(false);
      setCameraLoading(true);

      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraLoading(false);
        setCameraError(t.cameraPermissionDenied);
        return;
      }

      const startedAt = Date.now();
      try {
        const stream = await getUserMediaWithTimeout(
          {
            video: mode === 'environment' ? { facingMode: { ideal: 'environment' } } : true,
            audio: false,
          },
          CAMERA_START_TIMEOUT_MS
        );

        if (reqId !== startRequestId.current) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }

        streamRef.current = stream;
        const video = videoRef.current;
        if (video) {
          video.srcObject = stream;
          void video.play().catch(() => {});
          setCameraReady(true);
        }
        setCameraLoading(false);
      } catch (err: unknown) {
        if (reqId !== startRequestId.current) return;
        const elapsed = Date.now() - startedAt;
        const inIframe = (() => {
          try {
            return window.self !== window.top;
          } catch {
            return true;
          }
        })();
        const errName = err instanceof Error ? err.name : '';

        setCameraLoading(false);
        setCameraReady(false);
        if (inIframe && elapsed < 300 && (errName === 'NotAllowedError' || errName === 'SecurityError')) {
          setIsIframeBlocked(true);
          setCameraError(t.iframeCameraBlockedNote);
        } else {
          setCameraError(t.cameraPermissionDenied);
        }
      }
    },
    [stopCamera, t.cameraPermissionDenied, t.iframeCameraBlockedNote]
  );

  useEffect(() => {
    if (!isOpen) {
      stopCamera();
      setPreviewUrl(null);
      setAnalysisError(null);
      setIsAnalyzing(false);
      return;
    }
    if (!previewUrl) {
      void startCamera(facingMode);
    }
    return () => {
      stopCamera();
    };
  }, [isOpen, facingMode, previewUrl, startCamera, stopCamera]);

  async function identifyPhoto(base64: string) {
    setIsAnalyzing(true);
    setAnalysisError(null);
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch('/api/medicines/identify-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          imageBase64: base64,
          mimeType: 'image/jpeg',
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) {
        throw new Error(t.serverRequiredPhotoNote);
      }

      const data = (await response.json()) as { medicineName?: string; error?: string };
      if (!response.ok || !data.medicineName) {
        throw new Error(data.error || 'Could not detect medicine name from this photo.');
      }

      stopCamera();
      onMedicineIdentified(data.medicineName);
      onClose();
    } catch (err: unknown) {
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? 'Photo scan timed out on slow network. Please try again or type the medicine name.'
          : err instanceof Error
          ? err.message
          : 'Unable to identify medicine from photo.';
      setAnalysisError(msg);
    } finally {
      window.clearTimeout(timeoutId);
      setIsAnalyzing(false);
    }
  }

  async function handleCaptureFromCamera() {
    const video = videoRef.current;
    if (!video || !cameraReady) return;

    try {
      const { base64, dataUrl } = await compressImageToJpegBase64(
        video,
        video.videoWidth || 960,
        video.videoHeight || 720
      );
      stopCamera();
      setPreviewUrl(dataUrl);
      await identifyPhoto(base64);
    } catch (err: unknown) {
      setAnalysisError(
        err instanceof Error ? err.message : 'Failed to capture camera frame.'
      );
    }
  }

  function handleFileSelect(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result) return;

      const img = new Image();
      img.onload = async () => {
        try {
          const { base64, dataUrl } = await compressImageToJpegBase64(
            img,
            img.naturalWidth,
            img.naturalHeight
          );
          stopCamera();
          setPreviewUrl(dataUrl);
          await identifyPhoto(base64);
        } catch (err: unknown) {
          setAnalysisError(
            err instanceof Error ? err.message : 'Failed to read selected image.'
          );
        }
      };
      img.onerror = () => {
        setAnalysisError('Invalid image file selected. Please choose another photo.');
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  }

  function handleRetake() {
    setPreviewUrl(null);
    setAnalysisError(null);
    setIsAnalyzing(false);
  }

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.16 }}
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75"
          role="dialog"
          aria-modal="true"
          aria-labelledby="camera-scanner-title"
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 10 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl overflow-hidden"
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-start justify-between gap-4">
              <div className="flex items-start gap-2.5 min-w-0">
                <div className="p-2 bg-teal-50 dark:bg-teal-950/60 border border-teal-100 dark:border-teal-900 rounded-lg shrink-0 mt-0.5">
                  <Camera className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="camera-scanner-title"
                    className="font-display text-base font-semibold text-slate-900 dark:text-slate-100"
                  >
                    {t.cameraModalTitle}
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400 leading-snug mt-0.5">
                    {t.cameraModalSubtitle}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="p-2 text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>

            {/* Camera Viewfinder or Captured Preview */}
            <div className="p-5 space-y-4">
              <div className="relative w-full aspect-[4/3] bg-slate-950 rounded-xl overflow-hidden border border-slate-200 dark:border-slate-800 flex items-center justify-center">
                {previewUrl ? (
                  <>
                    <img
                      src={previewUrl}
                      alt="Captured medicine preview"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-contain"
                    />
                    {isAnalyzing && (
                      <div className="absolute inset-0 bg-slate-950/75 flex flex-col items-center justify-center gap-3 text-white p-4">
                        <Loader2 className="w-7 h-7 animate-spin text-teal-400" aria-hidden="true" />
                        <p className="text-sm font-medium text-center">
                          {t.identifyingPhotoLabel}
                        </p>
                      </div>
                    )}
                  </>
                ) : cameraError ? (
                  <div className="p-5 text-center space-y-3.5 max-w-sm">
                    <div className="w-11 h-11 rounded-full bg-slate-800 border border-slate-700 flex items-center justify-center mx-auto">
                      <Camera className="w-5 h-5 text-teal-400" aria-hidden="true" />
                    </div>
                    <p className="text-xs sm:text-sm text-slate-200 leading-relaxed">
                      {cameraError}
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      <button
                        type="button"
                        onClick={() => void startCamera(facingMode)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-white text-xs font-medium rounded-lg transition-colors cursor-pointer"
                      >
                        <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>{t.enableLiveCameraButton}</span>
                      </button>
                      {isIframeBlocked && typeof window !== 'undefined' && (
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 bg-teal-700 hover:bg-teal-600 text-white text-xs font-medium rounded-lg transition-colors"
                        >
                          <span>{t.openNewTabCameraLabel}</span>
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      )}
                    </div>
                  </div>
                ) : (
                  <>
                    <video
                      ref={videoRef}
                      playsInline
                      muted
                      autoPlay
                      onLoadedMetadata={() => {
                        setCameraLoading(false);
                        setCameraReady(true);
                      }}
                      className="w-full h-full object-cover"
                    />
                    {cameraLoading && (
                      <div className="absolute inset-0 flex flex-col items-center justify-center gap-2.5 bg-slate-950/75 text-white p-4">
                        <Loader2 className="w-6 h-6 animate-spin text-teal-400" aria-hidden="true" />
                        <p className="text-xs text-slate-200 text-center max-w-xs">
                          {t.waitingCameraLabel}
                        </p>
                      </div>
                    )}
                    {cameraReady && (
                      <button
                        type="button"
                        onClick={() =>
                          setFacingMode((prev) =>
                            prev === 'environment' ? 'user' : 'environment'
                          )
                        }
                        aria-label={t.switchCameraButton}
                        title={t.switchCameraButton}
                        className="absolute top-3 right-3 p-2.5 bg-slate-900/85 hover:bg-slate-900 text-white rounded-full transition-colors cursor-pointer"
                      >
                        <SwitchCamera className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </>
                )}
              </div>

              {analysisError && (
                <div className="flex items-start gap-2.5 p-3.5 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-900 rounded-xl text-xs sm:text-sm text-rose-700 dark:text-rose-300">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{analysisError}</span>
                </div>
              )}

              {/* Hidden Media & Native Camera File Pickers */}
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleFileSelect}
                className="hidden"
              />
              <input
                ref={nativeCameraInputRef}
                type="file"
                accept="image/*"
                capture="environment"
                onChange={handleFileSelect}
                className="hidden"
              />

              {/* Single Clean Row of Action Controls */}
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                {previewUrl ? (
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={handleRetake}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-900 dark:text-slate-100 text-sm font-medium rounded-xl transition-colors cursor-pointer"
                  >
                    <RefreshCw className="w-4 h-4" aria-hidden="true" />
                    <span>{t.retakePhotoButton}</span>
                  </button>
                ) : cameraReady ? (
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => void handleCaptureFromCamera()}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:bg-slate-300 dark:disabled:bg-slate-800 disabled:text-slate-500 text-white text-sm font-medium rounded-xl transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4" aria-hidden="true" />
                    <span>{t.capturePhotoButton}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isAnalyzing}
                    onClick={() => nativeCameraInputRef.current?.click()}
                    className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-teal-700 hover:bg-teal-800 dark:bg-teal-600 dark:hover:bg-teal-500 disabled:opacity-50 text-white text-sm font-medium rounded-xl transition-colors cursor-pointer"
                  >
                    <Camera className="w-4 h-4" aria-hidden="true" />
                    <span>{t.takePhotoFallbackButton}</span>
                  </button>
                )}

                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700 text-sm font-medium rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                >
                  <ImagePlus className="w-4 h-4 text-teal-700 dark:text-teal-400" aria-hidden="true" />
                  <span>{t.uploadMediaButton}</span>
                </button>
              </div>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
