import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, RotateCcw, Search, Sparkles, Square, X } from 'lucide-react';
import { SearchFieldMode } from '../types';
import { startBengaliVoiceInput, VoiceInputController } from '../lib/nativeBridge';
import { useLockBodyScroll } from '../lib/useLockBodyScroll';
import { VOICE_FIELD_LABELS } from '../lib/voiceSearchUtils';

interface VoiceSearchModalProps {
  isOpen: boolean;
  activeField?: SearchFieldMode;
  scopeLabel?: string;
  onClose: () => void;
  onResult: (primaryTranscript: string, alternatives: string[]) => void;
}

type VoiceModalPhase = 'starting' | 'listening' | 'processing' | 'error';

const WAVE_MULTIPLIERS = [0.42, 0.72, 0.95, 1.0, 0.88, 0.65, 0.38];

const VOICE_EXAMPLES = [
  'মোঃ বেলাল হোসাইন',
  'পিতার নাম রফিকুল',
  'ক্রমিক ৪৫',
  'মাতার নাম আকলিমা',
  'পাঠামারা গ্রামের কাওসার',
];

export const VoiceSearchModal: React.FC<VoiceSearchModalProps> = ({
  isOpen,
  activeField = 'name',
  scopeLabel,
  onClose,
  onResult,
}) => {
  useLockBodyScroll(isOpen);

  const [phase, setPhase] = useState<VoiceModalPhase>('starting');
  const [partialText, setPartialText] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [volumeLevel, setVolumeLevel] = useState(0.25);

  const controllerRef = useRef<VoiceInputController | null>(null);
  const partialRef = useRef('');
  const activeRunIdRef = useRef(0);
  const onResultRef = useRef(onResult);
  const onCloseRef = useRef(onClose);

  onResultRef.current = onResult;
  onCloseRef.current = onClose;

  const stopActiveSession = useCallback((mode: 'stop' | 'cancel') => {
    const ctrl = controllerRef.current;
    controllerRef.current = null;
    if (!ctrl) return;
    try {
      if (mode === 'stop') ctrl.stop();
      else ctrl.cancel();
    } catch {}
  }, []);

  const beginListening = useCallback(() => {
    stopActiveSession('cancel');
    const runId = ++activeRunIdRef.current;
    partialRef.current = '';
    setPartialText('');
    setErrorMsg('');
    setVolumeLevel(0.22);
    setPhase('starting');

    const ctrl = startBengaliVoiceInput({
      onStart: () => {
        if (activeRunIdRef.current !== runId) return;
        setPhase('listening');
      },
      onReady: () => {
        if (activeRunIdRef.current !== runId) return;
        setPhase('listening');
      },
      onVolume: (lvl) => {
        if (activeRunIdRef.current !== runId) return;
        setVolumeLevel(0.18 + Math.max(0, Math.min(1, lvl)) * 0.82);
      },
      onPartial: (interim) => {
        if (activeRunIdRef.current !== runId) return;
        partialRef.current = interim;
        setPartialText(interim);
        setPhase('listening');
      },
      onProcessing: () => {
        if (activeRunIdRef.current !== runId) return;
        setPhase('processing');
      },
      onResult: (transcript, alternatives) => {
        if (activeRunIdRef.current !== runId) return;
        controllerRef.current = null;
        const cleanPrimary = transcript.trim();
        const cleanAlts =
          alternatives && alternatives.length > 0 ? alternatives : cleanPrimary ? [cleanPrimary] : [];
        if (cleanPrimary) {
          onResultRef.current(cleanPrimary, cleanAlts);
          onCloseRef.current();
        } else {
          setPhase('error');
          setErrorMsg('কোনো কথা শোনা যায়নি — মাইকের কাছে স্পষ্ট করে আবার বলুন');
        }
      },
      onError: (msg, cancelled) => {
        if (activeRunIdRef.current !== runId) return;
        controllerRef.current = null;
        if (cancelled) {
          onCloseRef.current();
          return;
        }
        setPhase('error');
        setErrorMsg(msg || 'ভয়েস বুঝতে সমস্যা হয়েছে, আবার চেষ্টা করুন');
      },
      onEnd: () => {
        if (activeRunIdRef.current !== runId) return;
        controllerRef.current = null;
      },
    });

    controllerRef.current = ctrl;
  }, [stopActiveSession]);

  useEffect(() => {
    if (!isOpen) {
      activeRunIdRef.current++;
      stopActiveSession('cancel');
      return;
    }
    beginListening();
    return () => {
      activeRunIdRef.current++;
      stopActiveSession('cancel');
    };
  }, [isOpen, beginListening, stopActiveSession]);

  // Subtle idle breathing animation on audio bars when listening on Web Speech API (which has no RMS callback)
  useEffect(() => {
    if (!isOpen || phase !== 'listening') return;
    const timer = setInterval(() => {
      setVolumeLevel((prev) => {
        const target = 0.28 + Math.random() * 0.42;
        return prev * 0.55 + target * 0.45;
      });
    }, 220);
    return () => clearInterval(timer);
  }, [isOpen, phase]);

  if (!isOpen) return null;

  const handleManualDone = () => {
    const live = partialRef.current.trim();
    if (controllerRef.current) {
      stopActiveSession('stop');
      setPhase('processing');
      // Safety fallback if engine doesn't fire onResult quickly after stop()
      if (live) {
        const snapRun = activeRunIdRef.current;
        setTimeout(() => {
          if (activeRunIdRef.current === snapRun && phase !== 'error') {
            activeRunIdRef.current++;
            onResultRef.current(live, [live]);
            onCloseRef.current();
          }
        }, 1200);
      }
    } else if (live) {
      onResult(live, [live]);
      onClose();
    }
  };

  const handleCancel = () => {
    activeRunIdRef.current++;
    stopActiveSession('cancel');
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-950/65 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 overscroll-contain animate-fade-in"
      onClick={handleCancel}
    >
      <div
        className="w-full sm:max-w-md bg-[var(--md-surface-container-lowest)] text-[var(--md-on-surface)] rounded-t-3xl sm:rounded-3xl border border-[var(--md-outline-variant)] shadow-2xl overflow-hidden animate-slide-up"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Header */}
        <div className="px-4 py-3.5 border-b border-[var(--md-outline-variant)]/50 flex items-center justify-between gap-2 bg-[var(--md-surface-container-low)]">
          <div className="flex items-center gap-2 min-w-0">
            <div className="w-8 h-8 rounded-full bg-[var(--md-primary-container)] text-[var(--md-on-primary-container)] flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-black leading-tight truncate">
                স্মার্ট বাংলা ভয়েস সার্চ
              </h3>
              <p className="text-[11px] text-[var(--md-on-surface-variant)] truncate">
                {scopeLabel ? `${scopeLabel} • ` : ''}
                সক্রিয় ফিল্ড: {VOICE_FIELD_LABELS[activeField] || 'নাম'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleCancel}
            className="w-8 h-8 rounded-full hover:bg-[var(--md-surface-container-high)] flex items-center justify-center cursor-pointer transition shrink-0"
            aria-label="ভয়েস সার্চ বন্ধ করুন"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Center Live Microphone & Waveform Stage */}
        <div className="px-5 py-6 flex flex-col items-center text-center space-y-4">
          {/* Pulsing Mic Orb */}
          <div className="relative flex items-center justify-center">
            {phase === 'listening' && (
              <>
                <span
                  className="absolute rounded-full bg-rose-500/20 transition-transform duration-150"
                  style={{
                    width: '104px',
                    height: '104px',
                    transform: `scale(${0.92 + volumeLevel * 0.32})`,
                  }}
                />
                <span
                  className="absolute rounded-full bg-rose-500/30 transition-transform duration-150"
                  style={{
                    width: '82px',
                    height: '82px',
                    transform: `scale(${0.96 + volumeLevel * 0.2})`,
                  }}
                />
              </>
            )}

            <button
              type="button"
              onClick={phase === 'error' ? beginListening : handleManualDone}
              className={`relative z-10 w-16 h-16 rounded-full flex items-center justify-center shadow-lg transition active:scale-95 cursor-pointer ${
                phase === 'error'
                  ? 'bg-amber-500 hover:bg-amber-600 text-white'
                  : phase === 'processing'
                  ? 'bg-indigo-600 text-white animate-pulse'
                  : 'bg-rose-600 hover:bg-rose-700 text-white'
              }`}
              aria-label={phase === 'error' ? 'আবার বলুন' : 'শোনা থামান'}
            >
              {phase === 'error' ? (
                <RotateCcw className="w-7 h-7" />
              ) : phase === 'processing' ? (
                <Search className="w-7 h-7" />
              ) : (
                <Mic className="w-7 h-7" />
              )}
            </button>
          </div>

          {/* 7-Bar Reactive Sound Equalizer */}
          {phase !== 'error' && (
            <div className="h-8 flex items-center justify-center gap-1.5" aria-hidden="true">
              {WAVE_MULTIPLIERS.map((mul, idx) => {
                const heightPx =
                  phase === 'listening'
                    ? Math.max(6, Math.round((8 + volumeLevel * 24) * mul))
                    : 8;
                return (
                  <span
                    key={idx}
                    className={`w-1.5 rounded-full transition-all duration-100 ${
                      phase === 'processing'
                        ? 'bg-indigo-500 animate-bounce'
                        : 'bg-rose-500'
                    }`}
                    style={{
                      height: `${heightPx}px`,
                      animationDelay: phase === 'processing' ? `${idx * 70}ms` : undefined,
                    }}
                  />
                );
              })}
            </div>
          )}

          {/* Status Text */}
          <div className="space-y-1.5 w-full">
            <p
              className={`text-sm font-extrabold ${
                phase === 'error'
                  ? 'text-rose-600'
                  : phase === 'processing'
                  ? 'text-indigo-600'
                  : 'text-[var(--md-on-surface)]'
              }`}
            >
              {phase === 'starting' && 'মাইক্রোফোন চালু হচ্ছে...'}
              {phase === 'listening' && 'শুনছি... স্পষ্ট করে বাংলায় বলুন'}
              {phase === 'processing' && 'আপনার কথা যাচাই করে ভোটার খোঁজা হচ্ছে...'}
              {phase === 'error' && (errorMsg || 'ভয়েস শোনা যায়নি')}
            </p>

            {/* Live Recognized Text Box */}
            {partialText ? (
              <div className="mx-auto max-w-sm px-4 py-2.5 rounded-2xl bg-[var(--md-primary-container)]/45 border border-[var(--md-primary)]/30 text-sm font-black text-[var(--md-on-surface)]">
                “{partialText}”
              </div>
            ) : phase !== 'error' ? (
              <p className="text-xs text-[var(--md-on-surface-variant)]">
                নাম, পিতার নাম, মাতার নাম, ক্রমিক বা গ্রামের নাম বললেই অটোমেটিক খুঁজে দেবে
              </p>
            ) : null}
          </div>

          {/* Helpful Voice Command Hints */}
          <div className="w-full pt-2 border-t border-[var(--md-outline-variant)]/40 text-left space-y-1.5">
            <div className="text-[11px] font-extrabold text-[var(--md-on-surface-variant)]">
              💡 যেভাবে বললে সবচেয়ে দ্রুত পাওয়া যায়:
            </div>
            <div className="flex flex-wrap gap-1.5">
              {VOICE_EXAMPLES.map((ex) => (
                <span
                  key={ex}
                  className="text-[11px] font-bold px-2.5 py-1 rounded-full bg-[var(--md-surface-container-high)] text-[var(--md-on-surface-variant)]"
                >
                  “{ex}”
                </span>
              ))}
            </div>
          </div>
        </div>

        {/* Bottom Controls */}
        <div className="px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-[var(--md-outline-variant)]/50 bg-[var(--md-surface-container-low)] flex items-center gap-2">
          {phase === 'error' ? (
            <>
              <button
                type="button"
                onClick={beginListening}
                className="flex-1 py-2.5 px-4 rounded-xl bg-[var(--md-primary)] text-[var(--md-on-primary)] font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition"
              >
                <RotateCcw className="w-4 h-4" />
                <span>আবার বলুন</span>
              </button>
              <button
                type="button"
                onClick={handleCancel}
                className="py-2.5 px-4 rounded-xl bg-[var(--md-surface-container-highest)] text-[var(--md-on-surface)] font-bold text-xs sm:text-sm cursor-pointer"
              >
                বন্ধ করুন
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={handleManualDone}
                className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs sm:text-sm inline-flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 transition"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>বলা শেষ — খুঁজুন</span>
              </button>
              <button
                type="button"
                onClick={handleCancel}
                className="py-2.5 px-4 rounded-xl bg-[var(--md-surface-container-highest)] text-[var(--md-on-surface)] font-bold text-xs sm:text-sm cursor-pointer"
              >
                বাতিল
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
