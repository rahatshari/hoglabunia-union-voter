import test from 'node:test';
import assert from 'node:assert/strict';
import {
  parseBengaliVoiceQuery,
  parseSpokenBengaliDate,
  parseSpokenBengaliNumberPhrase,
  parseSpokenBengaliRange,
  rankVoiceAlternatives,
} from './voiceSearchUtils';
import { prepareVoter } from './bengaliUtils';
import { Voter } from '../types';

test('parseSpokenBengaliNumberPhrase converts Bengali number words, compounds, and digit sequences', () => {
  assert.equal(parseSpokenBengaliNumberPhrase('পঁয়তাল্লিশ'), '৪৫');
  assert.equal(parseSpokenBengaliNumberPhrase('একশো পঁচিশ'), '১২৫');
  assert.equal(parseSpokenBengaliNumberPhrase('দুইশো তিন'), '২০৩');
  assert.equal(parseSpokenBengaliNumberPhrase('এক হাজার দুইশো পাঁচ'), '১২০৫');
  assert.equal(parseSpokenBengaliNumberPhrase('শূন্য এক শূন্য নয় আট তিন'), '০১০৯৮৩');
  assert.equal(parseSpokenBengaliNumberPhrase('এক দুই তিন'), '১২৩');
  // Never mangle regular Bengali names!
  assert.equal(parseSpokenBengaliNumberPhrase('একবাল হোসেন'), null);
  assert.equal(parseSpokenBengaliNumberPhrase('আব্দুস সাত্তার'), null);
});

test('parseSpokenBengaliRange parses Bengali spoken serial ranges', () => {
  assert.equal(parseSpokenBengaliRange('এক থেকে পঞ্চাশ'), '১-৫০');
  assert.equal(parseSpokenBengaliRange('১০ হতে ৩০'), '১০-৩০');
  assert.equal(parseSpokenBengaliRange('বেলাল থেকে করিম'), null);
});

test('parseSpokenBengaliDate parses Bengali spoken dates', () => {
  assert.equal(parseSpokenBengaliDate('৮ জুন ২০০৮'), '০৮/০৬/২০০৮');
  assert.equal(parseSpokenBengaliDate('আট জুন ২০০৮'), '০৮/০৬/২০০৮');
  assert.equal(parseSpokenBengaliDate('০৮ ০৬ ২০০৮'), '০৮/০৬/২০০৮');
});

test('parseBengaliVoiceQuery detects explicit field commands, spoken numbers, villages, and gender', () => {
  const villages = ['পাঠামারা', 'ছোট বাদুরা', 'হোগলাবুনিয়া', 'গুয়াবাড়িয়া'];

  const father = parseBengaliVoiceQuery('পিতার নাম মোঃ রফিকুল ইসলাম খুঁজুন', {
    villageNames: villages,
  });
  assert.equal(father.field, 'father');
  assert.equal(father.fieldDetected, true);
  assert.equal(father.query, 'মোঃ রফিকুল ইসলাম');

  const mother = parseBengaliVoiceQuery('মায়ের নাম আকলিমা বেগম', { villageNames: villages });
  assert.equal(mother.field, 'mother');
  assert.equal(mother.query, 'আকলিমা বেগম');

  const serialWord = parseBengaliVoiceQuery('ক্রমিক নম্বর একশো পাঁচ', { villageNames: villages });
  assert.equal(serialWord.field, 'serial');
  assert.equal(serialWord.query, '১০৫');

  const autoSerial = parseBengaliVoiceQuery('পঁয়তাল্লিশ', { villageNames: villages });
  assert.equal(autoSerial.field, 'serial');
  assert.equal(autoSerial.query, '৪৫');

  const autoVoterId = parseBengaliVoiceQuery('০১০৯৮৩০০০০১৪', { villageNames: villages });
  assert.equal(autoVoterId.field, 'voterId');
  assert.equal(autoVoterId.query, '০১০৯৮৩০০০০১৪');

  const villageVoice = parseBengaliVoiceQuery('পাঠামারা গ্রামের মোঃ বেলাল হুসাইন', {
    villageNames: villages,
  });
  assert.equal(villageVoice.villageName, 'পাঠামারা');
  assert.equal(villageVoice.field, 'name');
  assert.equal(villageVoice.query, 'মোঃ বেলাল হুসাইন');

  const villageTwoWord = parseBengaliVoiceQuery('ছোট বাদুরা গ্রামের ক্রমিক পনেরো', {
    villageNames: villages,
  });
  assert.equal(villageTwoWord.villageName, 'ছোট বাদুরা');
  assert.equal(villageTwoWord.field, 'serial');
  assert.equal(villageTwoWord.query, '১৫');

  const femaleVoice = parseBengaliVoiceQuery('মহিলা ভোটার ফাতেমা বেগম', {
    villageNames: villages,
  });
  assert.equal(femaleVoice.gender, 'মহিলা');
  assert.equal(femaleVoice.query, 'ফাতেমা বেগম');
});

test('rankVoiceAlternatives automatically selects the speech alternative that matches real voters', () => {
  const sampleVoters: Voter[] = [
    prepareVoter({
      serialNo: '০০১',
      name: 'মোঃ বেলাল হুসাইন',
      fatherName: 'মোঃ রফিকুল ইসলাম',
      motherName: 'মোছাঃ আকলিমা বেগম',
      voterId: '০১০৯৮৩০০০০১৪',
      dob: '০৮/০৬/২০০৮',
      gender: 'পুরুষ',
      villageName: 'পাঠামারা',
    }),
    prepareVoter({
      serialNo: '০০২',
      name: 'মোঃ কাওসার আহমেদ',
      fatherName: 'আব্দুল জলিল',
      motherName: 'রহিমা বেগম',
      voterId: '০১০৯৮৩০০০০১৫',
      dob: '০১/০১/১৯৯৫',
      gender: 'পুরুষ',
      villageName: 'পাঠামারা',
    }),
  ];

  // Recognizer's 1st guess "বেলার" matches 0 voters, while 2nd guess "বেলাল" matches মোঃ বেলাল হুসাইন!
  const ranked = rankVoiceAlternatives(['বেলার', 'বেলাল', 'বেলা'], {
    voters: sampleVoters,
    defaultField: 'name',
    villageNames: ['পাঠামারা'],
  });

  assert.equal(ranked.best.query, 'বেলাল');
  assert.equal(ranked.best.matchCount, 1);
  assert.ok(ranked.candidates.length >= 2);
});
