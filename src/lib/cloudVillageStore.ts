import { ref, get, set, remove, onValue, Unsubscribe } from 'firebase/database';
import { database } from './firebase';
import { Voter } from '../types';
import {
  convertToBengaliNumbers,
  convertToEnglishNumbers,
  isMigrated,
  normalizeBengaliText,
  prepareVoter,
  registerDynamicVillageMeta,
} from './bengaliUtils';
import { isDeviceOffline, withTimeout } from './offlineVoterCache';
import { deleteCloudPdfFiles } from './offlinePdfStore';

const CLOUD_VILLAGES_DB_NAME = 'voter_offline_db';
const CLOUD_VILLAGES_DB_VERSION = 1;
const CLOUD_VILLAGES_STORE_NAME = 'kv';
const CLOUD_VILLAGES_CACHE_KEY = 'cloud_villages_v1';

export interface CloudVillageMeta {
  key: string;
  name: string;
  wardNo?: string;
  pollingCenter?: string;
  total: number;
  males: number;
  females: number;
  migrated: number;
  updatedAt: number;
  updatedBy?: string;
  hasPdf?: boolean;
  pdfFileIds?: string[];
}

export interface CloudVillageRecord extends CloudVillageMeta {
  voters: Voter[];
}

export interface ParsedVillageJsonResult {
  success: boolean;
  voters: Voter[];
  detectedVillageName?: string;
  detectedWardNo?: string;
  detectedPollingCenter?: string;
  total: number;
  males: number;
  females: number;
  migrated: number;
  error?: string;
}

let memoryCloudVillagesCache: Record<string, CloudVillageRecord> = {};

/**
 * Encodes a Bengali/English village name into a safe Firebase RTDB path key
 * (no '.', '#', '$', '[', ']', '/', or control chars).
 */
export function encodeVillageCloudKey(villageName: string): string {
  const normalized = normalizeBengaliText(villageName || '').trim();
  if (!normalized) return '';
  return encodeURIComponent(normalized)
    .replace(/\./g, '%2E')
    .replace(/%/g, '_')
    .slice(0, 180);
}

function normalizeGenderValue(raw: unknown, fallbackGender?: 'পুরুষ' | 'মহিলা'): string {
  const s = String(raw ?? '').trim().toLowerCase();
  if (
    s === 'মহিলা' ||
    s === 'নারী' ||
    s === 'female' ||
    s === 'f' ||
    s === 'woman' ||
    s === 'women'
  ) {
    return 'মহিলা';
  }
  if (s === 'পুরুষ' || s === 'male' || s === 'm' || s === 'man' || s === 'men') {
    return 'পুরুষ';
  }
  return fallbackGender || 'পুরুষ';
}

function pickFirstString(obj: Record<string, unknown>, keys: string[]): string {
  for (const k of keys) {
    const v = obj[k];
    if (v !== undefined && v !== null) {
      const str = String(v).trim();
      if (str) return str;
    }
  }
  return '';
}

function roundBoxCoord(n: unknown): number {
  const num = Number(n);
  if (!Number.isFinite(num)) return 0;
  return Math.max(0, Math.min(1, Math.round(num * 10000) / 10000));
}

/**
 * Strips heavy runtime-computed fields (_norm*, _phonetic*, _consonant*, _prepared)
 * and standardizes every voter record for compact cloud storage while preserving
 * original PDF source page & bounding box metadata.
 */
