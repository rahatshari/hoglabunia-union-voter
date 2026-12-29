/// <reference types="web-bluetooth" />

// Enhanced Bluetooth ESC/POS Driver for 58mm / 80mm Mini Portable Thermal Printers
// Supports:
// 1. Android Native Bluetooth SPP Bridge (paired printer picker, 3-tier RFCOMM fallback, detailed errors)
// 2. Web Bluetooth API (BLE adaptive 20-byte MTU chunking + automatic reconnection via getDevices())

export type BluetoothErrorCode =
  | ''
  | 'PERMISSION_DENIED'
  | 'BLUETOOTH_DISABLED'
  | 'NO_PAIRED_DEVICES'
  | 'MULTIPLE_DEVICES_SELECT_REQUIRED'
  | 'CONNECT_FAILED'
  | 'PRINT_FAILED'
  | 'NO_ADAPTER'
  | 'DEVICE_NOT_FOUND'
  | 'UNSUPPORTED'
  | 'UNKNOWN_ERROR';

export interface PairedBluetoothDevice {
  name: string;
  address: string;
  isLikelyPrinter: boolean;
}

export interface NativeBluetoothListResult {
  success: boolean;
  errorCode: BluetoothErrorCode;
  error: string;
  bluetoothEnabled: boolean;
  permissionGranted: boolean;
  devices: PairedBluetoothDevice[];
}

export interface BluetoothPrinterDevice {
  device?: BluetoothDevice;
  characteristic?: BluetoothRemoteGATTCharacteristic;
  name: string;
  isNativeAndroid?: boolean;
  address?: string;
}

export interface BleWritableCharacteristicLike {
  properties: {
    write?: boolean;
    writeWithoutResponse?: boolean;
  };
  writeValueWithoutResponse?: (value: BufferSource) => Promise<void>;
  writeValue?: (value: BufferSource) => Promise<void>;
}

export class BluetoothPrinterError extends Error {
  code: BluetoothErrorCode;
  devices: PairedBluetoothDevice[];

  constructor(
    message: string,
    code: BluetoothErrorCode = 'UNKNOWN_ERROR',
    devices: PairedBluetoothDevice[] = []
  ) {
    super(message);
    this.name = 'BluetoothPrinterError';
    this.code = code;
    this.devices = devices;
  }
}

const COMMON_BLE_PRINT_SERVICES = [
  '000018f0-0000-1000-8000-00805f9b34fb', // Standard Print Service
  '0000ffe0-0000-1000-8000-00805f9b34fb', // Common POS (MPT-II, Goojprt, PT-210)
  '49535343-fe7d-4ae5-8fa9-9fafd205e455', // ISSC Transparent UART
  'e7810a71-73ae-499d-8c15-faa9aef0c3f2', // XPrinter / Netum
  '0000af30-0000-1000-8000-00805f9b34fb', // Mini Thermal Printer
  '0000ff00-0000-1000-8000-00805f9b34fb', // Generic POS BLE
  '0000ae30-0000-1000-8000-00805f9b34fb', // Cat / Mini Thermal Printer
  '0000fff0-0000-1000-8000-00805f9b34fb', // Rongta / GPrinter BLE
  '0000fee7-0000-1000-8000-00805f9b34fb', // PeriPage / Phomemo BLE
  'bef8d6c9-9c21-4c9e-b632-bd58c1009f9f', // Generic SPP-over-BLE
];

const LAST_PRINTER_STORAGE_KEY = 'voter_app_last_bt_printer_v1';

export interface DiscoveredBluetoothDevice {
  name: string;
  address: string;
  bonded: boolean;
  isLikelyPrinter: boolean;
}

export interface NativePrinterSocketStatus {
  connected: boolean;
  name: string;
  address: string;
  bluetoothEnabled: boolean;
  permissionGranted: boolean;
}

let connectedPrinter: BluetoothPrinterDevice | null = null;
let btAsyncSeq = 0;
let autoConnectInFlight: Promise<BluetoothPrinterDevice | null> | null = null;
let nativeEventsBound = false;

function emitPrinterStatusChanged(printer: BluetoothPrinterDevice | null): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('voter_bt_printer_status', {
        detail: { printer },
      })
    );
  }
}

function ensureNativeBluetoothEventSync(): void {
  if (nativeEventsBound || typeof window === 'undefined') return;
  nativeEventsBound = true;

  window.addEventListener('voter_bt_connection_changed', (e: Event) => {
    const detail = (e as CustomEvent)?.detail;
    if (!detail || typeof detail !== 'object') return;
    if (detail.connected && detail.address) {
      connectedPrinter = {
        name: detail.name || connectedPrinter?.name || 'ব্লুটুথ প্রিন্টার',
        address: detail.address,
        isNativeAndroid: true,
      };
      savePreferredPrinter({ address: connectedPrinter.address, name: connectedPrinter.name });
      emitPrinterStatusChanged(connectedPrinter);
    } else if (detail.connected === false) {
      if (!connectedPrinter || connectedPrinter.isNativeAndroid) {
        connectedPrinter = null;
        emitPrinterStatusChanged(null);
      }
    }
  });
}

export interface SavedPrinterPreference {
  id?: string;
  address?: string;
  name?: string;
}

