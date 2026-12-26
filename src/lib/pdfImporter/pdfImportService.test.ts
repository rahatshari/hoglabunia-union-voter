import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildPreparedVillagesFromImport,
  buildVillageGroupsFromFiles,
  mergeVillagesData,
  StagedPdfFile,
} from './pdfImportService';

test('Offline PDF import preserves 100% of voters even when EC prints duplicate voterIds across serials or genders', () => {
  const maleFile: StagedPdfFile = {
    fileId: 'male_1',
    fileName: '100001.pdf',
    numPages: 10,
    genderOverride: 'পুরুষ',
    voterCount: 3,
    activeCount: 2,
    meta: {
      district: 'বাগেরহাট',
      upazila: 'মোড়লগঞ্জ',
      union: 'হোগলাবুনিয়া',
      ward: '', // coverless PDF — wardNo should auto-resolve from voterNo 010982 -> ০৬!
      postOffice: 'ছোট বাদুরা',
      postCode: '',
      voterArea: 'ছোট বাদুরা',
      voterAreaCode: '০৯৮২',
      pollingCenter: '',
      gender: 'পুরুষ',
      publishDate: '',
      fileName: '100001.pdf',
    },
    voters: [
      {
        serial: '৬৪৭',
        name: 'মোঃ বাহাদুর তালুকদার',
        voterNo: '০১০৯৮২০০০৫১৪',
        father: 'মোঃ আঃ বারেক তালুকদার',
        mother: 'মোসাঃ সরবজান বেগম',
        profession: 'ব্যবসা',
        dob: '২৮/০৯/১৯৭৫',
        address: 'ছোট বাদুরা, মোড়লগঞ্জ, বাগেরহাট',
        gender: 'পুরুষ',
        isMigrated: false,
        status: '',
        pageNum: 2,
        fileId: 'male_1',
      },
      {
        serial: '৬৪৮',
        name: 'মোঃ সাইদুল শেখ',
        voterNo: '০১০৯৮২০০০৫১৪', // same-gender EC duplicate voterId on next serial
        father: 'আনসার শেখ',
        mother: 'রিজিয়া বেগম',
        profession: 'কৃষক',
        dob: '১০/০৫/১৯৮০',
        address: 'ছোট বাদুরা, মোড়লগঞ্জ, বাগেরহাট',
        gender: 'পুরুষ',
        isMigrated: false,
        status: '',
        pageNum: 2,
        fileId: 'male_1',
      },
      {
        serial: '৬৪৯',
        name: 'মাইগ্রেট হয়েছে',
        voterNo: '',
        father: '',
        mother: '',
        profession: '',
        dob: '',
        address: '',
        gender: 'পুরুষ',
        isMigrated: true,
        status: 'মাইগ্রেট হয়েছে',
        pageNum: 2,
        fileId: 'male_1',
      },
    ],
  };

  const femaleFile: StagedPdfFile = {
    fileId: 'female_1',
    fileName: '100002.pdf',
    numPages: 10,
    genderOverride: 'মহিলা',
    voterCount: 1,
    activeCount: 1,
    meta: {
      ...maleFile.meta,
      gender: 'মহিলা',
      fileName: '100002.pdf',
    },
    voters: [
      {
        serial: '৬৪৪',
        name: 'মোসাঃ সনিয়া বেগম',
        voterNo: '০১০৯৮২০০০৫১৪', // cross-gender EC duplicate voterId
        father: 'মৃত মোঃ ফজলু হাওলাদার',
        mother: 'মোসাঃ পারুল বেগম',
        profession: 'গৃহিনী',
        dob: '১২/১০/১৯৯২',
        address: 'ছোট বাদুরা, মোড়লগঞ্জ, বাগেরহাট',
        gender: 'মহিলা',
        isMigrated: false,
        status: '',
        pageNum: 2,
        fileId: 'female_1',
      },
    ],
  };

  // Step 1: Import Male PDF first
  const maleGroups = buildVillageGroupsFromFiles([maleFile]);
  assert.equal(maleGroups.length, 1);
  assert.equal(maleGroups[0].wardNo, '০৬'); // auto-resolved from 010982
  const maleImport = buildPreparedVillagesFromImport(maleGroups, [maleFile], true);
  assert.equal(maleImport.summary.activeMaleCount, 2);
  assert.equal(maleImport.summary.migratedCount, 1);
  assert.equal(maleImport.summary.activeTotalCount, 2);

  // Step 2: Import Female PDF later and merge into existing village data
  const femaleGroups = buildVillageGroupsFromFiles([femaleFile]);
  const femaleImport = buildPreparedVillagesFromImport(femaleGroups, [femaleFile], true);
  const merged = mergeVillagesData(maleImport.villagesMap, femaleImport.villagesMap);

  const cotoList = merged['ছোট বাদুরা'];
  assert.equal(cotoList.length, 4); // 2 active male + 1 migrated male + 1 active female = ALL 4 preserved!
  const activeNames = cotoList.filter((v) => !v._isMigrated).map((v) => v.name);
  assert.deepEqual(activeNames, [
    'মোঃ বাহাদুর তালুকদার',
    'মোঃ সাইদুল শেখ',
    'মোসাঃ সনিয়া বেগম',
  ]);

  // Step 3: Re-importing the exact same Male PDF does NOT create duplicates
  const reMerged = mergeVillagesData(merged, maleImport.villagesMap);
  assert.equal(reMerged['ছোট বাদুরা'].length, 4);
});

