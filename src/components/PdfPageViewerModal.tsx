import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileText,
  FolderPlus,
  IdCard,
  Loader2,
  Maximize2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { Voter, VoterPdfBox } from '../types';
import { convertToBengaliNumbers } from '../lib/bengaliUtils';
import { PdfResolveProgress, resolvePdfForVoter } from '../lib/offlinePdfStore';
import { loadPdfJs } from '../lib/pdfImporter/pdfImportService';
import { useLockBodyScroll } from '../lib/useLockBodyScroll';

interface PdfPageViewerModalProps {
  voter: Voter | null;
  isAdmin?: boolean;
  onClose: () => void;
  onOpenAdminPdfUpload?: () => void;
  onOpenDetailSheet?: (voter: Voter) => void;
}

const MIN_ZOOM = 1;
const MAX_ZOOM = 3.2;

function computeBoxFocusZoom(box?: VoterPdfBox | null): number {
  if (!box || !box.w || box.w <= 0) return 1.85;
  // Aim for the voter's box to fill ~84% of the viewport width for effortless mobile reading
  const ideal = 0.84 / Math.max(0.18, box.w);
  return Math.max(1.5, Math.min(3.0, Math.round(ideal * 100) / 100));
}

export const PdfPageViewerModal: React.FC<PdfPageViewerModalProps> = ({
  voter,
  isAdmin = false,
  onClose,
  onOpenAdminPdfUpload,
  onOpenDetailSheet,
}) => {
  const isOpen = Boolean(voter);
  useLockBodyScroll(isOpen);

  const [isLoadingDoc, setIsLoadingDoc] = useState(false);
  const [loadProgress, setLoadProgress] = useState<PdfResolveProgress | null>(null);
  const [isRenderingPage, setIsRenderingPage] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [missingPdf, setMissingPdf] = useState(false);
  const [pdfSourceLabel, setPdfSourceLabel] = useState<string>('');

  const [fileName, setFileName] = useState('');
  const [numPages, setNumPages] = useState(0);
  const [pageNum, setPageNum] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [isFocusedOnBox, setIsFocusedOnBox] = useState(false);
  const [pageAspect, setPageAspect] = useState(1.414); // default A4 height/width
  const [containerWidth, setContainerWidth] = useState(360);

  const pdfDocRef = useRef<any>(null);
  const renderTaskRef = useRef<any>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const autoZoomDoneForKeyRef = useRef<string>('');

  const targetPageNum = voter?._pdfPageNum || 1;
  const targetBox = voter?._pdfBox || null;
  const isOnVoterPage = pageNum === targetPageNum;

  // Measure scroll viewport width responsively
  useEffect(() => {
    if (!isOpen) return;
    const measure = () => {
      const el = scrollContainerRef.current;
      if (el && el.clientWidth > 0) {
        setContainerWidth(Math.max(260, el.clientWidth - 20));
      } else if (typeof window !== 'undefined') {
        setContainerWidth(Math.max(260, Math.min(window.innerWidth - 28, 900)));
      }
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [isOpen]);

  // Smoothly scroll viewport to center the voter's exact bounding box
  const scrollToVoterBox = useCallback(
    (targetZoom: number, smooth = true) => {
      const container = scrollContainerRef.current;
      if (!container || !targetBox) return;

      const displayW = containerWidth * targetZoom;
      const displayH = displayW * pageAspect;

      const boxCenterX = (targetBox.x + targetBox.w / 2) * displayW;
      const boxCenterY = (targetBox.y + targetBox.h / 2) * displayH;

      // Account for p-2.5 (10px) padding around the page wrapper
      const pad = 10;
      const targetLeft = Math.max(0, boxCenterX + pad - container.clientWidth / 2);
      const targetTop = Math.max(0, boxCenterY + pad - container.clientHeight / 2);

      try {
        container.scrollTo({
          left: targetLeft,
          top: targetTop,
          behavior: smooth ? 'smooth' : 'auto',
        });
      } catch {
        container.scrollLeft = targetLeft;
        container.scrollTop = targetTop;
      }
    },
    [containerWidth, pageAspect, targetBox]
  );

  // Focus & zoom directly onto the voter's source box
  const focusOnVoterBox = useCallback(
    (smooth = true) => {
      if (!voter) return;
      if (pageNum !== targetPageNum) {
        setPageNum(targetPageNum);
      }
      const focusZoom = computeBoxFocusZoom(targetBox);
      setZoom(focusZoom);
      setIsFocusedOnBox(true);
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          scrollToVoterBox(focusZoom, smooth);
        });
      });
    },
    [voter, pageNum, targetPageNum, targetBox, scrollToVoterBox]
  );

  const resetToFullPage = useCallback(() => {
    setZoom(1);
    setIsFocusedOnBox(false);
    requestAnimationFrame(() => {
      scrollContainerRef.current?.scrollTo({ left: 0, top: 0, behavior: 'smooth' });
    });
  }, []);

  // Load PDF using Hybrid resolver (Local IndexedDB → Bundled APK PDF → Emergency Firebase Cloud PDF)
  useEffect(() => {
    let cancelled = false;

    const cleanupDoc = async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }
      if (pdfDocRef.current) {
        try {
          await pdfDocRef.current.destroy();
        } catch {}
        pdfDocRef.current = null;
      }
    };

    if (!voter) {
      cleanupDoc();
      setMissingPdf(false);
      setErrorMsg(null);
      setLoadProgress(null);
      setPdfSourceLabel('');
      setNumPages(0);
      setZoom(1);
      setIsFocusedOnBox(false);
      autoZoomDoneForKeyRef.current = '';
      return;
    }

    (async () => {
      await cleanupDoc();
      setIsLoadingDoc(true);
      setLoadProgress(null);
      setErrorMsg(null);
      setMissingPdf(false);
      setPdfSourceLabel('');
      setNumPages(0);
      setZoom(1);
      setIsFocusedOnBox(false);
      autoZoomDoneForKeyRef.current = '';

      if (!voter._pdfFileId && !voter._pdfUrl) {
        if (!cancelled) {
          setMissingPdf(true);
          setIsLoadingDoc(false);
        }
        return;
      }

      try {
        const stored = await resolvePdfForVoter(voter, (progress) => {
          if (!cancelled) setLoadProgress(progress);
        });
        if (cancelled) return;

        if (!stored || !stored.blob) {
          setMissingPdf(true);
          setIsLoadingDoc(false);
          return;
        }

        setLoadProgress({
          stage: stored.source || 'local',
          percent: 96,
          message: 'PDF পৃষ্ঠা প্রস্তুত হচ্ছে...',
        });

        const pdfjsLib = await loadPdfJs();
        const arrayBuffer = await stored.blob.arrayBuffer();
        if (cancelled) return;

        const loadingTask = pdfjsLib.getDocument({
          data: new Uint8Array(arrayBuffer),
          useSystemFonts: true,
        });
        const doc = await loadingTask.promise;
        if (cancelled) {
          try {
            await doc.destroy();
          } catch {}
          return;
        }

        pdfDocRef.current = doc;
        setFileName(stored.fileName || voter._pdfFileName || 'ভোটার তালিকা.pdf');
        setPdfSourceLabel(
          stored.source === 'bundled'
            ? 'অ্যাপের মূল PDF'
            : stored.source === 'cloud'
            ? 'ক্লাউড (অফলাইন সেভ)'
            : 'অফলাইন ক্যাশ'
        );
        setNumPages(doc.numPages || 1);
        const safePage = Math.max(1, Math.min(doc.numPages || 1, voter._pdfPageNum || 1));
        setPageNum(safePage);
        setIsLoadingDoc(false);
        setLoadProgress(null);
      } catch (err: any) {
        if (!cancelled) {
          console.error('Failed to open voter PDF:', err);
          setErrorMsg('মূল PDF পৃষ্ঠাটি লোড করতে সমস্যা হয়েছে।');
          setIsLoadingDoc(false);
          setLoadProgress(null);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [voter]);

  // Render active page at high resolution onto canvas, then auto-zoom to the voter box!
  useEffect(() => {
    const doc = pdfDocRef.current;
    const canvas = canvasRef.current;
    if (!isOpen || !doc || !canvas || numPages <= 0) return;

    let cancelled = false;
    setIsRenderingPage(true);

    (async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {}
        renderTaskRef.current = null;
      }

      try {
        const page = await doc.getPage(pageNum);
        if (cancelled) return;

        const baseVp = page.getViewport({ scale: 1 });
        const aspect = baseVp.width > 0 ? baseVp.height / baseVp.width : 1.414;
        setPageAspect(aspect);

        // Render at high resolution (~2.2x) so zoomed-in Bengali text stays crisp
        const dpr = typeof window !== 'undefined' ? Math.min(window.devicePixelRatio || 1, 2) : 1;
        const desiredPixelWidth = Math.min(2200, Math.max(1200, Math.round(containerWidth * 2.2 * dpr)));
        const renderScale = baseVp.width > 0 ? desiredPixelWidth / baseVp.width : 2.2;
        const viewport = page.getViewport({ scale: renderScale });

        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const renderTask = page.render({ canvasContext: ctx, viewport });
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        if (cancelled) return;

        setIsRenderingPage(false);

        // Automatically zoom & scroll directly to the voter's source box on first load!
        const voterKey = `${voter?._pdfFileId || voter?._pdfUrl || ''}_${voter?.serialNo || ''}_${pageNum}`;
        if (
          pageNum === targetPageNum &&
          targetBox &&
          autoZoomDoneForKeyRef.current !== voterKey
        ) {
          autoZoomDoneForKeyRef.current = voterKey;
          const focusZoom = computeBoxFocusZoom(targetBox);
          setZoom(focusZoom);
          setIsFocusedOnBox(true);
          requestAnimationFrame(() => {
            requestAnimationFrame(() => {
              const container = scrollContainerRef.current;
              if (!container) return;
              const displayW = containerWidth * focusZoom;
              const displayH = displayW * aspect;
              const boxCenterX = (targetBox.x + targetBox.w / 2) * displayW;
              const boxCenterY = (targetBox.y + targetBox.h / 2) * displayH;
              const pad = 10;
              try {
                container.scrollTo({
                  left: Math.max(0, boxCenterX + pad - container.clientWidth / 2),
                  top: Math.max(0, boxCenterY + pad - container.clientHeight / 2),
                  behavior: 'smooth',
                });
              } catch {
                container.scrollLeft = Math.max(0, boxCenterX + pad - container.clientWidth / 2);
                container.scrollTop = Math.max(0, boxCenterY + pad - container.clientHeight / 2);
              }
            });
          });
        }
      } catch (err: any) {
        if (!cancelled && err?.name !== 'RenderingCancelledException') {
          console.error('PDF page render error:', err);
          setErrorMsg('পৃষ্ঠাটি রেন্ডার করতে সমস্যা হয়েছে।');
          setIsRenderingPage(false);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [isOpen, numPages, pageNum, containerWidth, targetPageNum, targetBox, voter]);

  if (!isOpen || !voter) return null;

  const displayWidth = Math.round(containerWidth * zoom);
  const displayHeight = Math.round(displayWidth * pageAspect);

  const handleBoxClick = () => {
    if (isFocusedOnBox && zoom > 1.25) {
      resetToFullPage();
    } else {
      focusOnVoterBox(true);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="মূল PDF পৃষ্ঠা ভিউয়ার"
      className="fixed inset-0 z-[260] bg-slate-950/90 flex flex-col"
    >
      {/* Top Bar */}
      <header className="bg-slate-900 text-white px-3 sm:px-4 py-2.5 border-b border-white/10 flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-400/40 flex items-center justify-center shrink-0">
            <FileText className="w-4.5 h-4.5 text-emerald-300" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-black truncate leading-snug">
              মূল পিডিএফ — {voter.name || 'ভোটার'}
              {voter.serialNo ? ` (ক্রমিক: ${voter.serialNo})` : ''}
            </h2>
            <p className="text-[11px] text-slate-300 truncate flex items-center gap-1.5">
              <span>
                {fileName ? `${fileName} • ` : ''}
                {numPages > 0
                  ? `পৃষ্ঠা ${convertToBengaliNumbers(pageNum)} / ${convertToBengaliNumbers(numPages)}`
                  : voter.villageName || 'মূল PDF ভিউয়ার'}
              </span>
              {pdfSourceLabel && (
                <span className="hidden sm:inline-block px-1.5 py-0.2 rounded bg-emerald-500/20 text-emerald-200 text-[10px] font-bold">
                  {pdfSourceLabel}
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {onOpenDetailSheet && (
            <button
              type="button"
              onClick={() => {
                const target = voter;
                onClose();
                onOpenDetailSheet(target);
              }}
              className="px-2.5 h-9 rounded-xl bg-white/10 hover:bg-white/20 text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
              title="ভোটারের বিস্তারিত কার্ড ও নোট দেখুন"
            >
              <IdCard className="w-4 h-4 text-sky-300" />
              <span className="hidden sm:inline">বিস্তারিত</span>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="বন্ধ করুন"
            className="w-9 h-9 rounded-xl bg-white/10 hover:bg-white/20 flex items-center justify-center cursor-pointer transition shrink-0"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </header>

      {/* Main Scrollable PDF Viewport */}
      <div
        ref={scrollContainerRef}
        className="flex-1 overflow-auto bg-slate-900/95 relative"
      >
        {isLoadingDoc ? (
          <div className="h-full flex flex-col items-center justify-center gap-3 text-white p-6 text-center">
            <Loader2 className="w-8 h-8 animate-spin text-emerald-400" />
            <p className="text-sm font-bold">
              {loadProgress?.message || 'মূল PDF পৃষ্ঠা লোড হচ্ছে...'}
            </p>
            {loadProgress && loadProgress.stage === 'cloud' && (
              <div className="w-full max-w-xs space-y-1.5">
                <div className="h-2 rounded-full bg-white/15 overflow-hidden">
                  <div
                    className="h-full bg-emerald-400 transition-all duration-200"
                    style={{ width: `${Math.max(8, Math.min(100, loadProgress.percent))}%` }}
                  />
                </div>
                <p className="text-[11px] text-slate-300 font-semibold">
                  {convertToBengaliNumbers(loadProgress.percent)}% সম্পন্ন
                </p>
              </div>
            )}
          </div>
        ) : missingPdf ? (
          <div className="h-full flex items-center justify-center p-5">
            <div className="max-w-md w-full bg-slate-800 border border-white/10 rounded-3xl p-6 text-center text-white space-y-4">
              <div className="w-14 h-14 rounded-2xl bg-amber-500/20 border border-amber-400/40 flex items-center justify-center mx-auto">
                <FileText className="w-7 h-7 text-amber-300" />
              </div>
              <div className="space-y-1.5">
                <h3 className="text-base font-black">এই গ্রামের মূল PDF এখনো যুক্ত হয়নি</h3>
                <p className="text-xs text-slate-300 leading-relaxed">
                  {voter._pdfFileId
                    ? 'মূল PDF ফাইলটি এই ফোনে বা ক্লাউডে পাওয়া যায়নি। ইন্টারনেট চালু করে আবার চেষ্টা করুন অথবা অ্যাডমিন প্যানেল থেকে এই গ্রামের PDF যুক্ত করুন।'
                    : `"${voter.villageName || 'এই গ্রাম'}" আগের CSV তালিকা থেকে যোগ করা হয়েছিল। মূল PDF পৃষ্ঠা ও সবুজ হাইলাইট বক্স দেখতে এই গ্রামের আসল EC PDF ফাইল যুক্ত করতে হবে।`}
                </p>
              </div>
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                {isAdmin && onOpenAdminPdfUpload && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenAdminPdfUpload();
                    }}
                    className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 text-xs font-black inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <FolderPlus className="w-4 h-4" />
                    <span>অ্যাডমিন প্যানেলে PDF যোগ করুন</span>
                  </button>
                )}
                {onOpenDetailSheet && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = voter;
                      onClose();
                      onOpenDetailSheet(target);
                    }}
                    className="px-4 py-2.5 rounded-xl bg-sky-500/20 hover:bg-sky-500/30 border border-sky-400/40 text-sky-100 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition"
                  >
                    <IdCard className="w-4 h-4" />
                    <span>ভোটার তথ্য কার্ড দেখুন</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 text-white text-xs font-bold cursor-pointer transition"
                >
                  বন্ধ করুন
                </button>
              </div>
            </div>
          </div>
        ) : errorMsg ? (
          <div className="h-full flex items-center justify-center p-5">
            <div className="max-w-sm w-full bg-red-950/80 border border-red-400/40 rounded-2xl p-5 text-center text-red-100 space-y-3">
              <p className="text-sm font-bold">{errorMsg}</p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 rounded-xl bg-white/15 hover:bg-white/25 text-xs font-bold cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </div>
          </div>
        ) : (
          <div
            className="p-2.5"
            style={{
              width: `${Math.max(containerWidth + 20, displayWidth + 20)}px`,
              minHeight: '100%',
            }}
          >
            <div
              className="relative bg-white shadow-2xl rounded-lg overflow-hidden mx-auto"
              style={{
                width: `${displayWidth}px`,
                height: `${displayHeight}px`,
              }}
            >
              <canvas ref={canvasRef} className="w-full h-full block" />

              {/* Interactive Highlight Box around the exact extracted voter section */}
              {isOnVoterPage && targetBox && !isRenderingPage && (
                <button
                  type="button"
                  onClick={handleBoxClick}
                  title="জুম ইন/আউট করতে ট্যাপ করুন"
                  className="absolute rounded-md border-[3px] border-emerald-500 bg-emerald-400/15 shadow-[0_0_0_4px_rgba(16,185,129,0.28)] cursor-pointer transition hover:bg-emerald-400/25 focus:outline-none"
                  style={{
                    left: `${targetBox.x * 100}%`,
                    top: `${targetBox.y * 100}%`,
                    width: `${targetBox.w * 100}%`,
                    height: `${targetBox.h * 100}%`,
                  }}
                >
                  <span className="absolute -top-6 left-0 px-2 py-0.5 rounded-md bg-emerald-600 text-white text-[10px] font-black shadow whitespace-nowrap pointer-events-none">
                    🎯 ক্রমিক {voter.serialNo || ''}
                  </span>
                </button>
              )}

              {isRenderingPage && (
                <div className="absolute inset-0 bg-slate-900/40 flex items-center justify-center">
                  <Loader2 className="w-7 h-7 animate-spin text-white" />
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      {/* Bottom Controls Bar */}
      {!missingPdf && !errorMsg && numPages > 0 && (
        <footer className="bg-slate-900 text-white px-3 py-2.5 border-t border-white/10 flex flex-wrap items-center justify-between gap-2 shrink-0">
          {/* Quick Auto-Zoom / Full Page Toggle */}
          <div className="flex items-center gap-1.5">
            {targetBox && (
              <button
                type="button"
                onClick={() => focusOnVoterBox(true)}
                className={`px-2.5 py-1.5 rounded-xl text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer transition ${
                  isFocusedOnBox && isOnVoterPage
                    ? 'bg-emerald-500 text-slate-950'
                    : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30 border border-emerald-400/40'
                }`}
                title="ভোটারের অংশে অটো জুম করুন"
              >
                <Crosshair className="w-3.5 h-3.5" />
                <span>ভোটারে জুম</span>
              </button>
            )}

            <button
              type="button"
              onClick={resetToFullPage}
              className="px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/20 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer transition"
              title="পুরো পৃষ্ঠা দেখুন"
            >
              <Maximize2 className="w-3.5 h-3.5" />
              <span className="hidden xs:inline">পুরো পৃষ্ঠা</span>
            </button>
          </div>

          {/* Zoom - / + */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={zoom <= MIN_ZOOM}
              onClick={() => {
                setIsFocusedOnBox(false);
                setZoom((z) => Math.max(MIN_ZOOM, Math.round((z - 0.35) * 100) / 100));
              }}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 flex items-center justify-center cursor-pointer"
              title="জুম আউট"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span className="text-[11px] font-black min-w-[42px] text-center">
              {convertToBengaliNumbers(Math.round(zoom * 100))}%
            </span>
            <button
              type="button"
              disabled={zoom >= MAX_ZOOM}
              onClick={() => {
                setZoom((z) => Math.min(MAX_ZOOM, Math.round((z + 0.35) * 100) / 100));
              }}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 flex items-center justify-center cursor-pointer"
              title="জুম ইন"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
          </div>

          {/* Page Navigation */}
          <div className="flex items-center gap-1">
            <button
              type="button"
              disabled={pageNum <= 1}
              onClick={() => setPageNum((p) => Math.max(1, p - 1))}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 flex items-center justify-center cursor-pointer"
              title="আগের পৃষ্ঠা"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span className="text-[11px] font-bold px-1.5">
              {convertToBengaliNumbers(pageNum)}/{convertToBengaliNumbers(numPages)}
            </span>
            <button
              type="button"
              disabled={pageNum >= numPages}
              onClick={() => setPageNum((p) => Math.min(numPages, p + 1))}
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 disabled:opacity-40 flex items-center justify-center cursor-pointer"
              title="পরের পৃষ্ঠা"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </footer>
      )}
    </div>
  );
};