export function getSavedPreferredPrinter(): SavedPrinterPreference | null {
  if (typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(LAST_PRINTER_STORAGE_KEY);
    if (!raw) return null;
    if (raw.trim().startsWith('{')) {
      const parsed = JSON.parse(raw);
      return {
        id: typeof parsed.id === 'string' ? parsed.id : undefined,
        address: typeof parsed.address === 'string' ? parsed.address : undefined,
        name: typeof parsed.name === 'string' ? parsed.name : undefined,
      };
    }
    // Backward compatibility with legacy plain device.id string
    return { id: raw };
  } catch {
    return null;
  }
}

export function savePreferredPrinter(pref: SavedPrinterPreference): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(LAST_PRINTER_STORAGE_KEY, JSON.stringify(pref));
  } catch {
    // Ignore storage quota errors
  }
}

export function isAndroidNativeBluetooth(): boolean {
  ensureNativeBluetoothEventSync();
  return typeof window !== 'undefined' && Boolean((window as any).AndroidNative);
}

export function isBluetoothSupported(): boolean {
  if (isAndroidNativeBluetooth()) {
    return true;
  }
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export function getNativeConnectionStatus(): NativePrinterSocketStatus | null {
  if (!isAndroidNativeBluetooth()) return null;
  const bridge = (window as any).AndroidNative;
  if (typeof bridge.getConnectedPrinterStatus !== 'function') return null;
  try {
    const raw = bridge.getConnectedPrinterStatus();
    if (!raw || typeof raw !== 'string') return null;
    const parsed = JSON.parse(raw);
    return {
      connected: Boolean(parsed.connected),
      name: typeof parsed.name === 'string' ? parsed.name : '',
      address: typeof parsed.address === 'string' ? parsed.address : '',
      bluetoothEnabled: Boolean(parsed.bluetoothEnabled),
      permissionGranted: parsed.permissionGranted !== false,
    };
  } catch {
    return null;
  }
}

export function getConnectedPrinter(): BluetoothPrinterDevice | null {
  ensureNativeBluetoothEventSync();
  if (isAndroidNativeBluetooth()) {
    const liveStatus = getNativeConnectionStatus();
    if (liveStatus) {
      if (liveStatus.connected && liveStatus.address) {
        connectedPrinter = {
          name: liveStatus.name || connectedPrinter?.name || 'ব্লুটুথ প্রিন্টার',
          address: liveStatus.address,
          isNativeAndroid: true,
        };
        return connectedPrinter;
      }
      // Socket is genuinely disconnected -> never return stale/fake connected state!
      connectedPrinter = null;
      return null;
    }
  }

  if (connectedPrinter) {
    if (connectedPrinter.isNativeAndroid) {
      return connectedPrinter;
    }
    if (connectedPrinter.device?.gatt?.connected) {
      return connectedPrinter;
    }
  }
  return null;
}

/**
 * Helper to invoke non-blocking async @JavascriptInterface Bluetooth methods on MainActivity's btExecutor
 */
function invokeNativeBtAsync(
  trigger: (requestId: string) => void,
  timeoutMs = 20000,
  onProgress?: (percent: number) => void
): Promise<any> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined') {
      reject(new BluetoothPrinterError('উইন্ডো পাওয়া যায়নি।', 'UNSUPPORTED'));
      return;
    }
    const requestId = `bt_req_${Date.now()}_${++btAsyncSeq}`;
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('voter_bt_async_result', onResult);
      if (onProgress) {
        window.removeEventListener('voter_bt_print_progress', onProgressEvent);
      }
      clearTimeout(timer);
    };

    const onProgressEvent = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (detail && detail.requestId === requestId && typeof detail.percent === 'number') {
        onProgress?.(Math.max(0, Math.min(100, Math.round(detail.percent))));
      }
    };

    const onResult = (e: Event) => {
      const detail = (e as CustomEvent)?.detail;
      if (!detail || detail.requestId !== requestId || settled) return;
      settled = true;
      cleanup();
      resolve(detail.result);
    };

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(
        new BluetoothPrinterError(
          'প্রিন্টারের সাড়া পেতে দেরি হচ্ছে। প্রিন্টারটি অন আছে ও কাছাকাছি আছে কিনা দেখুন।',
          'CONNECT_FAILED'
        )
      );
    }, timeoutMs);

    window.addEventListener('voter_bt_async_result', onResult);
    if (onProgress) {
      window.addEventListener('voter_bt_print_progress', onProgressEvent);
    }

    try {
      trigger(requestId);
    } catch (err: any) {
      if (!settled) {
        settled = true;
        cleanup();
        reject(err);
      }
    }
  });
}

/**
 * Pure parser for AndroidNative.getPairedBluetoothDevices() JSON response
 */
