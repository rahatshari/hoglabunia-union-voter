import { decodeEcBangla, isEcEncodedBangla, toEnglishDigits } from './decoder.js';

const FOOTER_STAMP_TRAILING_RE =
  /(?:[\s,]+|[০-৯0-9]+\s+)?(?:সহকারী\s+|উপজেলা\s+|জেলা\s+)?(?:রেজিস্ট(?:্র)?েশন|নির্বাচন)\s+অফিসার.*$/;

function clamp01(val) {
  return Math.max(0, Math.min(1, val));
}

function round4(val) {
  return Math.round(val * 10000) / 10000;
}

function itemToViewportBounds(item, viewport) {
  if (!viewport || !viewport.width || !viewport.height || !item.transform) return null;
  const tx = Number(item.transform[4]);
  const ty = Number(item.transform[5]);
  if (!Number.isFinite(tx) || !Number.isFinite(ty)) return null;

  const fontHeight =
    Math.hypot(Number(item.transform[2]) || 0, Number(item.transform[3]) || 0) ||
    (typeof item.height === 'number' && item.height > 0 ? item.height : 10);
  const width =
    typeof item.width === 'number' && item.width > 0
      ? item.width
      : Math.max(4, String(item.str || '').length * (fontHeight * 0.45));

  let x1;
  let y1;
  let x2;
  let y2;
  if (typeof viewport.convertToViewportRectangle === 'function') {
    [x1, y1, x2, y2] = viewport.convertToViewportRectangle([
      tx,
      ty - fontHeight * 0.2,
      tx + width,
      ty + fontHeight * 0.95,
    ]);
  } else {
    x1 = tx;
    x2 = tx + width;
    y1 = viewport.height - (ty + fontHeight * 0.95);
    y2 = viewport.height - (ty - fontHeight * 0.2);
  }

  return {
    minX: Math.min(x1, x2),
    minY: Math.min(y1, y2),
    maxX: Math.max(x1, x2),
    maxY: Math.max(y1, y2),
  };
}

function mergeBounds(acc, next) {
  if (!next) return acc;
  if (!acc) return { ...next };
  return {
    minX: Math.min(acc.minX, next.minX),
    minY: Math.min(acc.minY, next.minY),
    maxX: Math.max(acc.maxX, next.maxX),
    maxY: Math.max(acc.maxY, next.maxY),
  };
}

function normalizeBoxWithPadding(bounds, viewport) {
  if (!bounds || !viewport || !viewport.width || !viewport.height) return null;
  const rawX = bounds.minX / viewport.width;
  const rawY = bounds.minY / viewport.height;
  const rawW = (bounds.maxX - bounds.minX) / viewport.width;
  const rawH = (bounds.maxY - bounds.minY) / viewport.height;

  const padX = 0.015;
  const padY = 0.01;
  const x = clamp01(rawX - padX);
  const y = clamp01(rawY - padY);
  const right = clamp01(rawX + rawW + padX);
  const bottom = clamp01(rawY + rawH + padY);
  const w = Math.max(0.05, right - x);
  const h = Math.max(0.03, bottom - y);

  return {
    x: round4(x),
    y: round4(y),
    w: round4(Math.min(1 - x, w)),
    h: round4(Math.min(1 - y, h)),
  };
}

/**
 * Reconstruct readable lines + viewport bounding boxes from a PDF.js textContent object.
 * Handles sequential EC table output, empty span items, and horizontal spacing gaps.
 */