export function sanitizeVoterForCloud(
  raw: Record<string, unknown>,
  villageName: string,
  wardNo?: string,
  fallbackGender?: 'পুরুষ' | 'মহিলা'
): Voter {
  const serialNo = pickFirstString(raw, ['serialNo', 'serial', 'sl', 'ক্রমিক', 'ক্রমিক নং', 'ক্রমিক_নং']);
  const name = pickFirstString(raw, ['name', 'voterName', 'নাম', 'ভোটারের নাম']);
  const voterId = pickFirstString(raw, ['voterId', 'voterNo', 'nid', 'ভোটার নং', 'ভোটার আইডি', 'ভোটার_নং']);
  const fatherName = pickFirstString(raw, ['fatherName', 'father', 'পিতা', 'পিতার নাম', 'পিতা/স্বামী']);
  const motherName = pickFirstString(raw, ['motherName', 'mother', 'মাতা', 'মাতার নাম']);
  const dob = pickFirstString(raw, ['dob', 'birthDate', 'dateOfBirth', 'জন্ম তারিখ', 'জন্ম']);
  const profession = pickFirstString(raw, ['profession', 'occupation', 'পেশা']);
  const address = pickFirstString(raw, ['address', 'ঠিকানা']);
  const remarks = pickFirstString(raw, ['remarks', 'status', 'মন্তব্য']);
  const gender = normalizeGenderValue(
    raw.gender ?? raw['লিঙ্গ'] ?? raw['sex'],
    fallbackGender
  );

  const rawWard = pickFirstString(raw, ['wardNo', 'ward', 'ওয়ার্ড', 'ওয়ার্ড', 'ওয়ার্ড নং']) || wardNo || '';
  const cleanWard = (() => {
    if (!rawWard) return '';
    const digits = convertToEnglishNumbers(rawWard).replace(/\D/g, '');
    if (digits.length === 1) return convertToBengaliNumbers(`0${digits}`);
    return rawWard;
  })();

  const baseVoter: Voter = {
    serialNo,
    name,
    gender,
    dob,
    fatherName,
    motherName,
    profession,
    voterId,
    address,
    villageName: villageName.trim(),
  };
  if (cleanWard) baseVoter.wardNo = cleanWard;
  if (remarks) baseVoter.remarks = remarks;

  // Preserve original PDF page & bounding box metadata for "মূল পিডিএফ" viewer
  const pdfFileId = pickFirstString(raw, ['_pdfFileId', 'pdfFileId', 'fileId']);
  const pdfFileName = pickFirstString(raw, ['_pdfFileName', 'pdfFileName', 'fileName']);
  const pdfUrl = pickFirstString(raw, ['_pdfUrl', 'pdfUrl']);
  const rawPageNum = Number(raw._pdfPageNum ?? raw.pdfPageNum ?? raw.pageNum);
  if (pdfFileId) baseVoter._pdfFileId = pdfFileId;
  if (pdfFileName) baseVoter._pdfFileName = pdfFileName;
  if (pdfUrl) baseVoter._pdfUrl = pdfUrl;
  if (Number.isFinite(rawPageNum) && rawPageNum > 0) {
    baseVoter._pdfPageNum = Math.floor(rawPageNum);
  }
  const rawBox = (raw._pdfBox ?? raw.pdfBox) as Record<string, unknown> | undefined;
  if (rawBox && typeof rawBox === 'object') {
    const w = roundBoxCoord(rawBox.w);
    const h = roundBoxCoord(rawBox.h);
    if (w > 0 && h > 0) {
      baseVoter._pdfBox = {
        x: roundBoxCoord(rawBox.x),
        y: roundBoxCoord(rawBox.y),
        w,
        h,
      };
    }
  }

  const explicitMig = raw._isMigrated === true || raw.isMigrated === true;
  if (explicitMig || isMigrated(baseVoter)) {
    baseVoter._isMigrated = true;
    if (!baseVoter.name) baseVoter.name = 'মাইগ্রেট হয়েছে';
  }

  return baseVoter;
}

/**
 * Parses a JSON string uploaded by the Admin into clean standardized Voter records.
 * Supports:
 * 1) Array of voter objects: [ { serialNo, name, ... }, ... ]
 * 2) Object with voters/data array: { villageName, wardNo, pollingCenter, voters: [...] }
 * 3) Object with separate male/female arrays: { name, wardNo, male: [...], female: [...] }
 */