export function parseNativeBluetoothListResponse(raw: unknown): NativeBluetoothListResult {
  const emptyError = (
    errorCode: BluetoothErrorCode,
    error: string,
    bluetoothEnabled = false,
    permissionGranted = true
  ): NativeBluetoothListResult => ({
    success: false,
    errorCode,
    error,
    bluetoothEnabled,
    permissionGranted,
    devices: [],
  });

  if (!raw || typeof raw !== 'string') {
    return emptyError(
      'UNKNOWN_ERROR',
      'ব্লুটুথ প্রিন্টারের তালিকা পাওয়া যায়নি। ফোনের ব্লুটুথ অন করে আবার চেষ্টা করুন।'
    );
  }

  try {
    const parsed = JSON.parse(raw);
    const devices: PairedBluetoothDevice[] = Array.isArray(parsed.devices)
      ? parsed.devices
          .filter((d: any) => d && typeof d.address === 'string' && d.address.trim().length > 0)
          .map((d: any) => ({
            name: typeof d.name === 'string' && d.name.trim() ? d.name.trim() : 'Bluetooth Device',
            address: d.address.trim(),
            isLikelyPrinter: Boolean(d.isLikelyPrinter),
          }))
      : [];

    const errorCode = (
      typeof parsed.errorCode === 'string' ? parsed.errorCode : ''
    ) as BluetoothErrorCode;

    return {
      success: Boolean(parsed.success),
      errorCode,
      error: typeof parsed.error === 'string' ? parsed.error : '',
      bluetoothEnabled:
        typeof parsed.bluetoothEnabled === 'boolean' ? parsed.bluetoothEnabled : Boolean(parsed.success),
      permissionGranted:
        typeof parsed.permissionGranted === 'boolean'
          ? parsed.permissionGranted
          : errorCode !== 'PERMISSION_DENIED',
      devices,
    };
  } catch {
    return emptyError(
      'UNKNOWN_ERROR',
      'ব্লুটুথ তথ্য পড়তে সমস্যা হয়েছে। অ্যাপটি আপডেট করে আবার চেষ্টা করুন।'
    );
  }
}

/**
 * Pure heuristic to auto-select the best paired printer without guessing wrong when multiple non-printer devices exist
 */
export function selectBestPairedPrinter(
  devices: PairedBluetoothDevice[],
  savedAddress?: string | null
): PairedBluetoothDevice | null {
  if (!devices || devices.length === 0) return null;

  // 1. Highest priority: exact printer previously selected by the user
  if (savedAddress && savedAddress.trim()) {
    const normalizedSaved = savedAddress.trim().toLowerCase();
    const savedMatch = devices.find((d) => d.address.trim().toLowerCase() === normalizedSaved);
    if (savedMatch) return savedMatch;
  }

  // 2. If exactly one likely thermal printer is paired, pick it automatically
  const likelyPrinters = devices.filter((d) => d.isLikelyPrinter);
  if (likelyPrinters.length === 1) {
    return likelyPrinters[0];
  }

  // 3. If only 1 total Bluetooth device is paired on the phone, pick it
  if (devices.length === 1) {
    return devices[0];
  }

  // 4. Multiple devices (or multiple printers) — let user pick explicitly!
  return null;
}

/**
 * Query Android Native bridge for ALL paired Bluetooth devices + exact permission/power state
 */
export function listNativePairedPrinters(): NativeBluetoothListResult {
  if (!isAndroidNativeBluetooth()) {
    return {
      success: false,
      errorCode: 'UNSUPPORTED',
      error: 'নেটিভ অ্যান্ড্রয়েড ব্লুটুথ ব্রিজ পাওয়া যায়নি।',
      bluetoothEnabled: false,
      permissionGranted: false,
      devices: [],
    };
  }

  const bridge = (window as any).AndroidNative;

  if (typeof bridge.getPairedBluetoothDevices === 'function') {
    try {
      const raw = bridge.getPairedBluetoothDevices();
      return parseNativeBluetoothListResponse(raw);
    } catch {
      return {
        success: false,
        errorCode: 'UNKNOWN_ERROR',
        error: 'ব্লুটুথ তালিকা লোড করতে সমস্যা হয়েছে।',
        bluetoothEnabled: false,
        permissionGranted: true,
        devices: [],
      };
    }
  }

  if (typeof bridge.getPairedPrinterInfo === 'function') {
    try {
      const raw = bridge.getPairedPrinterInfo();
      if (raw && typeof raw === 'string') {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.name) {
          return {
            success: true,
            errorCode: '',
            error: '',
            bluetoothEnabled: true,
            permissionGranted: true,
            devices: [
              {
                name: parsed.name,
                address: parsed.address || 'PAIRED_PRINTER',
                isLikelyPrinter: true,
              },
            ],
          };
        }
        if (parsed && parsed.errorCode) {
          return parseNativeBluetoothListResponse(raw);
        }
      }
    } catch {
      // Fall through
    }
  }

  return {
    success: false,
    errorCode: 'NO_PAIRED_DEVICES',
    error:
      'কোনো পেয়ার করা প্রিন্টার পাওয়া যায়নি। নিচের স্ক্যানার থেকে প্রিন্টারটি পেয়ার (Pair) করুন।',
    bluetoothEnabled: false,
    permissionGranted: true,
    devices: [],
  };
}

