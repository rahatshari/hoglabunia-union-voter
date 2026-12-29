/**
 * Cross-platform bridge for Android Native WebView (`window.AndroidNative`) + Standard Web APIs.
 * Ensures Voice Search (streaming + multi-alternatives), File Downloads (CSV/JSON/JPG/PNG),
 * Native JPG Image Share Sheet (WhatsApp & other apps), and External links work reliably
 * in both the Android APK and mobile/desktop browsers.
 */

export function getNativeBridge(): any {
  if (typeof window !== 'undefined' && (window as any).AndroidNative) {
    return (window as any).AndroidNative;
  }
  return null;
}

export function openExternalLink(url: string): void {
  const native = getNativeBridge();
  if (native && typeof native.openExternalUrl === 'function') {
    try {
      native.openExternalUrl(url);
      return;
    } catch {
      // fallback below
    }
  }
  if (typeof window !== 'undefined') {
    window.open(url, '_blank', 'noopener,noreferrer');
  }
}

export async function shareTextCrossPlatform(
  title: string,
  text: string,
  onFallbackCopy?: () => void
): Promise<void> {
  const native = getNativeBridge();
  if (native && typeof native.shareText === 'function') {
    try {
      native.shareText(title, text);
      return;
    } catch {
      // fallback below
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text });
      return;
    } catch (err: any) {
      if (err?.name === 'AbortError') return;
    }
  }

  if (onFallbackCopy) {
    onFallbackCopy();
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

function dataUrlToBlob(dataUrl: string, fallbackMime = 'image/jpeg'): Blob {
  const commaIdx = dataUrl.indexOf(',');
  const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const mimeMatch = header.match(/data:([^;]+);/i);
  const mime = mimeMatch ? mimeMatch[1] : fallbackMime;
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mime });
}

export function saveTextFileCrossPlatform(
  content: string,
  fileName: string,
  mimeType: string
): boolean {
  const native = getNativeBridge();
  if (native && typeof native.saveBase64File === 'function') {
    try {
      const encoder = new TextEncoder();
      const b64 = uint8ToBase64(encoder.encode(content));
      return Boolean(native.saveBase64File(b64, fileName, mimeType));
    } catch {
      // fallback to browser blob download
    }
  }

  if (typeof document === 'undefined') return false;
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
  return true;
}

export function saveDataUrlFileCrossPlatform(
  dataUrl: string,
  fileName: string,
  mimeType = 'image/jpeg'
): boolean {
  const native = getNativeBridge();
  if (native && typeof native.saveBase64File === 'function') {
    try {
      const commaIdx = dataUrl.indexOf(',');
      const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      return Boolean(native.saveBase64File(b64, fileName, mimeType));
    } catch {
      // fallback below
    }
  }

  if (typeof document === 'undefined') return false;
  const link = document.createElement('a');
  link.href = dataUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  return true;
}

export type ImageShareOutcome = 'native' | 'web_share' | 'downloaded' | 'cancelled';

/**
 * Shares a JPG/PNG image DataURL to WhatsApp and other apps:
 * 1. Inside Android APK: uses `AndroidNative.shareBase64Image` (FileProvider + ACTION_SEND image/jpeg).
 * 2. On Mobile Chrome / Safari / Edge: uses Web Share API with `files: [File]`.
 * 3. On Desktop browsers without File Share API: saves the JPG directly so user can send it.
 */
export async function shareImageDataUrlCrossPlatform(
  dataUrl: string,
  fileName: string,
  mimeType = 'image/jpeg',
  title = 'ভোটার স্লিপ',
  captionText = ''
): Promise<ImageShareOutcome> {
  const native = getNativeBridge();
  if (native && typeof native.shareBase64Image === 'function') {
    try {
      const commaIdx = dataUrl.indexOf(',');
      const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
      const ok = Boolean(native.shareBase64Image(b64, fileName, mimeType, title, captionText));
      if (ok) return 'native';
    } catch {
      // fall through to Web Share / download fallback
    }
  }

  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    typeof File !== 'undefined'
  ) {
    try {
      const blob = dataUrlToBlob(dataUrl, mimeType);
      const file = new File([blob], fileName, { type: mimeType });
      const shareData: ShareData = {
        files: [file],
        title,
        ...(captionText ? { text: captionText } : {}),
      };
      if (typeof navigator.canShare !== 'function' || navigator.canShare({ files: [file] })) {
        await navigator.share(shareData);
        return 'web_share';
      }
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return 'cancelled';
      }
      // fall back to direct JPG download if Web Share API rejects file sharing
    }
  }

  saveDataUrlFileCrossPlatform(dataUrl, fileName, mimeType);
  return 'downloaded';
}

