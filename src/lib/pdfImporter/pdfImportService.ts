import { Voter } from '../../types';
import { prepareVoter, resolveVillagePollingCenter, resolveVillageWardNo } from '../bengaliUtils';
import { toEnglishDigits } from './decoder.js';
import { parseVoterListPdf, ParsedPdfResult } from './parser.js';
import {
  buildApkJsonBundle,
  groupFilesIntoVillages,
  ParsedFileEntry,
  VillageGroupConfig,
} from './exporter.js';

export interface PdfParseProgress {
  fileIndex: number;
  totalFiles: number;
  fileName: string;
  currentPage: number;
  totalPages: number;
  percent: number;
}

export interface StagedPdfFile extends ParsedFileEntry {
  genderOverride: 'পুরুষ' | 'মহিলা';
  voterCount: number;
  activeCount: number;
  pdfBlob?: Blob;
}

export interface PdfImportSummary {
  villageCount: number;
  maleCount: number;
  femaleCount: number;
  activeMaleCount: number;
  activeFemaleCount: number;
  migratedCount: number;
  activeTotalCount: number;
  totalCount: number;
}

let pdfjsPromise: Promise<any> | null = null;

function resolveAssetUrl(relativePath: string): string {
  const clean = relativePath.replace(/^\.?\//, '');
  if (typeof window === 'undefined') return `./${clean}`;
  try {
    return new URL(clean, window.location.href).href;
  } catch {
    return `./${clean}`;
  }
}

/**
 * Dynamically load the bundled offline PDF.js ES module & configure its local worker.
 */
export async function loadPdfJs(): Promise<any> {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      const moduleUrl = resolveAssetUrl('vendor/pdf.min.js');
      const workerUrl = resolveAssetUrl('vendor/pdf.worker.min.js');
      const pdfjsLib = await import(/* @vite-ignore */ moduleUrl);
      if (pdfjsLib?.GlobalWorkerOptions) {
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;
      }
      return pdfjsLib;
    })().catch((err) => {
      pdfjsPromise = null;
      throw err;
    });
  }
  return pdfjsPromise;
}

/**
 * Parse one or more EC voter list PDF files completely offline in the browser/WebView.
 */
export async function parsePdfFilesOffline(
  files: File[],
  options?: {
    forcedGender?: 'পুরুষ' | 'মহিলা';
    onProgress?: (progress: PdfParseProgress) => void;
  }
): Promise<StagedPdfFile[]> {
  const pdfjsLib = await loadPdfJs();
  const parsedEntries: StagedPdfFile[] = [];

  for (let i = 0; i < files.length; i++) {
    const file = files[i];
    const fileId = `pdf_${Date.now()}_${i}_${Math.random().toString(36).slice(2, 7)}`;

    options?.onProgress?.({
      fileIndex: i,
      totalFiles: files.length,
      fileName: file.name,
      currentPage: 0,
      totalPages: 0,
      percent: 2,
    });

    const arrayBuffer = await file.arrayBuffer();
    // Keep an intact Blob copy for offline original-page viewing (PDF.js worker may transfer/detach its input buffer)
    const pdfBlob = new Blob([arrayBuffer], { type: 'application/pdf' });
    const uint8 = new Uint8Array(arrayBuffer.slice(0));

    const loadingTask = pdfjsLib.getDocument({
      data: uint8,
      useSystemFonts: true,
    });

    let pdfDoc: any = null;
    try {
      pdfDoc = await loadingTask.promise;

      const parsed: ParsedPdfResult = await parseVoterListPdf(
        pdfDoc,
        file.name,
        fileId,
        (curr, total) => {
          const pct = total > 0 ? Math.round((curr / total) * 100) : 50;
          options?.onProgress?.({
            fileIndex: i,
            totalFiles: files.length,
            fileName: file.name,
            currentPage: curr,
            totalPages: total,
            percent: pct,
          });
        }
      );

      const detectedGender =
        options?.forcedGender ||
        (parsed.meta?.gender === 'মহিলা'
          ? 'মহিলা'
          : parsed.meta?.gender === 'পুরুষ'
          ? 'পুরুষ'
          : 'পুরুষ');

      const activeCount = parsed.voters.filter((v) => !v.isMigrated).length;

      parsedEntries.push({
        ...parsed,
        genderOverride: detectedGender,
        voterCount: parsed.voters.length,
        activeCount,
        pdfBlob,
      });
    } finally {
      try {
        if (pdfDoc && typeof pdfDoc.destroy === 'function') {
          await pdfDoc.destroy();
        }
      } catch {
        // ignore cleanup errors
      }
    }
  }

  return parsedEntries;
}

/**
 * Group parsed PDF files into editable village configurations, auto-filling wardNo & pollingCenter
 * from EC voter area codes when the PDF lacked a cover page.
 */