export function openAndroidBluetoothSettings(): boolean {
  if (!isAndroidNativeBluetooth()) return false;
  const bridge = (window as any).AndroidNative;
  if (typeof bridge.openBluetoothSettings === 'function') {
    try {
      bridge.openBluetoothSettings();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function requestEnableAndroidBluetooth(): boolean {
  if (!isAndroidNativeBluetooth()) return false;
  const bridge = (window as any).AndroidNative;
  if (typeof bridge.requestEnableBluetooth === 'function') {
    try {
      bridge.requestEnableBluetooth();
      return true;
    } catch {
      // fallback below
    }
  }
  return openAndroidBluetoothSettings();
}

export function requestAndroidBluetoothPermissions(): boolean {
  if (!isAndroidNativeBluetooth()) return false;
  const bridge = (window as any).AndroidNative;
  if (typeof bridge.requestBluetoothPermissions === 'function') {
    try {
      bridge.requestBluetoothPermissions();
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function startNativeBluetoothScan(): {
  success: boolean;
  errorCode?: BluetoothErrorCode;
  error?: string;
} {
  if (!isAndroidNativeBluetooth()) {
    return {
      success: false,
      errorCode: 'UNSUPPORTED',
      error: 'নেটিভ অ্যান্ড্রয়েড ব্লুটুথ স্ক্যানার পাওয়া যায়নি।',
    };
  }
  const bridge = (window as any).AndroidNative;
  if (typeof bridge.startBluetoothScan === 'function') {
    try {
      const raw = bridge.startBluetoothScan();
      const parsed = typeof raw === 'string' && raw.trim().startsWith('{') ? JSON.parse(raw) : null;
      if (parsed) {
        return {
          success: Boolean(parsed.success),
          errorCode: (parsed.errorCode as BluetoothErrorCode) || '',
          error: parsed.error || '',
        };
      }
    } catch {
      // fallback
    }
  }
  openAndroidBluetoothSettings();
  return {
    success: false,
    errorCode: 'UNSUPPORTED',
    error: 'ফোনের ব্লুটুথ সেটিংস থেকে প্রিন্টার পেয়ার করুন।',
  };
}

export function stopNativeBluetoothScan(): void {
  if (!isAndroidNativeBluetooth()) return;
  const bridge = (window as any).AndroidNative;
  if (typeof bridge.stopBluetoothScan === 'function') {
    try {
      bridge.stopBluetoothScan();
    } catch {
      // ignore
    }
  }
}

/**
 * Connect to a specific Android Bluetooth printer by MAC address (non-blocking async when supported!)
 */
export async function connectNativePrinterByAddress(
  address: string,
  nameHint?: string
): Promise<BluetoothPrinterDevice> {
  if (!isAndroidNativeBluetooth()) {
    throw new BluetoothPrinterError(
      'অ্যান্ড্রয়েড ব্লুটুথ ব্রিজ পাওয়া যায়নি।',
      'UNSUPPORTED'
    );
  }

  const bridge = (window as any).AndroidNative;

  // 1. Commercial non-blocking background executor (zero WebView UI freeze!)
  if (typeof bridge.connectPrinterAsync === 'function') {
    const parsed = await invokeNativeBtAsync((reqId) => {
      bridge.connectPrinterAsync(reqId, address);
    }, 16000);
    if (parsed && parsed.success) {
      const printer: BluetoothPrinterDevice = {
        name: parsed.name || nameHint || 'ব্লুটুথ প্রিন্টার',
        address: parsed.address || address,
        isNativeAndroid: true,
      };
      connectedPrinter = printer;
      savePreferredPrinter({ address: printer.address, name: printer.name });
      emitPrinterStatusChanged(printer);
      return printer;
    }
    throw new BluetoothPrinterError(
      parsed?.error || 'প্রিন্টারে কানেক্ট করা যায়নি। প্রিন্টারটি অন আছে কিনা দেখুন।',
      (parsed?.errorCode as BluetoothErrorCode) || 'CONNECT_FAILED'
    );
  }

  // 2. Synchronous fallback for older APK builds
  if (typeof bridge.connectPrinterByAddress === 'function') {
    const raw = bridge.connectPrinterByAddress(address);
    const parsed = typeof raw === 'string' && raw.trim().startsWith('{') ? JSON.parse(raw) : null;
    if (parsed && parsed.success) {
      const printer: BluetoothPrinterDevice = {
        name: parsed.name || nameHint || 'ব্লুটুথ প্রিন্টার',
        address: parsed.address || address,
        isNativeAndroid: true,
      };
      connectedPrinter = printer;
      savePreferredPrinter({ address: printer.address, name: printer.name });
      emitPrinterStatusChanged(printer);
      return printer;
    }
    throw new BluetoothPrinterError(
      parsed?.error || 'প্রিন্টারে কানেক্ট করা যায়নি। প্রিন্টারটি অন আছে কিনা দেখুন।',
      (parsed?.errorCode as BluetoothErrorCode) || 'CONNECT_FAILED'
    );
  }

  if (typeof bridge.connectPairedPrinter === 'function') {
    const raw = bridge.connectPairedPrinter();
    const parsed = typeof raw === 'string' && raw.trim().startsWith('{') ? JSON.parse(raw) : null;
    if (parsed && (parsed.success || parsed.name)) {
      const printer: BluetoothPrinterDevice = {
        name: parsed.name || nameHint || 'ব্লুটুথ প্রিন্টার',
        address: parsed.address || address,
        isNativeAndroid: true,
      };
      connectedPrinter = printer;
      savePreferredPrinter({ address: printer.address, name: printer.name });
      emitPrinterStatusChanged(printer);
      return printer;
    }
  }

  throw new BluetoothPrinterError(
    'প্রিন্টারের সাথে কানেক্ট করা যায়নি। প্রিন্টারটি অন আছে ও পেয়ার করা আছে কিনা দেখুন।',
    'CONNECT_FAILED'
  );
}

/**
 * Pair (bond) a newly discovered nearby Bluetooth printer in-app & immediately connect its RFCOMM socket!
 */
export async function pairAndConnectNativePrinter(
  address: string,
  nameHint?: string
): Promise<BluetoothPrinterDevice> {
  if (!isAndroidNativeBluetooth()) {
    throw new BluetoothPrinterError('অ্যান্ড্রয়েড ব্লুটুথ ব্রিজ পাওয়া যায়নি।', 'UNSUPPORTED');
  }
  const bridge = (window as any).AndroidNative;
  if (typeof bridge.pairAndConnectPrinterAsync === 'function') {
    const parsed = await invokeNativeBtAsync((reqId) => {
      bridge.pairAndConnectPrinterAsync(reqId, address);
    }, 35000);
    if (parsed && parsed.success) {
      const printer: BluetoothPrinterDevice = {
        name: parsed.name || nameHint || 'ব্লুটুথ প্রিন্টার',
        address: parsed.address || address,
        isNativeAndroid: true,
      };
      connectedPrinter = printer;
      savePreferredPrinter({ address: printer.address, name: printer.name });
      emitPrinterStatusChanged(printer);
      return printer;
    }
    throw new BluetoothPrinterError(
      parsed?.error || 'প্রিন্টার পেয়ার ও কানেক্ট করা যায়নি। পিন চাইলে 0000 বা 1234 দিন।',
      (parsed?.errorCode as BluetoothErrorCode) || 'CONNECT_FAILED'
    );
  }
  return connectNativePrinterByAddress(address, nameHint);
}

async function findWritableCharacteristic(
  server: BluetoothRemoteGATTServer
): Promise<BluetoothRemoteGATTCharacteristic | null> {
  for (const serviceUuid of COMMON_BLE_PRINT_SERVICES) {
    try {
      const service = await server.getPrimaryService(serviceUuid);
      const characteristics = await service.getCharacteristics();
      for (const char of characteristics) {
        if (char.properties.writeWithoutResponse || char.properties.write) {
          return char;
        }
      }
    } catch {
      // Continue to next service
    }
  }

  try {
    const services = await server.getPrimaryServices();
    for (const service of services) {
      const characteristics = await service.getCharacteristics();
      for (const char of characteristics) {
        if (char.properties.writeWithoutResponse || char.properties.write) {
          return char;
        }
      }
    }
  } catch {
    // No accessible services
  }

  return null;
}

/**
 * Automatically verifies & connects a saved/paired Bluetooth thermal printer in the background:
 * - Never fakes "connected" status when the printer is actually powered off!
 * - On Android Native with `connectPrinterAsync`, silently opens the real RFCOMM socket in the background
 *   so printing later is instant (0ms connection delay).
 */
export async function autoConnectBluetoothPrinter(): Promise<BluetoothPrinterDevice | null> {
  const existing = getConnectedPrinter();
  if (existing) return existing;

  if (autoConnectInFlight) {
    return autoConnectInFlight;
  }

  autoConnectInFlight = (async (): Promise<BluetoothPrinterDevice | null> => {
    // 1. Android Native Bluetooth (verify real socket or silently connect on background executor)
    if (isAndroidNativeBluetooth()) {
      const liveStatus = getNativeConnectionStatus();
      if (liveStatus && liveStatus.connected && liveStatus.address) {
        connectedPrinter = {
          name: liveStatus.name || 'ব্লুটুথ প্রিন্টার',
          address: liveStatus.address,
          isNativeAndroid: true,
        };
        emitPrinterStatusChanged(connectedPrinter);
        return connectedPrinter;
      }

      const listRes = listNativePairedPrinters();
      if (listRes.success && listRes.devices.length > 0) {
        const saved = getSavedPreferredPrinter();
        const best = selectBestPairedPrinter(listRes.devices, saved?.address);
        if (best) {
          const bridge = (window as any).AndroidNative;
          // Only auto-open socket silently when async non-blocking bridge is available
          if (typeof bridge?.connectPrinterAsync === 'function') {
            try {
              return await connectNativePrinterByAddress(best.address, best.name);
            } catch {
              // Printer is currently turned off or out of range -> stay honestly disconnected
              return null;
            }
          }
        }
      }
      return null;
    }

    // 2. Web Bluetooth previously permitted devices (navigator.bluetooth.getDevices)
    try {
      if (
        typeof navigator !== 'undefined' &&
        'bluetooth' in navigator &&
        typeof (navigator.bluetooth as any).getDevices === 'function'
      ) {
        const devices: BluetoothDevice[] = await (navigator.bluetooth as any).getDevices();
        const saved = getSavedPreferredPrinter();
        const savedPrinterId = saved?.id;

        const sorted = [...devices].sort((a, b) =>
          a.id === savedPrinterId ? -1 : b.id === savedPrinterId ? 1 : 0
        );

        for (const device of sorted) {
          if (!device.gatt) continue;
          try {
            const server = await device.gatt.connect();
            const writeChar = await findWritableCharacteristic(server);
            if (writeChar) {
              connectedPrinter = {
                device,
                characteristic: writeChar,
                name: device.name || 'ব্লুটুথ প্রিন্টার',
              };
              device.addEventListener('gattserverdisconnected', () => {
                connectedPrinter = null;
                emitPrinterStatusChanged(null);
              });
              emitPrinterStatusChanged(connectedPrinter);
              return connectedPrinter;
            }
          } catch {
            // Device might be out of range or off right now
          }
        }
      }
    } catch {
      // getDevices not enabled or no devices
    }

    return null;
  })();

  try {
    return await autoConnectInFlight;
  } finally {
    autoConnectInFlight = null;
  }
}

export async function connectBluetoothPrinter(): Promise<BluetoothPrinterDevice> {
  // 1. Android Native APK Bluetooth Bridge
  if (isAndroidNativeBluetooth()) {
    const listRes = listNativePairedPrinters();
    if (!listRes.success) {
      throw new BluetoothPrinterError(
        listRes.error ||
          'ব্লুটুথ প্রিন্টার পাওয়া যায়নি। ব্লুটুথ চালু করে প্রিন্টারটি পেয়ার করুন।',
        listRes.errorCode || 'NO_PAIRED_DEVICES',
        listRes.devices
      );
    }

    const saved = getSavedPreferredPrinter();
    const best = selectBestPairedPrinter(listRes.devices, saved?.address);
    if (!best) {
      throw new BluetoothPrinterError(
        'একাধিক ব্লুটুথ ডিভাইস পাওয়া গেছে। তালিকা থেকে আপনার প্রিন্টারটি সিলেক্ট করুন।',
        'MULTIPLE_DEVICES_SELECT_REQUIRED',
        listRes.devices
      );
    }

    return connectNativePrinterByAddress(best.address, best.name);
  }

  // 2. Web Bluetooth API (Chrome / Edge on Android & Desktop)
  if (typeof navigator === 'undefined' || !('bluetooth' in navigator)) {
    throw new BluetoothPrinterError(
      'এই ব্রাউজারে ওয়েব ব্লুটুথ সাপোর্ট নেই। অনুগ্রহ করে অ্যান্ড্রয়েড APK অ্যাপ অথবা Google Chrome ব্যবহার করুন।',
      'UNSUPPORTED'
    );
  }

  const device = await navigator.bluetooth.requestDevice({
    acceptAllDevices: true,
    optionalServices: COMMON_BLE_PRINT_SERVICES,
  });

  if (!device.gatt) {
    throw new BluetoothPrinterError(
      'ব্লুটুথ ডিভাইস GATT সার্ভার খুঁজে পাওয়া যায়নি।',
      'CONNECT_FAILED'
    );
  }

  const server = await device.gatt.connect();
  const writeCharacteristic = await findWritableCharacteristic(server);

  if (!writeCharacteristic) {
    throw new BluetoothPrinterError(
      'প্রিন্টারের রাইট চ্যানেল (Writable Characteristic) পাওয়া যায়নি। এই প্রিন্টারটি শুধু Classic Bluetooth (SPP) হলে অ্যান্ড্রয়েড APK অ্যাপ দিয়ে প্রিন্ট করুন।',
      'CONNECT_FAILED'
    );
  }

  savePreferredPrinter({ id: device.id, name: device.name || 'মিনি ব্লুটুথ প্রিন্টার' });

  connectedPrinter = {
    device,
    characteristic: writeCharacteristic,
    name: device.name || 'মিনি ব্লুটুথ প্রিন্টার',
  };

  device.addEventListener('gattserverdisconnected', () => {
    connectedPrinter = null;
    emitPrinterStatusChanged(null);
  });

  emitPrinterStatusChanged(connectedPrinter);
  return connectedPrinter;
}

export async function disconnectBluetoothPrinter(): Promise<void> {
  if (connectedPrinter?.device?.gatt?.connected) {
    connectedPrinter.device.gatt.disconnect();
  }
  if (
    isAndroidNativeBluetooth() &&
    typeof window !== 'undefined' &&
    (window as any).AndroidNative?.disconnectPrinter
  ) {
    try {
      (window as any).AndroidNative.disconnectPrinter();
    } catch {
      // Ignore bridge disconnect error
    }
  }
  connectedPrinter = null;
  emitPrinterStatusChanged(null);
}

// Fast chunked Uint8Array -> Base64 encoder (zero single-char string concat lag!)
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof btoa === 'function') {
    const chunkSize = 8192;
    const parts: string[] = [];
    for (let i = 0; i < bytes.byteLength; i += chunkSize) {
      const sub = bytes.subarray(i, Math.min(i + chunkSize, bytes.byteLength));
      parts.push(String.fromCharCode.apply(null, Array.from(sub)));
    }
    return btoa(parts.join(''));
  }
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  return '';
}

/**
 * Compact ESC/POS Test Receipt bytes to verify Bluetooth printer connection
 */
export function createTestPrintEscPosBytes(printerName = 'Thermal Printer'): Uint8Array {
  const safeName = printerName.replace(/[^\x20-\x7E]/g, '').trim() || 'Bluetooth Printer';
  const lines = [
    '================================',
    '    VOTER APP - TEST PRINT OK   ',
    '================================',
    `Printer: ${safeName.slice(0, 22)}`,
    'Status : Connected & Ready',
    '--------------------------------',
    '',
    '',
  ].join('\n');

  const encoder = new TextEncoder();
  const textBytes = encoder.encode(lines);
  const header = new Uint8Array([
    0x1b, 0x40, // ESC @ initialize
    0x1b, 0x61, 0x01, // Center align
  ]);
  const footer = new Uint8Array([
    0x1b, 0x64, 0x03, // Feed 3 lines
  ]);

  const out = new Uint8Array(header.length + textBytes.length + footer.length);
  out.set(header, 0);
  out.set(textBytes, header.length);
  out.set(footer, header.length + textBytes.length);
  return out;
}

// Convert an HTML Canvas to ESC/POS Raster bit image (GS v 0) bytes
export function canvasToEscPosBytes(
  canvas: HTMLCanvasElement,
  darknessThreshold = 145
): Uint8Array {
  const ctx = canvas.getContext('2d');
  if (!ctx) return new Uint8Array();

  const width = canvas.width;
  const height = canvas.height;
  const imgData = ctx.getImageData(0, 0, width, height);
  const data = imgData.data;

  // Bytes per line (width must be multiple of 8, for 384 width -> 48 bytes, for 576 width -> 72 bytes)
  const bytesWidth = Math.ceil(width / 8);
  const xL = bytesWidth % 256;
  const xH = Math.floor(bytesWidth / 256);
  const yL = height % 256;
  const yH = Math.floor(height / 256);

  const header = [
    0x1b, 0x40, // ESC @ (Initialize printer)
    0x1b, 0x61, 0x01, // Center align
    0x1d, 0x76, 0x30, 0x00, // GS v 0 m (Raster bit image)
    xL, xH,
    yL, yH,
  ];

  const totalBytes = bytesWidth * height;
  const imageBytes = new Uint8Array(totalBytes);

  // Convert image data to grayscale array for error-diffusion dithering
  const gray = new Float32Array(width * height);
  for (let i = 0; i < width * height; i++) {
    const idx = i * 4;
    const a = data[idx + 3];
    if (a < 128) {
      gray[i] = 255; // White for transparent
    } else {
      gray[i] = 0.299 * data[idx] + 0.587 * data[idx + 1] + 0.114 * data[idx + 2];
    }
  }

  // Hybrid Sharp-Text + Atkinson Portrait Halftone Dithering:
  // - Pure paper background (>= 246) stays 100% clean white with zero pepper noise
  // - Solid text & borders (<= 56) snap to 100% crisp black without bleeding error
  // - Midtones (candidate portrait & symbol shading) get clean Atkinson 6-neighbor halftone!
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const oldVal = gray[i];

      if (oldVal >= 246) {
        gray[i] = 255;
        continue;
      }
      if (oldVal <= 56) {
        gray[i] = 0;
        continue;
      }

      const newVal = oldVal < darknessThreshold ? 0 : 255;
      gray[i] = newVal;
      const errEighth = (oldVal - newVal) / 8;

      if (x + 1 < width) gray[i + 1] += errEighth;
      if (x + 2 < width) gray[i + 2] += errEighth;
      if (y + 1 < height) {
        if (x - 1 >= 0) gray[i + width - 1] += errEighth;
        gray[i + width] += errEighth;
        if (x + 1 < width) gray[i + width + 1] += errEighth;
      }
      if (y + 2 < height) {
        gray[i + width * 2] += errEighth;
      }
    }
  }

  // Pack dithered 1-bit pixels into ESC/POS bytes
  let byteIdx = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < bytesWidth; x++) {
      let byteVal = 0;
      for (let bit = 0; bit < 8; bit++) {
        const pixelX = x * 8 + bit;
        if (pixelX < width) {
          const isBlack = gray[y * width + pixelX] === 0;
          if (isBlack) {
            byteVal |= 1 << (7 - bit);
          }
        }
      }
      imageBytes[byteIdx++] = byteVal;
    }
  }

  // Footer: Feed 3 lines and partial cut
  const footer = [
    0x1b, 0x64, 0x03, // ESC d 3 (Feed 3 lines)
    0x1d, 0x56, 0x42, 0x00, // GS V B 0 (Feed and cut)
  ];

  const output = new Uint8Array(header.length + imageBytes.length + footer.length);
  output.set(header, 0);
  output.set(imageBytes, header.length);
  output.set(footer, header.length + imageBytes.length);

  return output;
}

