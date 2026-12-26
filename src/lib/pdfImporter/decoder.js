/**
 * Bangladesh Election Commission (EC) Voter List PDF Bangla Text Decoder
 *
 * EC Voter List PDFs embed the "Bangla" TrueType font where non-ASCII conjuncts,
 * half-forms, phalas, reph, and u-kaar ligatures are emitted using their font
 * Glyph IDs (0x0079–0x01A9) in visual order:
 *  - Pre-base vowel signs (ি U+09BF, ে U+09C7, ৈ U+09C8, Ï U+00CF, Ð U+00D0) precede their consonant cluster.
 *  - Reph (Î U+00CE) follows the consonant cluster it belongs before.
 *  - Ya-phala (Ë U+00CB), Ra-phala (Ì U+00CC), Ba-phala (Í U+00CD) follow their base consonant.
 *
 * The 298-entry EC_GLYPH_MAP below is derived directly from Bangla.ttf's OpenType GSUB table
 * so every Bengali conjunct (যুক্তবর্ণ) decodes accurately into standard Unicode Bangla.
 */

const EC_GLYPH_MAP = {
  '\u0079': 'ক্', // bn_half_ka
  '\u007A': 'খ্', // bn_half_kha
  '\u007B': 'গ্', // bn_half_ga
  '\u007C': 'ঘ্', // bn_half_gha
  '\u007D': 'ঙ্', // bn_half_nga
  '\u007E': 'চ্', // bn_half_cha
  '\u007F': 'ছ্', // bn_half_chha
  '\u0080': 'জ্', // bn_half_ja
  '\u0081': 'ঝ্', // bn_half_jha
  '\u0082': 'ঞ্', // bn_half_nya
  '\u0083': 'ট্', // bn_half_Ta
  '\u0084': 'ঠ্', // bn_half_Tha
  '\u0085': 'ড্', // bn_half_Da
  '\u0086': 'ঢ্', // bn_half_Dha
  '\u0087': 'ণ্', // bn_half_Na
  '\u0088': 'ৎ', // bn_khanda_ta
  '\u0089': 'থ্', // bn_half_tha
  '\u008A': 'দ্', // bn_half_da
  '\u008B': 'ধ্', // bn_half_dha
  '\u008C': 'ন্', // bn_half_na
  '\u008D': 'প্', // bn_half_pa
  '\u008E': 'ফ্', // bn_half_pha
  '\u008F': 'ব্', // bn_half_ba
  '\u0090': 'ভ্', // bn_half_bha
  '\u0091': 'ম্', // bn_half_ma
  '\u0092': 'য্', // bn_half_ya
  '\u0093': 'র্', // bn_half_ra
  '\u0094': 'ল্', // bn_half_la
  '\u0095': 'শ্', // bn_half_sha
  '\u0096': 'ষ্', // bn_half_Sha
  '\u0097': 'স্', // bn_half_sa
  '\u0098': 'হ্', // bn_half_ha
  '\u0099': 'ড়্', // bn_half_Ra
  '\u009A': 'ঢ়্', // bn_half_Rha
  '\u009B': 'য়্', // bn_half_Ya
  '\u009C': 'ৰ্', // bn_half_asamiba
  '\u009D': 'ৱ্', // bn_half_asamira
  '\u009E': 'গ্', // bn_g_hasanta
  '\u009F': 'জ্', // bn_j_hasanta
  '\u00A0': 'ণ্', // bn_N_hasanta
  '\u00A1': 'ত্', // bn_half_ta
  '\u00A2': 'ন্', // bn_n_hasanta
  '\u00A3': 'প্', // bn_p_hasanta
  '\u00A4': 'ম্', // bn_m_hasanta
  '\u00A5': 'ল্', // bn_l_hasanta
  '\u00A6': 'শ্', // bn_sh_hasanta
  '\u00A7': 'ষ্', // bn_Sh_hasanta
  '\u00A8': 'স্', // bn_s_hasanta
  '\u00A9': 'ক়', // bn_k_nukta
  '\u00AA': 'খ়', // bn_kh_nukta
  '\u00AB': 'গ়', // bn_g_nukta
  '\u00AC': 'ঘ়', // bn_gh_nukta
  '\u00AD': 'ঙ়', // bn_ng_nukta
  '\u00AE': 'চ়', // bn_ch_nukta
  '\u00AF': 'ছ়', // bn_chh_nukta
  '\u00B0': 'জ়', // bn_j_nukta
  '\u00B1': 'ঝ়', // bn_jh_nukta
  '\u00B2': 'ঞ়', // bn_ny_nukta
  '\u00B3': 'ট়', // bn_T_nukta
  '\u00B4': 'ঠ়', // bn_Th_nukta
  '\u00B5': 'ড়', // bn_D_nukta
  '\u00B6': 'ঢ়', // bn_Dh_nukta
  '\u00B7': 'ণ়', // bn_N_nukta
  '\u00B8': 'ত়', // bn_t_nukta
  '\u00B9': 'থ়', // bn_th_nukta
  '\u00BA': 'দ়', // bn_d_nukta
  '\u00BB': 'ধ়', // bn_dh_nukta
  '\u00BC': 'ন়', // bn_n_nukta
  '\u00BD': 'প়', // bn_p_nukta
  '\u00BE': 'ফ়', // bn_ph_nukta
  '\u00BF': 'ব়', // bn_b_nukta
  '\u00C0': 'ভ়', // bn_bh_nukta
  '\u00C1': 'ম়', // bn_m_nukta
  '\u00C2': 'য়', // bn_y_nukta
  '\u00C3': 'র়', // bn_r_nukta
  '\u00C4': 'ল়', // bn_l_nukta
  '\u00C5': 'শ়', // bn_sh_nukta
  '\u00C6': 'ষ়', // bn_Sh_nukta
  '\u00C7': 'স়', // bn_s_nukta
  '\u00C8': 'হ়', // bn_h_nukta
  '\u00C9': 'ৰ়', // bn_asamib_nukta
  '\u00CA': 'ৱ়', // bn_asamir_nukta
  '\u00D1': 'ক্ক', // bn_k_ka
  '\u00D2': 'ক্ট', // bn_k_Ta
  '\u00D3': 'ক্ম', // bn_k_ma
  '\u00D4': 'ক্স', // bn_k_sa
  '\u00D5': 'ক্ন', // bn_k_na
  '\u00D6': 'ক্ল', // bn_k_la
  '\u00D7': 'ক্ত', // bn_k_ta
  '\u00D8': 'ক্র', // bn_k_ra
  '\u00D9': 'ক্ষ', // bn_k_Sha
  '\u00DA': 'ক্ষ্ম', // bn_k_Sh_ma
  '\u00DB': 'ক্ষ্ণ', // bn_k_Sh_Na
  '\u00DC': 'ক্ট্র', // bn_k_T_ra
  '\u00DD': 'ক্ব', // bn_k_ba
  '\u00DE': 'খ্র', // bn_kh_ra
  '\u00DF': 'গ্গ', // bn_g_ga
  '\u00E0': 'গ্ধ', // bn_g_dha
  '\u00E1': 'গ্ন', // bn_g_na
  '\u00E2': 'গ্ম', // bn_g_ma
  '\u00E3': 'গ্ল', // bn_g_la
  '\u00E4': 'গ্ব', // bn_g_ba
  '\u00E5': 'গ্র', // bn_g_ra
  '\u00E6': 'ঘ্ন', // bn_gh_na
  '\u00E7': 'ঘ্র', // bn_gh_ra
  '\u00E8': 'ঙ্ক', // bn_ng_ka
  '\u00E9': 'ঙ্খ', // bn_ng_kha
  '\u00EA': 'ঙ্গ', // bn_ng_ga
  '\u00EB': 'ঙ্ঘ', // bn_ng_gha
  '\u00EC': 'ঙ্ম', // bn_ng_ma
  '\u00ED': 'ঙ্ক্ষ', // bn_ng_k_Sha
  '\u00EE': 'চ্চ', // bn_ch_cha
  '\u00EF': 'চ্ছ', // bn_ch_chha
  '\u00F0': 'চ্ঞ', // bn_ch_nya
  '\u00F1': 'ছ্র', // bn_chh_ra
  '\u00F2': 'ছ্ব', // bn_chh_ba
  '\u00F3': 'চ্ছ্র', // bn_ch_chh_ra
  '\u00F4': 'চ্ছ্ব', // bn_ch_chh_ba
  '\u00F5': 'জ্জ', // bn_j_ja
  '\u00F6': 'জ্র', // bn_j_ra
  '\u00F7': 'জ্ঝ', // bn_j_jha
  '\u00F8': 'জ্ঞ', // bn_j_nya
  '\u00F9': 'জ্জ্ব', // bn_j_j_ba
  '\u00FA': 'জ্ব', // bn_j_ba
  '\u00FB': 'ঞ্চ', // bn_ny_cha
  '\u00FC': 'ঞ্ছ', // bn_ny_chha
  '\u00FD': 'ঞ্জ', // bn_ny_ja
  '\u00FE': 'ঞ্ঝ', // bn_ny_jha
  '\u00FF': 'ট্ট', // bn_T_Ta
  '\u0100': 'ট্র', // bn_T_ra
  '\u0101': 'ঠ্র', // bn_Th_ra
  '\u0102': 'ড্ড', // bn_D_Da
  '\u0103': 'ড্র', // bn_D_ra
  '\u0104': 'ড়্গ', // bn_R_ga
  '\u0105': 'ণ্ট', // bn_N_Ta
  '\u0106': 'ণ্ঠ', // bn_N_Tha
  '\u0107': 'ণ্ড', // bn_N_Da
  '\u0108': 'ণ্ঢ', // bn_N_Dha
  '\u0109': 'ণ্ণ', // bn_N_Na
  '\u010A': 'ণ্ম', // bn_N_ma
  '\u010B': 'ণ্ব', // bn_N_ba
  '\u010C': 'ণ্র', // bn_N_ra
  '\u010D': 'ণ্ড্র', // bn_N_D_ra
  '\u010E': 'ত্ব', // bn_t_ba
  '\u010F': 'ত্ম', // bn_t_ma
  '\u0110': 'ত্ন', // bn_t_na
  '\u0111': 'ত্থ', // bn_t_tha
  '\u0112': 'ত্ত্ব', // bn_t_t_ba
  '\u0113': 'ত্ত', // bn_t_ta
  '\u0114': 'ত্র', // bn_t_ra
  '\u0115': 'থ্র', // bn_th_ra
  '\u0116': 'থ্ব', // bn_th_ba
  '\u0117': 'দ্দ', // bn_d_da
  '\u0118': 'দ্ভ', // bn_d_bha
  '\u0119': 'দ্র', // bn_d_ra
  '\u011A': 'দ্ম', // bn_d_ma
  '\u011B': 'দ্ব', // bn_d_ba
  '\u011C': 'দ্ধ', // bn_d_dha
  '\u011D': 'দ্ধ্ব', // bn_d_dh_ba
  '\u011E': 'দ্দ্ব', // bn_d_d_ba
  '\u011F': 'ধ্র', // bn_dh_ra
  '\u0120': 'ধ্ব', // bn_dh_ba
  '\u0121': 'ধ্ন', // bn_dh_na
  '\u0122': 'ন্ত', // bn_n_ta
  '\u0123': 'ন্থ', // bn_n_tha
  '\u0124': 'ন্দ', // bn_n_da
  '\u0125': 'ন্ম', // bn_n_ma
  '\u0126': 'ন্ধ', // bn_n_dha
  '\u0127': 'ন্দ্র', // bn_n_d_ra
  '\u0128': 'ন্ন', // bn_n_na
  '\u0129': 'ন্স', // bn_n_sa
  '\u012A': 'ন্ব', // bn_n_ba
  '\u012B': 'ন্ত্ব', // bn_n_t_ba
  '\u012C': 'ন্ধ্র', // bn_n_dh_ra
  '\u012D': 'ন্দ্ব', // bn_n_d_ba
  '\u012E': 'ন্ত্র', // bn_n_t_ra
  '\u012F': 'ন্য', // bn_n_ya
  '\u0130': 'প্ত', // bn_p_ta
  '\u0131': 'প্ল', // bn_p_la
  '\u0132': 'প্প', // bn_p_pa
  '\u0133': 'প্ন', // bn_p_na
  '\u0134': 'প্র', // bn_p_ra
  '\u0135': 'প্ট', // bn_p_Ta
  '\u0136': 'প্স', // bn_p_sa
  '\u0137': 'ফ্র', // bn_ph_ra
  '\u0138': 'ফ্ল', // bn_ph_la
  '\u0139': 'ব্জ', // bn_b_ja
  '\u013A': 'ব্দ', // bn_b_da
  '\u013B': 'ব্ধ', // bn_b_dha
  '\u013C': 'ব্ব', // bn_b_ba
  '\u013D': 'ব্র', // bn_b_ra
  '\u013E': 'ব্ল', // bn_b_la
  '\u013F': 'ব্দ্র', // bn_b_d_ra
  '\u0140': 'ভ্র', // bn_bh_ra
  '\u0141': 'ম্ন', // bn_m_na
  '\u0142': 'ম্প', // bn_m_pa
  '\u0143': 'ম্ফ', // bn_m_pha
  '\u0144': 'ম্ব', // bn_m_ba
  '\u0145': 'ম্ভ', // bn_m_bha
  '\u0146': 'ম্র', // bn_m_ra
  '\u0147': 'ম্ম', // bn_m_ma
  '\u0148': 'ম্ল', // bn_m_la
  '\u0149': 'ম্প্র', // bn_m_p_ra
  '\u014A': 'ম্ভ্র', // bn_m_bh_ra
  '\u014B': 'ল্ট', // bn_l_Ta
  '\u014C': 'ল্ল', // bn_l_la
  '\u014D': 'ল্ক', // bn_l_ka
  '\u014E': 'ল্গ', // bn_l_ga
  '\u014F': 'ল্ড', // bn_l_Da
  '\u0150': 'ল্প', // bn_l_pa
  '\u0151': 'ল্ফ', // bn_l_pha
  '\u0152': 'ল্ম', // bn_l_ma
  '\u0153': 'ল্ব', // bn_l_ba
  '\u0154': 'শ্চ', // bn_sh_cha
  '\u0155': 'শ্ছ', // bn_sh_chha
  '\u0156': 'শ্ন', // bn_sh_na
  '\u0157': 'শ্ম', // bn_sh_ma
  '\u0158': 'শ্র', // bn_sh_ra
  '\u0159': 'শ্য', // bn_sh_ya
  '\u015A': 'শ্ল', // bn_sh_la
  '\u015B': 'শ্ব', // bn_sh_ba
  '\u015C': 'ষ্ক', // bn_Sh_ka
  '\u015D': 'ষ্ণ', // bn_Sh_Na
  '\u015E': 'ষ্ট', // bn_Sh_Ta
  '\u015F': 'ষ্ঠ', // bn_Sh_Tha
  '\u0160': 'ষ্ম', // bn_Sh_ma
  '\u0161': 'ষ্প', // bn_Sh_pa
  '\u0162': 'ষ্ট্র', // bn_Sh_T_ra
  '\u0163': 'ষ্য', // bn_Sh_ya
  '\u0164': 'ষ্ক্র', // bn_Sh_k_ra
  '\u0165': 'ষ্ফ', // bn_Sh_pha
  '\u0166': 'স্ক', // bn_s_ka
  '\u0167': 'স্খ', // bn_s_kha
  '\u0168': 'স্ট', // bn_s_Ta
  '\u0169': 'স্ত', // bn_s_ta
  '\u016A': 'স্থ', // bn_s_tha
  '\u016B': 'স্ন', // bn_s_na
  '\u016C': 'স্প', // bn_s_pa
  '\u016D': 'স্ফ', // bn_s_pha
  '\u016E': 'স্ব', // bn_s_ba
  '\u016F': 'স্ম', // bn_s_ma
  '\u0170': 'স্র', // bn_s_ra
  '\u0171': 'স্ত্র', // bn_s_t_ra
  '\u0172': 'স্ক্র', // bn_s_k_ra
  '\u0173': 'স্য', // bn_s_ya
  '\u0174': 'স্ট্র', // bn_s_T_ra
  '\u0175': 'স্ল', // bn_s_la
  '\u0176': 'হ্ন', // bn_h_na
  '\u0177': 'হ্র', // bn_h_ra
  '\u0178': 'হ্ম', // bn_h_ma
  '\u0179': 'হ্ল', // bn_h_la
  '\u017A': 'হ্ব', // bn_h_ba
  '\u017B': 'হ্ণ', // bn_h_Na
  '\u017C': 'হ্য', // bn_h_ya
  '\u017D': 'গু', // bn_g_ukaar
  '\u017E': 'ন্তু', // bn_n_t_ukaar
  '\u017F': 'নু', // bn_n_ukaar
  '\u0180': 'সু', // bn_s_ukaar
  '\u0181': 'রু', // bn_r_ukaar
  '\u0182': 'রূ', // bn_r_uukaar
  '\u0183': 'দু', // bn_d_ukaar
  '\u0184': 'শু', // bn_sh_ukaar
  '\u0185': 'হৃ', // bn_h_rikaar
  '\u0186': 'হু', // bn_h_ukaar
  '\u0187': 'গ্রু', // bn_g_r_ukaar
  '\u0188': 'গ্রূ', // bn_g_r_uukaar
  '\u0189': 'ব্রু', // bn_b_r_ukaar
  '\u018A': 'ভ্রু', // bn_bh_r_ukaar
  '\u018B': 'ভ্রূ', // bn_bh_r_uukaar
  '\u018C': 'শ্রু', // bn_sh_r_ukaar
  '\u018D': 'শ্রূ', // bn_sh_r_uukaar
  '\u018E': 'স্তু', // bn_s_t_ukaar
  '\u018F': 'ন্দু', // bn_n_d_ukaar
  '\u0190': 'ত্রু', // bn_t_r_ukaar
  '\u0191': 'থ্রু', // bn_th_r_ukaar
  '\u0192': 'দ্রু', // bn_d_r_ukaar
  '\u0193': 'দ্রূ', // bn_d_r_uukaar
  '\u0194': 'ধ্রু', // bn_dh_r_ukaar
  '\u0195': 'ধ্রূ', // bn_dh_r_uukaar
  '\u0197': 'চ্ন', // bn_ch_na
  '\u0198': 'ট্ম', // bn_T_ma
  '\u0199': 'ট্ব', // bn_T_ba
  '\u019A': 'ড্ম', // bn_D_ma
  '\u019B': 'ভ্ল', // bn_bh_la
  '\u019C': 'ম্ত', // bn_m_ta
  '\u019D': 'ম্থ', // bn_m_tha
  '\u019E': 'ম্দ', // bn_m_da
  '\u019F': 'ল্ত', // bn_l_ta
  '\u01A0': 'ল্ত্ত', // bn_l_t_ta
  '\u01A1': 'ল্ধ', // bn_l_dha
  '\u01A2': 'শ্ত', // bn_sh_ta
  '\u01A3': 'কু', // bn_k_ukaar
  '\u01A4': 'কূ', // bn_k_uukaar
  '\u01A5': '১/২', // bn_1/2
  '\u01A6': '১/৩', // bn_1/3
  '\u01A7': '২/৩', // bn_2/3
  '\u01A8': '১/৪', // bn_1/4
  '\u01A9': '৩/৪', // bn_3/4
};

