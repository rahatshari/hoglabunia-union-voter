import { Voter } from '../types';
import {
  toBengaliConsonantSkeletonFromPhonetic,
  toBengaliPhonetic,
} from './bengaliSearchUtils';

const BN_TO_EN_DIGITS: Record<string, string> = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
  '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

const EN_TO_BN_DIGITS: Record<string, string> = {
  '0': '০', '1': '১', '2': '২', '3': '৩', '4': '৪',
  '5': '৫', '6': '৬', '7': '৭', '8': '৮', '9': '৯',
};

export function normalizeBengaliText(str: string | undefined | null): string {
  if (!str) return '';
  return str
    .normalize('NFC')
    .replace(/য\u09BC/g, 'য়')
    .replace(/ড\u09BC/g, 'ড়')
    .replace(/ঢ\u09BC/g, 'ঢ়');
}

export function convertToEnglishNumbers(str: string | number | undefined | null): string {
  if (str === undefined || str === null) return '';
  return String(str).replace(/[০-৯]/g, (match) => BN_TO_EN_DIGITS[match] || match);
}

export function convertToBengaliNumbers(str: string | number | undefined | null): string {
  if (str === undefined || str === null) return '';
  return String(str).replace(/[0-9]/g, (match) => EN_TO_BN_DIGITS[match] || match);
}

/**
 * Official 10-village to Ward Number & Polling Center mapping for
 * ১০ নং হোগলাবুনিয়া ইউনিয়ন (মোরেলগঞ্জ, বাগেরহাট),
 * derived from EC Voter Area Codes (০১০৯৭৬..০১০৯৮৫), CSV addresses, and EC Gazette.
 */
const VOTER_AREA_CODE_TO_WARD: Record<string, string> = {
  '010976': '০১', // গুয়াবাড়িয়া
  '010977': '০২', // কালিকা বাড়ি
  '010978': '০৩', // গোদাড়া
  '010979': '০৩', // বড় বাদুরা
  '010980': '০৪', // হোগলাবুনিয়া
  '010981': '০৫', // চর হোগলাবুনিয়া
  '010982': '০৬', // ছোট বাদুরা
  '010983': '০৭', // পাঠামারা
  '010984': '০৮', // বদনীভাঙ্গা
  '010985': '০৯', // সানকিভাঙ্গা
};

const COMPACT_VILLAGE_TO_WARD: Record<string, string> = {
  গুয়াবাড়িয়া: '০১',
  গুয়াবাড়ীয়া: '০১',
  গোয়াবাড়িয়া: '০১',
  কালিকাবাড়ি: '০২',
  কালিকাবাড়ী: '০২',
  গোদাড়া: '০৩',
  গোদড়া: '০৩',
  বড়বাদুরা: '০৩',
  হোগলাবুনিয়া: '০৪',
  হোগলবুনিয়া: '০৪',
  চরহোগলাবুনিয়া: '০৫',
  চরহাগলাবুনিয়া: '০৫',
  ছোটবাদুরা: '০৬',
  পাঠামারা: '০৭',
  বদনীভাঙ্গা: '০৮',
  বদনীভাংগা: '০৮',
  বদলীভাঙ্গা: '০৮',
  সানকিভাঙ্গা: '০৯',
  সানকিভাংগা: '০৯',
  সানকীভাঙ্গা: '০৯',
};

const COMPACT_VILLAGE_TO_POLLING_CENTER: Record<string, string> = {
  গুয়াবাড়িয়া: '৭৫নং এস. গুয়াবাড়িয়া সরকারি প্রাথমিক বিদ্যালয়',
  গুয়াবাড়ীয়া: '৭৫নং এস. গুয়াবাড়িয়া সরকারি প্রাথমিক বিদ্যালয়',
  গোয়াবাড়িয়া: '৭৫নং এস. গুয়াবাড়িয়া সরকারি প্রাথমিক বিদ্যালয়',
  কালিকাবাড়ি: 'কালিকাবাড়ী আদর্শ মাধ্যমিক বিদ্যালয়',
  কালিকাবাড়ী: 'কালিকাবাড়ী আদর্শ মাধ্যমিক বিদ্যালয়',
  গোদাড়া: 'হোগলাবুনিয়া নতুন ইউনিয়ন পরিষদ ভবন',
  গোদড়া: 'হোগলাবুনিয়া নতুন ইউনিয়ন পরিষদ ভবন',
  বড়বাদুরা: 'হোগলাবুনিয়া নতুন ইউনিয়ন পরিষদ ভবন',
  হোগলাবুনিয়া: '৭৮নং হোগলাবুনিয়া বড়বাদুরা সরকারি প্রাথমিক বিদ্যালয়',
  হোগলবুনিয়া: '৭৮নং হোগলাবুনিয়া বড়বাদুরা সরকারি প্রাথমিক বিদ্যালয়',
  চরহোগলাবুনিয়া: 'চরহোগলাবুনিয়া মাধ্যমিক বিদ্যালয়',
  চরহাগলাবুনিয়া: 'চরহোগলাবুনিয়া মাধ্যমিক বিদ্যালয়',
  ছোটবাদুরা: '৭৯নং ছোট বাদুরা সরকারি প্রাথমিক বিদ্যালয়',
  পাঠামারা: 'পাঠামারা দারুল কোরআন সিনিয়র মাদ্রাসা',
  বদনীভাঙ্গা: '৮০নং বি. পাঠামারা সরকারি প্রাথমিক বিদ্যালয়',
  বদনীভাংগা: '৮০নং বি. পাঠামারা সরকারি প্রাথমিক বিদ্যালয়',
  বদলীভাঙ্গা: '৮০নং বি. পাঠামারা সরকারি প্রাথমিক বিদ্যালয়',
  সানকিভাঙ্গা: '৮১নং সানকীভাঙ্গা সরকারি প্রাথমিক বিদ্যালয়',
  সানকিভাংগা: '৮১নং সানকীভাঙ্গা সরকারি প্রাথমিক বিদ্যালয়',
  সানকীভাঙ্গা: '৮১নং সানকীভাঙ্গা সরকারি প্রাথমিক বিদ্যালয়',
};