export function parseVillageVoterJsonInput(
  jsonText: string,
  options: {
    villageName?: string;
    wardNo?: string;
    fallbackGender?: 'পুরুষ' | 'মহিলা';
  } = {}
): ParsedVillageJsonResult {
  const trimmed = (jsonText || '').trim().replace(/^\uFEFF/, '');
  if (!trimmed) {
    return {
      success: false,
      voters: [],
      total: 0,
      males: 0,
      females: 0,
      migrated: 0,
      error: 'JSON ফাইলটি খালি রয়েছে।',
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch (err: any) {
    return {
      success: false,
      voters: [],
      total: 0,
      males: 0,
      females: 0,
      migrated: 0,
      error: `সঠিক JSON ফরম্যাট নয়: ${err?.message || 'Syntax Error'}`,
    };
  }

  let detectedVillageName = '';
  let detectedWardNo = '';
  let detectedPollingCenter = '';
  const collected: Array<{ raw: Record<string, unknown>; genderHint?: 'পুরুষ' | 'মহিলা' }> = [];

  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        collected.push({
          raw: item as Record<string, unknown>,
          genderHint: options.fallbackGender,
        });
      }
    }
  } else if (parsed && typeof parsed === 'object') {
    const obj = parsed as Record<string, unknown>;
    detectedVillageName = pickFirstString(obj, [
      'villageName',
      'name',
      'village',
      'গ্রাম',
      'গ্রামের নাম',
    ]);
    detectedWardNo = pickFirstString(obj, [
      'wardNo',
      'ward',
      'ওয়ার্ড',
      'ওয়ার্ড',
      'ওয়ার্ড নং',
    ]);
    detectedPollingCenter = pickFirstString(obj, [
      'pollingCenter',
      'center',
      'centerName',
      'pollingStation',
      'votingCenter',
      'ভোটকেন্দ্র',
      'ভোট কেন্দ্র',
      'কেন্দ্র',
    ]);

    const maleArr = Array.isArray(obj.male)
      ? obj.male
      : Array.isArray(obj.males)
      ? obj.males
      : null;
    const femaleArr = Array.isArray(obj.female)
      ? obj.female
      : Array.isArray(obj.females)
      ? obj.females
      : null;

    if (maleArr || femaleArr) {
      if (maleArr) {
        for (const item of maleArr) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            collected.push({ raw: item as Record<string, unknown>, genderHint: 'পুরুষ' });
          }
        }
      }
      if (femaleArr) {
        for (const item of femaleArr) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            collected.push({ raw: item as Record<string, unknown>, genderHint: 'মহিলা' });
          }
        }
      }
    } else {
      const listArr = Array.isArray(obj.voters)
        ? obj.voters
        : Array.isArray(obj.data)
        ? obj.data
        : null;
      if (listArr) {
        for (const item of listArr) {
          if (item && typeof item === 'object' && !Array.isArray(item)) {
            collected.push({
              raw: item as Record<string, unknown>,
              genderHint: options.fallbackGender,
            });
          }
        }
      }
    }
  }

  // Fallback: detect villageName, wardNo, pollingCenter from voter records themselves
  if (collected.length > 0 && (!detectedVillageName || !detectedWardNo || !detectedPollingCenter)) {
    for (const entry of collected) {
      if (!detectedVillageName) {
        detectedVillageName = pickFirstString(entry.raw, [
          'villageName',
          'village',
          'গ্রাম',
          'গ্রামের নাম',
        ]);
      }
      if (!detectedWardNo) {
        detectedWardNo = pickFirstString(entry.raw, [
          'wardNo',
          'ward',
          'ওয়ার্ড',
          'ওয়ার্ড',
          'ওয়ার্ড নং',
        ]);
      }
      if (!detectedPollingCenter) {
        detectedPollingCenter = pickFirstString(entry.raw, [
          'pollingCenter',
          'center',
          'centerName',
          'pollingStation',
          'votingCenter',
          'ভোটকেন্দ্র',
          'ভোট কেন্দ্র',
          'কেন্দ্র',
        ]);
      }
      if (detectedVillageName && detectedWardNo && detectedPollingCenter) break;
    }
  }

  if (detectedWardNo) {
    const digits = convertToEnglishNumbers(detectedWardNo).replace(/\D/g, '');
    if (digits.length === 1) {
      detectedWardNo = convertToBengaliNumbers(`0${digits}`);
    }
  }

  if (collected.length === 0) {
    return {
      success: false,
      voters: [],
      total: 0,
      males: 0,
      females: 0,
      migrated: 0,
      error: 'JSON ফাইলে কোনো ভোটারের তালিকা পাওয়া যায়নি। একটি ভোটার অ্যারে ([...]) অথবা { voters: [...] } ফরম্যাট দিন।',
    };
  }

  const targetVillage = (options.villageName || detectedVillageName || '').trim();
  const targetWard = (options.wardNo || detectedWardNo || '').trim();

  const voters: Voter[] = [];
  let males = 0;
  let females = 0;
  let migrated = 0;

  for (const entry of collected) {
    const clean = sanitizeVoterForCloud(
      entry.raw,
      targetVillage,
      targetWard,
      entry.genderHint
    );
    // Keep row if it has at least a name, serialNo, or voterId
    if (!clean.name && !clean.serialNo && !clean.voterId) continue;
    voters.push(clean);
    if (clean._isMigrated) {
      migrated++;
    }
    if (clean.gender === 'মহিলা') females++;
    else males++;
  }

  if (voters.length === 0) {
    return {
      success: false,
      voters: [],
      total: 0,
      males: 0,
      females: 0,
      migrated: 0,
      error: 'JSON ফাইলে বৈধ কোনো ভোটারের নাম, ক্রমিক বা ভোটার নং পাওয়া যায়নি।',
    };
  }

  return {
    success: true,
    voters,
    detectedVillageName: detectedVillageName || undefined,
    detectedWardNo: detectedWardNo || undefined,
    detectedPollingCenter: detectedPollingCenter || undefined,
    total: voters.length,
    males,
    females,
    migrated,
  };
}