// Pre-base vowel sign markers used in EC PDFs
const PRE_VOWEL_CHARS = new Set(['\u09BF', '\u09C7', '\u09C8', '\u00CF', '\u00D0']);
const PRE_VOWEL_TO_UNICODE = {
  '\u09BF': '\u09BF', // ি
  '\u09C7': '\u09C7', // ে
  '\u09C8': '\u09C8', // ৈ
  '\u00CF': '\u09C7', // Ï -> ে
  '\u00D0': '\u09C8'  // Ð -> ৈ
};

const PHALA_MAP = {
  '\u00CB': '্য', // bn_ya_phala
  '\u00CC': '্র', // bn_ra_phala
  '\u00CD': '্ব'  // bn_ba_phala
};

const BN_CONSONANT_RE = /^[\u0995-\u09B9\u09DC-\u09DF]/;

function canonicalizeBanglaUnicode(str) {
  if (!str) return '';
  return str
    .replace(/\u09AF\u09BC/g, 'য়')
    .replace(/\u09A1\u09BC/g, 'ড়')
    .replace(/\u09A2\u09BC/g, 'ঢ়')
    .replace(/\u09A4\u09CD\u200D/g, 'ৎ');
}

/**
 * Detect whether a string uses the EC visual-order Bangla encoding.
 */