export interface VoiceInputCallbacks {
  onStart?: () => void;
  onReady?: () => void;
  onPartial?: (interimText: string) => void;
  onVolume?: (level: number) => void;
  onProcessing?: () => void;
  onResult: (transcript: string, alternatives: string[]) => void;
  onError?: (msg: string, cancelled?: boolean) => void;
  onEnd?: () => void;
}

export interface VoiceInputController {
  stop: () => void;
  cancel: () => void;
}

function mapWebSpeechErrorToBengali(errorCode: string): { message: string; cancelled: boolean } {
  switch (errorCode) {
    case 'aborted':
      return { message: 'ভয়েস সার্চ বাতিল করা হয়েছে', cancelled: true };
    case 'no-speech':
      return {
        message: 'কোনো কথা শোনা যায়নি — মাইকের কাছে স্পষ্ট করে আবার বলুন',
        cancelled: false,
      };
    case 'not-allowed':
    case 'service-not-allowed':
      return {
        message: 'মাইক্রোফোন অনুমতি বন্ধ আছে — ব্রাউজার/অ্যাপ সেটিংস থেকে Allow করুন',
        cancelled: false,
      };
    case 'audio-capture':
      return {
        message: 'ডিভাইসে মাইক্রোফোন পাওয়া যায়নি বা অন্য অ্যাপে ব্যবহৃত হচ্ছে',
        cancelled: false,
      };
    case 'network':
      return {
        message: 'ভয়েস সার্চের জন্য ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন',
        cancelled: false,
      };
    default:
      return {
        message: 'ভয়েস বুঝতে সমস্যা হয়েছে, মাইকের কাছে স্পষ্ট করে আবার চেষ্টা করুন',
        cancelled: false,
      };
  }
}

