import { SearchFieldMode, Voter } from '../types';
import {
  convertToBengaliNumbers,
  convertToEnglishNumbers,
  formatDobInput,
  normalizeBengaliText,
} from './bengaliUtils';
import { scoreBengaliFuzzyMatch } from './bengaliSearchUtils';
import { filterAndSortVoters } from './voterTrackerStore';

export interface ParsedVoiceQuery {
  rawText: string;
  cleanedText: string;
  field: SearchFieldMode;
  fieldDetected: boolean;
  query: string;
  villageName?: string;
  gender?: 'পুরুষ' | 'মহিলা' | '';
  summaryHint: string;
}

export interface RankedVoiceCandidate extends ParsedVoiceQuery {
  matchCount: number;
  originalIndex: number;
}

const BENGALI_MONTH_MAP: Record<string, string> = {
  জানুয়ারি: '01',
  জানুয়ারি: '01',
  জানুয়ারী: '01',
  জানুয়ারী: '01',
  january: '01',
  ফেব্রুয়ারি: '02',
  ফেব্রুয়ারি: '02',
  ফেব্রুয়ারী: '02',
  ফেব্রুয়ারী: '02',
  february: '02',
  মার্চ: '03',
  march: '03',
  এপ্রিল: '04',
  april: '04',
  মে: '05',
  may: '05',
  জুন: '06',
  june: '06',
  জুলাই: '07',
  july: '07',
  আগস্ট: '08',
  আগষ্ট: '08',
  august: '08',
  সেপ্টেম্বর: '09',
  september: '09',
  অক্টোবর: '10',
  october: '10',
  নভেম্বর: '11',
  november: '11',
  ডিসেম্বর: '12',
  december: '12',
};