async function writeSingleBleChunk(
  characteristic: BleWritableCharacteristicLike,
  chunk: Uint8Array,
  preferWithoutResponse: boolean
): Promise<void> {
  const canWithoutResp =
    Boolean(characteristic.properties.writeWithoutResponse) &&
    typeof characteristic.writeValueWithoutResponse === 'function';
  const canWithResp =
    Boolean(characteristic.properties.write) && typeof characteristic.writeValue === 'function';

  if (preferWithoutResponse && canWithoutResp) {
    try {
      await characteristic.writeValueWithoutResponse!(chunk as BufferSource);
      return;
    } catch (err) {
      if (canWithResp) {
        await characteristic.writeValue!(chunk as BufferSource);
        return;
      }
      throw err;
    }
  }

  if (canWithResp) {
    try {
      await characteristic.writeValue!(chunk as BufferSource);
      return;
    } catch (err) {
      if (canWithoutResp) {
        await characteristic.writeValueWithoutResponse!(chunk as BufferSource);
        return;
      }
      throw err;
    }
  }

  if (canWithoutResp) {
    await characteristic.writeValueWithoutResponse!(chunk as BufferSource);
    return;
  }

  throw new BluetoothPrinterError(
    'প্রিন্টারের ব্লুটুথ রাইট চ্যানেল সক্রিয় নয়।',
    'PRINT_FAILED'
  );
}