function extractPageLinesWithBounds(textContent, viewport) {
  const items = textContent.items || [];
  if (!items.length) return [];

  const rawLines = [];
  let currentLine = '';
  let currentBounds = null;
  let lastY = null;
  let lastX = null;
  let lastXEnd = null;

  const flushLine = () => {
    const trimmed = currentLine.trim();
    if (trimmed) {
      rawLines.push({ text: trimmed, bounds: currentBounds });
    }
    currentLine = '';
    currentBounds = null;
    lastY = null;
    lastX = null;
    lastXEnd = null;
  };

  for (const item of items) {
    const str = item.str;
    if (str === undefined || str === null) continue;

    if (str === '') {
      if (item.hasEOL) flushLine();
      continue;
    }

    const y = item.transform ? item.transform[5] : null;
    const x = item.transform ? item.transform[4] : null;
    const width = typeof item.width === 'number' && item.width > 0 ? item.width : 0;
    const itemBounds = str.trim() ? itemToViewportBounds(item, viewport) : null;

    const yChanged = lastY !== null && y !== null && Math.abs(y - lastY) > 3;
    const xWrappedBack =
      !yChanged && lastX !== null && x !== null && str.trim() !== '' && x < lastX - 25;

    if (yChanged || xWrappedBack) {
      if (currentLine.trim()) {
        rawLines.push({ text: currentLine.trim(), bounds: currentBounds });
      }
      currentLine = str;
      currentBounds = itemBounds;
    } else {
      if (
        currentLine &&
        lastXEnd !== null &&
        x !== null &&
        x - lastXEnd > 6 &&
        !currentLine.endsWith(' ') &&
        !str.startsWith(' ')
      ) {
        currentLine += ' ' + str;
      } else {
        currentLine += str;
      }
      currentBounds = mergeBounds(currentBounds, itemBounds);
    }

    if (item.hasEOL) {
      flushLine();
    } else {
      lastY = y;
      if (x !== null) {
        lastX = x;
        lastXEnd = x + width;
      }
    }
  }
  if (currentLine.trim()) {
    rawLines.push({ text: currentLine.trim(), bounds: currentBounds });
  }

  const pageIsEc = rawLines.some(entry => isEcEncodedBangla(entry.text));
  return rawLines
    .map(entry => ({
      text: decodeEcBangla(entry.text, pageIsEc).replace(/\s+/g, ' ').trim(),
      bounds: entry.bounds,
    }))
    .filter(entry => Boolean(entry.text));
}

/**
 * Extract area metadata from cover page and header lines.
 */
