/**
 * Modern Bengali Phonetic, Orthographic & Typo-Tolerant Fuzzy Search Engine
 * Designed specifically for Bangladeshi Voter Lists (names, father/mother names, addresses).
 *
 * Handles:
 * 1. Glide / vowel spelling variants: কাউসার ↔ কাওসার ↔ কওসার ↔ কৌসার, তৌহিদ ↔ তাওহিদ, ফিরোজা ↔ ফেরোজা
 * 2. Sibilant & homophone variants: শ/ষ/স/ছ (কাউসার ↔ কাউছার, শেখ ↔ সেখ, সিদ্দিক ↔ ছিদ্দিক, হোসেন ↔ হোচেন)
 * 3. Nasal & retroflex variants: ন/ণ (রানী ↔ রাণী), ং/ঙ/ঞ (ভাঙ্গা ↔ ভাংগা), খাঁন ↔ খান, ত/ৎ (সাকাওয়াত ↔ সাকাওয়াৎ), ড/ড়
 * 4. Title & surname abbreviations: মোঃ/মো:/মোহাম্মদ/মুহাম্মদ, মোসাঃ/মোছাঃ/মোসাম্মৎ, আঃ/আব্দুল/আবদুল, হাং/হাওলাদার
 * 5. Double/geminate consonants: আক্কাস ↔ আকাস, মুজাফ্ফর ↔ মুজাফর, আব্বাস ↔ আবাস, সাত্তার ↔ ছত্তার
 * 6. Consonant skeleton matching: মজিবর ↔ মজিবুর ↔ মুজিবুর, ফাতেমা ↔ ফাতিমা, রোকসানা ↔ রেক্সনা ↔ রেকসোনা, হোসেন ↔ হোসাইন
 * 7. Bounded 1-character Levenshtein typo tolerance on words of length >= 4.
 */

function basicNormalizeBengali(str: string | undefined | null): string {
  if (!str) return '';
  return str
    .normalize('NFC')
    .toLowerCase()
    .replace(/য\u09BC/g, 'য়')
    .replace(/ড\u09BC/g, 'ড়')
    .replace(/ঢ\u09BC/g, 'ঢ়');
}

