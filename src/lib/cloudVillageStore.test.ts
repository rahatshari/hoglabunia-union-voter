import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clearMemoryCloudVillagesCacheForTest,
  encodeVillageCloudKey,
  mergeBundledAndCloudVillages,
  parseVillageVoterJsonInput,
} from './cloudVillageStore';
import {
  prepareVoter,
  resolveVillagePollingCenter,
  resolveVillageWardNo,
} from './bengaliUtils';
import { Voter } from '../types';

test('parseVillageVoterJsonInput parses array JSON, object voters JSON, and split male/female JSON cleanly', () => {
  const arrJson = JSON.stringify([
    {
      serialNo: '০০১',
      name: 'মোঃ করিম শেখ',
      voterId: '০১০৯৮৯০০০০০১',
      fatherName: 'আঃ রশিদ',
      motherName: 'হালিমা বেগম',
      dob: '০১/০১/১৯৮০',
      profession: 'কৃষক',
      address: 'নতুন গ্রাম',
    },
    {
      serialNo: '০০২',
      name: 'মাইগ্রেট হয়েছে',
      voterId: '',
    },
  ]);

  const parsedArr = parseVillageVoterJsonInput(arrJson, {
    villageName: 'নতুন গ্রাম',
    wardNo: '9',
    fallbackGender: 'পুরুষ',
  });
  assert.equal(parsedArr.success, true);
  assert.equal(parsedArr.total, 2);
  assert.equal(parsedArr.males, 2);
  assert.equal(parsedArr.migrated, 1);
  assert.equal(parsedArr.voters[0].wardNo, '০৯');
  assert.equal(parsedArr.voters[1]._isMigrated, true);

  const splitObjJson = JSON.stringify({
    name: 'উত্তর পাঠামারা',
    wardNo: '৭',
    pollingCenter: 'উত্তর পাঠামারা স্কুল',
    male: [{ 'ক্রমিক নং': '০০১', 'নাম': 'রহিম', 'পিতা': 'জব্বার' }],
    female: [{ 'ক্রমিক নং': '০০১', 'নাম': 'সালমা', 'পিতা': 'করিম' }],
  });

  const parsedSplit = parseVillageVoterJsonInput(splitObjJson);
  assert.equal(parsedSplit.success, true);
  assert.equal(parsedSplit.detectedVillageName, 'উত্তর পাঠামারা');
  assert.equal(parsedSplit.detectedPollingCenter, 'উত্তর পাঠামারা স্কুল');
  assert.equal(parsedSplit.males, 1);
  assert.equal(parsedSplit.females, 1);
  assert.equal(parsedSplit.voters[0].gender, 'পুরুষ');
  assert.equal(parsedSplit.voters[1].gender, 'মহিলা');

  const autoDetectArrJson = JSON.stringify([
    {
      serialNo: '০০১',
      name: 'মোঃ আঃ রশিদ হাওলাদার',
      gender: 'পুরুষ',
      voterId: '০১০৯৮২৭৮৬৩৪৬',
      villageName: 'ছোট বাদুরা',
      wardNo: '০৬',
      pollingCenter: 'ছোট বাদুরা সরকারি প্রাথমিক বিদ্যালয়',
    },
    {
      serialNo: '০০১',
      name: 'সাদিয়া আক্তার',
      gender: 'মহিলা',
      voterId: '০১০৯৮২০০০৬৪২',
      villageName: 'ছোট বাদুরা',
      wardNo: '০৬',
    },
  ]);

  const parsedAuto = parseVillageVoterJsonInput(autoDetectArrJson);
  assert.equal(parsedAuto.success, true);
  assert.equal(parsedAuto.detectedVillageName, 'ছোট বাদুরা');
  assert.equal(parsedAuto.detectedWardNo, '০৬');
  assert.equal(parsedAuto.detectedPollingCenter, 'ছোট বাদুরা সরকারি প্রাথমিক বিদ্যালয়');
  assert.equal(parsedAuto.males, 1);
  assert.equal(parsedAuto.females, 1);

  const invalid = parseVillageVoterJsonInput('{ bad json');
  assert.equal(invalid.success, false);
  assert.ok(invalid.error);
});

test('mergeBundledAndCloudVillages adds new villages, replaces existing bundled villages, and registers ward/center metadata', () => {
  clearMemoryCloudVillagesCacheForTest();

  const bundled: Record<string, Voter[]> = {
    পাঠামারা: [
      prepareVoter({ serialNo: '০০১', name: 'পুরনো ভোটার', gender: 'পুরুষ' }, 'পাঠামারা'),
    ],
    গোদাড়া: [
      prepareVoter({ serialNo: '০০১', name: 'গোদাড়া ভোটার', gender: 'পুরুষ' }, 'গোদাড়া'),
    ],
  };

  const merged = mergeBundledAndCloudVillages(bundled, {
    [encodeVillageCloudKey('পাঠামারা')]: {
      key: encodeVillageCloudKey('পাঠামারা'),
      name: 'পাঠামারা',
      wardNo: '০৭',
      pollingCenter: 'নতুন পাঠামারা কেন্দ্র',
      total: 1,
      males: 1,
      females: 0,
      migrated: 0,
      updatedAt: 1000,
      voters: [{ serialNo: '০০১', name: 'রিপ্লেসড ভোটার', gender: 'পুরুষ', villageName: 'পাঠামারা' }],
    },
    [encodeVillageCloudKey('নতুন চর')]: {
      key: encodeVillageCloudKey('নতুন চর'),
      name: 'নতুন চর',
      wardNo: '১০',
      pollingCenter: 'নতুন চর প্রাথমিক বিদ্যালয়',
      total: 1,
      males: 0,
      females: 1,
      migrated: 0,
      updatedAt: 2000,
      voters: [{ serialNo: '০০১', name: 'নতুন ভোটার', gender: 'মহিলা', villageName: 'নতুন চর' }],
    },
  });

  // Bundled village replaced cleanly
  assert.equal(merged['পাঠামারা'].length, 1);
  assert.equal(merged['পাঠামারা'][0].name, 'রিপ্লেসড ভোটার');
  // Untouched bundled village preserved
  assert.equal(merged['গোদাড়া'][0].name, 'গোদাড়া ভোটার');
  // New cloud village added
  assert.equal(merged['নতুন চর'].length, 1);
  assert.equal(merged['নতুন চর'][0].name, 'নতুন ভোটার');
  assert.equal(merged['নতুন চর'][0].wardNo, '১০');
  // Dynamic ward & polling center registered for slips
  assert.equal(resolveVillageWardNo('নতুন চর'), '১০');
  assert.equal(resolveVillagePollingCenter('নতুন চর'), 'নতুন চর প্রাথমিক বিদ্যালয়');
});