export function extractMetadata(allPageLines, fileName) {
  const meta = {
    district: '',
    upazila: '',
    union: '',
    ward: '',
    postOffice: '',
    postCode: '',
    voterArea: '',
    voterAreaCode: '',
    pollingCenter: '',
    gender: '',
    publishDate: '',
    fileName
  };

  // Detect gender from filename or text
  const lowerFn = (fileName || '').toLowerCase();
  if (lowerFn.includes('female') || lowerFn.includes('mohila') || (fileName || '').includes('মহিলা')) {
    meta.gender = 'মহিলা';
  } else if (lowerFn.includes('male') || lowerFn.includes('purush') || (fileName || '').includes('পুরুষ')) {
    meta.gender = 'পুরুষ';
  }

  // Scan first 5 pages for header/cover metadata
  const scanPages = allPageLines.slice(0, 5);
  for (const lines of scanPages) {
    const joined = lines.join('\n');

    if (!meta.gender) {
      if (
        /ভোটার\s*তালিকা\s*[-–:ঃ]?\s*\(?\s*মহিলা\s*\)?/.test(joined) ||
        /মহিলা\s+ভোটার\s+তালিকা/.test(joined) ||
        /লিঙ্গ\s*[:ঃ]\s*মহিলা/.test(joined) ||
        /^(?:ফরম-১\s+)?(?:ছবি\s+ছা[ড়ড়]া\s+)?মহিলা$/m.test(joined)
      ) {
        meta.gender = 'মহিলা';
      } else if (
        /ভোটার\s*তালিকা\s*[-–:ঃ]?\s*\(?\s*পুরুষ\s*\)?/.test(joined) ||
        /পুরুষ\s+ভোটার\s+তালিকা/.test(joined) ||
        /লিঙ্গ\s*[:ঃ]\s*পুরুষ/.test(joined) ||
        /^(?:ফরম-১\s+)?(?:ছবি\s+ছা[ড়ড়]া\s+)?পুরুষ$/m.test(joined)
      ) {
        meta.gender = 'পুরুষ';
      }
    }

    // Header row pattern on data pages:
    // জেলা: বাগেরহাট উপজেলা: মোড়লগঞ্জ ইউনিয়ন: হোগলাবুনিয়া ডাকঘর: ছোট বাদুরা ভোটার এলাকার কোড: ০৯৮৩ ভোটার এলাকার নাম: পাঠামারা
    const distMatch = joined.match(/জেলা\s*[:ঃ]\s*([^\n]+?)(?=\s+উপজেলা|\s+থানা|\n|$)/);
    if (distMatch && !meta.district) meta.district = distMatch[1].trim();

    const upaMatch = joined.match(/উপজেলা(?:\/থানা)?\s*[:ঃ]?\s*([^\n]+?)(?=\s+ইউনি[য়য়]ন|\s+পৌরসভা|\s+সিটি|\n|$)/);
    if (upaMatch && !meta.upazila) {
      const val = upaMatch[1].trim();
      if (val && !val.startsWith('সিটি') && val !== ':') meta.upazila = val;
    }

    const unionMatch = joined.match(
      /ইউনি[য়য়]ন(?:\/ও[য়য়]ার্ড\/ক্যাঃ\s*বোঃ)?\s*[:ঃ]\s*([^\n]+?)(?=\s+ডাকঘর|\s+পোস্ট|\s+ও[য়য়]ার্ড|\n|$)/
    );
    if (unionMatch && !meta.union) meta.union = unionMatch[1].replace(/^[:ঃ\s]+/, '').trim();

    const wardMatch = joined.match(
      /ও[য়য়]ার্ড\s*(?:নম্বর|নং)(?:\s*\([^)]*\))?\s*[:ঃ\-]?\s*([০-৯0-9]+)/
    );
    if (wardMatch && !meta.ward) meta.ward = wardMatch[1].trim();

    const poMatch = joined.match(/ডাকঘর\s*[:ঃ]\s*([^\n]+?)(?=\s+পোস্টকোড|\s+ভোটার এলাকার|\n|$)/);
    if (poMatch && !meta.postOffice) meta.postOffice = poMatch[1].trim();

    const pcMatch = joined.match(/পোস্টকোড\s*[:ঃ]\s*([০-৯0-9]+)/);
    if (pcMatch && !meta.postCode) meta.postCode = pcMatch[1].trim();

    const areaMatch = joined.match(
      /ভোটার এলাকার নাম\s*[:ঃ]\s*([^\n]+?)(?=\s+ভোটার এলাকার|\s+ও[য়য়]ার্ড|\s+প্রকাশের|\s+চূ[ড়ড়]ান্ত|\n|$)/
    );
    if (areaMatch && !meta.voterArea) meta.voterArea = areaMatch[1].trim();

    const codeMatch = joined.match(/ভোটার এলাকার (?:কোড|নম্বর)\s*[:ঃ]\s*([০-৯0-9]+)/);
    if (codeMatch && !meta.voterAreaCode) meta.voterAreaCode = codeMatch[1].trim();

    const centerMatch = joined.match(/ভোট\s*কেন্দ্র(?:ের নাম)?\s*[:ঃ]\s*([^\n]+)/);
    if (centerMatch && !meta.pollingCenter) meta.pollingCenter = centerMatch[1].trim();

    const dateMatch = joined.match(/প্রকাশের তারিখ\s*[:ঃ]\s*([০-৯0-9\/\-]+)/);
    if (dateMatch && !meta.publishDate) meta.publishDate = dateMatch[1].trim();
  }

  return meta;
}

/**
 * Parse voter records from decoded lines (either string[] or { text, bounds }[]) of a single PDF page.
 */