const BENGALI_NUMBER_WORDS: Record<string, number> = {
  শূন্য: 0,
  শুণ্য: 0,
  জিরো: 0,
  zero: 0,
  এক: 1,
  one: 1,
  দুই: 2,
  দু: 2,
  two: 2,
  তিন: 3,
  three: 3,
  চার: 4,
  four: 4,
  পাঁচ: 5,
  পাচ: 5,
  five: 5,
  ছয়: 6,
  ছয়: 6,
  six: 6,
  সাত: 7,
  seven: 7,
  আট: 8,
  eight: 8,
  নয়: 9,
  নয়: 9,
  nine: 9,
  দশ: 10,
  ten: 10,
  এগারো: 11,
  এগার: 11,
  বারো: 12,
  বার: 12,
  তেরো: 13,
  তের: 13,
  চৌদ্দ: 14,
  চোদ্দ: 14,
  পনেরো: 15,
  পনের: 15,
  পনেরোটা: 15,
  ষোলো: 16,
  ষোল: 16,
  সতেরো: 17,
  সতের: 17,
  আঠারো: 18,
  আঠার: 18,
  উনিশ: 19,
  বিশ: 20,
  কুড়ি: 20,
  কুড়ি: 20,
  একুশ: 21,
  বাইশ: 22,
  তেইশ: 23,
  চব্বিশ: 24,
  পঁচিশ: 25,
  পচিশ: 25,
  ছাব্বিশ: 26,
  সাতাশ: 27,
  আটাশ: 28,
  আঠাশ: 28,
  উনত্রিশ: 29,
  ঊনত্রিশ: 29,
  ত্রিশ: 30,
  তিরিশ: 30,
  একত্রিশ: 31,
  বত্রিশ: 32,
  তেত্রিশ: 33,
  চৌত্রিশ: 34,
  পঁয়ত্রিশ: 35,
  পয়ত্রিশ: 35,
  পয়ত্রিশ: 35,
  ছত্রিশ: 36,
  সাঁইত্রিশ: 37,
  সাইত্রিশ: 37,
  আটত্রিশ: 38,
  উনচল্লিশ: 39,
  ঊনচল্লিশ: 39,
  চল্লিশ: 40,
  একচল্লিশ: 41,
  বিয়াল্লিশ: 42,
  বিয়াল্লিশ: 42,
  তেতাল্লিশ: 43,
  চুয়াল্লিশ: 44,
  চুয়াল্লিশ: 44,
  পঁয়তাল্লিশ: 45,
  পয়তাল্লিশ: 45,
  পয়তাল্লিশ: 45,
  ছেচল্লিশ: 46,
  সাতচল্লিশ: 47,
  আটচল্লিশ: 48,
  উনপঞ্চাশ: 49,
  ঊনপঞ্চাশ: 49,
  পঞ্চাশ: 50,
  একান্ন: 51,
  বাহান্ন: 52,
  বায়ান্ন: 52,
  বায়ান্ন: 52,
  তিপ্পান্ন: 53,
  চুয়ান্ন: 54,
  চুয়ান্ন: 54,
  পঞ্চান্ন: 55,
  ছাপ্পান্ন: 56,
  সাতান্ন: 57,
  আটান্ন: 58,
  উনষাট: 59,
  ঊনষাট: 59,
  ষাট: 60,
  একষট্টি: 61,
  বাষট্টি: 62,
  তেষট্টি: 63,
  চৌষট্টি: 64,
  পঁয়ষট্টি: 65,
  পয়ষট্টি: 65,
  পয়ষট্টি: 65,
  ছেষট্টি: 66,
  সাতষট্টি: 67,
  আটষট্টি: 68,
  উনসত্তর: 69,
  ঊনসত্তর: 69,
  সত্তর: 70,
  একাত্তর: 71,
  বাহাত্তর: 72,
  তিয়াত্তর: 73,
  তিয়াত্তর: 73,
  চুয়াত্তর: 74,
  চুয়াত্তর: 74,
  পঁচাত্তর: 75,
  পচাত্তর: 75,
  ছিয়াত্তর: 76,
  ছিয়াত্তর: 76,
  সাতাত্তর: 77,
  আটাত্তর: 78,
  উনআশি: 79,
  ঊনআশি: 79,
  আশি: 80,
  একাশি: 81,
  বিরাশি: 82,
  তিরাশি: 83,
  চুরাশি: 84,
  পঁচাশি: 85,
  পচাশি: 85,
  ছিয়াশি: 86,
  ছিয়াশি: 86,
  সাতাশি: 87,
  আটাশি: 88,
  উননব্বই: 89,
  ঊননব্বই: 89,
  নব্বই: 90,
  একানব্বই: 91,
  বিরানব্বই: 92,
  তিরানব্বই: 93,
  চুরানব্বই: 94,
  পঁচানব্বই: 95,
  পচানব্বই: 95,
  ছিয়ানব্বই: 96,
  ছিয়ানব্বই: 96,
  সাতানব্বই: 97,
  আটানব্বই: 98,
  নিরানব্বই: 99,
};

const COMPOUND_HUNDREDS: Record<string, number> = {
  একশ: 100,
  একশো: 100,
  শো: 100,
  শত: 100,
  দুইশ: 200,
  দুইশো: 200,
  দুশ: 200,
  দুশো: 200,
  তিনশ: 300,
  তিনশো: 300,
  চারশ: 400,
  চারশো: 400,
  পাঁচশ: 500,
  পাঁচশো: 500,
  পাচশ: 500,
  পাচশো: 500,
  ছয়শ: 600,
  ছয়শ: 600,
  ছয়শো: 600,
  ছয়শো: 600,
  সাতশ: 700,
  সাতশো: 700,
  আটশ: 800,
  আটশো: 800,
  নয়শ: 900,
  নয়শ: 900,
  নয়শো: 900,
  নয়শো: 900,
};

const THOUSAND_WORDS = new Set(['হাজার', 'সহস্র', 'thousand']);
const HUNDRED_MULTIPLIER_WORDS = new Set(['শত', 'শ', 'শো', 'hundred']);

export const VOICE_FIELD_LABELS: Record<SearchFieldMode, string> = {
  name: 'নাম',
  serial: 'ক্রমিক নং',
  father: 'পিতার নাম',
  mother: 'মাতার নাম',
  voterId: 'ভোটার নং',
  dob: 'জন্ম তারিখ',
  profession: 'পেশা',
  address: 'ঠিকানা',
};