export const OFFICIAL_POLLING_CENTERS_SET = new Set<string>([
  ...Object.values(COMPACT_VILLAGE_TO_POLLING_CENTER),
  'দারুল কোরআন সিনিয়র মাদ্রাসা',
  'মীরসরাই সরকারি মডেল উচ্চ বিদ্যালয়',
]);

const dynamicVillageWardMap: Record<string, string> = {};
const dynamicVillageCenterMap: Record<string, string> = {};

function compactVillageKey(villageName: string | undefined | null): string {
  if (!villageName) return '';
  return normalizeBengaliText(villageName).replace(/[\s,.\-_]+/g, '');
}

export function registerDynamicVillageMeta(
  villageName?: string | null,
  wardNo?: string | null,
  pollingCenter?: string | null
): void {
  const key = compactVillageKey(villageName);
  if (!key) return;
  if (wardNo && wardNo.trim()) {
    const trimmed = wardNo.trim();
    const digits = convertToEnglishNumbers(trimmed).replace(/\D/g, '');
    dynamicVillageWardMap[key] =
      digits.length === 1 ? convertToBengaliNumbers(`0${digits}`) : trimmed;
  }
  if (pollingCenter && pollingCenter.trim()) {
    const cleanCenter = pollingCenter.trim();
    dynamicVillageCenterMap[key] = cleanCenter;
    OFFICIAL_POLLING_CENTERS_SET.add(cleanCenter);
  }
}

/**
 * Resolves the official Bengali 2-digit Ward Number (e.g. '০১' .. '০৯')
 * from explicit voter wardNo, dynamic cloud village metadata, EC 6-digit voter area code prefix, or village name.
 */
export function resolveVillageWardNo(
  villageName?: string | null,
  voterWardNo?: string | null,
  voterId?: string | null
): string {
  if (voterWardNo && voterWardNo.trim()) {
    const trimmed = voterWardNo.trim();
    const digits = convertToEnglishNumbers(trimmed).replace(/\D/g, '');
    if (digits.length === 1) return convertToBengaliNumbers(`0${digits}`);
    return trimmed;
  }

  const key = compactVillageKey(villageName);
  if (key && dynamicVillageWardMap[key]) {
    return dynamicVillageWardMap[key];
  }

  if (voterId) {
    const engId = convertToEnglishNumbers(voterId).replace(/\D/g, '');
    if (engId.length >= 6) {
      const byCode = VOTER_AREA_CODE_TO_WARD[engId.slice(0, 6)];
      if (byCode) return byCode;
    }
  }

  if (key && COMPACT_VILLAGE_TO_WARD[key]) {
    return COMPACT_VILLAGE_TO_WARD[key];
  }

  return '';
}

export function resolveVillagePollingCenter(
  villageName?: string | null,
  voterId?: string | null
): string {
  const key = compactVillageKey(villageName);
  if (key && dynamicVillageCenterMap[key]) {
    return dynamicVillageCenterMap[key];
  }
  if (key && COMPACT_VILLAGE_TO_POLLING_CENTER[key]) {
    return COMPACT_VILLAGE_TO_POLLING_CENTER[key];
  }

  if (voterId) {
    const engId = convertToEnglishNumbers(voterId).replace(/\D/g, '').slice(0, 6);
    const codeToVillageKey: Record<string, string> = {
      '010976': 'গুয়াবাড়িয়া',
      '010977': 'কালিকাবাড়ি',
      '010978': 'গোদাড়া',
      '010979': 'বড়বাদুরা',
      '010980': 'হোগলাবুনিয়া',
      '010981': 'চরহোগলাবুনিয়া',
      '010982': 'ছোটবাদুরা',
      '010983': 'পাঠামারা',
      '010984': 'বদনীভাঙ্গা',
      '010985': 'সানকিভাঙ্গা',
    };
    const vKey = codeToVillageKey[engId];
    if (vKey && COMPACT_VILLAGE_TO_POLLING_CENTER[vKey]) {
      return COMPACT_VILLAGE_TO_POLLING_CENTER[vKey];
    }
  }

  return '';
}