export function parseVotersFromPageLines(lines, pageNum, fileMeta, fileId, viewport = null) {
  const voters = [];

  const lineEntries = (lines || []).map(item =>
    typeof item === 'string'
      ? { text: item, bounds: null }
      : { text: String(item?.text || ''), bounds: item?.bounds || null }
  );

  // Filter out watermark and page header/footer noise (including both রেজিস্টেশন and রেজিস্ট্রেশন অফিসার)
  const cleanLines = lineEntries.filter(({ text: line }) => {
    if (!line) return false;
    if (/^চূ[ড়ড়]ান্ত ভোটার তালিকা$/.test(line)) return false;
    if (
      /^(?:ফরম-১|ছবি ছা[ড়ড়]া|মহিলা|পুরুষ|হিজ[ড়ড়]া)(?:\s+(?:ফরম-১|ছবি ছা[ড়ড়]া|মহিলা|পুরুষ|হিজ[ড়ড়]া))*$/.test(
        line
      )
    ) {
      return false;
    }
    if (/^জেলা\s*[:ঃ].*(?:উপজেলা|থানা)/.test(line)) return false;
    if (/^অঞ্চল\s*[:ঃ]/.test(line)) return false;
    if (/^সিটি কর্পোরেশন|^পৌরসভা\s*[:ঃ]/.test(line)) return false;
    if (/^ও[য়য়]ার্ড\s*(?:নম্বর|নং)/.test(line)) return false;
    if (/^ভোটার এলাকার (?:নাম|কোড|নম্বর)/.test(line)) return false;
    if (/^প্রকাশের তারিখ/.test(line)) return false;
    if (/^চূ[ড়ড়]ান্ত ভোটার তালিকা\s+প্রকাশের তারিখ/.test(line)) return false;
    if (/^[০-৯0-9]+(?:\s+(?:সহকারী\s+)?রেজিস্ট(?:্র)?েশন অফিসার)?$/.test(line)) return false;
    if (/^(?:সহকারী\s+|উপজেলা\s+|জেলা\s+)?(?:রেজিস্ট(?:্র)?েশন|নির্বাচন) অফিসার$/.test(line)) {
      return false;
    }
    return true;
  });

  // Group lines into voter blocks starting with "<serial>."
  const blocks = [];
  let currentBlock = null;

  for (const entry of cleanLines) {
    const line = entry.text;
    // Match start of a voter box: "০০১. নাম: ..." or "০২৬." (migrated/deleted)
    const startMatch = line.match(/^([০-৯0-9]{1,5})\.\s*(.*)$/);
    if (startMatch) {
      // Avoid false positives like "এ.বি.এম." inside a father/name line
      const rest = startMatch[2] || '';
      const isVoterStart =
        rest === '' ||
        /^নাম\s*[:ঃ]/.test(rest) ||
        /মাইগ্রেট|কর্তন/.test(rest);

      if (isVoterStart) {
        if (currentBlock) blocks.push(currentBlock);
        currentBlock = {
          serial: startMatch[1],
          lines: rest ? [rest] : [],
          bounds: entry.bounds ? { ...entry.bounds } : null,
        };
        continue;
      }
    }

    if (currentBlock) {
      currentBlock.lines.push(line);
      currentBlock.bounds = mergeBounds(currentBlock.bounds, entry.bounds);
    }
  }
  if (currentBlock) blocks.push(currentBlock);

  for (const block of blocks) {
    const joined = block.lines.join('\n');
    const pdfBox = normalizeBoxWithPadding(block.bounds, viewport);

    // Check migrated / deleted status (handles both precomposed য় and decomposed য়)
    if (/মাইগ্রেট\s*হ[য়য়]েছে/.test(joined) || /কর্তন\s*করা\s*হ[য়য়]েছে/.test(joined)) {
      const statusText = /মাইগ্রেট/.test(joined) ? 'মাইগ্রেট হয়েছে' : 'কর্তন করা হয়েছে';
      voters.push({
        id: `${fileId}-p${pageNum}-s${block.serial}`,
        fileId,
        fileName: fileMeta.fileName,
        gender: fileMeta.gender,
        pageNum,
        pdfBox,
        serial: block.serial,
        serialEn: toEnglishDigits(block.serial),
        name: statusText,
        voterNo: '',
        voterNoEn: '',
        father: '',
        mother: '',
        profession: '',
        dob: '',
        dobEn: '',
        address: '',
        isMigrated: true,
        status: statusText,
        meta: fileMeta
      });
      continue;
    }

    let name = '';
    let voterNo = '';
    let father = '';
    let mother = '';
    let profession = '';
    let dob = '';
    let address = '';
    let readingAddress = false;

    for (const ln of block.lines) {
      if (/^নাম\s*[:ঃ]/.test(ln)) {
        name = ln.replace(/^নাম\s*[:ঃ]\s*/, '').trim();
        readingAddress = false;
      } else if (/^ভোটার নং\s*[:ঃ]/.test(ln)) {
        voterNo = ln.replace(/^ভোটার নং\s*[:ঃ]\s*/, '').trim();
        readingAddress = false;
      } else if (/^(?:পিতা|স্বামী)\s*[:ঃ]/.test(ln)) {
        father = ln.replace(/^(?:পিতা|স্বামী)\s*[:ঃ]\s*/, '').trim();
        readingAddress = false;
      } else if (/^মাতা\s*[:ঃ]/.test(ln)) {
        mother = ln.replace(/^মাতা\s*[:ঃ]\s*/, '').trim();
        readingAddress = false;
      } else if (/^পেশা\s*[:ঃ]/.test(ln)) {
        // e.g. পেশা: গৃহিনী,জন্ম তারিখ:০১/০২/১৯৬২
        const m = ln.match(/^পেশা\s*[:ঃ]\s*(.*?)(?:,|\s)*জন্ম\s*তারিখ\s*[:ঃ]\s*(.*)$/);
        if (m) {
          profession = m[1].replace(/,\s*$/, '').trim();
          dob = m[2].trim();
        } else {
          profession = ln.replace(/^পেশা\s*[:ঃ]\s*/, '').trim();
        }
        readingAddress = false;
      } else if (/^জন্ম\s*তারিখ\s*[:ঃ]/.test(ln)) {
        dob = ln.replace(/^জন্ম\s*তারিখ\s*[:ঃ]\s*/, '').trim();
        readingAddress = false;
      } else if (/^ঠিকানা\s*[:ঃ]/.test(ln)) {
        address = ln.replace(/^ঠিকানা\s*[:ঃ]\s*/, '').replace(/^[,.\-\s]+/, '').trim();
        readingAddress = true;
      } else if (readingAddress) {
        address = (address + ' ' + ln).replace(/\s+/g, ' ').trim();
      }
    }

    // Strip any trailing bottom-of-page Registration Officer signature stamp from address
    address = address.replace(FOOTER_STAMP_TRAILING_RE, '').replace(/[,.\s]+$/, '').trim();

    if (name || voterNo) {
      voters.push({
        id: `${fileId}-p${pageNum}-s${block.serial}`,
        fileId,
        fileName: fileMeta.fileName,
        gender: fileMeta.gender,
        pageNum,
        pdfBox,
        serial: block.serial,
        serialEn: toEnglishDigits(block.serial),
        name,
        voterNo,
        voterNoEn: toEnglishDigits(voterNo),
        father,
        mother,
        profession,
        dob,
        dobEn: toEnglishDigits(dob),
        address,
        isMigrated: false,
        status: '',
        meta: fileMeta
      });
    }
  }

  return voters;
}

