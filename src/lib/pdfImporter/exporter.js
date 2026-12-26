import { toBengaliDigits, toEnglishDigits } from './decoder.js';

/**
 * Known village slug overrides (including Hoglabunia Union defaults) so
 * existing APK folder names stay 100% consistent when regenerated.
 */
const KNOWN_VILLAGE_SLUGS = {
  'গুয়াবাড়িয়া': 'guabaria',
  'গুয়াবাড়িয়া': 'guabaria',
  'কালিকা বাড়ি': 'kalikabari',
  'কালিকা বাড়ি': 'kalikabari',
  'কালিকাবাড়ী': 'kalikabari',
  'কালিকাবাড়ী': 'kalikabari',
  'গোদাড়া': 'godara',
  'গোদাড়া': 'godara',
  'বড় বাদুরা': 'borobadura',
  'বড় বাদুরা': 'borobadura',
  'হোগলাবুনিয়া': 'hoglabunia',
  'হোগলাবুনিয়া': 'hoglabunia',
  'চর হোগলাবুনিয়া': 'charhoglabunia',
  'চর হোগলাবুনিয়া': 'charhoglabunia',
  'ছোট বাদুরা': 'cotobadura',
  'পাঠামারা': 'pathamara',
  'বদনীভাঙ্গা': 'badnibhanga',
  'বদনিভাঙ্গা': 'badnibhanga',
  'সানকিভাঙ্গা': 'sankibhanga',
  'সানকীভাঙ্গা': 'sankibhanga'
};

const BN_TO_LATIN = {
  'অ': 'o', 'আ': 'a', 'ই': 'i', 'ঈ': 'i', 'উ': 'u', 'ঊ': 'u', 'ঋ': 'ri',
  'এ': 'e', 'ঐ': 'oi', 'ও': 'o', 'ঔ': 'ou',
  'ক': 'k', 'খ': 'kh', 'গ': 'g', 'ঘ': 'gh', 'ঙ': 'ng',
  'চ': 'ch', 'ছ': 'ch', 'জ': 'j', 'ঝ': 'jh', 'ঞ': 'n',
  'ট': 't', 'ঠ': 'th', 'ড': 'd', 'ঢ': 'dh', 'ণ': 'n',
  'ত': 't', 'থ': 'th', 'দ': 'd', 'ধ': 'dh', 'ন': 'n',
  'প': 'p', 'ফ': 'f', 'ব': 'b', 'ভ': 'bh', 'ম': 'm',
  'য': 'j', 'র': 'r', 'ল': 'l', 'শ': 'sh', 'ষ': 'sh', 'স': 's', 'হ': 'h',
  'ড়': 'r', 'ড়': 'r', 'ঢ়': 'rh', 'ঢ়': 'rh', 'য়': 'y', 'য়': 'y',
  'ৎ': 't', 'ং': 'ng', 'ঃ': 'h', 'ঁ': '',
  'া': 'a', 'ি': 'i', 'ী': 'i', 'ু': 'u', 'ূ': 'u', 'ৃ': 'ri',
  'ে': 'e', 'ৈ': 'oi', 'ো': 'o', 'ৌ': 'ou', '্': ''
};

export function normalizeVillageKey(name) {
  return String(name || '')
    .normalize('NFC')
    .replace(/য়/g, 'য়')
    .replace(/ড়/g, 'ড়')
    .replace(/ঢ়/g, 'ঢ়')
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugifyVillageName(villageName, fallbackName = 'village') {
  const norm = normalizeVillageKey(villageName);
  if (norm && KNOWN_VILLAGE_SLUGS[norm]) {
    return KNOWN_VILLAGE_SLUGS[norm];
  }

  const source = norm || String(fallbackName || 'village').replace(/\.pdf$/i, '');
  let out = '';
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (/[a-zA-Z0-9]/.test(ch)) {
      out += ch.toLowerCase();
    } else if (BN_TO_LATIN[ch] !== undefined) {
      out += BN_TO_LATIN[ch];
    } else if (/[০-৯]/.test(ch)) {
      out += toEnglishDigits(ch);
    } else if (/[\s\-_]+/.test(ch)) {
      out += '-';
    }
  }

  const cleaned = out
    .replace(/(?:male|female|purush|mohila|voter|list|pdf)/gi, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '')
    .replace(/[^a-z0-9_-]/g, '');

  return cleaned || 'village';
}