/**
 * Adaptive BLE GATT chunk writer:
 * Starts at 100 bytes; if the device enforces standard 20-byte BLE ATT MTU,
 * automatically drops down to 20-byte chunks and retries cleanly without dropping data!
 */
export async function sendBleChunksAdaptive(
  characteristic: BleWritableCharacteristicLike,
  data: Uint8Array,
  onProgress?: (percent: number) => void,
  sleepFn: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))
): Promise<{ chunkSizeUsed: number; chunksSent: number }> {
  const total = data.length;
  if (total === 0) {
    if (onProgress) onProgress(100);
    return { chunkSizeUsed: 20, chunksSent: 0 };
  }

  let chunkSize = 100;
  let offset = 0;
  let chunksSent = 0;
  const preferWithoutResponse = Boolean(characteristic.properties.writeWithoutResponse);

  while (offset < total) {
    const end = Math.min(offset + chunkSize, total);
    const chunk = new Uint8Array(data.subarray(offset, end));

    try {
      await writeSingleBleChunk(characteristic, chunk, preferWithoutResponse);
      offset = end;
      chunksSent++;
      if (onProgress) {
        onProgress(Math.round((offset / total) * 100));
      }
      if (offset < total) {
        await sleepFn(chunkSize <= 20 ? 15 : 22);
      }
    } catch (err) {
      // Standard BLE ATT MTU is 23 bytes (20-byte payload). Drop down and retry same offset!
      if (chunkSize > 20) {
        chunkSize = 20;
        await sleepFn(25);
        continue;
      }
      throw err;
    }
  }

  return { chunkSizeUsed: chunkSize, chunksSent };
}

