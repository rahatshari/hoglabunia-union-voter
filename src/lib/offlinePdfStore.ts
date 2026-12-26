import { ref, get, set, remove } from 'firebase/database';
import { database } from './firebase';
import { Voter } from '../types';
import { isDeviceOffline, withTimeout } from './offlineVoterCache';

/**
 * Hybrid PDF Store supporting BOTH:
 * - Option গ (Bundled / Static PDFs): Instant offline loading from APK assets (`_pdfUrl` or `./pdfs/<fileId>.pdf`)
 * - Option ক (Emergency Cloud PDFs): Admin-uploaded PDFs stored in Firebase RTDB (`/cloud_pdfs/<key>`)
 *   and permanently cached in client IndexedDB (`voter_offline_pdfs_db`) after first download.
 */

const PDF_DB_NAME = 'voter_offline_pdfs_db';
const PDF_DB_VERSION = 1;
const PDF_STORE_NAME = 'pdfs';

// 256 KB raw base64 chars per RTDB chunk (~192 KB binary per chunk) keeps writes snappy & reliable on mobile
export const CLOUD_PDF_CHUNK_CHARS = 256 * 1024;
export const MAX_CLOUD_PDF_BYTES = 18 * 1024 * 1024; // 18 MB soft safety cap per single PDF

export interface StoredOfflinePdf {
  fileId: string;
  fileName: string;
  blob: Blob;
  savedAt: number;
  source?: 'local' | 'bundled' | 'cloud';
}

export interface CloudPdfMeta {
  fileId: string;
  fileName: string;
  size: number;
  chunkCount: number;
  updatedAt: number;
  updatedBy?: string;
}

export interface CloudPdfUploadResult {
  success: boolean;
  cloudSynced: boolean;
  fileId: string;
  error?: string;
}

export interface PdfResolveProgress {
  stage: 'local' | 'bundled' | 'cloud';
  percent: number;
  message: string;
}

const memoryPdfFallback = new Map<string, StoredOfflinePdf>();
const inFlightDownloads = new Map<string, Promise<StoredOfflinePdf | null>>();

