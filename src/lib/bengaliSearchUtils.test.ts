import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreBengaliFuzzyMatch } from './bengaliSearchUtils';
import { prepareVoter, resolveVillageWardNo } from './bengaliUtils';
import { filterAndSortVoters } from './voterTrackerStore';
import { applyVoterWardToCandidate, DEFAULT_CANDIDATES } from './voterSlipUtils';
import { Voter } from '../types';

test('Bengali phonetic search matches কাউসার, কাওসার, কাউছার, কাওছার, কওসার interchangeably', () => {
  const variants = ['কাউসার হাওলাদার', 'কাওসার হাওলাদার', 'কাউছার শেখ', 'কাওছার মোল্লা'];
  const queries = ['কাউসার', 'কাওসার', 'কাউছার', 'কাওছার', 'কওসার'];

  for (const name of variants) {
    for (const q of queries) {
      const score = scoreBengaliFuzzyMatch(name, q);
      assert.ok(score >= 85, `Expected "${q}" to match "${name}" phonetically, got ${score}`);
    }
  }
});

test('Bengali fuzzy search handles titles (মোঃ/মোহাম্মদ, আঃ/আব্দুল, হাং/হাওলাদার), vowel shifts, and 1-char typos', () => {
  const pool: Voter[] = [
    prepareVoter(
      {
        serialNo: '০১০',
        name: 'কাওসার হাওলাদার',
        fatherName: 'মোঃ ওয়াজেদ হাং',
        motherName: 'মোসাঃ ফাতেমা বেগম',
        voterId: '০১০৯৭৮০০০২৪২',
        gender: 'পুরুষ',
      },
      'গোদাড়া'
    ),
    prepareVoter(
      {
        serialNo: '০২০',
        name: 'মোঃ মজিবর রহমান সেখ',
        fatherName: 'আঃ ছত্তার সেখ',
        motherName: 'রেক্সনা আক্তার',
        voterId: '০১০৯৮০৭৮১৯০০',
        gender: 'পুরুষ',
      },
      'হোগলাবুনিয়া'
    ),
    prepareVoter(
      {
        serialNo: '০৩০',
        name: 'সাকাওয়াৎ হোচেন',
        fatherName: 'নুরুল ইসলাম তালুকদার',
        motherName: 'আছিয়া খাতুন',
        voterId: '০১০৯৭৭৭৭৮১০০',
        gender: 'পুরুষ',
      },
      'কালিকা বাড়ি'
    ),
  ];

  const baseFilter = {
    serial: '',
    name: '',
    father: '',
    mother: '',
    dob: '',
    profession: '',
    gender: '',
  };
  const settings = { fullList: false, stats: false, migrated: false };

  // 1. "কাউসার" finds "কাওসার হাওলাদার"
  const resKausar = filterAndSortVoters(
    pool,
    { ...baseFilter, searchField: 'name', query: 'কাউসার' },
    settings
  );
  assert.equal(resKausar.length, 1);
  assert.equal(resKausar[0].name, 'কাওসার হাওলাদার');

  // 2. "মুজিবুর শেখ" finds "মোঃ মজিবর রহমান সেখ"
  const resMujibur = filterAndSortVoters(
    pool,
    { ...baseFilter, searchField: 'name', query: 'মুজিবুর শেখ' },
    settings
  );
  assert.equal(resMujibur.length, 1);
  assert.equal(resMujibur[0].name, 'মোঃ মজিবর রহমান সেখ');

  // 3. "আব্দুল সাত্তার" finds father "আঃ ছত্তার সেখ"
  const resFather = filterAndSortVoters(
    pool,
    { ...baseFilter, searchField: 'father', query: 'আব্দুল সাত্তার' },
    settings
  );
  assert.equal(resFather.length, 1);
  assert.equal(resFather[0].serialNo, '০২০');

  // 4. "রোকসানা" finds mother "রেক্সনা আক্তার"
  const resMother = filterAndSortVoters(
    pool,
    { ...baseFilter, searchField: 'mother', query: 'রোকসানা' },
    settings
  );
  assert.equal(resMother.length, 1);
  assert.equal(resMother[0].serialNo, '০২০');

  // 5. "সাকাওয়াত হোসেন" finds "সাকাওয়াৎ হোচেন"
  const resSakawat = filterAndSortVoters(
    pool,
    { ...baseFilter, searchField: 'name', query: 'সাকাওয়াত হোসেন' },
    settings
  );
  assert.equal(resSakawat.length, 1);
  assert.equal(resSakawat[0].serialNo, '০৩০');

  // 6. 1-char typo "তালকদার" finds father "নুরুল ইসলাম তালুকদার"
  const resTypo = filterAndSortVoters(
    pool,
    { ...baseFilter, searchField: 'father', query: 'তালকদার' },
    settings
  );
  assert.equal(resTypo.length, 1);
  assert.equal(resTypo[0].serialNo, '০৩০');

  // 7. Unrelated name returns empty (no false positives)
  const resNone = filterAndSortVoters(
    pool,
    { ...baseFilter, searchField: 'name', query: 'জাহাঙ্গীর' },
    settings
  );
  assert.equal(resNone.length, 0);

  // 8. Distinct Bengali names must NOT cross-match as false positives
  assert.equal(scoreBengaliFuzzyMatch('মোঃ জাহাঙ্গীর হোসেন', 'হাসান'), 0);
  assert.equal(scoreBengaliFuzzyMatch('হাসিনা বেগম', 'হাসান'), 0);
  assert.equal(scoreBengaliFuzzyMatch('মোঃ মজিবর রহমান', 'রহিম'), 0);
  assert.equal(scoreBengaliFuzzyMatch('সেলিম মোল্লা', 'সালমা'), 0);
  assert.equal(scoreBengaliFuzzyMatch('মোঃ সালাম সেখ', 'সালমা'), 0);
  assert.equal(scoreBengaliFuzzyMatch('সলেমান গাজী', 'সালমা'), 0);
  assert.equal(scoreBengaliFuzzyMatch('জামাল ফকির', 'কামাল'), 0);
  assert.equal(scoreBengaliFuzzyMatch('কমলা বেগম', 'কামাল'), 0);
  assert.equal(scoreBengaliFuzzyMatch('মোঃ শফিকুল ইসলাম', 'রফিক'), 0);
  assert.equal(scoreBengaliFuzzyMatch('কারিমা আক্তার', 'করিম'), 0);

  // True homophone/orthographic variants still match accurately
  assert.ok(scoreBengaliFuzzyMatch('মোঃ হাছান শেখ', 'হাসান') >= 85);
  assert.ok(scoreBengaliFuzzyMatch('মোসাঃ ছালমা বেগম', 'সালমা') >= 85);
  assert.ok(scoreBengaliFuzzyMatch('মারুফ হোসাইন', 'হোসেন') >= 70);
  assert.ok(scoreBengaliFuzzyMatch('মোসাঃ ফাতিমা খাতুন', 'ফাতেমা') >= 70);
});