test('Full 10-village Hoglabunia dataset parity check (19,585 active + 168 migrated = 19,753 total)', () => {
  const hoglaBase = path.resolve(process.cwd(), 'villages');
  if (!fs.existsSync(hoglaBase)) return;

  const folders: string[] = JSON.parse(
    fs.readFileSync(path.join(hoglaBase, 'villages.json'), 'utf8')
  );

  let villagesState: Record<string, any[]> = {};
  let expectedTotal = 0;
  let expectedActive = 0;

  for (const folder of folders) {
    const info = JSON.parse(fs.readFileSync(path.join(hoglaBase, folder, 'info.json'), 'utf8'));
    const maleRaw = JSON.parse(fs.readFileSync(path.join(hoglaBase, folder, 'male.json'), 'utf8'));
    const femaleRaw = JSON.parse(
      fs.readFileSync(path.join(hoglaBase, folder, 'female.json'), 'utf8')
    );

    expectedTotal += maleRaw.length + femaleRaw.length;
    expectedActive +=
      maleRaw.filter((v: any) => !v._isMigrated).length +
      femaleRaw.filter((v: any) => !v._isMigrated).length;

    const toStaged = (arr: any[], gender: 'পুরুষ' | 'মহিলা', id: string): StagedPdfFile => ({
      fileId: id,
      fileName: `${folder}_${id}.pdf`,
      numPages: 50,
      genderOverride: gender,
      voterCount: arr.length,
      activeCount: arr.filter((v) => !v._isMigrated).length,
      meta: {
        district: 'বাগেরহাট',
        upazila: 'মোড়লগঞ্জ',
        union: 'হোগলাবুনিয়া',
        ward: info.wardNo,
        postOffice: '',
        postCode: '',
        voterArea: info.name,
        voterAreaCode: '',
        pollingCenter: info.pollingCenter,
        gender,
        publishDate: '',
        fileName: `${folder}_${id}.pdf`,
      },
      voters: arr.map((v: any, idx: number) => ({
        serial: v.serialNo,
        name: v.name,
        voterNo: v.voterId || '',
        father: v.fatherName || '',
        mother: v.motherName || '',
        profession: v.profession || '',
        dob: v.dob || '',
        address: v.address || '',
        gender,
        isMigrated: Boolean(v._isMigrated),
        status: v._isMigrated ? v.name : '',
        pageNum: idx + 1,
        fileId: id,
      })),
    });

    // Simulate importing Male PDF first, then Female PDF separately for every single village!
    const mFile = toStaged(maleRaw, 'পুরুষ', `${folder}_m`);
    const fFile = toStaged(femaleRaw, 'মহিলা', `${folder}_f`);

    const mImp = buildPreparedVillagesFromImport(buildVillageGroupsFromFiles([mFile]), [mFile]);
    villagesState = mergeVillagesData(villagesState, mImp.villagesMap);

    const fImp = buildPreparedVillagesFromImport(buildVillageGroupsFromFiles([fFile]), [fFile]);
    villagesState = mergeVillagesData(villagesState, fImp.villagesMap);
  }

  const allImported = Object.values(villagesState).flat();
  const activeImported = allImported.filter((v) => !v._isMigrated);

  assert.equal(expectedActive, 19585);
  assert.equal(expectedTotal, 19753);
  assert.equal(activeImported.length, expectedActive);
  assert.equal(allImported.length, expectedTotal);
});