export function isEcEncodedBangla(str) {
  if (!str) return false;
  if (/[\u0079-\u01A9]/.test(str)) return true;
  if (/(?:^|[\s:.,(\/\-\u0982-\u0994\u09BE-\u09CC\u09CE])[\u09BF\u09C7\u09C8][\u0995-\u09B9\u09DC-\u09DF]/.test(str)) return true;
  return false;
}

/**
 * Decode an EC-encoded Bangla string into standard Unicode Bangla.
 */
export function decodeEcBangla(raw, forceDecode = false) {
  if (!raw) return '';
  if (!forceDecode && !isEcEncodedBangla(raw)) {
    return canonicalizeBanglaUnicode(raw.replace(/\u25CC\u09CD?/g, ''));
  }

  // Step 1: Strip dotted circle (+ optional stray hasanta) artifacts & unify decomposed nuktas
  const s = canonicalizeBanglaUnicode(raw.replace(/\u25CC\u09CD?/g, ''));

  // Step 2: Tokenize into units
  const rawTokens = [];
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (PRE_VOWEL_CHARS.has(ch)) {
      rawTokens.push({ type: 'pre_vowel', val: PRE_VOWEL_TO_UNICODE[ch] });
      i++;
    } else if (ch === '\u00CE') {
      rawTokens.push({ type: 'reph', val: 'র্' });
      i++;
    } else if (PHALA_MAP[ch] !== undefined) {
      rawTokens.push({ type: 'phala', val: PHALA_MAP[ch] });
      i++;
    } else if (EC_GLYPH_MAP[ch] !== undefined) {
      rawTokens.push({ type: 'base', val: EC_GLYPH_MAP[ch] });
      i++;
    } else if (BN_CONSONANT_RE.test(ch)) {
      // Collect full consonant cluster (C [+ nukta] + hasanta + C [+ nukta] ...)
      let cluster = ch;
      i++;
      if (i < s.length && s[i] === '\u09BC') {
        cluster += s[i];
        i++;
      }
      while (i < s.length && s[i] === '\u09CD' && i + 1 < s.length && BN_CONSONANT_RE.test(s[i + 1])) {
        cluster += s[i] + s[i + 1];
        i += 2;
        if (i < s.length && s[i] === '\u09BC') {
          cluster += s[i];
          i++;
        }
      }
      // Also attach trailing hasanta if immediately followed by a mapped base/conjunct
      if (i < s.length && s[i] === '\u09CD') {
        cluster += s[i];
        i++;
      }
      rawTokens.push({ type: 'base', val: canonicalizeBanglaUnicode(cluster) });
    } else if (ch === '\u09BE' || ch === '\u09D7') {
      // া or ৗ (combines with preceding ে to form ো or ৌ)
      rawTokens.push({ type: 'post_vowel_part', val: ch });
      i++;
    } else if (ch === '\u09CD' && i + 1 < s.length && s[i + 1] === '\u09AF') {
      rawTokens.push({ type: 'phala', val: '্য' });
      i += 2;
    } else if (/[\u09C0-\u09C4\u0981-\u0983]/.test(ch)) {
      rawTokens.push({ type: 'sign', val: ch });
      i++;
    } else {
      rawTokens.push({ type: 'other', val: ch });
      i++;
    }
  }

  // Step 2b: Merge half-forms (ending in hasanta '্') with the immediately following base
  // so pre-base vowels (ি, ে, ৈ) and reph jump over the full conjunct cluster.
  const tokens = [];
  for (let k = 0; k < rawTokens.length; k++) {
    const curr = rawTokens[k];
    if (
      curr.type === 'base' &&
      curr.val.endsWith('\u09CD') &&
      k + 1 < rawTokens.length &&
      rawTokens[k + 1].type === 'base'
    ) {
      let merged = curr.val;
      while (
        merged.endsWith('\u09CD') &&
        k + 1 < rawTokens.length &&
        rawTokens[k + 1].type === 'base'
      ) {
        k++;
        merged += rawTokens[k].val;
      }
      tokens.push({ type: 'base', val: merged });
    } else {
      tokens.push(curr);
    }
  }

  // Step 3: Reorder pre-base vowels (ি, ে, ৈ) to AFTER the following base (+ phalas/reph)
  // and combine ে + base + া => base + ো, ে + base + ৗ => base + ৌ.
  const out = [];
  let idx = 0;
  while (idx < tokens.length) {
    const t = tokens[idx];
    if (t.type === 'pre_vowel' && idx + 1 < tokens.length && tokens[idx + 1].type === 'base') {
      const vowel = t.val;
      const base = tokens[idx + 1];
      let next = idx + 2;

      let cluster = base.val;
      let hasReph = false;
      while (next < tokens.length && (tokens[next].type === 'phala' || tokens[next].type === 'reph')) {
        if (tokens[next].type === 'phala') {
          cluster += tokens[next].val;
        } else if (tokens[next].type === 'reph') {
          hasReph = true;
        }
        next++;
      }

      let finalVowel = vowel;
      if (vowel === '\u09C7' && next < tokens.length && tokens[next].type === 'post_vowel_part') {
        if (tokens[next].val === '\u09BE') {
          finalVowel = '\u09CB'; // ো
          next++;
        } else if (tokens[next].val === '\u09D7') {
          finalVowel = '\u09CC'; // ৌ
          next++;
        }
      }

      out.push({ type: 'text', val: (hasReph ? 'র্' : '') + cluster + finalVowel });
      idx = next;
    } else if (t.type === 'reph') {
      if (out.length > 0) {
        out[out.length - 1].val = 'র্' + out[out.length - 1].val;
      } else {
        out.push({ type: 'text', val: 'র্' });
      }
      idx++;
    } else if (t.type === 'phala') {
      if (out.length > 0) {
        out[out.length - 1].val += t.val;
      } else {
        out.push({ type: 'text', val: t.val });
      }
      idx++;
    } else {
      out.push({ type: 'text', val: t.val });
      idx++;
    }
  }

  let result = canonicalizeBanglaUnicode(out.map(x => x.val).join(''));

  result = result
    .replace(/([ক-হড়ঢ়য়])\u0981/g, '$1ঁ')
    .replace(/খঁান/g, 'খাঁন')
    .replace(/খঁা/g, 'খাঁ')
    .replace(/চঁান/g, 'চাঁন')
    .replace(/\s{2,}/g, ' ');

  return result;
}

const BN_DIGITS = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];
const EN_DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

export function toEnglishDigits(str) {
  if (!str) return '';
  return String(str).replace(/[০-৯]/g, d => EN_DIGITS[BN_DIGITS.indexOf(d)]);
}

export function toBengaliDigits(str) {
  if (str === null || str === undefined) return '';
  return String(str).replace(/[0-9]/g, d => BN_DIGITS[Number(d)]);
}

export function normalizeForSearch(str) {
  if (!str) return '';
  return canonicalizeBanglaUnicode(toEnglishDigits(String(str)).normalize('NFC'))
    .toLowerCase()
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}