/**
 * Infer gender from parsed voter records when cover page / filename lacked gender markers
 * (e.g. coverless PDF picked on Android via content:// URI).
 */
function inferGenderFromVoters(voters) {
  const active = voters.filter(v => !v.isMigrated);
  if (active.length === 0) return '';
  let housewifeCount = 0;
  let femaleTitleCount = 0;
  for (const v of active) {
    if (/গৃহিনী|গৃহিণী/.test(v.profession || '')) housewifeCount++;
    if (/^(?:মোসা|মোছা|মোসাম্মৎ|মোছাম্মৎ)|(?:বেগম|খাতুন|আক্তার|আকতার)$/.test((v.name || '').trim())) {
      femaleTitleCount++;
    }
  }
  if (housewifeCount / active.length >= 0.12 || femaleTitleCount / active.length >= 0.35) {
    return 'মহিলা';
  }
  return 'পুরুষ';
}

/**
 * Parse a loaded PDF.js document completely.
 */
export async function parseVoterListPdf(pdfDoc, fileName, fileId, onProgress) {
  const numPages = pdfDoc.numPages;
  const allPageEntries = [];

  for (let p = 1; p <= numPages; p++) {
    const page = await pdfDoc.getPage(p);
    const viewport = typeof page.getViewport === 'function' ? page.getViewport({ scale: 1 }) : null;
    const textContent = await page.getTextContent();
    const lines = extractPageLinesWithBounds(textContent, viewport);
    allPageEntries.push({ pageNum: p, lines, viewport });
    if (onProgress) {
      onProgress(p, numPages);
    }
  }

  const meta = extractMetadata(
    allPageEntries.map(x => x.lines.map(item => item.text)),
    fileName
  );
  const voters = [];

  for (const { pageNum, lines, viewport } of allPageEntries) {
    const pageVoters = parseVotersFromPageLines(lines, pageNum, meta, fileId, viewport);
    voters.push(...pageVoters);
  }

  if (!meta.gender && voters.length > 0) {
    const inferred = inferGenderFromVoters(voters);
    if (inferred) {
      meta.gender = inferred;
      for (const v of voters) {
        v.gender = inferred;
      }
    }
  }

  return {
    fileId,
    fileName,
    numPages,
    meta,
    voters
  };
}