test('Official Hoglabunia Union 10 villages resolve exact Ward 01..09 and auto-populate candidate wardNo', () => {
  const expected: Array<[string, string, string]> = [
    ['গুয়াবাড়িয়া', '০১০৯৭৬০০০০০১', '০১'],
    ['কালিকা বাড়ি', '০১০৯৭৭০০০০০১', '০২'],
    ['গোদাড়া', '০১০৯৭৮০০০০০১', '০৩'],
    ['বড় বাদুরা', '০১০৯৭৯০০০০০১', '০৩'],
    ['হোগলাবুনিয়া', '০১০৯৮০০০০০০১', '০৪'],
    ['চর হোগলাবুনিয়া', '০১০৯৮১০০০০০১', '০৫'],
    ['ছোট বাদুরা', '০১০৯৮২০০০০০১', '০৬'],
    ['পাঠামারা', '০১০৯৮৩০০০০০১', '০৭'],
    ['বদনীভাঙ্গা', '০১০৯৮৪০০০০০১', '০৮'],
    ['সানকিভাঙ্গা', '০১০৯৮৫০০০০০১', '০৯'],
  ];

  for (const [village, vid, ward] of expected) {
    assert.equal(resolveVillageWardNo(village, undefined, vid), ward);
    assert.equal(resolveVillageWardNo(village), ward);

    const voter = prepareVoter({ serialNo: '০০১', name: 'টেস্ট ভোটার', voterId: vid }, village);
    assert.equal(voter.wardNo, ward);

    // Selecting default candidate template (originally wardNo: '০৭') auto-updates to voter's village ward!
    const synced = applyVoterWardToCandidate(DEFAULT_CANDIDATES[0], voter);
    assert.equal(synced.wardNo, ward);
    assert.equal(synced.voterArea, village);
    assert.ok(synced.constituencyText?.includes(`${ward} নং ওয়ার্ড`));
    assert.equal(synced.footerRightText, `ওয়ার্ড নং: ${ward}`);
  }
});