export function startBengaliVoiceInput(callbacks: VoiceInputCallbacks): VoiceInputController {
  const noopController: VoiceInputController = { stop: () => {}, cancel: () => {} };
  if (typeof window === 'undefined') return noopController;

  // 1. Prefer Android Native Speech Recognizer inside Android APK WebView
  const native = getNativeBridge();
  if (native && typeof native.startVoiceRecognition === 'function') {
    let finished = false;
    let lastPartial = '';

    const cleanup = () => {
      window.removeEventListener('voter_native_voice_ready', onNativeReady);
      window.removeEventListener('voter_native_voice_rms', onNativeRms);
      window.removeEventListener('voter_native_voice_partial', onNativePartial);
      window.removeEventListener('voter_native_voice_processing', onNativeProcessing);
      window.removeEventListener('voter_native_voice_result', onNativeResult);
      window.removeEventListener('voter_native_voice_error', onNativeError);
    };

    const onNativeReady = () => {
      if (finished) return;
      callbacks.onReady?.();
    };
    const onNativeRms = (e: Event) => {
      if (finished) return;
      const lvl = Number((e as CustomEvent)?.detail?.level ?? 0);
      if (Number.isFinite(lvl)) callbacks.onVolume?.(Math.max(0, Math.min(1, lvl)));
    };
    const onNativePartial = (e: Event) => {
      if (finished) return;
      const txt = String((e as CustomEvent)?.detail?.text || '').trim();
      if (txt) {
        lastPartial = txt;
        callbacks.onPartial?.(txt);
      }
    };
    const onNativeProcessing = () => {
      if (finished) return;
      callbacks.onProcessing?.();
    };
    const onNativeResult = (e: Event) => {
      if (finished) return;
      finished = true;
      cleanup();
      const detail = (e as CustomEvent)?.detail || {};
      const rawAlts: string[] = Array.isArray(detail.alternatives)
        ? detail.alternatives.map((s: any) => String(s || '').trim()).filter(Boolean)
        : [];
      const text = String(detail.text || rawAlts[0] || lastPartial || '').trim();
      const alts = text
        ? [text, ...rawAlts.filter((a) => a !== text)].slice(0, 5)
        : rawAlts.slice(0, 5);
      callbacks.onEnd?.();
      if (text) {
        callbacks.onResult(text, alts);
      } else {
        callbacks.onError?.('কোনো কথা শোনা যায়নি, আবার চেষ্টা করুন', false);
      }
    };
    const onNativeError = (e: Event) => {
      if (finished) return;
      finished = true;
      cleanup();
      const detail = (e as CustomEvent)?.detail || {};
      const cancelled = Boolean(detail.cancelled);
      // If user already spoke partial words before timeout, deliver them seamlessly instead of failing!
      if (!cancelled && lastPartial) {
        callbacks.onEnd?.();
        callbacks.onResult(lastPartial, [lastPartial]);
        return;
      }
      callbacks.onEnd?.();
      const msg = String(detail.message || 'ভয়েস বুঝতে সমস্যা হয়েছে, আবার চেষ্টা করুন');
      callbacks.onError?.(msg, cancelled);
    };

    window.addEventListener('voter_native_voice_ready', onNativeReady);
    window.addEventListener('voter_native_voice_rms', onNativeRms);
    window.addEventListener('voter_native_voice_partial', onNativePartial);
    window.addEventListener('voter_native_voice_processing', onNativeProcessing);
    window.addEventListener('voter_native_voice_result', onNativeResult);
    window.addEventListener('voter_native_voice_error', onNativeError);

    try {
      callbacks.onStart?.();
      native.startVoiceRecognition('bn-BD');
      return {
        stop: () => {
          try {
            if (typeof native.stopVoiceRecognition === 'function') {
              native.stopVoiceRecognition();
            }
          } catch {}
        },
        cancel: () => {
          if (finished) return;
          finished = true;
          cleanup();
          try {
            if (typeof native.cancelVoiceRecognition === 'function') {
              native.cancelVoiceRecognition();
            }
          } catch {}
          callbacks.onEnd?.();
        },
      };
    } catch {
      finished = true;
      cleanup();
      callbacks.onEnd?.();
    }
  }

  // 2. Standard Web Speech API (Chrome / Edge / Mobile Web) with Live Interim Words + Top 5 Alternatives
  const SpeechRecognition =
    (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
  if (!SpeechRecognition) {
    callbacks.onError?.(
      'এই ব্রাউজারে ভয়েস সার্চ সাপোর্ট নেই (Chrome বা Android অ্যাপ ব্যবহার করুন)',
      false
    );
    return noopController;
  }

  try {
    const recognition = new SpeechRecognition();
    recognition.lang = 'bn-BD';
    recognition.interimResults = true;
    recognition.continuous = false;
    recognition.maxAlternatives = 5;

    let finished = false;
    let cancelledByUser = false;
    let latestInterim = '';
    let finalAlternatives: string[] = [];

    const finishWithResult = (alts: string[]) => {
      if (finished) return;
      finished = true;
      callbacks.onEnd?.();
      const cleaned = alts.map((s) => s.trim()).filter(Boolean);
      const unique = Array.from(new Set(cleaned)).slice(0, 5);
      if (unique.length > 0) {
        callbacks.onResult(unique[0], unique);
      } else if (!cancelledByUser) {
        callbacks.onError?.('কোনো কথা শোনা যায়নি — মাইকের কাছে স্পষ্ট করে আবার বলুন', false);
      }
    };

    callbacks.onStart?.();

    recognition.onaudiostart = () => {
      if (!finished) callbacks.onReady?.();
    };

    recognition.onspeechend = () => {
      if (!finished) callbacks.onProcessing?.();
    };

    recognition.onresult = (event: any) => {
      if (finished) return;
      let interimBuf = '';
      let foundFinal = false;
      const alts: string[] = [];

      for (let i = event.resultIndex || 0; i < (event.results?.length || 0); i++) {
        const res = event.results[i];
        if (!res) continue;
        if (res.isFinal) {
          foundFinal = true;
          for (let j = 0; j < res.length; j++) {
            const t = String(res[j]?.transcript || '').trim();
            if (t && !alts.includes(t)) alts.push(t);
          }
        } else {
          const t = String(res[0]?.transcript || '').trim();
          if (t) interimBuf = interimBuf ? `${interimBuf} ${t}` : t;
        }
      }

      if (interimBuf) {
        latestInterim = interimBuf;
        callbacks.onPartial?.(interimBuf);
      }

      if (foundFinal && alts.length > 0) {
        finalAlternatives = alts;
        finishWithResult(alts);
      }
    };

    recognition.onerror = (event: any) => {
      if (finished) return;
      const errCode = String(event?.error || '');
      const mapped = mapWebSpeechErrorToBengali(errCode);
      if (!cancelledByUser && !mapped.cancelled && latestInterim) {
        finishWithResult([latestInterim]);
        return;
      }
      finished = true;
      callbacks.onEnd?.();
      callbacks.onError?.(mapped.message, cancelledByUser || mapped.cancelled);
    };

    recognition.onend = () => {
      if (finished) return;
      if (finalAlternatives.length > 0) {
        finishWithResult(finalAlternatives);
      } else if (!cancelledByUser && latestInterim) {
        finishWithResult([latestInterim]);
      } else {
        finished = true;
        callbacks.onEnd?.();
        if (!cancelledByUser) {
          callbacks.onError?.('কোনো কথা শোনা যায়নি — আবার চেষ্টা করুন', false);
        }
      }
    };

    recognition.start();

    return {
      stop: () => {
        try {
          recognition.stop();
        } catch {}
      },
      cancel: () => {
        cancelledByUser = true;
        if (!finished) {
          finished = true;
          try {
            recognition.abort();
          } catch {}
          callbacks.onEnd?.();
        }
      },
    };
  } catch {
    callbacks.onEnd?.();
    callbacks.onError?.('ভয়েস সার্চ চালু করা যায়নি', false);
    return noopController;
  }
}