export function formatDobInput(input: string): string {
  const bengaliInput = convertToBengaliNumbers(input);
  const cleaned = bengaliInput.replace(/[^০-৯]/g, '');
  let formatted = '';

  if (cleaned.length > 0) formatted += cleaned.substring(0, 2);
  if (cleaned.length > 2) formatted += '/' + cleaned.substring(2, 4);
  if (cleaned.length > 4) formatted += '/' + cleaned.substring(4, 8);

  return formatted;
}

export function calculateAge(dobStr: string | undefined | null): string {
  if (!dobStr || dobStr === '-') return '';
  const engDob = convertToEnglishNumbers(dobStr);
  const parts = engDob.split('/');
  if (parts.length !== 3) return '';

  const day = parseInt(parts[0], 10);
  const month = parseInt(parts[1], 10);
  const year = parseInt(parts[2], 10);

  if (isNaN(day) || isNaN(month) || isNaN(year)) return '';

  const birthDate = new Date(year, month - 1, day);
  const today = new Date();
  let age = today.getFullYear() - birthDate.getFullYear();
  const m = today.getMonth() - birthDate.getMonth();
  if (m < 0 || (m === 0 && today.getDate() < birthDate.getDate())) {
    age--;
  }
  if (isNaN(age) || age < 0) return '';
  return `(বয়স: ${convertToBengaliNumbers(age)} বছর)`;
}

export function isMigrated(voter: Voter): boolean {
  if (!voter) return false;
  if (voter._isMigrated !== undefined) return voter._isMigrated;

  const name = String(voter.name || '').toLowerCase();
  if (
    name.includes('মাইগ্রেট') ||
    name.includes('মাইগ্রেটেড') ||
    name.includes('কর্তন') ||
    name.includes('কর্তিত')
  ) {
    return true;
  }

  const text = (
    name + ' ' +
    (voter.fatherName || '') + ' ' +
    (voter.address || '') + ' ' +
    (voter.profession || '') + ' ' +
    (voter.remarks || '')
  ).toLowerCase();

  return (
    text.includes('মাইগ্রেট') ||
    text.includes('মাইগ্রেটেড') ||
    text.includes('কর্তিত') ||
    text.includes('কর্তন')
  );
}

export function ensureVoterPhoneticField(
  voter: Voter,
  field: 'name' | 'father' | 'mother'
): { phonetic: string; consonant: string } {
  if (field === 'name') {
    if (voter._phoneticName === undefined) {
      const raw = voter.name || (voter._isMigrated ? 'মাইগ্রেট হয়েছে' : '');
      voter._phoneticName = toBengaliPhonetic(raw);
      voter._consonantName = toBengaliConsonantSkeletonFromPhonetic(voter._phoneticName);
    }
    return {
      phonetic: voter._phoneticName,
      consonant: voter._consonantName || '',
    };
  }
  if (field === 'father') {
    if (voter._phoneticFather === undefined) {
      voter._phoneticFather = toBengaliPhonetic(voter.fatherName || '');
      voter._consonantFather = toBengaliConsonantSkeletonFromPhonetic(voter._phoneticFather);
    }
    return {
      phonetic: voter._phoneticFather,
      consonant: voter._consonantFather || '',
    };
  }
  if (voter._phoneticMother === undefined) {
    voter._phoneticMother = toBengaliPhonetic(voter.motherName || '');
    voter._consonantMother = toBengaliConsonantSkeletonFromPhonetic(voter._phoneticMother);
  }
  return {
    phonetic: voter._phoneticMother,
    consonant: voter._consonantMother || '',
  };
}

export function prepareVoter(voter: Voter, villageFallback = ''): Voter {
  if (voter._prepared) return voter;

  const villageName = voter.villageName || villageFallback;
  const wardNo = resolveVillageWardNo(villageName, voter.wardNo, voter.voterId);
  const migrated = isMigrated(voter);

  const rawDisplayName = voter.name || (migrated ? 'মাইগ্রেট হয়েছে' : '');
  const normName = normalizeBengaliText(rawDisplayName.toLowerCase());
  const normFather = normalizeBengaliText((voter.fatherName || '').toLowerCase());
  const normMother = normalizeBengaliText((voter.motherName || '').toLowerCase());
  const normDob = convertToEnglishNumbers(voter.dob || '');
  const normSerial = convertToEnglishNumbers(voter.serialNo || '');
  const age = calculateAge(voter.dob);
  const profession = (voter.profession || '').trim();
  const gender = (voter.gender || 'পুরুষ').trim();

  return {
    ...voter,
    villageName,
    wardNo: wardNo || voter.wardNo,
    _isMigrated: migrated,
    _normName: normName,
    _normFather: normFather,
    _normMother: normMother,
    _normDob: normDob,
    _normSerial: normSerial,
    _age: age,
    _profession: profession,
    _gender: gender,
    _prepared: true,
  };
}