/**
 * Parses a purely numeric spoken Bengali phrase (like "একশো পঁচিশ", "এক হাজার দুইশো তিন",
 * "শূন্য এক শূন্য নয় আট তিন", "পঁয়তাল্লিশ", or "৪৫") into a clean Bengali digit string.
 * Returns `null` if the phrase contains non-numeric words (so Bengali names are never altered).
 */
export function parseSpokenBengaliNumberPhrase(rawPhrase: string): string | null {
  const norm = normalizeBengaliText(rawPhrase || '')
    .toLowerCase()
    .replace(/[।,?!:;]+/g, ' ')
    .trim();
  if (!norm) return null;

  const tokens = norm.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return null;

  // Case A: Every token is a single digit word (0-9) or raw digits (e.g. "শূন্য এক শূন্য নয় আট তিন" -> "০১০৯৮৩")
  const allSingleDigits = tokens.every((tok) => {
    const eng = convertToEnglishNumbers(tok);
    if (/^\d+$/.test(eng)) return true;
    const val = BENGALI_NUMBER_WORDS[tok];
    return val !== undefined && val >= 0 && val <= 9;
  });

  if (allSingleDigits) {
    // Distinguish "এক দুই তিন" (concatenated digits -> "১২৩") from a single numeric token
    const digits = tokens
      .map((tok) => {
        const eng = convertToEnglishNumbers(tok);
        if (/^\d+$/.test(eng)) return eng;
        return String(BENGALI_NUMBER_WORDS[tok]);
      })
      .join('');
    return convertToBengaliNumbers(digits);
  }

  // Case B: Compound spoken number ("একশো পঁচিশ", "দুই হাজার তিনশো পাঁচ", "সাত শত বারো", "পঁয়তাল্লিশ")
  let total = 0;
  let current = 0;
  let consumedAny = false;

  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    const eng = convertToEnglishNumbers(tok);

    if (/^\d+$/.test(eng)) {
      const n = parseInt(eng, 10);
      if (Number.isNaN(n)) return null;
      current += n;
      consumedAny = true;
      continue;
    }

    if (THOUSAND_WORDS.has(tok)) {
      const mult = current === 0 ? 1 : current;
      total += mult * 1000;
      current = 0;
      consumedAny = true;
      continue;
    }

    if (HUNDRED_MULTIPLIER_WORDS.has(tok)) {
      const mult = current === 0 ? 1 : current;
      current = mult * 100;
      consumedAny = true;
      continue;
    }

    if (COMPOUND_HUNDREDS[tok] !== undefined) {
      current += COMPOUND_HUNDREDS[tok];
      consumedAny = true;
      continue;
    }

    if (BENGALI_NUMBER_WORDS[tok] !== undefined) {
      const val = BENGALI_NUMBER_WORDS[tok];
      // If user said e.g. "দশ পঁচিশ" without multiplier, reject ambiguous compound unless valid addition
      if (current > 0 && current < 100 && val < 100) {
        // E.g. "বিশ পঁচিশ" -> concatenate digits cleanly ("২০২৫")
        const concat = `${current}${val}`;
        current = parseInt(concat, 10);
      } else {
        current += val;
      }
      consumedAny = true;
      continue;
    }

    // Any unknown non-numeric token aborts parsing so regular names are untouched
    return null;
  }

  if (!consumedAny) return null;
  return convertToBengaliNumbers(String(total + current));
}

/**
 * Parses spoken serial ranges like "এক থেকে পঞ্চাশ", "১ হতে ২০", "10 to 30", "১০-৫০" into "১-৫০".
 */
export function parseSpokenBengaliRange(rawPhrase: string): string | null {
  const norm = normalizeBengaliText(rawPhrase || '')
    .toLowerCase()
    .replace(/[।,?!]+/g, ' ')
    .trim();
  if (!norm) return null;

  const rangeMatch = norm.match(/^(.+?)\s*(?:থেকে|হতে|টু|to|[-–—])\s*(.+)$/i);
  if (!rangeMatch) return null;

  const left = parseSpokenBengaliNumberPhrase(rangeMatch[1].trim());
  const right = parseSpokenBengaliNumberPhrase(rangeMatch[2].trim());
  if (!left || !right) return null;

  return `${left}-${right}`;
}

