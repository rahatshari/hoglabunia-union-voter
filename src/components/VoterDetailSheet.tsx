import React, { useEffect, useMemo, useState } from 'react';
import QRCode from 'qrcode';
import {
  ArrowLeft,
  Bookmark,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  MessageCircle,
  Phone,
  Printer,
  QrCode,
  Save,
  SlidersHorizontal,
  UserCheck,
  X,
} from 'lucide-react';
import { CandidateProfile, SupportTagType, Voter, VoterAnnotation } from '../types';
import {
  calculateAge,
  convertToEnglishNumbers,
  isMigrated,
} from '../lib/bengaliUtils';
import { useLockBodyScroll } from '../lib/useLockBodyScroll';
import {
  SUPPORT_TAGS_META,
  formatVoterShareText,
  getVoterAnnotation,
  toggleVoterStarred,
  toggleVoterVoted,
  upsertVoterAnnotation,
} from '../lib/voterTrackerStore';
import { applyVoterWardToCandidate, getActiveCandidate } from '../lib/voterSlipUtils';
import {
  drawThermalSlipToCanvas,
  getThermalDarknessThreshold,
  prepareCanvasForThermalPrinter,
  resolveSlipCustomSettings,
} from '../lib/thermalSlipRenderer';
import {
  autoConnectBluetoothPrinter,
  canvasToEscPosBytes,
  connectBluetoothPrinter,
  connectNativePrinterByAddress,
  getConnectedPrinter,
  isAndroidNativeBluetooth,
  listNativePairedPrinters,
  sendEscPosToPrinter,
} from '../lib/bluetoothPrinter';
import { ThermalPrintProgressModal, ThermalPrintStep } from './ThermalPrintProgressModal';

export type VoterDetailTab = 'info' | 'campaign' | 'qr';

interface VoterDetailSheetProps {
  voter: Voter | null;
  initialTab?: VoterDetailTab;
  annotationsMap: Record<string, VoterAnnotation>;
  allowSlipPrint?: boolean;
  onAnnotationsChanged: () => void;
  onClose: () => void;
  onOpenSlipModal?: (voter: Voter) => void;
  showToast: (msg: string) => void;
}

