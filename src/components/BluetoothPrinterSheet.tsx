import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bluetooth,
  BluetoothConnected,
  BluetoothOff,
  BluetoothSearching,
  CheckCircle2,
  Loader2,
  Printer,
  RefreshCw,
  Settings,
  ShieldAlert,
  Sparkles,
  Unplug,
  X,
} from 'lucide-react';
import {
  BluetoothErrorCode,
  BluetoothPrinterDevice,
  BluetoothPrinterError,
  DiscoveredBluetoothDevice,
  NativeBluetoothListResult,
  PairedBluetoothDevice,
  connectBluetoothPrinter,
  connectNativePrinterByAddress,
  createTestPrintEscPosBytes,
  disconnectBluetoothPrinter,
  getConnectedPrinter,
  getSavedPreferredPrinter,
  isAndroidNativeBluetooth,
  isBluetoothSupported,
  listNativePairedPrinters,
  openAndroidBluetoothSettings,
  pairAndConnectNativePrinter,
  requestAndroidBluetoothPermissions,
  requestEnableAndroidBluetooth,
  sendEscPosToPrinter,
  startNativeBluetoothScan,
  stopNativeBluetoothScan,
} from '../lib/bluetoothPrinter';
import { convertToBengaliNumbers } from '../lib/bengaliUtils';

interface BluetoothPrinterSheetProps {
  isOpen: boolean;
  onClose: () => void;
  connectedDevice: BluetoothPrinterDevice | null;
  onConnectedChange: (device: BluetoothPrinterDevice | null) => void;
  onShowNotice?: (msg: string) => void;
  initialError?: { code?: string; message: string } | null;
}