/**
 * Parses spoken Bengali dates like "০৮ জুন ২০০৮" or "৮ ৬ ২০০৮" into "০৮/০৬/২০০৮".
 */
export function parseSpokenBengaliDate(rawPhrase: string): string | null {
  const norm = normalizeBengaliText(rawPhrase || '')
    .toLowerCase()
    .replace(/[।,?!]+/g, ' ')
    .trim();
  if (!norm) return null;

  // Format 1: "৮ জুন ২০০৮" / "আট জুন ২০০৮"
  const tokens = norm.split(/\s+/).filter(Boolean);
  if (tokens.length === 3 && BENGALI_MONTH_MAP[tokens[1]]) {
    const dayStr = parseSpokenBengaliNumberPhrase(tokens[0]);
    const yearStr = parseSpokenBengaliNumberPhrase(tokens[2]);
    if (dayStr && yearStr) {
      const d = convertToEnglishNumbers(dayStr).padStart(2, '0');
      const m = BENGALI_MONTH_MAP[tokens[1]];
      const y = convertToEnglishNumbers(yearStr);
      if (d.length === 2 && y.length === 4) {
        return convertToBengaliNumbers(`${d}/${m}/${y}`);
      }
    }
  }

  // Format 2: "০৮/০৬/২০০৮" or "০৮-০৬-২০০৮" or "০৮ ০৬ ২০০৮"
  const eng = convertToEnglishNumbers(norm);
  const slashMatch = eng.match(/^(\d{1,2})\s*[/\-\s]\s*(\d{1,2})\s*[/\-\s]\s*(\d{4})$/);
  if (slashMatch) {
    const d = slashMatch[1].padStart(2, '0');
    const m = slashMatch[2].padStart(2, '0');
    const y = slashMatch[3];
    return convertToBengaliNumbers(`${d}/${m}/${y}`);
  }

  // Format 3: 4-digit birth year only (e.g. "১৯৯৫")
  const singleYear = parseSpokenBengaliNumberPhrase(norm);
  if (singleYear) {
    const engY = convertToEnglishNumbers(singleYear);
    if (/^(19|20)\d{2}$/.test(engY)) {
      return singleYear;
    }
  }

  return null;
}

const FIELD_COMMAND_PATTERNS: Array<{ field: SearchFieldMode; regex: RegExp }> = [
  {
    field: 'father',
    regex:
      /^(?:পিতা\s*(?:বা|ও|\/)\s*স্বামীর\s*নাম|পিতার\s*নাম|বাবার\s*নাম|আব্বার\s*নাম|স্বামীর\s*নাম|পিতা|বাবা|স্বামী)\s*[:ঃ\-]?\s+/i,
  },
  {
    field: 'mother',
    regex: /^(?:মাতার\s*নাম|মায়ের\s*নাম|মায়ের\s*নাম|মা\s*এর\s*নাম|মাতা)\s*[:ঃ\-]?\s+/i,
  },
  {
    field: 'voterId',
    regex:
      /^(?:ভোটার\s*আইডি\s*(?:নম্বর|নাম্বার|নং)?|ভোটার\s*(?:নম্বর|নাম্বার|নং)|আইডি\s*(?:নম্বর|নাম্বার|নং)?|এনআইডি\s*(?:নম্বর|নাম্বার|নং)?|nid\s*(?:number|no)?)\s*[:ঃ\-]?\s+/i,
  },
  {
    field: 'serial',
    regex:
      /^(?:ক্রমিক\s*(?:নম্বর|নাম্বার|নং)?|সিরিয়াল\s*(?:নম্বর|নাম্বার|নং)?|সিরিয়াল\s*(?:নম্বর|নাম্বার|নং)?|serial\s*(?:number|no)?)\s*[:ঃ\-]?\s+/i,
  },
  {
    field: 'dob',
    regex: /^(?:জন্ম\s*তারিখ|জন্মতারিখ|জন্ম\s*সাল|জন্মসাল|তারিখ)\s*[:ঃ\-]?\s+/i,
  },
  {
    field: 'profession',
    regex: /^(?:পেশা)\s*[:ঃ\-]?\s+/i,
  },
  {
    field: 'address',
    regex: /^(?:বাড়ির\s*ঠিকানা|বাড়ির\s*ঠিকানা|ঠিকানা|বাড়ি|বাড়ি)\s*[:ঃ\-]?\s+/i,
  },
  {
    field: 'name',
    regex: /^(?:ভোটারের\s*নাম|ভোটার\s*নাম|নাম)\s*[:ঃ\-]?\s+/i,
  },
];