export function encodePdfCloudKey(fileId: string): string {
  return String(fileId || '')
    .trim()
    .replace(/[.#$/[\]]/g, '_')
    .slice(0, 180);
}

/**
 * Checks whether binary bytes start with the standard `%PDF-` header (allowing small leading whitespace/BOM).
 */
export function hasValidPdfHeader(bytes: Uint8Array): boolean {
  if (!bytes || bytes.length < 5) return false;
  const maxOffset = Math.min(bytes.length - 5, 16);
  for (let i = 0; i <= maxOffset; i++) {
    if (
      bytes[i] === 0x25 && // %
      bytes[i + 1] === 0x50 && // P
      bytes[i + 2] === 0x44 && // D
      bytes[i + 3] === 0x46 && // F
      bytes[i + 4] === 0x2d // -
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Encodes Uint8Array to base64 safely without exceeding JS call-stack limits.
 */
export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  const blockSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += blockSize) {
    const slice = bytes.subarray(i, i + blockSize);
    let binary = '';
    for (let j = 0; j < slice.length; j++) {
      binary += String.fromCharCode(slice[j]);
    }
    parts.push(binary);
  }
  return btoa(parts.join(''));
}

/**
 * Decodes base64 string back to Uint8Array in both browser and Node environments.
 */
export function base64ToUint8Array(base64: string): Uint8Array<ArrayBuffer> {
  if (typeof Buffer !== 'undefined' && typeof atob === 'undefined') {
    const buf = Buffer.from(base64, 'base64');
    const ab = new ArrayBuffer(buf.byteLength);
    const out = new Uint8Array(ab);
    out.set(buf);
    return out;
  }
  const binary = atob(base64);
  const len = binary.length;
  const ab = new ArrayBuffer(len);
  const bytes = new Uint8Array(ab);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Splits a binary PDF buffer into base64 chunks sized for Firebase RTDB.
 */
export function splitBytesIntoBase64Chunks(
  bytes: Uint8Array,
  chunkChars = CLOUD_PDF_CHUNK_CHARS
): string[] {
  const b64 = uint8ArrayToBase64(bytes);
  const chunks: string[] = [];
  for (let i = 0; i < b64.length; i += chunkChars) {
    chunks.push(b64.slice(i, i + chunkChars));
  }
  return chunks;
}

/**
 * Reconstructs binary bytes from ordered base64 chunks.
 */
export function joinBase64ChunksToBytes(chunks: string[]): Uint8Array<ArrayBuffer> {
  return base64ToUint8Array(chunks.join(''));
}

// ============================================================================
// LOCAL INDEXEDDB CACHE
// ============================================================================

function openPdfDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(PDF_DB_NAME, PDF_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(PDF_STORE_NAME)) {
          db.createObjectStore(PDF_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
      req.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function saveOfflinePdfFile(
  fileId: string,
  fileName: string,
  blob: Blob,
  source: 'local' | 'bundled' | 'cloud' = 'local'
): Promise<boolean> {
  if (!fileId || !blob) return false;
  const record: StoredOfflinePdf = {
    fileId,
    fileName: fileName || `${fileId}.pdf`,
    blob,
    savedAt: Date.now(),
    source,
  };
  memoryPdfFallback.set(fileId, record);

  const db = await openPdfDb();
  if (!db) return true;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PDF_STORE_NAME, 'readwrite');
      tx.objectStore(PDF_STORE_NAME).put(record, fileId);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
        resolve(true);
      };
      tx.onerror = () => {
        try {
          db.close();
        } catch {}
        resolve(false);
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve(false);
    }
  });
}

export async function loadOfflinePdfFile(fileId: string): Promise<StoredOfflinePdf | null> {
  if (!fileId) return null;
  const cached = memoryPdfFallback.get(fileId);
  if (cached) return cached;

  const db = await openPdfDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(PDF_STORE_NAME, 'readonly');
      const req = tx.objectStore(PDF_STORE_NAME).get(fileId);
      req.onsuccess = () => {
        const val = req.result as StoredOfflinePdf | undefined;
        if (val && val.blob) {
          memoryPdfFallback.set(fileId, val);
          resolve(val);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve(null);
    }
  });
}

export async function deleteOfflinePdfFile(fileId: string): Promise<void> {
  if (!fileId) return;
  memoryPdfFallback.delete(fileId);
  const db = await openPdfDb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PDF_STORE_NAME, 'readwrite');
      tx.objectStore(PDF_STORE_NAME).delete(fileId);
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
        resolve();
      };
      tx.onerror = () => {
        try {
          db.close();
        } catch {}
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve();
    }
  });
}

export async function pruneUnusedOfflinePdfFiles(activeFileIds: Set<string>): Promise<void> {
  for (const key of Array.from(memoryPdfFallback.keys())) {
    if (!activeFileIds.has(key)) {
      memoryPdfFallback.delete(key);
    }
  }

  const db = await openPdfDb();
  if (!db) return;

  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(PDF_STORE_NAME, 'readwrite');
      const store = tx.objectStore(PDF_STORE_NAME);
      const keysReq = store.getAllKeys();
      keysReq.onsuccess = () => {
        const keys = keysReq.result || [];
        for (const k of keys) {
          const id = String(k);
          if (!activeFileIds.has(id)) {
            store.delete(k);
          }
        }
      };
      tx.oncomplete = () => {
        try {
          db.close();
        } catch {}
        resolve();
      };
      tx.onerror = () => {
        try {
          db.close();
        } catch {}
        resolve();
      };
    } catch {
      try {
        db.close();
      } catch {}
      resolve();
    }
  });
}

// ============================================================================
// OPTION গ: BUNDLED / STATIC APK PDF LOADER
// ============================================================================