export function formatWardNo(ward) {
  const digits = toEnglishDigits(String(ward || '')).replace(/\D/g, '');
  if (!digits) return '';
  const padded = digits.length === 1 ? `0${digits}` : digits;
  return toBengaliDigits(padded);
}

export function formatSerialNo(serial) {
  const raw = String(serial || '').trim();
  if (!raw) return '';
  return toBengaliDigits(raw);
}

/**
 * Convert a parsed voter record into the exact `hoglabunia-union-voter` APK JSON schema.
 */
export function toApkVoterRecord(parsedVoter, options = {}) {
  const villageName = (options.villageName || parsedVoter.meta?.voterArea || '').trim();
  const wardNo = formatWardNo(options.wardNo || parsedVoter.meta?.ward || '');
  const gender = options.gender || parsedVoter.gender || '';

  const base = {
    serialNo: formatSerialNo(parsedVoter.serial),
    name: (parsedVoter.name || '').trim(),
    gender,
    dob: toBengaliDigits((parsedVoter.dob || '').trim()),
    fatherName: (parsedVoter.father || '').trim(),
    motherName: (parsedVoter.mother || '').trim(),
    profession: (parsedVoter.profession || '').trim(),
    voterId: toBengaliDigits((parsedVoter.voterNo || '').trim()),
    address: (parsedVoter.address || '').trim(),
    villageName,
    wardNo
  };

  if (parsedVoter.isMigrated) {
    base.name = parsedVoter.status || base.name || 'মাইগ্রেট হয়েছে';
    base._isMigrated = true;
  }

  if (options.preservePdfMeta) {
    if (parsedVoter.fileId) base._pdfFileId = parsedVoter.fileId;
    if (parsedVoter.fileName || parsedVoter.meta?.fileName) {
      base._pdfFileName = parsedVoter.fileName || parsedVoter.meta?.fileName;
    }
    if (typeof parsedVoter.pageNum === 'number' && parsedVoter.pageNum > 0) {
      base._pdfPageNum = parsedVoter.pageNum;
    }
    if (parsedVoter.pdfBox) {
      base._pdfBox = parsedVoter.pdfBox;
    }
  }

  return base;
}

function sortBySerial(voters) {
  return [...voters].sort((a, b) => {
    const na = Number(toEnglishDigits(a.serialNo || '').replace(/\D/g, '')) || 0;
    const nb = Number(toEnglishDigits(b.serialNo || '').replace(/\D/g, '')) || 0;
    return na - nb;
  });
}