function stripConversationalWrappers(text: string): string {
  let out = normalizeBengaliText(text)
    .replace(/[।,?!;]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip trailing action phrases like "... খুঁজুন", "... সার্চ করুন", "... বের করে দাও"
  out = out
    .replace(
      /\s+(?:খুঁজে\s*দাও|খুঁজে\s*দিন|খুঁজে\s*বের\s*করুন|বের\s*করে\s*দাও|বের\s*করুন|বের\s*কর|খুঁজুন|খোঁজ|খোজ|সার্চ\s*করুন|সার্চ\s*কর|সার্চ|দেখান|দেখাও|প্লিজ|please)$/i,
      ''
    )
    .trim();

  // Strip leading filler wrappers
  out = out
    .replace(/^(?:ভোটার\s*খুঁজুন|ভোটার\s*সার্চ|খুঁজুন|সার্চ\s*করুন|সার্চ)\s+/i, '')
    .trim();

  return out;
}

function extractVillageFromVoiceText(
  text: string,
  villageNames: string[]
): { villageName?: string; remainingText: string } {
  if (!text || !villageNames || villageNames.length === 0) {
    return { remainingText: text };
  }

  // Pattern 1: Explicit "<village> গ্রাম/গ্রামের/এলাকা/এলাকার <rest>"
  const explicitMatch = text.match(/^(.+?)\s+(?:গ্রামের|গ্রাম|এলাকার|এলাকা)\s+(.+)$/i);
  if (explicitMatch) {
    const candidateVillage = explicitMatch[1].trim();
    const rest = explicitMatch[2].trim();
    let bestV = '';
    let bestScore = 0;
    for (const v of villageNames) {
      const s = scoreBengaliFuzzyMatch(v, candidateVillage);
      if (s > bestScore) {
        bestScore = s;
        bestV = v;
      }
    }
    if (bestV && bestScore >= 70 && rest) {
      return { villageName: bestV, remainingText: rest };
    }
  }

  // Pattern 2: "<village> <rest>" when leading 1-2 words strongly match an exact village name
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length >= 2) {
    // Check 2-word village names first (e.g. "ছোট বাদুরা", "বড় বাদুরা", "চর হোগলাবুনিয়া", "কালিকা বাড়ি")
    for (const span of [2, 1]) {
      if (words.length <= span) continue;
      const prefix = words.slice(0, span).join(' ');
      const rest = words.slice(span).join(' ').trim();
      if (!rest) continue;

      let bestV = '';
      let bestScore = 0;
      for (const v of villageNames) {
        const vWords = normalizeBengaliText(v).trim().split(/\s+/).filter(Boolean);
        if (Math.abs(vWords.length - span) > 1) continue;
        const s = scoreBengaliFuzzyMatch(v, prefix);
        // Require high confidence (>= 86) and length match so person names are never mistaken for villages
        const compactV = normalizeBengaliText(v).replace(/\s+/g, '');
        const compactP = normalizeBengaliText(prefix).replace(/\s+/g, '');
        if (
          s >= 86 &&
          Math.abs(compactV.length - compactP.length) <= 2 &&
          s > bestScore
        ) {
          bestScore = s;
          bestV = v;
        }
      }
      if (bestV) {
        return { villageName: bestV, remainingText: rest };
      }
    }
  }

  return { remainingText: text };
}

/**
 * Parses a raw Bengali voice transcript into structured voter search intent:
 * - Detects spoken field commands ("পিতার নাম ...", "ক্রমিক ৪৫", "ভোটার নং ...", "মাতার নাম ...")
 * - Converts spoken Bengali number words ("একশো পঁচিশ", "এক থেকে পঞ্চাশ") to Bengali digits
 * - Detects spoken village prefixes ("পাঠামারা গ্রামের বেলাল") and gender prefixes ("মহিলা ভোটার ফাতেমা")
 */