function resolveStaticPdfCandidateUrls(fileId?: string, pdfUrl?: string): string[] {
  const urls: string[] = [];
  if (pdfUrl && pdfUrl.trim()) {
    urls.push(pdfUrl.trim());
  }
  if (fileId && fileId.trim()) {
    const cleanId = fileId.trim().replace(/^\/+/, '');
    if (cleanId.endsWith('.pdf')) {
      urls.push(`./pdfs/${cleanId}`);
    } else {
      urls.push(`./pdfs/${cleanId}.pdf`);
    }
  }
  return Array.from(new Set(urls));
}

/**
 * Attempts to load a PDF bundled inside the APK (`public/pdfs/` or `_pdfUrl`).
 * Strictly verifies the `%PDF-` header so SPA HTML fallbacks are ignored cleanly.
 */
export async function fetchBundledPdfFile(
  fileId: string,
  fileName?: string,
  pdfUrl?: string
): Promise<StoredOfflinePdf | null> {
  if (typeof fetch === 'undefined') return null;
  const candidates = resolveStaticPdfCandidateUrls(fileId, pdfUrl);

  for (const rawUrl of candidates) {
    try {
      const targetUrl =
        typeof window !== 'undefined' && !/^https?:\/\//i.test(rawUrl)
          ? new URL(rawUrl.replace(/^\.\//, ''), window.location.href).href
          : rawUrl;
      const resp = await fetch(targetUrl);
      if (!resp.ok) continue;
      const buf = await resp.arrayBuffer();
      const bytes = new Uint8Array(buf);
      if (!hasValidPdfHeader(bytes)) continue;

      const blob = new Blob([bytes], { type: 'application/pdf' });
      const resolvedName =
        fileName ||
        rawUrl.split('/').pop()?.split('?')[0] ||
        `${fileId || 'voter'}.pdf`;
      const record: StoredOfflinePdf = {
        fileId: fileId || resolvedName,
        fileName: resolvedName,
        blob,
        savedAt: Date.now(),
        source: 'bundled',
      };
      memoryPdfFallback.set(record.fileId, record);
      return record;
    } catch {
      // Try next candidate
    }
  }

  return null;
}

// ============================================================================
// OPTION ক: EMERGENCY CLOUD PDF STORAGE (FIREBASE RTDB CHUNKS + AUTO-CACHE)
// ============================================================================

/**
 * Saves an admin-uploaded PDF locally in IndexedDB AND uploads it to Firebase RTDB
 * under `/cloud_pdfs/{safeKey}` in reliable chunks so every client app can download
 * and permanently cache it offline on demand.
 */
export async function uploadPdfToCloud(
  fileId: string,
  fileName: string,
  blob: Blob,
  updatedBy: string,
  onProgress?: (percent: number) => void
): Promise<CloudPdfUploadResult> {
  if (!fileId || !blob) {
    return {
      success: false,
      cloudSynced: false,
      fileId,
      error: 'অবৈধ PDF ফাইল।',
    };
  }

  // Always save locally first so Admin sees the original PDF immediately
  await saveOfflinePdfFile(fileId, fileName, blob, 'local');

  if (blob.size > MAX_CLOUD_PDF_BYTES) {
    return {
      success: true,
      cloudSynced: false,
      fileId,
      error: `"${fileName}" ফাইলটি ১৮ MB-এর বেশি হওয়ায় ক্লাউডে আপলোড করা হয়নি (শুধু আপনার ফোনে অফলাইনে সেভ হয়েছে)।`,
    };
  }

  if (isDeviceOffline()) {
    return {
      success: true,
      cloudSynced: false,
      fileId,
      error: 'অফলাইন অবস্থায় PDF শুধু আপনার ফোনে সেভ হয়েছে।',
    };
  }

  const key = encodePdfCloudKey(fileId);
  try {
    onProgress?.(5);
    const arrayBuffer = await blob.arrayBuffer();
    const bytes = new Uint8Array(arrayBuffer);
    if (!hasValidPdfHeader(bytes)) {
      return {
        success: false,
        cloudSynced: false,
        fileId,
        error: `"${fileName}" সঠিক PDF ফাইল নয়।`,
      };
    }

    const chunks = splitBytesIntoBase64Chunks(bytes);
    const totalChunks = chunks.length;

    // Upload chunks sequentially (or in small pairs) to avoid mobile WebView memory/socket spikes
    for (let i = 0; i < totalChunks; i++) {
      await set(ref(database, `cloud_pdfs/${key}/chunks/${i}`), chunks[i]);
      const pct = Math.min(95, Math.round(((i + 1) / totalChunks) * 90) + 5);
      onProgress?.(pct);
    }

    const meta: CloudPdfMeta = {
      fileId,
      fileName: fileName || `${fileId}.pdf`,
      size: bytes.length,
      chunkCount: totalChunks,
      updatedAt: Date.now(),
      updatedBy,
    };
    await set(ref(database, `cloud_pdfs/${key}/meta`), meta);
    onProgress?.(100);

    return {
      success: true,
      cloudSynced: true,
      fileId,
    };
  } catch (err: any) {
    const msg = String(err?.message || err || 'Cloud PDF upload failed');
    return {
      success: true,
      cloudSynced: false,
      fileId,
      error: msg.includes('PERMISSION_DENIED')
        ? 'PDF লোকাল ফোনে সেভ হয়েছে, তবে Firebase Rules-এ `cloud_pdfs` পারমিশন না থাকায় ক্লাউডে আপলোড হয়নি। "অ্যাপ কন্ট্রোল ও সিঙ্ক" ট্যাব থেকে নতুন Rules Publish করুন।'
        : `PDF ক্লাউডে আপলোড ব্যর্থ: ${msg}`,
    };
  }
}

/**
 * Downloads an emergency cloud PDF from Firebase RTDB (`/cloud_pdfs/{safeKey}`),
 * reconstructs the Blob, and caches it permanently in IndexedDB so subsequent opens are 100% offline.
 */
export async function downloadPdfFromCloud(
  fileId: string,
  onProgress?: (percent: number) => void
): Promise<StoredOfflinePdf | null> {
  if (!fileId || isDeviceOffline()) return null;

  const existingPromise = inFlightDownloads.get(fileId);
  if (existingPromise) return existingPromise;

  const task = (async (): Promise<StoredOfflinePdf | null> => {
    const key = encodePdfCloudKey(fileId);
    try {
      onProgress?.(5);
      const metaSnap = await withTimeout(
        get(ref(database, `cloud_pdfs/${key}/meta`)),
        8000,
        null
      );
      if (!metaSnap || !metaSnap.exists()) return null;

      const meta = metaSnap.val() as CloudPdfMeta;
      const chunkCount = Number(meta?.chunkCount || 0);
      if (!chunkCount || chunkCount <= 0) return null;

      const chunks: string[] = new Array(chunkCount);
      let completed = 0;
      const batchSize = 4;

      for (let start = 0; start < chunkCount; start += batchSize) {
        const indices: number[] = [];
        for (let idx = start; idx < Math.min(chunkCount, start + batchSize); idx++) {
          indices.push(idx);
        }
        const batchResults = await Promise.all(
          indices.map(async (idx) => {
            const snap = await withTimeout(
              get(ref(database, `cloud_pdfs/${key}/chunks/${idx}`)),
              12000,
              null
            );
            if (!snap || !snap.exists()) {
              throw new Error(`Missing PDF chunk ${idx}`);
            }
            completed++;
            onProgress?.(Math.min(95, Math.round((completed / chunkCount) * 90) + 5));
            return { idx, val: String(snap.val()) };
          })
        );
        for (const item of batchResults) {
          chunks[item.idx] = item.val;
        }
      }

      const bytes = joinBase64ChunksToBytes(chunks);
      if (!hasValidPdfHeader(bytes)) return null;

      const blob = new Blob([bytes], { type: 'application/pdf' });
      const fileName = meta.fileName || `${fileId}.pdf`;
      await saveOfflinePdfFile(fileId, fileName, blob, 'cloud');
      onProgress?.(100);

      return {
        fileId,
        fileName,
        blob,
        savedAt: Date.now(),
        source: 'cloud',
      };
    } catch (err) {
      console.warn(`Cloud PDF download failed for ${fileId}:`, err);
      return null;
    } finally {
      inFlightDownloads.delete(fileId);
    }
  })();

  inFlightDownloads.set(fileId, task);
  return task;
}

/**
 * Removes cloud PDFs (and local IndexedDB copies) when an admin deletes a cloud village.
 */
export async function deleteCloudPdfFiles(fileIds: string[]): Promise<void> {
  const uniqueIds = Array.from(new Set((fileIds || []).filter(Boolean)));
  for (const fid of uniqueIds) {
    await deleteOfflinePdfFile(fid);
    if (!isDeviceOffline()) {
      try {
        await remove(ref(database, `cloud_pdfs/${encodePdfCloudKey(fid)}`));
      } catch (err) {
        console.warn(`Cloud PDF delete skipped for ${fid}:`, err);
      }
    }
  }
}

// ============================================================================
// UNIFIED HYBRID RESOLVER (LOCAL CACHE → BUNDLED APK → FIREBASE CLOUD)
// ============================================================================

/**
 * Resolves the source PDF for a voter in optimal priority order:
 * 1) Local IndexedDB cache (0ms, 100% offline)
 * 2) Bundled APK / Static PDF (`_pdfUrl` or `./pdfs/<fileId>.pdf` — Option গ)
 * 3) Emergency Firebase Cloud PDF (`/cloud_pdfs/<fileId>` — Option ক, auto-cached permanently)
 */
export async function resolvePdfForVoter(
  voter: Voter,
  onProgress?: (progress: PdfResolveProgress) => void
): Promise<StoredOfflinePdf | null> {
  const fileId = voter._pdfFileId || '';
  const fileName = voter._pdfFileName || '';
  const pdfUrl = voter._pdfUrl || '';

  if (!fileId && !pdfUrl) return null;

  // 1. Local IndexedDB Cache (instant offline)
  if (fileId) {
    onProgress?.({ stage: 'local', percent: 15, message: 'অফলাইন ক্যাশ খোঁজা হচ্ছে...' });
    const local = await loadOfflinePdfFile(fileId);
    if (local && local.blob) {
      return local;
    }
  }

  // 2. Option গ — Bundled APK / Static PDF Asset (instant offline)
  onProgress?.({ stage: 'bundled', percent: 35, message: 'অ্যাপের ভেতরের মূল PDF লোড হচ্ছে...' });
  const bundled = await fetchBundledPdfFile(fileId, fileName, pdfUrl);
  if (bundled && bundled.blob) {
    return bundled;
  }

  // 3. Option ক — Emergency Cloud PDF from Firebase (downloads once & caches permanently)
  if (fileId && !isDeviceOffline()) {
    onProgress?.({
      stage: 'cloud',
      percent: 10,
      message: 'প্রথমবার ক্লাউড থেকে মূল PDF ডাউনলোড হচ্ছে...',
    });
    const cloud = await downloadPdfFromCloud(fileId, (pct) => {
      onProgress?.({
        stage: 'cloud',
        percent: pct,
        message: `ক্লাউড থেকে মূল PDF ডাউনলোড হচ্ছে (${pct}%) — এরপর থেকে অফলাইনেই চলবে...`,
      });
    });
    if (cloud && cloud.blob) {
      return cloud;
    }
  }

  return null;
}

export function clearMemoryPdfCacheForTest(): void {
  memoryPdfFallback.clear();
  inFlightDownloads.clear();
}