function deduplicateVoters(voters) {
  const seen = new Set();
  const out = [];
  for (const v of voters) {
    const serialNum = Number(toEnglishDigits(v.serialNo || '').replace(/\D/g, '')) || 0;
    const vid = toEnglishDigits(v.voterId || '').replace(/\D/g, '');
    const gender = (v.gender || '').trim();
    const name = (v.name || '').trim();
    // Only deduplicate exact duplicate rows (e.g. same PDF uploaded twice).
    // Real EC PDFs occasionally print duplicate voterIds on consecutive serial numbers for different people!
    const key = `${gender}:${serialNum}:${vid}:${name}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(v);
  }
  return out;
}

export function groupFilesIntoVillages(parsedFiles) {
  const groups = new Map();

  for (const file of parsedFiles) {
    const rawName = (file.meta?.voterArea || '').trim();
    const fallbackFromFile = String(file.fileName || 'village')
      .replace(/\.pdf$/i, '')
      .replace(/[_-]*(male|female|purush|mohila|m|f)$/i, '')
      .trim();

    const displayName = rawName || fallbackFromFile || 'অজানা গ্রাম';
    const folder = slugifyVillageName(rawName || fallbackFromFile, file.fileName);
    const wardNo = formatWardNo(file.meta?.ward || '');
    const pollingCenter = (file.meta?.pollingCenter || '').trim();

    if (!groups.has(folder)) {
      groups.set(folder, {
        id: folder,
        folder,
        name: displayName,
        wardNo,
        pollingCenter,
        fileIds: []
      });
    }

    const group = groups.get(folder);
    group.fileIds.push(file.fileId);
    if (!group.wardNo && wardNo) group.wardNo = wardNo;
    if (!group.pollingCenter && pollingCenter) group.pollingCenter = pollingCenter;
  }

  return [...groups.values()];
}

export function buildApkJsonBundle(villageConfigs, parsedFiles, options = {}) {
  const includeMigrated = options.includeMigrated !== false;
  const preservePdfMeta = options.preservePdfMeta === true;
  const pretty = options.pretty !== false;
  const indent = pretty ? 2 : 0;

  const fileMap = new Map(parsedFiles.map(f => [f.fileId, f]));
  const usedFolders = new Set();
  const villagesList = [];
  const villages = [];
  const files = {};

  for (const cfg of villageConfigs) {
    let folder = slugifyVillageName(cfg.folder || cfg.name || 'village');
    if (usedFolders.has(folder)) {
      let suffix = 2;
      while (usedFolders.has(`${folder}_${suffix}`)) suffix++;
      folder = `${folder}_${suffix}`;
    }
    usedFolders.add(folder);

    const villageName = (cfg.name || folder).trim();
    const wardNo = formatWardNo(cfg.wardNo || '');
    const pollingCenter = (cfg.pollingCenter || '').trim();

    const maleList = [];
    const femaleList = [];

    for (const fileId of cfg.fileIds || []) {
      const parsedFile = fileMap.get(fileId);
      if (!parsedFile) continue;

      const fileGender = parsedFile.genderOverride || parsedFile.meta?.gender || '';

      for (const rawVoter of parsedFile.voters || []) {
        if (rawVoter.isMigrated && !includeMigrated) continue;

        const effectiveGender = fileGender || rawVoter.gender || 'পুরুষ';
        const record = toApkVoterRecord(rawVoter, {
          villageName,
          wardNo,
          gender: effectiveGender,
          preservePdfMeta
        });

        if (effectiveGender === 'মহিলা') {
          femaleList.push(record);
        } else {
          maleList.push(record);
        }
      }
    }

    const male = sortBySerial(deduplicateVoters(maleList));
    const female = sortBySerial(deduplicateVoters(femaleList));
    const activeMaleCount = male.filter(v => !v._isMigrated).length;
    const activeFemaleCount = female.filter(v => !v._isMigrated).length;
    const migratedCount = (male.length - activeMaleCount) + (female.length - activeFemaleCount);

    const info = {
      name: villageName,
      wardNo,
      pollingCenter
    };

    villagesList.push(folder);
    villages.push({
      folder,
      info,
      male,
      female,
      stats: {
        maleCount: male.length,
        femaleCount: female.length,
        activeMaleCount,
        activeFemaleCount,
        migratedCount,
        activeTotalCount: activeMaleCount + activeFemaleCount,
        totalCount: male.length + female.length
      }
    });

    files[`villages/${folder}/info.json`] = JSON.stringify(info, null, indent) + '\n';
    files[`villages/${folder}/male.json`] = JSON.stringify(male, null, indent) + '\n';
    files[`villages/${folder}/female.json`] = JSON.stringify(female, null, indent) + '\n';
  }

  files['villages/villages.json'] = JSON.stringify(villagesList, null, indent) + '\n';

  return {
    villagesList,
    villages,
    files
  };
}