export function parseBengaliVoiceQuery(
  rawText: string,
  options?: {
    defaultField?: SearchFieldMode;
    villageNames?: string[];
  }
): ParsedVoiceQuery {
  const defaultField: SearchFieldMode = options?.defaultField || 'name';
  const villageNames = options?.villageNames || [];

  let working = stripConversationalWrappers(rawText || '');
  const cleanedOriginal = working;

  let field: SearchFieldMode = defaultField;
  let fieldDetected = false;
  let gender: 'পুরুষ' | 'মহিলা' | '' = '';
  let villageName: string | undefined;

  // 1. Optional Village Prefix Detection (e.g. "পাঠামারা গ্রামের বেলাল" or "ছোট বাদুরা ক্রমিক ১৫")
  if (villageNames.length > 0 && working) {
    const vRes = extractVillageFromVoiceText(working, villageNames);
    if (vRes.villageName) {
      villageName = vRes.villageName;
      working = vRes.remainingText;
    }
  }

  // 2. Optional Gender Prefix ("মহিলা ভোটার ফাতেমা", "পুরুষ ভোটার করিম")
  const femaleMatch = working.match(/^(?:মহিলা|নারী)\s+ভোটার(?:ের)?\s+(.+)$/i);
  if (femaleMatch) {
    gender = 'মহিলা';
    working = femaleMatch[1].trim();
  } else {
    const maleMatch = working.match(/^পুরুষ\s+ভোটার(?:ের)?\s+(.+)$/i);
    if (maleMatch) {
      gender = 'পুরুষ';
      working = maleMatch[1].trim();
    }
  }

  // 3. Explicit Field Command Detection ("পিতার নাম ...", "ক্রমিক ...", "মাতার নাম ...")
  for (const pat of FIELD_COMMAND_PATTERNS) {
    if (pat.regex.test(working)) {
      const stripped = working.replace(pat.regex, '').trim();
      if (stripped) {
        field = pat.field;
        fieldDetected = true;
        working = stripped;
      }
      break;
    }
  }

  // 4. Number / Range / Date Normalization & Auto-Field Inference
  let query = working;

  if (field === 'dob') {
    const parsedDate = parseSpokenBengaliDate(working);
    query = parsedDate || formatDobInput(convertToBengaliNumbers(working));
  } else if (field === 'serial') {
    const parsedRange = parseSpokenBengaliRange(working);
    const parsedNum = parsedRange || parseSpokenBengaliNumberPhrase(working);
    query = parsedNum || convertToBengaliNumbers(working);
  } else if (field === 'voterId') {
    const parsedNum = parseSpokenBengaliNumberPhrase(working);
    if (parsedNum) {
      query = parsedNum;
    } else {
      const onlyDigits = convertToBengaliNumbers(working).replace(/[^০-৯]/g, '');
      query = onlyDigits || working;
    }
  } else if (!fieldDetected) {
    // Check if user spoke a range like "এক থেকে পঞ্চাশ" or a pure number like "পঁয়তাল্লিশ" / "০১০৯৮৩০০০০১৪"
    const spokenRange = parseSpokenBengaliRange(working);
    if (spokenRange) {
      field = 'serial';
      fieldDetected = true;
      query = spokenRange;
    } else {
      const spokenNum = parseSpokenBengaliNumberPhrase(working);
      if (spokenNum) {
        const engDigits = convertToEnglishNumbers(spokenNum);
        if (engDigits.length >= 10) {
          field = 'voterId';
          fieldDetected = true;
          query = spokenNum;
        } else if (engDigits.length >= 1 && engDigits.length <= 5) {
          field = defaultField === 'voterId' ? 'voterId' : 'serial';
          fieldDetected = field !== defaultField;
          query = spokenNum;
        }
      } else {
        const spokenDate = parseSpokenBengaliDate(working);
        if (spokenDate && spokenDate.includes('/')) {
          field = 'dob';
          fieldDetected = true;
          query = spokenDate;
        }
      }
    }
  }

  // Build concise Bengali summary hint for toast/banner feedback
  const hintParts: string[] = [];
  if (villageName) hintParts.push(`গ্রাম: ${villageName}`);
  if (gender) hintParts.push(gender);
  hintParts.push(`${VOICE_FIELD_LABELS[field]}: "${query}"`);

  return {
    rawText: rawText || '',
    cleanedText: cleanedOriginal,
    field,
    fieldDetected,
    query: query.trim(),
    villageName,
    gender,
    summaryHint: hintParts.join(' • '),
  };
}