export const VoterDetailSheet: React.FC<VoterDetailSheetProps> = ({
  voter,
  initialTab = 'info',
  annotationsMap,
  allowSlipPrint = true,
  onAnnotationsChanged,
  onClose,
  onOpenSlipModal,
  showToast,
}) => {
  useLockBodyScroll(Boolean(voter));

  const [activeTab, setActiveTab] = useState<VoterDetailTab>(initialTab);
  const [qrDataUrl, setQrDataUrl] = useState<string>('');
  const [phoneInput, setPhoneInput] = useState<string>('');
  const [noteInput, setNoteInput] = useState<string>('');
  const [tagInput, setTagInput] = useState<SupportTagType>('');
  const [candidate, setCandidate] = useState<CandidateProfile>(() =>
    applyVoterWardToCandidate(getActiveCandidate(), voter)
  );

  // Instant 1-Tap Thermal Print State (matching YouTube Short!)
  const [printModalOpen, setPrintModalOpen] = useState(false);
  const [printStep, setPrintStep] = useState<ThermalPrintStep>('idle');
  const [printStatusText, setPrintStatusText] = useState('');
  const [printErrorText, setPrintErrorText] = useState<string | null>(null);
  const [printProgress, setPrintProgress] = useState(0);
  const [rollPreviewDataUrl, setRollPreviewDataUrl] = useState<string | null>(null);
  const [printSucceededBanner, setPrintSucceededBanner] = useState(false);

  const annotation = useMemo(
    () => (voter ? getVoterAnnotation(voter, annotationsMap) : undefined),
    [voter, annotationsMap]
  );

  useEffect(() => {
    setActiveTab(initialTab);
    setPrintSucceededBanner(false);
    if (voter) {
      setCandidate(applyVoterWardToCandidate(getActiveCandidate(), voter));
    }
  }, [initialTab, voter]);

  useEffect(() => {
    if (!voter) return;
    setPhoneInput(annotation?.phone || '');
    setNoteInput(annotation?.note || '');
    setTagInput(annotation?.supportTag || '');
  }, [voter, annotation]);

  useEffect(() => {
    if (!voter) return;
    const qrPayload = [
      `ক্রমিক: ${voter.serialNo || '-'}`,
      `নাম: ${voter.name || '-'}`,
      `ভোটার নং: ${voter.voterId || '-'}`,
      `পিতা: ${voter.fatherName || '-'}`,
      `মাতা: ${voter.motherName || '-'}`,
      `জন্ম: ${voter.dob || '-'}`,
      `গ্রাম: ${voter.villageName || '-'}`,
    ].join('\n');

    QRCode.toDataURL(qrPayload, {
      width: 260,
      margin: 2,
      color: { dark: '#0f172a', light: '#ffffff' },
    })
      .then((url) => setQrDataUrl(url))
      .catch(() => setQrDataUrl(''));
  }, [voter]);

  if (!voter) return null;

  const isMig = isMigrated(voter);
  const ageText = voter._age || calculateAge(voter.dob);
  const cs = resolveSlipCustomSettings(candidate);
  const candDisplayName = (candidate.candidateName || candidate.name || '').trim();
  const symCallout = (
    candidate.symbolCallout || `${candidate.symbolName || ''} মার্কায় ভোট দিন`
  ).trim();
  const resolvedGreeting =
    (candidate.greetingText && candidate.greetingText.trim()) ||
    (candDisplayName ? `${candDisplayName} এর সালাম নিন, ${symCallout}।` : symCallout);

  const richSlipShareText = [
    formatVoterShareText(voter),
    candidate.pollingCenter ? `🏫 কেন্দ্র: ${candidate.pollingCenter}` : '',
    candidate.wardNo ? `🔢 ওয়ার্ড: ${candidate.wardNo}` : '',
    !cs.voterOnlyMode && resolvedGreeting ? `\n🗳️ ${resolvedGreeting}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const copyText = (txt: string, label: string) => {
    if (navigator.clipboard && window.isSecureContext) {
      navigator.clipboard
        .writeText(txt)
        .then(() => showToast(`${label} কপি হয়েছে!`))
        .catch(() => showToast('কপি করা সম্ভব হয়নি'));
    } else {
      const ta = document.createElement('textarea');
      ta.value = txt;
      ta.style.position = 'fixed';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(`${label} কপি হয়েছে!`);
      } catch {}
      document.body.removeChild(ta);
    }
  };

  const handleWhatsAppShare = () => {
    const cleanPhone = convertToEnglishNumbers(phoneInput).replace(/\D/g, '');
    const waPhone =
      cleanPhone.length === 11 && cleanPhone.startsWith('01')
        ? `88${cleanPhone}`
        : cleanPhone.length >= 11
        ? cleanPhone
        : '';
    const url = waPhone
      ? `https://wa.me/${waPhone}?text=${encodeURIComponent(richSlipShareText)}`
      : `https://wa.me/?text=${encodeURIComponent(richSlipShareText)}`;
    import('../lib/nativeBridge').then(({ openExternalLink }) => {
      openExternalLink(url);
    });
  };

  const handleSmsShare = () => {
    const cleanPhone = convertToEnglishNumbers(phoneInput).replace(/\D/g, '');
    const smsUrl = cleanPhone
      ? `sms:${cleanPhone}?body=${encodeURIComponent(richSlipShareText)}`
      : `sms:?body=${encodeURIComponent(richSlipShareText)}`;
    import('../lib/nativeBridge').then(({ openExternalLink }) => {
      openExternalLink(smsUrl);
    });
  };

  const handleSystemShare = async () => {
    const { shareTextCrossPlatform } = await import('../lib/nativeBridge');
    await shareTextCrossPlatform(`ভোটার তথ্য - ${voter.name || ''}`, richSlipShareText, () =>
      copyText(richSlipShareText, 'ভোটার তথ্য')
    );
  };

  const handleSaveCampaignDetails = () => {
    upsertVoterAnnotation(voter, {
      phone: phoneInput.trim(),
      note: noteInput.trim(),
      supportTag: tagInput,
    });
    onAnnotationsChanged();
    showToast('ভোটার নোট ও ক্যাম্পেইন তথ্য সংরক্ষিত হয়েছে!');
  };

  // 1-Tap Instant Thermal Print directly from ভোটার তথ্য (just like the YouTube Video!)
  const handleInstantThermalPrint = async () => {
    if (!allowSlipPrint) {
      showToast('ভোটার স্লিপ প্রিন্ট অপশনটি বর্তমানে বন্ধ রয়েছে।');
      return;
    }

    setPrintSucceededBanner(false);
    setPrintErrorText(null);
    setPrintProgress(10);
    setPrintStep('ready');
    setPrintStatusText('প্রিন্টারে সংযোগ করা হচ্ছে...');
    setPrintModalOpen(true);

    try {
      const activeCand = getActiveCandidate();
      setCandidate(activeCand);
      const activeCs = resolveSlipCustomSettings(activeCand);

      // Step 2: Render HD preview + 1:1 ESC/POS canvas
      setPrintStep('rendering');
      setPrintStatusText('থার্মাল স্লিপ ছবি তৈরি হচ্ছে...');

      const hdPreviewCanvas = document.createElement('canvas');
      const hdMetrics = await drawThermalSlipToCanvas(hdPreviewCanvas, voter, activeCand, {
        pixelScale: 2,
        previewQuality: true,
      });
      const rotatedPreview = prepareCanvasForThermalPrinter(
        hdPreviewCanvas,
        hdMetrics.orientation
      );
      setRollPreviewDataUrl(rotatedPreview.toDataURL('image/png'));

      const printCanvas = document.createElement('canvas');
      const metrics = await drawThermalSlipToCanvas(printCanvas, voter, activeCand, {
        pixelScale: 1,
        previewQuality: false,
      });
      const rollReadyCanvas = prepareCanvasForThermalPrinter(
        printCanvas,
        metrics.orientation
      );
      const threshold = getThermalDarknessThreshold(activeCs.thermalDarkness);
      const escPosBytes = canvasToEscPosBytes(rollReadyCanvas, threshold);

      // Connect Bluetooth printer
      let printer = getConnectedPrinter();
      if (!printer) {
        printer = await autoConnectBluetoothPrinter();
      }
      if (!printer) {
        if (isAndroidNativeBluetooth()) {
          const listRes = listNativePairedPrinters();
          if (listRes.success && listRes.devices.length === 1) {
            printer = await connectNativePrinterByAddress(
              listRes.devices[0].address,
              listRes.devices[0].name
            );
          } else {
            // Multiple or zero paired devices -> open Slip Studio Bluetooth Picker cleanly
            setPrintModalOpen(false);
            if (onOpenSlipModal) {
              onClose();
              onOpenSlipModal(voter);
            }
            return;
          }
        } else {
          printer = await connectBluetoothPrinter();
        }
      }

      // Step 3: Send ESC/POS bytes to Bluetooth thermal printer
      setPrintStep('printing');
      setPrintStatusText(`"${printer.name}"-এ প্রিন্ট হচ্ছে...`);
      await sendEscPosToPrinter(printer, escPosBytes, (pct) => {
        setPrintProgress(pct);
      });

      setPrintStep('done');
      setPrintStatusText('প্রিন্ট সফল হয়েছে!');
      setPrintSucceededBanner(true);
      showToast('✅ ভোটার স্লিপ প্রিন্ট সফল হয়েছে!');
      setTimeout(() => {
        setPrintModalOpen(false);
      }, 950);
    } catch (err: any) {
      if (err?.name === 'NotFoundError') {
        setPrintModalOpen(false);
        return;
      }
      setPrintStep('error');
      setPrintErrorText(
        err?.message || 'ব্লুটুথ প্রিন্টারে সংযোগ পাওয়া যায়নি। প্রিন্টারটি অন আছে কিনা দেখুন।'
      );
    }
  };

  return (
    <>
      <div
        className="fixed inset-0 z-50 m3-sheet-backdrop flex items-end sm:items-center justify-center sm:p-4 touch-none"
        onClick={onClose}
      >
        <div
          className="m3-sheet w-full sm:max-w-lg max-h-[94dvh] flex flex-col overflow-hidden animate-sheet-up bottom-safe touch-auto"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="sm:hidden m3-drag-handle shrink-0" />

          {/* Clean Top Header Bar ("← ভোটার তথ্য" like YouTube Video + Customize & Bookmark) */}
          <div className="px-4 py-2.5 border-b border-[var(--md-outline-variant)]/50 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={onClose}
                className="m3-icon-btn !w-9 !h-9 shrink-0"
                aria-label="পিছনে যান"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <div className="min-w-0">
                <h3 className="text-base sm:text-lg font-black tracking-tight truncate">
                  ভোটার তথ্য
                </h3>
              </div>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {allowSlipPrint && onOpenSlipModal && (
                <button
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenSlipModal(voter);
                  }}
                  className="px-2.5 py-1.5 rounded-xl m3-tonal-container text-[11px] font-extrabold inline-flex items-center gap-1 cursor-pointer"
                  title="স্লিপ ডিজাইন, প্রার্থী ও থার্মাল সাইজ কাস্টমাইজ করুন"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5" />
                  <span>কাস্টমাইজ</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  const res = toggleVoterStarred(voter);
                  onAnnotationsChanged();
                  showToast(
                    res.starred ? 'বুকমার্ক তালিকায় যুক্ত হয়েছে' : 'বুকমার্ক সরানো হয়েছে'
                  );
                }}
                className={`m3-icon-btn !w-9 !h-9 ${
                  annotation?.starred ? 'text-amber-500 bg-amber-500/10' : ''
                }`}
                title="বুকমার্ক"
              >
                <Bookmark
                  className={`w-4.5 h-4.5 ${annotation?.starred ? 'fill-current' : ''}`}
                />
              </button>

              <button
                type="button"
                onClick={onClose}
                className="m3-icon-btn !w-9 !h-9"
                aria-label="বন্ধ করুন"
              >
                <X className="w-4.5 h-4.5" />
              </button>
            </div>
          </div>

          {/* 3 Clean M3 Tabs */}
          <div className="grid grid-cols-3 border-b border-[var(--md-outline-variant)]/50 bg-[var(--md-surface-container-low)] px-2 shrink-0">
            {[
              { id: 'info' as VoterDetailTab, label: 'ভোটার স্লিপ ও প্রিন্ট', icon: FileText },
              { id: 'campaign' as VoterDetailTab, label: 'নোট ও ট্র্যাকার', icon: UserCheck },
              { id: 'qr' as VoterDetailTab, label: 'QR কোড', icon: QrCode },
            ].map((t) => {
              const Icon = t.icon;
              const active = activeTab === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveTab(t.id)}
                  className={`py-2 px-1 flex items-center justify-center gap-1.5 text-[11px] font-bold relative transition cursor-pointer ${
                    active
                      ? 'text-[var(--md-primary)]'
                      : 'text-[var(--md-on-surface-variant)] hover:text-[var(--md-on-surface)]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="truncate">{t.label}</span>
                  {active && (
                    <span className="absolute bottom-0 left-3 right-3 h-[3px] rounded-t-full bg-[var(--md-primary)]" />
                  )}
                </button>
              );
            })}
          </div>

          {/* Scrollable Sheet Body */}
          <div className="p-3.5 sm:p-4 overflow-y-auto overscroll-contain space-y-3 flex-1">
            {activeTab === 'info' && (
              <div className="space-y-3">
                {/* =============================================================
                    TOP 3 ACTION BUTTONS ROW: PRINT | SMS | SHARE (Video Style!)
                    ============================================================= */}
                <div className="grid grid-cols-3 gap-2">
                  {allowSlipPrint ? (
                    <button
                      type="button"
                      onClick={handleInstantThermalPrint}
                      className="py-2.5 px-2 rounded-lg bg-slate-900 hover:bg-black text-white font-black text-xs sm:text-sm tracking-wide shadow-xs cursor-pointer active:scale-95 transition flex items-center justify-center gap-1.5"
                    >
                      <Printer className="w-4 h-4" />
                      <span>PRINT</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => copyText(richSlipShareText, 'ভোটার তথ্য')}
                      className="py-2.5 px-2 rounded-lg bg-slate-800 text-white font-black text-xs sm:text-sm tracking-wide cursor-pointer flex items-center justify-center gap-1.5"
                    >
                      <Copy className="w-4 h-4" />
                      <span>COPY</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleSmsShare}
                    className="py-2.5 px-2 rounded-lg bg-red-600 hover:bg-red-700 text-white font-black text-xs sm:text-sm tracking-wide shadow-xs cursor-pointer active:scale-95 transition flex items-center justify-center"
                  >
                    SMS
                  </button>

                  <button
                    type="button"
                    onClick={handleSystemShare}
                    className="py-2.5 px-2 rounded-lg bg-[#0f4c5c] hover:bg-[#0b3946] text-white font-black text-xs sm:text-sm tracking-wide shadow-xs cursor-pointer active:scale-95 transition flex items-center justify-center"
                  >
                    SHARE
                  </button>
                </div>

                {/* =============================================================
                    YOUTUBE VIDEO STYLE CAMPAIGN POSTER & VOTER SLIP CARD
                    ============================================================= */}
                <div className="rounded-xl border border-slate-300 bg-[#f7eef7] text-slate-900 overflow-hidden shadow-xs">
                  {/* Candidate Poster Hero Section (hidden if voterOnlyMode is enabled) */}
                  {!cs.voterOnlyMode && (
                    <div className="p-2.5 pb-2 space-y-2 bg-gradient-to-b from-[#fbf5fb] to-[#f4eaf6]">
                      <div className="flex items-stretch gap-2.5">
                        {/* Left: Candidate Portrait Photo */}
                        {cs.showCandidatePhoto && (
                          <div className="w-[38%] max-w-[145px] shrink-0 rounded-lg overflow-hidden bg-white/70 border border-slate-200/80 flex items-end justify-center">
                            <img
                              src={candidate.candidatePhotoUrl || './candidate-ataur.jpg'}
                              alt={candDisplayName}
                              className={`w-full h-[142px] sm:h-[156px] object-cover object-top ${
                                cs.thermalColorMode === 'bw' ? 'grayscale contrast-110' : ''
                              }`}
                            />
                          </div>
                        )}

                        {/* Right: Area Green Pill + Highlight Election Title + Symbol & Vote Callout */}
                        <div className="flex-1 min-w-0 flex flex-col justify-between py-0.5">
                          <div className="flex flex-col items-end gap-1">
                            <span className="inline-block px-2.5 py-0.5 rounded bg-emerald-800 text-white text-[11px] font-extrabold shadow-2xs">
                              {voter.villageName || candidate.voterArea || 'হোগলাবুনিয়া'}
                              {candidate.wardNo ? ` - ${candidate.wardNo}` : ''}
                            </span>

                            {(candidate.electionTitle || candidate.candidateBadge) && (
                              <div className="w-full flex items-center gap-1.5 justify-start mt-0.5">
                                {candidate.electionDateBadge ? (
                                  <span className="px-1.5 py-0.5 rounded bg-red-700 text-white font-black text-xs shrink-0">
                                    {candidate.electionDateBadge}
                                  </span>
                                ) : null}
                                <span className="text-xs sm:text-[13px] font-black text-red-800 leading-tight">
                                  {candidate.electionTitle || candidate.candidateBadge}
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Symbol Graphic + Bold Callout */}
                          <div className="flex flex-col items-center text-center my-1">
                            {cs.showSymbolPhoto && (
                              <img
                                src={candidate.symbolPhotoUrl || './symbol-horse.png'}
                                alt={candidate.symbolName}
                                className={`w-16 h-16 sm:w-20 sm:h-20 object-contain ${
                                  cs.thermalColorMode === 'bw' ? 'grayscale contrast-125' : ''
                                }`}
                              />
                            )}
                            <div className="text-sm sm:text-base font-black text-emerald-950 leading-tight mt-0.5">
                              {symCallout}
                            </div>
                          </div>
                        </div>
                      </div>

                      {/* Framed Boxed Greeting + Slogan Strip (exact match to video!) */}
                      <div className="border border-slate-500/80 bg-white/75 px-2.5 py-1.5 text-center space-y-0.5">
                        <div className="text-[11.5px] sm:text-xs font-bold text-slate-900 leading-snug">
                          {resolvedGreeting}
                        </div>
                        {cs.showSlogan && candidate.sloganText && (
                          <div className="text-xs sm:text-[13px] font-black text-slate-950 leading-snug">
                            {candidate.sloganText}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Dark Teal Polling Center Bar ("কেন্দ্রঃ ...") */}
                  <div className="bg-[#083b4c] text-white px-3 py-1.5 text-xs sm:text-[13px] font-extrabold leading-snug">
                    কেন্দ্রঃ {candidate.pollingCenter || voter.villageName || '-'}
                  </div>

                  {/* Clean Voter Details List (matching video labels & layout!) */}
                  <div className="px-3.5 py-2.5 space-y-1 text-[13px] sm:text-sm text-slate-900 bg-[#ece3f0]/75 font-semibold leading-snug">
                    <div>
                      <span className="text-slate-700">সিরিয়াল নাম্বারঃ </span>
                      <span className="font-black text-slate-950">{voter.serialNo || '-'}</span>
                    </div>
                    <div>
                      <span className="text-slate-700">নামঃ </span>
                      <span
                        className={`font-black text-slate-950 ${
                          isMig ? 'line-through text-red-700' : ''
                        }`}
                      >
                        {voter.name || '-'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <div>
                        <span className="text-slate-700">ভোটার নংঃ </span>
                        <span className="font-bold">{voter.voterId || '-'}</span>
                        <span className="text-slate-700">, লিঙ্গঃ </span>
                        <span className="font-bold">{voter.gender || '-'}</span>
                      </div>
                      {voter.voterId && (
                        <button
                          type="button"
                          onClick={() => copyText(voter.voterId || '', 'ভোটার নম্বর')}
                          className="text-[11px] px-2 py-0.5 rounded bg-white/80 hover:bg-white text-slate-800 border border-slate-300 font-bold cursor-pointer"
                        >
                          কপি
                        </button>
                      )}
                    </div>
                    <div>
                      <span className="text-slate-700">জন্ম তারিখঃ </span>
                      <span className="font-bold">
                        {voter.dob || '-'} {ageText ? `(${ageText})` : ''}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-700">পিতা/স্বামীঃ </span>
                      <span className="font-bold">{voter.fatherName || '-'}</span>
                    </div>
                    <div>
                      <span className="text-slate-700">মাতাঃ </span>
                      <span className="font-bold">{voter.motherName || '-'}</span>
                    </div>
                    <div>
                      <span className="text-slate-700">ঠিকানাঃ </span>
                      <span className="font-bold">
                        {voter.address || voter.villageName || '-'}
                      </span>
                    </div>
                    <div>
                      <span className="text-slate-700">এলাকাঃ </span>
                      <span className="font-bold">
                        {voter.villageName || candidate.voterArea || '-'}
                      </span>
                    </div>
                    {candidate.wardNo && (
                      <div>
                        <span className="text-slate-700">ওয়ার্ডঃ </span>
                        <span className="font-bold">{candidate.wardNo}</span>
                      </div>
                    )}
                  </div>

                  {/* Bright Green Success Strip right at bottom after printing (exact match to video!) */}
                  {printSucceededBanner && (
                    <div className="bg-[#16d13b] text-white px-3.5 py-2 text-xs sm:text-sm font-black tracking-wide animate-in fade-in duration-150">
                      প্রিন্ট সফল হয়েছে
                    </div>
                  )}
                </div>

                {/* Secondary Quick Actions: Voted Status, WhatsApp, & Full Slip Customizer */}
                <div className="flex items-center justify-between gap-2 pt-0.5 flex-wrap">
                  <button
                    type="button"
                    onClick={() => {
                      const res = toggleVoterVoted(voter);
                      onAnnotationsChanged();
                      showToast(
                        res.voted
                          ? '✅ ভোট প্রদান সম্পন্ন হিসেবে চিহ্নিত!'
                          : 'ভোট স্ট্যাটাস মুছে ফেলা হয়েছে'
                      );
                    }}
                    className={`px-3 py-2 rounded-xl text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition ${
                      annotation?.voted
                        ? 'bg-emerald-600 text-white'
                        : 'm3-btn-outlined'
                    }`}
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{annotation?.voted ? 'ভোট দিয়েছেন' : 'ভোট মার্ক'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleWhatsAppShare}
                    className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <MessageCircle className="w-3.5 h-3.5" />
                    <span>WhatsApp</span>
                  </button>

                  {allowSlipPrint && onOpenSlipModal && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenSlipModal(voter);
                      }}
                      className="flex-1 min-w-[150px] m3-btn-tonal py-2 px-3 rounded-xl text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      <SlidersHorizontal className="w-3.5 h-3.5" />
                      <span>প্রিন্ট প্রিভিউ ও কাস্টমাইজ</span>
                    </button>
                  )}
                </div>
              </div>
            )}

            {activeTab === 'campaign' && (
              <div className="space-y-4">
                <div className="space-y-2">
                  <label className="text-xs font-bold text-[var(--md-on-surface-variant)] block">
                    ক্যাম্পেইন ক্যাটাগরি / ট্যাগ নির্বাচন করুন
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => setTagInput('')}
                      className={`m3-chip ${tagInput === '' ? 'm3-chip-selected' : ''}`}
                    >
                      ট্যাগ নেই
                    </button>
                    {SUPPORT_TAGS_META.map((t) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => setTagInput(t.id)}
                        className={`m3-chip ${
                          tagInput === t.id ? 'm3-chip-selected ring-1 ring-[var(--md-primary)]' : ''
                        }`}
                      >
                        {t.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[var(--md-on-surface-variant)] block">
                    মোবাইল নম্বর (কল, SMS বা হোয়াটসঅ্যাপের জন্য)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="tel"
                      value={phoneInput}
                      onChange={(e) => setPhoneInput(e.target.value)}
                      placeholder="যেমন: 017XXXXXXXX"
                      className="m3-input flex-1"
                    />
                    {phoneInput.trim() && (
                      <a
                        href={`tel:${convertToEnglishNumbers(phoneInput.trim())}`}
                        className="m3-btn-primary-tonal px-4 flex items-center gap-1.5 text-xs"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>কল</span>
                      </a>
                    )}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="text-xs font-bold text-[var(--md-on-surface-variant)] block">
                    ব্যক্তিগত নোট / বাড়ির পরিচিতি
                  </label>
                  <textarea
                    rows={3}
                    value={noteInput}
                    onChange={(e) => setNoteInput(e.target.value)}
                    placeholder="যেমন: মসজিদ বাড়ির উত্তর পাশে, সকালে কেন্দ্রে আসবেন..."
                    className="m3-input w-full resize-none"
                  />
                </div>

                <button
                  type="button"
                  onClick={handleSaveCampaignDetails}
                  className="w-full m3-btn-filled py-3 px-4 text-xs sm:text-sm flex items-center justify-center gap-2"
                >
                  <Save className="w-4 h-4" />
                  <span>ক্যাম্পেইন নোট ও নম্বর সংরক্ষণ করুন</span>
                </button>
              </div>
            )}

            {activeTab === 'qr' && (
              <div className="flex flex-col items-center text-center space-y-4 py-2">
                <div className="bg-white p-4 rounded-3xl border border-[var(--md-outline-variant)] shadow-sm">
                  {qrDataUrl ? (
                    <img
                      src={qrDataUrl}
                      alt="Voter QR Code"
                      className="w-52 h-52 object-contain"
                    />
                  ) : (
                    <div className="w-52 h-52 flex items-center justify-center text-xs text-slate-400">
                      QR তৈরি হচ্ছে...
                    </div>
                  )}
                </div>
                <div className="space-y-1">
                  <h4 className="text-sm font-extrabold">{voter.name}</h4>
                  <p className="text-xs text-[var(--md-on-surface-variant)]">
                    অন্য মোবাইলের ক্যামেরা বা স্ক্যানার দিয়ে স্ক্যান করলে সম্পূর্ণ ভোটার তথ্য দেখা যাবে
                  </p>
                </div>
                {qrDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      const fileName = `voter_qr_${voter.serialNo || 'card'}.png`;
                      import('../lib/nativeBridge').then(({ saveDataUrlFileCrossPlatform }) => {
                        saveDataUrlFileCrossPlatform(qrDataUrl, fileName, 'image/png');
                        showToast('QR কোড ইমেজ ডাউনলোড হয়েছে!');
                      });
                    }}
                    className="m3-btn-primary-tonal px-5 py-2.5 text-xs flex items-center gap-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>QR ইমেজ ডাউনলোড করুন</span>
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Sleek Dark 3-Step Animated Thermal Print Overlay (প্রস্তুত • ছবি তৈরি • প্রিন্ট) */}
      <ThermalPrintProgressModal
        isOpen={printModalOpen}
        step={printStep}
        statusText={printStatusText}
        progressPercent={printProgress}
        slipPreviewDataUrl={rollPreviewDataUrl}
        errorText={printErrorText}
        onClose={() => setPrintModalOpen(false)}
        onOpenBluetoothSetup={() => {
          setPrintModalOpen(false);
          if (onOpenSlipModal) {
            onClose();
            onOpenSlipModal(voter);
          }
        }}
      />
    </>
  );
};