// ============================================================================
// INDEXEDDB OFFLINE CACHE FOR CLOUD VILLAGES
// ============================================================================

function openCloudVillagesDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(CLOUD_VILLAGES_DB_NAME, CLOUD_VILLAGES_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CLOUD_VILLAGES_STORE_NAME)) {
          db.createObjectStore(CLOUD_VILLAGES_STORE_NAME);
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

export async function loadCachedCloudVillages(): Promise<Record<string, CloudVillageRecord>> {
  const db = await openCloudVillagesDb();
  if (db) {
    const fromDb = await new Promise<Record<string, CloudVillageRecord> | null>((resolve) => {
      try {
        const tx = db.transaction(CLOUD_VILLAGES_STORE_NAME, 'readonly');
        const store = tx.objectStore(CLOUD_VILLAGES_STORE_NAME);
        const req = store.get(CLOUD_VILLAGES_CACHE_KEY);
        req.onsuccess = () => {
          const val = req.result;
          if (val && typeof val === 'object' && !Array.isArray(val)) {
            resolve(val as Record<string, CloudVillageRecord>);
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
    if (fromDb) {
      memoryCloudVillagesCache = fromDb;
      return fromDb;
    }
  }
  return { ...memoryCloudVillagesCache };
}

export async function saveCachedCloudVillages(
  records: Record<string, CloudVillageRecord>
): Promise<boolean> {
  memoryCloudVillagesCache = { ...records };
  const db = await openCloudVillagesDb();
  if (!db) return true;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CLOUD_VILLAGES_STORE_NAME, 'readwrite');
      const store = tx.objectStore(CLOUD_VILLAGES_STORE_NAME);
      store.put(records, CLOUD_VILLAGES_CACHE_KEY);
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

export function clearMemoryCloudVillagesCacheForTest(): void {
  memoryCloudVillagesCache = {};
}

// ============================================================================
// FIREBASE RTDB SYNC & CRUD FOR CLOUD VILLAGES
// ============================================================================

/**
 * Fetches `/cloud_villages/meta`, compares `updatedAt` with IndexedDB cache,
 * downloads ONLY new/changed villages from `/cloud_villages/data/{key}`,
 * removes deleted villages from cache, and returns the up-to-date cloud villages map.
 */
export async function syncCloudVillagesWithCache(
  timeoutMs = 5000
): Promise<Record<string, CloudVillageRecord>> {
  const cached = await loadCachedCloudVillages();
  if (isDeviceOffline()) {
    return cached;
  }

  try {
    const metaSnap = await withTimeout(
      get(ref(database, 'cloud_villages/meta')),
      timeoutMs,
      null
    );
    if (!metaSnap) {
      return cached;
    }

    const remoteMetaRaw = metaSnap.exists() ? (metaSnap.val() as Record<string, CloudVillageMeta>) : {};
    const nextCache: Record<string, CloudVillageRecord> = {};
    const keysToFetch: string[] = [];

    for (const [key, meta] of Object.entries(remoteMetaRaw || {})) {
      if (!meta || !meta.name) continue;
      const existing = cached[key];
      if (existing && existing.updatedAt === meta.updatedAt && Array.isArray(existing.voters) && existing.voters.length > 0) {
        nextCache[key] = existing;
      } else {
        keysToFetch.push(key);
      }
    }

    for (const key of keysToFetch) {
      try {
        const dataSnap = await withTimeout(
          get(ref(database, `cloud_villages/data/${key}`)),
          Math.max(timeoutMs, 8000),
          null
        );
        if (dataSnap && dataSnap.exists()) {
          const val = dataSnap.val();
          const meta = remoteMetaRaw[key];
          const votersArr: Voter[] = Array.isArray(val?.voters) ? val.voters : [];
          if (votersArr.length > 0 && meta) {
            nextCache[key] = {
              ...meta,
              key,
              voters: votersArr,
            };
          }
        }
      } catch (e) {
        console.warn(`Failed to download cloud village ${key}:`, e);
        if (cached[key]) {
          nextCache[key] = cached[key];
        }
      }
    }

    await saveCachedCloudVillages(nextCache);
    return nextCache;
  } catch (err) {
    console.warn('Cloud villages sync skipped/failed (using cache):', err);
    return cached;
  }
}

/**
 * Real-time subscription to `/cloud_villages/meta` so any village add/replace/delete
 * by an admin immediately syncs to all open client apps.
 */
export function subscribeCloudVillagesMeta(
  onMetaChanged: () => void
): Unsubscribe {
  if (isDeviceOffline()) {
    return () => {};
  }
  let isFirstSnapshot = true;
  try {
    return onValue(
      ref(database, 'cloud_villages/meta'),
      () => {
        if (isFirstSnapshot) {
          isFirstSnapshot = false;
          return;
        }
        onMetaChanged();
      },
      (err) => {
        console.warn('cloud_villages/meta listener error:', err?.message);
      }
    );
  } catch {
    return () => {};
  }
}

export interface SaveCloudVillageInput {
  villageName: string;
  wardNo?: string;
  pollingCenter?: string;
  voters: Voter[];
  updatedBy: string;
}

export interface SaveCloudVillageResult {
  success: boolean;
  cloudSynced: boolean;
  record?: CloudVillageRecord;
  error?: string;
}

/**
 * Saves a new or replaced village to Firebase RTDB (`/cloud_villages/data/{key}` + `/cloud_villages/meta/{key}`)
 * and updates IndexedDB offline cache immediately.
 */
export async function saveCloudVillage(
  input: SaveCloudVillageInput
): Promise<SaveCloudVillageResult> {
  const cleanName = normalizeBengaliText(input.villageName || '').trim();
  if (!cleanName) {
    return { success: false, cloudSynced: false, error: 'গ্রামের নাম লিখুন।' };
  }
  if (!Array.isArray(input.voters) || input.voters.length === 0) {
    return { success: false, cloudSynced: false, error: 'ভোটারের তালিকা খালি।' };
  }

  const key = encodeVillageCloudKey(cleanName);
  const cleanWard = (() => {
    const w = (input.wardNo || '').trim();
    if (!w) return '';
    const digits = convertToEnglishNumbers(w).replace(/\D/g, '');
    return digits.length === 1 ? convertToBengaliNumbers(`0${digits}`) : w;
  })();
  const cleanCenter = (input.pollingCenter || '').trim();

  let males = 0;
  let females = 0;
  let migrated = 0;
  const pdfFileIdSet = new Set<string>();
  const compactVoters: Voter[] = input.voters.map((v) => {
    const clean = sanitizeVoterForCloud(
      v as unknown as Record<string, unknown>,
      cleanName,
      cleanWard,
      v.gender === 'মহিলা' ? 'মহিলা' : 'পুরুষ'
    );
    if (clean._isMigrated) migrated++;
    if (clean.gender === 'মহিলা') females++;
    else males++;
    if (clean._pdfFileId) pdfFileIdSet.add(clean._pdfFileId);
    return clean;
  });

  const pdfFileIds = Array.from(pdfFileIdSet);
  const hasPdf = pdfFileIds.length > 0 || compactVoters.some((v) => Boolean(v._pdfUrl));

  const now = Date.now();
  const meta: CloudVillageMeta = {
    key,
    name: cleanName,
    ...(cleanWard ? { wardNo: cleanWard } : {}),
    ...(cleanCenter ? { pollingCenter: cleanCenter } : {}),
    total: compactVoters.length,
    males,
    females,
    migrated,
    updatedAt: now,
    updatedBy: input.updatedBy,
    ...(hasPdf ? { hasPdf: true } : {}),
    ...(pdfFileIds.length > 0 ? { pdfFileIds } : {}),
  };

  const fullRecord: CloudVillageRecord = {
    ...meta,
    voters: compactVoters,
  };

  // Always update local offline cache immediately so admin sees changes instantly
  const cached = await loadCachedCloudVillages();
  cached[key] = fullRecord;
  await saveCachedCloudVillages(cached);
  registerDynamicVillageMeta(cleanName, cleanWard, cleanCenter);

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cloud_villages_updated'));
  }

  if (isDeviceOffline()) {
    return {
      success: true,
      cloudSynced: false,
      record: fullRecord,
      error: 'অফলাইন অবস্থায় লোকাল ক্যাশে সেভ হয়েছে। অনলাইনে এসে আবার সেভ করুন।',
    };
  }

  try {
    // Write data first, then update meta atomically so clients never fetch half-written data
    await set(ref(database, `cloud_villages/data/${key}`), {
      name: cleanName,
      ...(cleanWard ? { wardNo: cleanWard } : {}),
      ...(cleanCenter ? { pollingCenter: cleanCenter } : {}),
      ...(hasPdf ? { hasPdf: true } : {}),
      ...(pdfFileIds.length > 0 ? { pdfFileIds } : {}),
      updatedAt: now,
      updatedBy: input.updatedBy,
      voters: compactVoters,
    });
    await set(ref(database, `cloud_villages/meta/${key}`), meta);
    return { success: true, cloudSynced: true, record: fullRecord };
  } catch (err: any) {
    const msg = String(err?.message || err || 'Firebase write failed');
    return {
      success: true,
      cloudSynced: false,
      record: fullRecord,
      error: msg.includes('PERMISSION_DENIED')
        ? 'লোকাল প্রিভিউতে সেভ হয়েছে, তবে Firebase Rules আপডেট না থাকায় ক্লাউডে সিঙ্ক হয়নি। "অ্যাপ কন্ট্রোল ও সিঙ্ক" ট্যাব থেকে নতুন Rules কপি করে Firebase-এ Publish করুন।'
        : `লোকাল প্রিভিউতে সেভ হয়েছে, তবে ক্লাউড সিঙ্ক ব্যর্থ: ${msg}`,
    };
  }
}

/**
 * Deletes a cloud village (either removes an added village or reverts a replaced bundled village back to bundled data).
 * Also cleans up any cloud PDFs exclusively referenced by the removed village.
 */
export async function deleteCloudVillage(
  villageKeyOrName: string
): Promise<{ success: boolean; cloudSynced: boolean; error?: string }> {
  const cached = await loadCachedCloudVillages();
  const key = cached[villageKeyOrName]
    ? villageKeyOrName
    : encodeVillageCloudKey(villageKeyOrName);

  const removedRecord = cached[key];
  delete cached[key];
  await saveCachedCloudVillages(cached);

  // Collect PDF IDs still referenced by remaining cloud villages
  const stillReferencedPdfIds = new Set<string>();
  for (const rec of Object.values(cached)) {
    for (const fid of rec?.pdfFileIds || []) stillReferencedPdfIds.add(fid);
    for (const v of rec?.voters || []) {
      if (v?._pdfFileId) stillReferencedPdfIds.add(v._pdfFileId);
    }
  }
  const candidateDeletePdfIds = new Set<string>(removedRecord?.pdfFileIds || []);
  for (const v of removedRecord?.voters || []) {
    if (v?._pdfFileId) candidateDeletePdfIds.add(v._pdfFileId);
  }
  const orphanedPdfIds = Array.from(candidateDeletePdfIds).filter(
    (fid) => !stillReferencedPdfIds.has(fid)
  );

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('cloud_villages_updated'));
  }

  if (isDeviceOffline()) {
    if (orphanedPdfIds.length > 0) {
      await deleteCloudPdfFiles(orphanedPdfIds);
    }
    return { success: true, cloudSynced: false };
  }

  try {
    await remove(ref(database, `cloud_villages/meta/${key}`));
    await remove(ref(database, `cloud_villages/data/${key}`));
    if (orphanedPdfIds.length > 0) {
      await deleteCloudPdfFiles(orphanedPdfIds);
    }
    return { success: true, cloudSynced: true };
  } catch (err: any) {
    return {
      success: true,
      cloudSynced: false,
      error: err?.message || 'Firebase delete failed',
    };
  }
}

/**
 * Merges bundled villages with cloud villages:
 * - Cloud village with same name as a bundled village REPLACES the bundled village.
 * - Cloud village with a new name is ADDED to the villages map.
 * - Every voter is prepared via `prepareVoter` and dynamic ward/center metadata is registered.
 */
export function mergeBundledAndCloudVillages(
  bundled: Record<string, Voter[]>,
  cloudRecords: Record<string, CloudVillageRecord>
): Record<string, Voter[]> {
  const merged: Record<string, Voter[]> = { ...bundled };

  for (const rec of Object.values(cloudRecords || {})) {
    if (!rec || !rec.name || !Array.isArray(rec.voters) || rec.voters.length === 0) continue;
    registerDynamicVillageMeta(rec.name, rec.wardNo, rec.pollingCenter);
    merged[rec.name] = rec.voters.map((v) =>
      prepareVoter(
        {
          ...v,
          villageName: rec.name,
          wardNo: v.wardNo || rec.wardNo || undefined,
        },
        rec.name
      )
    );
  }

  return merged;
}