function canonicalizeTitleToken(token: string): string {
  const clean = token.replace(/[.:ঃ,()'"\-]/g, '');
  if (!clean) return '';

  if (
    clean === 'মো' ||
    clean === 'মোহাম্মদ' ||
    clean === 'মোহাম্মাদ' ||
    clean === 'মুহাম্মদ' ||
    clean === 'মুহাম্মাদ' ||
    clean === 'মুহা' ||
    clean === 'মহাম্মদ' ||
    clean === 'মহাম্মাদ'
  ) {
    return 'মোহাম্মদ';
  }

  if (
    clean === 'মোসা' ||
    clean === 'মোছা' ||
    clean === 'মোসাম্মৎ' ||
    clean === 'মোসাম্মত' ||
    clean === 'মোসাম্মাদ' ||
    clean === 'মোছাম্মৎ' ||
    clean === 'মোছামত'
  ) {
    return 'মোসা';
  }

  if (
    clean === 'আ' ||
    clean === 'আব্দুল' ||
    clean === 'আবদুল' ||
    clean === 'আব্দুর' ||
    clean === 'আবদুর'
  ) {
    return 'আবদুল';
  }

  if (clean === 'হাং' || clean === 'হাও') {
    return 'হাওলাদার';
  }

  return clean;
}

const MAX_WORD_CACHE_SIZE = 20000;
const phoneticWordCache = new Map<string, string>();
const skeletonWordCache = new Map<string, string>();

/**
 * Converts a single Bengali token into a canonical phonetic form (memoized per word).
 */
export function toBengaliPhoneticWord(rawToken: string): string {
  if (!rawToken) return '';
  const cached = phoneticWordCache.get(rawToken);
  if (cached !== undefined) return cached;

  let w = canonicalizeTitleToken(basicNormalizeBengali(rawToken));
  if (!w) {
    if (phoneticWordCache.size < MAX_WORD_CACHE_SIZE) phoneticWordCache.set(rawToken, '');
    return '';
  }

  // Remove punctuation, zero-width joiners, chandrabindu, visarga
  w = w.replace(/[\u200C\u200Dঁঃ.,:;/\\()'"\-_*#]/g, '');

  // Expand common conjuncts before collapsing geminates
  w = w
    .replace(/ক্ষ/g, 'খ')
    .replace(/জ্ঞ/g, 'গ')
    .replace(/ঞ্চ|ঞ্ছ|ঞ্জ|ঞ্ঝ/g, 'নজ')
    .replace(/ঙ্গ|ংগ/g, 'ংগ')
    .replace(/ন্ড|ণ্ড/g, 'নড')
    .replace(/ন্ট|ণ্ট/g, 'নট');

  // Collapse geminate (double) consonants: ক্ক->ক, দ্দ->দ, ত্ত->ত, ল্ল->ল, ফ্ফ->ফ, ব্ব->ব, ম্ম->ম, ন্ন->ন, স্স/চ্ছ->স
  w = w.replace(/([ক-হড়ঢ়য়])্\1/g, '$1');
  w = w.replace(/চ্ছ|চ্চ/g, 'স');

  // Unify homophonous consonants (including medial/final চ↔ছ/স as in হোচেন↔হোসেন, আচিয়া↔আছিয়া)
  w = w
    .replace(/[শষসছ]/g, 'স')
    .replace(/(.+)চ/g, '$1স')
    .replace(/[জয]/g, 'জ')
    .replace(/ণ/g, 'ন')
    .replace(/[ঙঞ]/g, 'ং')
    .replace(/ৎ/g, 'ত')
    .replace(/ড়/g, 'ড')
    .replace(/ঢ়/g, 'ঢ');

  // Unify diphthong glides (কাউসার / কাওসার / কওসার / কৌসার -> কুসার, তৌহিদ / তাওহিদ -> তুহিদ)
  w = w
    .replace(/া[উঊওঔ]/g, 'ু')
    .replace(/([ক-হডঢয়])[উঊওঔ]/g, '$1ু')
    .replace(/[ৌোূ]/g, 'ু')
    .replace(/[ঊওঔ]/g, 'উ')
    .replace(/ী/g, 'ি')
    .replace(/ঈ/g, 'ই')
    .replace(/ৈ/g, 'ে');

  // Collapse consecutive identical characters (e.g. from vowel/consonant merges)
  w = w.replace(/(.)\1+/g, '$1');

  if (phoneticWordCache.size < MAX_WORD_CACHE_SIZE) {
    phoneticWordCache.set(rawToken, w);
  }
  return w;
}

/**
 * Converts a multi-word Bengali string into space-separated phonetic tokens.
 */
export function toBengaliPhonetic(str: string | undefined | null): string {
  if (!str) return '';
  const parts = str.split(/[\s,./\-()]+/);
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const p = toBengaliPhoneticWord(parts[i]);
    if (p) out = out ? `${out} ${p}` : p;
  }
  return out;
}

/**
 * Produces a vowel-light consonant skeleton for a single phonetic word
 * so vowel-shift names match cleanly:
 * - মজিবর / মজিবুর / মুজিবুর -> মজবর
 * - ফাতেমা / ফাতিমা -> ফতম
 * - হোসেন / হোসাইন / হোচেন -> হসন
 * - রোকসানা / রেক্সনা / রেকসোনা -> রকসন
 * - মনির / মুনির -> মনর
 */
export function toBengaliWordSkeleton(phoneticWord: string): string {
  if (!phoneticWord) return '';
  const cached = skeletonWordCache.get(phoneticWord);
  if (cached !== undefined) return cached;

  let s = phoneticWord;

  // Map leading independent vowel to canonical 'আ' / 'ই' / 'উ' / 'এ' so initial vowel presence is preserved
  let prefix = '';
  if (/^[অআইউএঐ]/.test(s)) {
    const ch = s[0];
    prefix = ch === 'অ' ? 'আ' : ch;
    s = s.slice(1);
  }

  // Preserve open vowel 'া' on the first consonant syllable (so হাসান ≠ হোসেন, কামাল ≠ কমলা, করিম ≠ কারিমা)
  // and word-final '-া' (so সালমা ≠ সালাম/সেলিম, রহিম ≠ রহিমা, আমেনা/আমিনা ≠ আমিন).
  const keepFirstAa = !prefix && s.length > 2 && s[1] === 'া';
  const keepTrailingAa = s.length >= 2 && s[s.length - 1] === 'া';

  let core = '';
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (i === 1 && keepFirstAa && ch === 'া') {
      core += 'া';
    } else if (i === s.length - 1 && keepTrailingAa && ch === 'া') {
      core += 'া';
    } else if (!/[ািীুূৃেৈোৌ্অআইঈউঊএঐওঔয়]/.test(ch)) {
      core += ch;
    }
  }

  // Collapse consecutive identical consonants
  const combined = (prefix + core).replace(/(.)\1+/g, '$1');
  if (skeletonWordCache.size < MAX_WORD_CACHE_SIZE) {
    skeletonWordCache.set(phoneticWord, combined);
  }
  return combined;
}

export function toBengaliConsonantSkeletonFromPhonetic(phonetic: string | undefined | null): string {
  if (!phonetic) return '';
  const parts = phonetic.split(' ');
  let out = '';
  for (let i = 0; i < parts.length; i++) {
    const sk = toBengaliWordSkeleton(parts[i]);
    if (sk) out = out ? `${out} ${sk}` : sk;
  }
  return out;
}

export function toBengaliConsonantSkeleton(str: string | undefined | null): string {
  return toBengaliConsonantSkeletonFromPhonetic(toBengaliPhonetic(str));
}

/**
 * Fast bounded Levenshtein check returning true iff edit distance <= 1.
 */
export function isWithinOneEdit(a: string, b: string): boolean {
  const la = a.length;
  const lb = b.length;
  if (Math.abs(la - lb) > 1) return false;
  if (a === b) return true;

  let i = 0;
  let j = 0;
  let edits = 0;

  while (i < la && j < lb) {
    if (a[i] === b[j]) {
      i++;
      j++;
    } else {
      edits++;
      if (edits > 1) return false;
      if (la > lb) {
        i++;
      } else if (lb > la) {
        j++;
      } else {
        i++;
        j++;
      }
    }
  }

  if (i < la || j < lb) edits++;
  return edits <= 1;
}

/**
 * Scores how well `queryRaw` matches `fieldRaw`:
 * - 100: Exact normalized substring match
 * -  85: Phonetic substring or all-token phonetic match (e.g. কাউসার ↔ কাওসার ↔ কাউছার, শেখ ↔ সেখ, আঃ ↔ আব্দুল)
 * -  70: Consonant skeleton token match (e.g. মজিবর ↔ মুজিবুর, হোসেন ↔ হোসাইন, রোকসানা ↔ রেক্সনা)
 * -  55: 1-character typo tolerance on phonetic words of length >= 5 sharing the same initial letter
 * -   0: No match
 */
export function scoreBengaliFuzzyMatch(
  fieldRaw: string | undefined | null,
  queryRaw: string | undefined | null,
  cachedNorm?: string,
  cachedPhonetic?: string,
  cachedSkeleton?: string
): number {
  if (!queryRaw) return 0;
  const qNorm = basicNormalizeBengali(queryRaw).trim();
  if (!qNorm) return 0;

  const fNorm = cachedNorm !== undefined ? cachedNorm : basicNormalizeBengali(fieldRaw);
  if (!fNorm) return 0;

  // Tier 1: Exact normalized substring
  if (fNorm.includes(qNorm)) {
    return 100;
  }

  // Also check space-insensitive exact normalized match (e.g. "কালিকাবাড়ি" vs "কালিকা বাড়ি")
  const qCompact = qNorm.replace(/[\s,.:;\-]+/g, '');
  if (qCompact.length >= 3 && fNorm.replace(/[\s,.:;\-]+/g, '').includes(qCompact)) {
    return 95;
  }

  const fPhonetic = cachedPhonetic !== undefined ? cachedPhonetic : toBengaliPhonetic(fieldRaw);
  const qPhonetic = toBengaliPhonetic(qNorm);
  if (!fPhonetic || !qPhonetic) return 0;

  // Tier 2a: Full phonetic phrase substring or compact phonetic substring
  if (fPhonetic.includes(qPhonetic)) {
    return 88;
  }
  const qPhonCompact = qPhonetic.replace(/\s+/g, '');
  if (qPhonCompact.length >= 3 && fPhonetic.replace(/\s+/g, '').includes(qPhonCompact)) {
    return 86;
  }

  const fPhonWords = fPhonetic.split(' ').filter(Boolean);
  const qPhonWords = qPhonetic.split(' ').filter(Boolean);
  if (fPhonWords.length === 0 || qPhonWords.length === 0) return 0;

  const fSkelWords = (
    cachedSkeleton !== undefined ? cachedSkeleton : fPhonWords.map(toBengaliWordSkeleton).join(' ')
  )
    .split(' ')
    .filter(Boolean);

  // Multi-token evaluation: EVERY query word must match at least one word in the target field
  let minWordTier = 100;

  for (const qw of qPhonWords) {
    let bestForWord = 0;

    // 1) Phonetic word exact / prefix / substring match
    for (const fw of fPhonWords) {
      if (fw === qw || fw.startsWith(qw) || (qw.length >= 3 && fw.includes(qw))) {
        bestForWord = 85;
        break;
      }
    }

    // 2) Exact consonant-skeleton token match (vowel-shift tolerance without extra consonants)
    if (bestForWord === 0) {
      const qSkel = toBengaliWordSkeleton(qw);
      if (qSkel.length >= 3) {
        for (const fs of fSkelWords) {
          if (fs === qSkel) {
            bestForWord = 70;
            break;
          }
        }
      }
    }

    // 3) Bounded 1-edit tolerance (same initial char & trailing -া parity;
    //    either same consonant sequence with 1 vowel shift like সাত্তার↔ছত্তার, or >=4 consonants for a 1-char consonant typo)
    if (bestForWord === 0 && qw.length >= 4) {
      const qCons = qw.replace(/[ািীুূৃেৈোৌ]/g, '');
      const qEndsAa = qw.endsWith('া');
      for (const fw of fPhonWords) {
        if (
          fw.length >= 3 &&
          fw[0] === qw[0] &&
          fw.endsWith('া') === qEndsAa &&
          isWithinOneEdit(fw, qw)
        ) {
          const fCons = fw.replace(/[ািীুূৃেৈোৌ]/g, '');
          if (fCons === qCons || qCons.length >= 4) {
            bestForWord = 55;
            break;
          }
        }
      }
    }

    if (bestForWord === 0) {
      return 0;
    }
    if (bestForWord < minWordTier) {
      minWordTier = bestForWord;
    }
  }

  return minWordTier;
}