export function buildVillageGroupsFromFiles(files: StagedPdfFile[]): VillageGroupConfig[] {
  const fileMap = new Map(files.map((f) => [f.fileId, f]));
  const groups = groupFilesIntoVillages(files);

  return groups.map((g) => {
    let firstVoterNo = '';
    for (const fid of g.fileIds) {
      const f = fileMap.get(fid);
      const sample = f?.voters?.find((v) => !v.isMigrated && v.voterNo);
      if (sample?.voterNo) {
        firstVoterNo = sample.voterNo;
        break;
      }
    }

    const wardNo = resolveVillageWardNo(g.name, g.wardNo, firstVoterNo) || g.wardNo;
    const pollingCenter =
      g.pollingCenter || resolveVillagePollingCenter(g.name, firstVoterNo) || '';

    return {
      ...g,
      wardNo,
      pollingCenter,
    };
  });
}

/**
 * Convert grouped PDF files into prepared Voter[] records keyed by village display name.
 */
export function buildPreparedVillagesFromImport(
  villageConfigs: VillageGroupConfig[],
  parsedFiles: StagedPdfFile[],
  includeMigrated = true
): {
  villagesMap: Record<string, Voter[]>;
  summary: PdfImportSummary;
} {
  const bundle = buildApkJsonBundle(villageConfigs, parsedFiles, {
    includeMigrated,
    pretty: false,
    preservePdfMeta: true,
  });

  const villagesMap: Record<string, Voter[]> = {};
  let maleCount = 0;
  let femaleCount = 0;
  let activeMaleCount = 0;
  let activeFemaleCount = 0;
  let migratedCount = 0;
  let activeTotalCount = 0;
  let totalCount = 0;

  for (const v of bundle.villages) {
    const villageName = (v.info.name || v.folder || 'অজানা গ্রাম').trim();
    const combinedRaw: Voter[] = [
      ...(v.male as Voter[]).map((item) => ({
        ...item,
        gender: item.gender || 'পুরুষ',
        villageName,
        wardNo: item.wardNo || v.info.wardNo || undefined,
      })),
      ...(v.female as Voter[]).map((item) => ({
        ...item,
        gender: item.gender || 'মহিলা',
        villageName,
        wardNo: item.wardNo || v.info.wardNo || undefined,
      })),
    ];

    const prepared = combinedRaw.map((item) => prepareVoter(item, villageName));
    if (villagesMap[villageName]) {
      villagesMap[villageName] = mergeVoterLists(villagesMap[villageName], prepared);
    } else {
      villagesMap[villageName] = prepared;
    }

    maleCount += v.stats.maleCount;
    femaleCount += v.stats.femaleCount;
    activeMaleCount += v.stats.activeMaleCount;
    activeFemaleCount += v.stats.activeFemaleCount;
    migratedCount += v.stats.migratedCount;
    activeTotalCount += v.stats.activeTotalCount;
    totalCount += v.stats.totalCount;
  }

  return {
    villagesMap,
    summary: {
      villageCount: Object.keys(villagesMap).length,
      maleCount,
      femaleCount,
      activeMaleCount,
      activeFemaleCount,
      migratedCount,
      activeTotalCount,
      totalCount,
    },
  };
}

/**
 * Composite deduplication key that preserves distinct voters even when EC PDFs print
 * the same 12-digit voterId on different serial numbers or across Male vs Female PDFs,
 * while still deduplicating exact duplicate rows if the same PDF is imported twice.
 */
export function getVoterDedupKey(v: Voter): string {
  const gender = (v._gender || v.gender || '').trim();
  const serialNum = Number(toEnglishDigits(String(v.serialNo || '')).replace(/\D/g, '')) || 0;
  const vid = toEnglishDigits(String(v.voterId || '')).replace(/\D/g, '');
  const name = (v.name || '').trim();
  return `${gender}:${serialNum}:${vid}:${name}`;
}

/**
 * Merge two voter lists for the same village (e.g. Male PDF added first, Female PDF added later),
 * deduplicating only exact duplicate rows and sorting by gender then serialNo ascending.
 */
export function mergeVoterLists(existing: Voter[], incoming: Voter[]): Voter[] {
  const byKey = new Map<string, Voter>();
  for (const v of existing) {
    byKey.set(getVoterDedupKey(v), v);
  }
  for (const v of incoming) {
    byKey.set(getVoterDedupKey(v), v);
  }

  return Array.from(byKey.values()).sort((a, b) => {
    const gA = (a._gender || a.gender || '') === 'মহিলা' ? 1 : 0;
    const gB = (b._gender || b.gender || '') === 'মহিলা' ? 1 : 0;
    if (gA !== gB) return gA - gB;
    const na = Number(toEnglishDigits(String(a.serialNo || '')).replace(/\D/g, '')) || 0;
    const nb = Number(toEnglishDigits(String(b.serialNo || '')).replace(/\D/g, '')) || 0;
    return na - nb;
  });
}

/**
 * Merge newly imported villages into existing villages map.
 */
export function mergeVillagesData(
  existing: Record<string, Voter[]>,
  incoming: Record<string, Voter[]>
): Record<string, Voter[]> {
  const merged: Record<string, Voter[]> = { ...existing };
  for (const [villageName, incomingList] of Object.entries(incoming)) {
    if (merged[villageName] && merged[villageName].length > 0) {
      merged[villageName] = mergeVoterLists(merged[villageName], incomingList);
    } else {
      merged[villageName] = incomingList;
    }
  }
  return merged;
}