// Send binary data to Bluetooth printer (supports both Native Android SPP and Web Bluetooth BLE)
export async function sendEscPosToPrinter(
  printer: BluetoothPrinterDevice,
  data: Uint8Array,
  onProgress?: (percent: number) => void
): Promise<void> {
  // 1. Native Android Bluetooth SPP Printer
  if (printer.isNativeAndroid && isAndroidNativeBluetooth()) {
    const bridge = (window as any).AndroidNative;
    if (onProgress) onProgress(8);
    const b64 = uint8ArrayToBase64(data);
    if (onProgress) onProgress(15);

    // Commercial non-blocking async print over MainActivity's btExecutor with real-time chunk progress!
    if (typeof bridge.printEscPosAsync === 'function') {
      const result = await invokeNativeBtAsync(
        (reqId) => {
          bridge.printEscPosAsync(reqId, b64, printer.address || '');
        },
        35000,
        (nativePct) => {
          if (onProgress) {
            onProgress(Math.min(100, 15 + Math.round(nativePct * 0.85)));
          }
        }
      );

      if (!result || !result.success) {
        throw new BluetoothPrinterError(
          result?.error ||
            'ব্লুটুথ প্রিন্টারে ডাটা পাঠানো যায়নি। প্রিন্টারটি অন আছে ও কাগজ আছে কিনা দেখুন।',
          (result?.errorCode as BluetoothErrorCode) || 'PRINT_FAILED'
        );
      }
      if (result.name || result.address) {
        connectedPrinter = {
          name: result.name || printer.name,
          address: result.address || printer.address,
          isNativeAndroid: true,
        };
        savePreferredPrinter({ address: connectedPrinter.address, name: connectedPrinter.name });
        emitPrinterStatusChanged(connectedPrinter);
      }
      if (onProgress) onProgress(100);
      return;
    }

    if (typeof bridge.printEscPosBase64Detailed === 'function') {
      const resultRaw = bridge.printEscPosBase64Detailed(b64, printer.address || '');
      const result =
        typeof resultRaw === 'string' && resultRaw.trim().startsWith('{')
          ? JSON.parse(resultRaw)
          : { success: Boolean(resultRaw) };
      if (!result.success) {
        throw new BluetoothPrinterError(
          result.error ||
            'ব্লুটুথ প্রিন্টারে ডাটা পাঠানো যায়নি। প্রিন্টারটি অন আছে ও কাগজ আছে কিনা দেখুন।',
          (result.errorCode as BluetoothErrorCode) || 'PRINT_FAILED'
        );
      }
      if (onProgress) onProgress(100);
      return;
    }

    if (typeof bridge.printEscPosBase64 === 'function') {
      const resultRaw = bridge.printEscPosBase64(b64, printer.address || '');
      if (typeof resultRaw === 'boolean') {
        if (!resultRaw) {
          throw new BluetoothPrinterError(
            'ব্লুটুথ প্রিন্টারে ডাটা পাঠানো যায়নি। প্রিন্টারটি অন আছে কিনা দেখুন।',
            'PRINT_FAILED'
          );
        }
        if (onProgress) onProgress(100);
        return;
      }
      const result =
        typeof resultRaw === 'string' && resultRaw.trim().startsWith('{')
          ? JSON.parse(resultRaw)
          : { success: Boolean(resultRaw) };
      if (!result.success) {
        throw new BluetoothPrinterError(
          result.error || 'ব্লুটুথ প্রিন্টারে ডাটা পাঠানো যায়নি। প্রিন্টারটি অন আছে কিনা দেখুন।',
          (result.errorCode as BluetoothErrorCode) || 'PRINT_FAILED'
        );
      }
      if (onProgress) onProgress(100);
      return;
    }

    throw new BluetoothPrinterError(
      'ব্লুটুথ প্রিন্ট সার্ভিস পাওয়া যায়নি। অ্যাপটি নতুন ভার্সনে আপডেট করুন।',
      'UNSUPPORTED'
    );
  }

  // 2. Web Bluetooth BLE Characteristic (with adaptive 20-byte MTU fallback)
  const characteristic = printer.characteristic;
  if (!characteristic) {
    throw new BluetoothPrinterError('ব্লুটুথ প্রিন্টার সংযুক্ত নেই।', 'CONNECT_FAILED');
  }

  await sendBleChunksAdaptive(characteristic, data, onProgress);
}