/**
 * Evaluates all SpeechRecognizer alternatives (up to 5) against the actual voter list
 * and automatically selects the best matching candidate!
 * Example: if recognizer returns ["বেলার", "বেলাল"] and only "বেলাল" exists in the voter list,
 * "বেলাল" is automatically chosen first while keeping deduplicated alternatives for 1-tap switching.
 */
export function rankVoiceAlternatives(
  rawAlternatives: string[],
  options?: {
    voters?: Voter[];
    villagesData?: Record<string, Voter[]>;
    defaultField?: SearchFieldMode;
    villageNames?: string[];
  }
): {
  best: RankedVoiceCandidate;
  candidates: RankedVoiceCandidate[];
} {
  const uniqueRaw = Array.from(
    new Set((rawAlternatives || []).map((s) => String(s || '').trim()).filter(Boolean))
  ).slice(0, 5);

  if (uniqueRaw.length === 0) {
    const empty: RankedVoiceCandidate = {
      rawText: '',
      cleanedText: '',
      field: options?.defaultField || 'name',
      fieldDetected: false,
      query: '',
      gender: '',
      summaryHint: '',
      matchCount: 0,
      originalIndex: 0,
    };
    return { best: empty, candidates: [] };
  }

  const villageNames =
    options?.villageNames ||
    (options?.villagesData ? Object.keys(options.villagesData) : []);

  const dedupKeySet = new Set<string>();
  const candidates: RankedVoiceCandidate[] = [];

  for (let i = 0; i < uniqueRaw.length; i++) {
    const parsed = parseBengaliVoiceQuery(uniqueRaw[i], {
      defaultField: options?.defaultField,
      villageNames,
    });
    if (!parsed.query) continue;

    const dedupKey = `${parsed.villageName || ''}|${parsed.gender || ''}|${parsed.field}|${parsed.query}`;
    if (dedupKeySet.has(dedupKey)) continue;
    dedupKeySet.add(dedupKey);

    let pool: Voter[] = options?.voters || [];
    if (parsed.villageName && options?.villagesData?.[parsed.villageName]) {
      pool = options.villagesData[parsed.villageName];
    }

    let matchCount = 0;
    if (pool.length > 0) {
      const matched = filterAndSortVoters(
        pool,
        {
          searchField: parsed.field,
          query: parsed.query,
          omni: '',
          serial: '',
          name: '',
          father: '',
          mother: '',
          dob: '',
          voterId: '',
          address: '',
          profession: '',
          gender: parsed.gender || '',
          ageGroup: '',
          campaignFilter: '',
          sortBy: 'serial_asc',
        },
        { fullList: false, stats: false, migrated: false, viewMode: 'card' }
      );
      matchCount = matched.length;
    }

    candidates.push({
      ...parsed,
      matchCount,
      originalIndex: i,
    });
  }

  if (candidates.length === 0) {
    const fallback = parseBengaliVoiceQuery(uniqueRaw[0], {
      defaultField: options?.defaultField,
      villageNames,
    });
    const item: RankedVoiceCandidate = { ...fallback, matchCount: 0, originalIndex: 0 };
    return { best: item, candidates: [item] };
  }

  // Pick the highest-ranked alternative that actually matches voters; preserve recognizer order among matching ones
  const sorted = [...candidates].sort((a, b) => {
    const aHas = a.matchCount > 0 ? 1 : 0;
    const bHas = b.matchCount > 0 ? 1 : 0;
    if (bHas !== aHas) return bHas - aHas;
    return a.originalIndex - b.originalIndex;
  });

  return {
    best: sorted[0],
    candidates: sorted,
  };
}
