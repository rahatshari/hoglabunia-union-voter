import type { ParsedPdfResult, ParsedPdfVoter } from './parser.js';

export interface VillageGroupConfig {
  id: string;
  folder: string;
  name: string;
  wardNo: string;
  pollingCenter: string;
  fileIds: string[];
}

export interface ParsedFileEntry extends ParsedPdfResult {
  genderOverride?: string;
  voterCount?: number;
  activeCount?: number;
}

export interface BuiltApkVillage {
  folder: string;
  info: {
    name: string;
    wardNo: string;
    pollingCenter: string;
  };
  male: Record<string, any>[];
  female: Record<string, any>[];
  stats: {
    maleCount: number;
    femaleCount: number;
    activeMaleCount: number;
    activeFemaleCount: number;
    migratedCount: number;
    activeTotalCount: number;
    totalCount: number;
  };
}

export interface BuiltApkBundle {
  villagesList: string[];
  villages: BuiltApkVillage[];
  files: Record<string, string>;
}

export function normalizeVillageKey(name: string): string;
export function slugifyVillageName(villageName: string, fallbackName?: string): string;
export function formatWardNo(ward: string): string;
export function formatSerialNo(serial: string): string;
export function toApkVoterRecord(
  parsedVoter: ParsedPdfVoter,
  options?: { villageName?: string; wardNo?: string; gender?: string; preservePdfMeta?: boolean }
): Record<string, any>;
export function groupFilesIntoVillages(parsedFiles: ParsedFileEntry[]): VillageGroupConfig[];
export function buildApkJsonBundle(
  villageConfigs: VillageGroupConfig[],
  parsedFiles: ParsedFileEntry[],
  options?: { includeMigrated?: boolean; pretty?: boolean; preservePdfMeta?: boolean }
): BuiltApkBundle;