export const BluetoothPrinterSheet: React.FC<BluetoothPrinterSheetProps> = ({
  isOpen,
  onClose,
  connectedDevice,
  onConnectedChange,
  onShowNotice,
  initialError = null,
}) => {
  const [nativeList, setNativeList] = useState<NativeBluetoothListResult | null>(null);
  const [discoveredMap, setDiscoveredMap] = useState<Record<string, DiscoveredBluetoothDevice>>({});
  const [isScanning, setIsScanning] = useState(false);
  const [connectingAddress, setConnectingAddress] = useState<string | null>(null);
  const [isWebConnecting, setIsWebConnecting] = useState(false);
  const [isTestingPrint, setIsTestingPrint] = useState(false);
  const [errorState, setErrorState] = useState<{ code?: string; message: string } | null>(
    initialError
  );

  const isNative = isAndroidNativeBluetooth();
  const savedPref = useMemo(
    () => getSavedPreferredPrinter(),
    [isOpen, connectedDevice?.address, nativeList]
  );

  const refreshPairedDevices = useCallback(() => {
    if (!isAndroidNativeBluetooth()) return null;
    const res = listNativePairedPrinters();
    setNativeList(res);
    if (res.success || res.errorCode === 'NO_PAIRED_DEVICES') {
      setErrorState((prev) =>
        prev?.code === 'PERMISSION_DENIED' || prev?.code === 'BLUETOOTH_DISABLED' ? null : prev
      );
    }
    return res;
  }, []);

  useEffect(() => {
    setErrorState(initialError);
  }, [initialError]);

  useEffect(() => {
    if (!isOpen) {
      stopNativeBluetoothScan();
      setIsScanning(false);
      return;
    }

    const live = getConnectedPrinter();
    if (live?.address !== connectedDevice?.address || Boolean(live) !== Boolean(connectedDevice)) {
      onConnectedChange(live);
    }

    if (isAndroidNativeBluetooth()) {
      const res = refreshPairedDevices();
      // If Bluetooth is enabled and no paired thermal printer exists yet, auto-start nearby scan smoothly
      if (res && res.bluetoothEnabled && res.permissionGranted && res.devices.length === 0) {
        const scanRes = startNativeBluetoothScan();
        if (scanRes.success) {
          setIsScanning(true);
        }
      }
    }

    const onBtStateChanged = () => {
      const updated = refreshPairedDevices();
      if (updated?.bluetoothEnabled) {
        setErrorState(null);
      }
    };

    const onPermissionsUpdated = () => {
      refreshPairedDevices();
    };

    const onScanState = (e: Event) => {
      const scanning = Boolean((e as CustomEvent)?.detail?.scanning);
      setIsScanning(scanning);
    };

    const onDeviceFound = (e: Event) => {
      const detail = (e as CustomEvent)?.detail as DiscoveredBluetoothDevice | undefined;
      if (!detail || !detail.address) return;
      const key = detail.address.toUpperCase();
      setDiscoveredMap((prev) => ({
        ...prev,
        [key]: {
          name: detail.name || `Bluetooth (${detail.address})`,
          address: detail.address,
          bonded: Boolean(detail.bonded),
          isLikelyPrinter: Boolean(detail.isLikelyPrinter),
        },
      }));
    };

    const onBondState = () => {
      refreshPairedDevices();
    };

    const onPrinterStatus = (e: Event) => {
      const printer = ((e as CustomEvent)?.detail?.printer as BluetoothPrinterDevice | null) ?? null;
      onConnectedChange(printer);
      if (printer) {
        setConnectingAddress(null);
      }
    };

    window.addEventListener('voter_bt_state_changed', onBtStateChanged);
    window.addEventListener('voter_bt_permissions_updated', onPermissionsUpdated);
    window.addEventListener('voter_bt_scan_state', onScanState);
    window.addEventListener('voter_bt_device_found', onDeviceFound);
    window.addEventListener('voter_bt_bond_state', onBondState);
    window.addEventListener('voter_bt_printer_status', onPrinterStatus);

    return () => {
      stopNativeBluetoothScan();
      window.removeEventListener('voter_bt_state_changed', onBtStateChanged);
      window.removeEventListener('voter_bt_permissions_updated', onPermissionsUpdated);
      window.removeEventListener('voter_bt_scan_state', onScanState);
      window.removeEventListener('voter_bt_device_found', onDeviceFound);
      window.removeEventListener('voter_bt_bond_state', onBondState);
      window.removeEventListener('voter_bt_printer_status', onPrinterStatus);
    };
  }, [isOpen, refreshPairedDevices]);

  const pairedDevices = useMemo(() => {
    const list = nativeList?.devices || [];
    const savedAddr = (savedPref?.address || '').toLowerCase();
    return [...list].sort((a, b) => {
      const aSaved = a.address.toLowerCase() === savedAddr ? 1 : 0;
      const bSaved = b.address.toLowerCase() === savedAddr ? 1 : 0;
      if (aSaved !== bSaved) return bSaved - aSaved;
      const aPrinter = a.isLikelyPrinter ? 1 : 0;
      const bPrinter = b.isLikelyPrinter ? 1 : 0;
      if (aPrinter !== bPrinter) return bPrinter - aPrinter;
      return a.name.localeCompare(b.name);
    });
  }, [nativeList?.devices, savedPref?.address]);

  const nearbyUnpairedDevices = useMemo(() => {
    const pairedSet = new Set(pairedDevices.map((d) => d.address.toUpperCase()));
    return Object.values(discoveredMap)
      .filter((d) => !pairedSet.has(d.address.toUpperCase()) && !d.bonded)
      .sort((a, b) => {
        if (a.isLikelyPrinter !== b.isLikelyPrinter) return a.isLikelyPrinter ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
  }, [discoveredMap, pairedDevices]);

  if (!isOpen) return null;

  const activeErrorCode: BluetoothErrorCode =
    (errorState?.code as BluetoothErrorCode) || nativeList?.errorCode || '';
  const activeErrorMsg =
    errorState?.message ||
    (nativeList && !nativeList.success && nativeList.errorCode !== 'NO_PAIRED_DEVICES'
      ? nativeList.error
      : '');

  const handleToggleScan = () => {
    if (isScanning) {
      stopNativeBluetoothScan();
      setIsScanning(false);
      return;
    }
    setDiscoveredMap({});
    setErrorState(null);
    const res = startNativeBluetoothScan();
    if (res.success) {
      setIsScanning(true);
    } else if (res.error) {
      setErrorState({ code: res.errorCode, message: res.error });
    }
  };

  const handleConnectPaired = async (dev: PairedBluetoothDevice) => {
    stopNativeBluetoothScan();
    setIsScanning(false);
    setConnectingAddress(dev.address);
    setErrorState(null);
    try {
      const connected = await connectNativePrinterByAddress(dev.address, dev.name);
      onConnectedChange(connected);
      onShowNotice?.(`✅ "${connected.name}" প্রিন্টারের সাথে সফলভাবে কানেক্ট হয়েছে!`);
      onClose();
    } catch (err: any) {
      const code = err instanceof BluetoothPrinterError ? err.code : 'CONNECT_FAILED';
      const msg =
        err?.message || 'প্রিন্টারে কানেক্ট করা যায়নি। প্রিন্টারটি অন আছে ও কাছাকাছি আছে কিনা দেখুন।';
      setErrorState({ code, message: msg });
    } finally {
      setConnectingAddress(null);
    }
  };

  const handlePairAndConnectDiscovered = async (dev: DiscoveredBluetoothDevice) => {
    stopNativeBluetoothScan();
    setIsScanning(false);
    setConnectingAddress(dev.address);
    setErrorState(null);
    try {
      const connected = await pairAndConnectNativePrinter(dev.address, dev.name);
      refreshPairedDevices();
      onConnectedChange(connected);
      onShowNotice?.(`✅ "${connected.name}" পেয়ার ও কানেক্ট সফল হয়েছে!`);
      onClose();
    } catch (err: any) {
      const code = err instanceof BluetoothPrinterError ? err.code : 'CONNECT_FAILED';
      const msg =
        err?.message || 'পেয়ার ও কানেক্ট সম্পন্ন হয়নি। পিন চাইলে 0000 অথবা 1234 দিন।';
      setErrorState({ code, message: msg });
    } finally {
      setConnectingAddress(null);
    }
  };

  const handleWebBluetoothConnect = async () => {
    setIsWebConnecting(true);
    setErrorState(null);
    try {
      const dev = await connectBluetoothPrinter();
      onConnectedChange(dev);
      onShowNotice?.(`✅ "${dev.name}" প্রিন্টারের সাথে সফলভাবে কানেক্ট হয়েছে!`);
      onClose();
    } catch (err: any) {
      if (err?.name !== 'NotFoundError') {
        setErrorState({
          code: err instanceof BluetoothPrinterError ? err.code : 'CONNECT_FAILED',
          message: err?.message || 'প্রিন্টারের ব্লুটুথ অন রাখুন এবং আবার চেষ্টা করুন।',
        });
      }
    } finally {
      setIsWebConnecting(false);
    }
  };

  const handleDisconnect = async () => {
    await disconnectBluetoothPrinter();
    onConnectedChange(null);
    setErrorState(null);
    onShowNotice?.('ব্লুটুথ প্রিন্টার ডিসকানেক্ট করা হয়েছে।');
  };

  const handleTestPrint = async () => {
    const printer = connectedDevice || getConnectedPrinter();
    if (!printer) return;
    setIsTestingPrint(true);
    setErrorState(null);
    try {
      const bytes = createTestPrintEscPosBytes(printer.name);
      await sendEscPosToPrinter(printer, bytes);
      onShowNotice?.(`✅ "${printer.name}"-এ টেস্ট প্রিন্ট সফল হয়েছে!`);
    } catch (err: any) {
      const code = err instanceof BluetoothPrinterError ? err.code : 'PRINT_FAILED';
      setErrorState({
        code,
        message: err?.message || 'টেস্ট প্রিন্ট ব্যর্থ হয়েছে। প্রিন্টারটি অন আছে কিনা দেখুন।',
      });
    } finally {
      setIsTestingPrint(false);
    }
  };

  return (
    <div
      data-testid="bluetooth-picker-panel"
      role="dialog"
      aria-modal="true"
      aria-label="ব্লুটুথ থার্মাল প্রিন্টার সংযোগ"
      className="fixed inset-0 z-[280] flex items-end sm:items-center justify-center bg-slate-950/65 backdrop-blur-[2px] p-0 sm:p-4 animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md max-h-[88vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl border border-slate-200 flex flex-col overflow-hidden text-slate-800"
      >
        {/* Header */}
        <div className="bg-gradient-to-r from-emerald-900 via-teal-900 to-slate-900 text-white px-4 py-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-400/20 border border-emerald-300/35 flex items-center justify-center shrink-0">
              {connectedDevice ? (
                <BluetoothConnected className="w-5 h-5 text-emerald-300" />
              ) : isScanning ? (
                <BluetoothSearching className="w-5 h-5 text-amber-300 animate-pulse" />
              ) : (
                <Bluetooth className="w-5 h-5 text-emerald-200" />
              )}
            </div>
            <div className="min-w-0">
              <h3 className="text-sm sm:text-base font-black tracking-tight truncate">
                স্মার্ট ব্লুটুথ প্রিন্টার ম্যানেজার
              </h3>
              <p className="text-[11px] text-emerald-200/90 truncate">
                {connectedDevice
                  ? `সংযুক্ত ও প্রিন্টের জন্য প্রস্তুত`
                  : isScanning
                  ? 'আশেপাশের ব্লুটুথ প্রিন্টার স্ক্যান হচ্ছে...'
                  : '৫৮মিমি / ৮০মিমি থার্মাল প্রিন্টার দ্রুত সংযোগ'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="ব্লুটুথ প্যানেল বন্ধ করুন"
            className="w-8 h-8 rounded-full bg-white/15 hover:bg-white/25 text-white flex items-center justify-center cursor-pointer transition shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-4 space-y-3.5 text-xs">
          {/* 1. Active Connected Printer Card */}
          {connectedDevice && (
            <div className="bg-gradient-to-br from-emerald-50 to-teal-50 border-2 border-emerald-300 rounded-2xl p-3.5 space-y-2.5 shadow-2xs">
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-emerald-600 text-white flex items-center justify-center shrink-0">
                    <Printer className="w-4.5 h-4.5" />
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
                      <span className="text-[10px] font-black uppercase text-emerald-800 tracking-wide">
                        সংযুক্ত ও প্রস্তুত
                      </span>
                    </div>
                    <div className="font-black text-sm text-emerald-950 truncate">
                      {connectedDevice.name}
                    </div>
                    {connectedDevice.address && (
                      <div className="text-[10px] font-mono text-emerald-700">
                        MAC: {connectedDevice.address}
                      </div>
                    )}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleDisconnect}
                  className="px-2.5 py-1.5 rounded-xl bg-white hover:bg-rose-50 border border-rose-200 text-rose-600 font-extrabold text-[11px] inline-flex items-center gap-1 cursor-pointer shrink-0 transition"
                >
                  <Unplug className="w-3.5 h-3.5" />
                  <span>ডিসকানেক্ট</span>
                </button>
              </div>

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="button"
                  disabled={isTestingPrint}
                  onClick={handleTestPrint}
                  className="flex-1 py-2 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  {isTestingPrint ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>টেস্ট প্রিন্ট হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>টেস্ট প্রিন্ট করুন</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="py-2 px-3.5 rounded-xl bg-white hover:bg-emerald-100 border border-emerald-300 text-emerald-900 font-extrabold text-xs cursor-pointer transition"
                >
                  ✓ স্লিপে ফিরুন
                </button>
              </div>
            </div>
          )}

          {/* 2. Quick 1-Tap Action Prompts for Bluetooth OFF or Permission Needed */}
          {isNative && activeErrorCode === 'PERMISSION_DENIED' && (
            <div className="bg-indigo-50 border-2 border-indigo-200 rounded-2xl p-3.5 space-y-2.5">
              <div className="flex items-start gap-2.5">
                <ShieldAlert className="w-5 h-5 text-indigo-700 shrink-0 mt-0.5" />
                <div>
                  <div className="font-black text-indigo-950 text-xs">
                    ব্লুটুথ (Nearby Devices) অনুমতি প্রয়োজন
                  </div>
                  <p className="text-[11px] text-indigo-800 mt-0.5 leading-relaxed">
                    থার্মাল প্রিন্টারের সাথে অটোমেটিক সংযোগ করতে নিচের বাটনে চাপ দিয়ে Allow করুন।
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => requestAndroidBluetoothPermissions()}
                className="w-full py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-black text-xs cursor-pointer transition"
              >
                🔐 ব্লুটুথ অনুমতি দিন (Allow)
              </button>
            </div>
          )}

          {isNative &&
            (activeErrorCode === 'BLUETOOTH_DISABLED' ||
              (nativeList && !nativeList.bluetoothEnabled && nativeList.permissionGranted)) && (
              <div className="bg-amber-50 border-2 border-amber-300 rounded-2xl p-3.5 space-y-2.5">
                <div className="flex items-start gap-2.5">
                  <BluetoothOff className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                  <div>
                    <div className="font-black text-amber-950 text-xs">
                      আপনার ফোনের ব্লুটুথ বর্তমানে বন্ধ আছে
                    </div>
                    <p className="text-[11px] text-amber-800 mt-0.5">
                      সেটিংসে না গিয়েই নিচের বাটনে এক ক্লিকে ব্লুটুথ চালু করুন:
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => requestEnableAndroidBluetooth()}
                  className="w-full py-2.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white font-black text-xs inline-flex items-center justify-center gap-1.5 cursor-pointer shadow-xs transition"
                >
                  <Bluetooth className="w-4 h-4" />
                  <span>এক ক্লিকে ব্লুটুথ চালু করুন</span>
                </button>
              </div>
            )}

          {activeErrorMsg &&
            activeErrorCode !== 'PERMISSION_DENIED' &&
            activeErrorCode !== 'BLUETOOTH_DISABLED' && (
              <div className="bg-rose-50 border border-rose-200 text-rose-900 rounded-2xl p-3 space-y-1.5">
                <p className="font-bold leading-snug">⚠️ {activeErrorMsg}</p>
                <p className="text-[11px] text-rose-700">
                  টিপস: প্রিন্টারের পাওয়ার সুইচ অন আছে ও নীল/সবুজ বাতি জ্বলছে কিনা নিশ্চিত করুন।
                </p>
              </div>
            )}

          {/* 3. Android Native Commercial Device Manager (Paired + Live Nearby Scanner) */}
          {isNative ? (
            <>
              {/* Paired Devices Section */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-black text-slate-700 uppercase tracking-wide">
                    পেয়ার করা ডিভাইস ({convertToBengaliNumbers(pairedDevices.length)}টি)
                  </span>
                  <button
                    type="button"
                    onClick={refreshPairedDevices}
                    className="text-[11px] font-bold text-emerald-700 hover:text-emerald-900 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    <span>রিফ্রেশ</span>
                  </button>
                </div>

                {pairedDevices.length === 0 ? (
                  <div className="bg-slate-50 border border-dashed border-slate-300 rounded-2xl p-4 text-center text-slate-500 space-y-1">
                    <p className="font-bold text-slate-700">কোনো পেয়ার করা প্রিন্টার নেই</p>
                    <p className="text-[11px]">
                      প্রিন্টারটি অন করে নিচের &quot;নতুন প্রিন্টার স্ক্যান করুন&quot; বাটনে চাপ দিন।
                    </p>
                  </div>
                ) : (
                  <div className="space-y-1.5 max-h-48 overflow-y-auto overscroll-contain pr-0.5">
                    {pairedDevices.map((dev) => {
                      const isCurrent =
                        Boolean(connectedDevice?.address) &&
                        connectedDevice!.address!.toLowerCase() === dev.address.toLowerCase();
                      const isThisConnecting =
                        connectingAddress?.toLowerCase() === dev.address.toLowerCase();
                      const isLastUsed =
                        Boolean(savedPref?.address) &&
                        savedPref!.address!.toLowerCase() === dev.address.toLowerCase();

                      return (
                        <button
                          key={dev.address}
                          type="button"
                          disabled={Boolean(connectingAddress)}
                          onClick={() => handleConnectPaired(dev)}
                          className={`w-full text-left px-3 py-2.5 rounded-2xl border transition flex items-center justify-between gap-2.5 cursor-pointer ${
                            isCurrent
                              ? 'bg-emerald-50 border-emerald-400 ring-1 ring-emerald-400'
                              : isLastUsed || dev.isLikelyPrinter
                              ? 'bg-white hover:bg-emerald-50/60 border-emerald-200 hover:border-emerald-400 shadow-2xs'
                              : 'bg-slate-50/80 hover:bg-slate-100 border-slate-200'
                          }`}
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                                isCurrent
                                  ? 'bg-emerald-600 text-white'
                                  : dev.isLikelyPrinter
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-slate-200/80 text-slate-600'
                              }`}
                            >
                              {dev.isLikelyPrinter ? (
                                <Printer className="w-4 h-4" />
                              ) : (
                                <Bluetooth className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              <div className="font-extrabold text-slate-900 truncate flex items-center gap-1.5 flex-wrap">
                                <span className="truncate">{dev.name}</span>
                                {isLastUsed && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 font-black shrink-0">
                                    ⭐ সর্বশেষ
                                  </span>
                                )}
                                {dev.isLikelyPrinter && !isLastUsed && (
                                  <span className="text-[9px] px-1.5 py-0.5 rounded-md bg-emerald-100 text-emerald-800 font-black shrink-0">
                                    প্রিন্টার
                                  </span>
                                )}
                              </div>
                              <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                                {dev.address}
                              </div>
                            </div>
                          </div>

                          <div className="shrink-0">
                            {isThisConnecting ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-600 text-white text-[11px] font-black">
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>সংযোগ...</span>
                              </span>
                            ) : isCurrent ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-xl bg-emerald-100 text-emerald-800 text-[11px] font-black">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>সংযুক্ত</span>
                              </span>
                            ) : (
                              <span className="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-black inline-block">
                                কানেক্ট
                              </span>
                            )}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Nearby Live Printer Discovery Section */}
              <div className="pt-2 border-t border-slate-100 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-black text-slate-700 uppercase tracking-wide">
                    আশেপাশের নতুন প্রিন্টার স্ক্যানার
                  </span>
                  <button
                    type="button"
                    disabled={Boolean(connectingAddress)}
                    onClick={handleToggleScan}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-black inline-flex items-center gap-1.5 cursor-pointer transition ${
                      isScanning
                        ? 'bg-amber-100 text-amber-900 border border-amber-300'
                        : 'bg-indigo-600 hover:bg-indigo-700 text-white shadow-2xs'
                    }`}
                  >
                    {isScanning ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        <span>স্ক্যান থামান</span>
                      </>
                    ) : (
                      <>
                        <BluetoothSearching className="w-3.5 h-3.5" />
                        <span>নতুন প্রিন্টার স্ক্যান করুন</span>
                      </>
                    )}
                  </button>
                </div>

                {nearbyUnpairedDevices.length > 0 && (
                  <div className="space-y-1.5 max-h-40 overflow-y-auto overscroll-contain pr-0.5">
                    {nearbyUnpairedDevices.map((dev) => {
                      const isThisPairing =
                        connectingAddress?.toLowerCase() === dev.address.toLowerCase();
                      return (
                        <button
                          key={dev.address}
                          type="button"
                          disabled={Boolean(connectingAddress)}
                          onClick={() => handlePairAndConnectDiscovered(dev)}
                          className="w-full text-left px-3 py-2.5 rounded-2xl border border-indigo-200 bg-indigo-50/40 hover:bg-indigo-50 transition flex items-center justify-between gap-2 cursor-pointer"
                        >
                          <div className="min-w-0">
                            <div className="font-extrabold text-slate-900 truncate flex items-center gap-1.5">
                              <span>{dev.isLikelyPrinter ? '🖨️' : '📶'}</span>
                              <span className="truncate">{dev.name}</span>
                              {dev.isLikelyPrinter && (
                                <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-800 font-black shrink-0">
                                  নতুন প্রিন্টার
                                </span>
                              )}
                            </div>
                            <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                              {dev.address}
                            </div>
                          </div>

                          <span className="px-2.5 py-1 rounded-xl bg-indigo-600 text-white text-[11px] font-black shrink-0 inline-flex items-center gap-1">
                            {isThisPairing ? (
                              <>
                                <Loader2 className="w-3 h-3 animate-spin" />
                                <span>পেয়ার হচ্ছে...</span>
                              </>
                            ) : (
                              'পেয়ার ও কানেক্ট'
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                )}

                {isScanning && nearbyUnpairedDevices.length === 0 && (
                  <div className="bg-indigo-50/50 border border-indigo-100 rounded-xl p-2.5 text-center text-[11px] text-indigo-800 font-semibold flex items-center justify-center gap-2">
                    <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                    <span>কাছাকাছি থাকা অন করা ব্লুটুথ প্রিন্টার খোঁজা হচ্ছে...</span>
                  </div>
                )}
              </div>
            </>
          ) : (
            /* 4. Web Bluetooth Mode (Chrome / Edge / Desktop) */
            <div className="space-y-2.5">
              {isBluetoothSupported() ? (
                <button
                  type="button"
                  disabled={isWebConnecting}
                  onClick={handleWebBluetoothConnect}
                  className="w-full py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 text-white font-black text-xs inline-flex items-center justify-center gap-2 cursor-pointer shadow-md transition"
                >
                  {isWebConnecting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span>প্রিন্টার খোঁজা হচ্ছে...</span>
                    </>
                  ) : (
                    <>
                      <BluetoothSearching className="w-4 h-4" />
                      <span>ব্লুটুথ প্রিন্টার খুঁজুন ও কানেক্ট করুন</span>
                    </>
                  )}
                </button>
              ) : (
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 text-slate-700 font-semibold leading-relaxed">
                  ℹ️ এই ব্রাউজার সরাসরি ওয়েব ব্লুটুথ সাপোর্ট করে না। থার্মাল প্রিন্টের জন্য{' '}
                  <strong className="text-slate-900">অ্যান্ড্রয়েড APK অ্যাপ</strong> অথবা{' '}
                  <strong className="text-slate-900">Google Chrome</strong> ব্যবহার করুন।
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          {isNative ? (
            <button
              type="button"
              onClick={() => openAndroidBluetoothSettings()}
              className="text-[11px] font-bold text-slate-600 hover:text-slate-900 inline-flex items-center gap-1 cursor-pointer"
            >
              <Settings className="w-3.5 h-3.5" />
              <span>ফোনের ব্লুটুথ সেটিংস</span>
            </button>
          ) : (
            <span className="text-[11px] text-slate-500 font-medium">৫৮মিমি / ৮০মিমি ESC/POS</span>
          )}

          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-slate-900 hover:bg-black text-white text-xs font-extrabold cursor-pointer transition"
          >
            বন্ধ করুন
          </button>
        </div>
      </div>
    </div>
  );
};
