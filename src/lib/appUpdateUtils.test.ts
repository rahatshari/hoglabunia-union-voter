import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_UPDATE_PREFS,
  MANDATORY_UPDATE_GRACE_MS,
  clearUpdateGraceRecord,
  compareVersionStrings,
  formatBytesBengali,
  formatRemainingGraceBengali,
  getUpdateGraceStatus,
  isRemoteVersionNewer,
  loadPendingUpdateCache,
  loadUpdateFirstSeen,
  loadUpdatePrefs,
  normalizeGitHubRelease,
  normalizeVersionJson,
  parseVersionCodeFromTag,
  savePendingUpdateCache,
  saveUpdatePrefs,
  shouldShowAutoUpdatePopup,
} from './appUpdateUtils';

test('parseVersionCodeFromTag parses patch and minor tags accurately', () => {
  assert.equal(parseVersionCodeFromTag('v1.0.0'), 100);
  assert.equal(parseVersionCodeFromTag('v1.0.15'), 115);
  assert.equal(parseVersionCodeFromTag('v1.2.3'), 10203);
});

test('isRemoteVersionNewer detects newer versions and avoids downgrades', () => {
  assert.equal(isRemoteVersionNewer(105, '1.0.5', 100, '1.0.0'), true);
  assert.equal(isRemoteVersionNewer(20000, '2.0.0', 115, '1.0.15'), true);
  assert.equal(isRemoteVersionNewer(100, '1.0.0', 105, '1.0.5'), false);
  assert.equal(isRemoteVersionNewer(105, '1.0.5', 105, '1.0.5'), false);
  assert.equal(compareVersionStrings('1.1.0', '1.0.99'), 1);
});

test('shouldShowAutoUpdatePopup respects user auto-update toggles, skip list, and global admin lock', () => {
  const remote = {
    versionCode: 108,
    versionName: '1.0.8',
    apkUrl: 'https://example.com/app.apk',
    releaseNotes: 'Bug fixes',
  };

  assert.equal(
    shouldShowAutoUpdatePopup({
      remote,
      prefs: { ...DEFAULT_UPDATE_PREFS, autoCheckEnabled: true, autoNotifyEnabled: true },
      globalAutoUpdateEnabled: true,
    }),
    true
  );

  // User turned off auto-check
  assert.equal(
    shouldShowAutoUpdatePopup({
      remote,
      prefs: { ...DEFAULT_UPDATE_PREFS, autoCheckEnabled: false, autoNotifyEnabled: true },
      globalAutoUpdateEnabled: true,
    }),
    false
  );

  // User turned off auto-notification popup
  assert.equal(
    shouldShowAutoUpdatePopup({
      remote,
      prefs: { ...DEFAULT_UPDATE_PREFS, autoCheckEnabled: true, autoNotifyEnabled: false },
      globalAutoUpdateEnabled: true,
    }),
    false
  );

  // Admin disabled global auto-update
  assert.equal(
    shouldShowAutoUpdatePopup({
      remote,
      prefs: { ...DEFAULT_UPDATE_PREFS, autoCheckEnabled: true, autoNotifyEnabled: true },
      globalAutoUpdateEnabled: false,
    }),
    false
  );

  // Skipped specific version
  assert.equal(
    shouldShowAutoUpdatePopup({
      remote,
      prefs: { ...DEFAULT_UPDATE_PREFS, skippedVersion: '1.0.8' },
      globalAutoUpdateEnabled: true,
    }),
    false
  );

  // Dismissed in current session
  assert.equal(
    shouldShowAutoUpdatePopup({
      remote,
      prefs: DEFAULT_UPDATE_PREFS,
      globalAutoUpdateEnabled: true,
      sessionDismissedVersion: '1.0.8',
    }),
    false
  );
});

test('saveUpdatePrefs and loadUpdatePrefs persist preferences safely', () => {
  saveUpdatePrefs({ autoCheckEnabled: false, autoNotifyEnabled: false, skippedVersion: '1.0.9' }, true);
  const loaded = loadUpdatePrefs();
  assert.equal(loaded.autoCheckEnabled, false);
  assert.equal(loaded.autoNotifyEnabled, false);
  assert.equal(loaded.skippedVersion, '1.0.9');

  // Restore defaults
  saveUpdatePrefs(DEFAULT_UPDATE_PREFS, true);
  assert.equal(loadUpdatePrefs().autoCheckEnabled, true);
});

test('normalizeGitHubRelease and normalizeVersionJson handle release payloads cleanly', () => {
  const gh = normalizeGitHubRelease({
    tag_name: 'v1.0.12',
    body: 'New features added',
    assets: [{ name: 'Union-Voter-App.apk', browser_download_url: 'https://gh.test/app.apk' }],
  });
  assert.ok(gh);
  assert.equal(gh.versionCode, 112);
  assert.equal(gh.versionName, '1.0.12');
  assert.equal(gh.apkUrl, 'https://gh.test/app.apk');

  const jsonVer = normalizeVersionJson({
    versionCode: 114,
    versionName: '1.0.14',
    releaseNotes: 'Hotfix',
  });
  assert.ok(jsonVer);
  assert.equal(jsonVer.versionCode, 114);
  assert.equal(jsonVer.versionName, '1.0.14');
});

test('getUpdateGraceStatus never enforces mandatory update lock even after 3+ hours', () => {
  clearUpdateGraceRecord();
  const remote = {
    versionCode: 120,
    versionName: '1.0.20',
    apkUrl: 'https://gh.test/v1.0.20.apk',
    releaseNotes: 'Optional update',
  };

  const t0 = 1_700_000_000_000;
  const firstCheck = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    now: t0,
  });
  assert.equal(firstCheck.hasUpdate, true);
  assert.equal(firstCheck.isMandatory, false);
  assert.equal(firstCheck.remainingMs, MANDATORY_UPDATE_GRACE_MS);

  // Check at +2h 30m: optional
  const after2h30 = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    now: t0 + (2 * 60 + 30) * 60 * 1000,
  });
  assert.equal(after2h30.isMandatory, false);

  // Check at +3h 1m and +30 days: still optional (never blocks app usage)
  const after3h1m = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    now: t0 + MANDATORY_UPDATE_GRACE_MS + 60 * 1000,
  });
  assert.equal(after3h1m.hasUpdate, true);
  assert.equal(after3h1m.isMandatory, false);

  const after30Days = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    now: t0 + 30 * 24 * 60 * 60 * 1000,
  });
  assert.equal(after30Days.hasUpdate, true);
  assert.equal(after30Days.isMandatory, false);

  // Verify pending update cache is persisted and clears cleanly
  assert.equal(loadPendingUpdateCache()?.versionName, '1.0.20');
  assert.equal(loadUpdateFirstSeen()?.firstDetectedAt, t0);
  clearUpdateGraceRecord();
  savePendingUpdateCache(null);
  assert.equal(loadPendingUpdateCache(), null);
  assert.equal(loadUpdateFirstSeen(), null);
});

test('formatRemainingGraceBengali and formatBytesBengali render clear Bengali labels', () => {
  assert.equal(formatRemainingGraceBengali(0), 'সময় শেষ (বাধ্যতামূলক)');
  assert.equal(formatRemainingGraceBengali(2 * 60 * 60 * 1000 + 45 * 60 * 1000), '২ ঘণ্টা ৪৫ মিনিট বাকি');
  assert.equal(formatBytesBengali(0), '০ KB');
  assert.equal(formatBytesBengali(5 * 1024 * 1024), '৫.০ MB');
});

test('getUpdateGraceStatus enforces mandatory lock only when mandatoryUpdateEnabled is true and selected hours expire', () => {
  clearUpdateGraceRecord();
  const remote = {
    versionCode: 121,
    versionName: '1.0.21',
    apkUrl: 'https://gh.test/v1.0.21.apk',
    releaseNotes: 'Security update',
  };

  const t0 = 1_750_000_000_000;
  // Admin sets 6-hour mandatory update window
  const beforeExpiry = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    mandatoryUpdateEnabled: true,
    mandatoryUpdateHours: 6,
    now: t0 + 5 * 60 * 60 * 1000,
  });
  // First call records t0+5h as firstDetectedAt
  assert.equal(beforeExpiry.isMandatory, false);
  assert.equal(beforeExpiry.remainingMs, 6 * 60 * 60 * 1000);

  // 4 hours after detection: 2 hours left -> not locked yet
  const twoHoursLeft = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    mandatoryUpdateEnabled: true,
    mandatoryUpdateHours: 6,
    now: t0 + 9 * 60 * 60 * 1000,
  });
  assert.equal(twoHoursLeft.isMandatory, false);
  assert.equal(twoHoursLeft.remainingMs, 2 * 60 * 60 * 1000);

  // 6 hours after detection: expired -> locked!
  const expired = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    mandatoryUpdateEnabled: true,
    mandatoryUpdateHours: 6,
    now: t0 + 11 * 60 * 60 * 1000,
  });
  assert.equal(expired.isMandatory, true);
  assert.equal(expired.remainingMs, 0);

  // Admin turns mandatoryUpdateEnabled OFF -> immediately unlocked!
  const disabledByAdmin = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    mandatoryUpdateEnabled: false,
    mandatoryUpdateHours: 6,
    now: t0 + 11 * 60 * 60 * 1000,
  });
  assert.equal(disabledByAdmin.isMandatory, false);

  // Admin sets 0 hours (সাথে সাথে লক) -> locks immediately
  const immediateLock = getUpdateGraceStatus({
    remote,
    installedCode: 100,
    installedName: '1.0.0',
    mandatoryUpdateEnabled: true,
    mandatoryUpdateHours: 0,
    now: t0 + 5 * 60 * 60 * 1000,
  });
  assert.equal(immediateLock.isMandatory, true);
  clearUpdateGraceRecord();
});


test('normalizeApkDownloadUrl converts Google Drive and Dropbox share links into direct binary download URLs', async () => {
  const { normalizeApkDownloadUrl } = await import('./appUpdateUtils');
  assert.equal(
    normalizeApkDownloadUrl('https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view?usp=sharing'),
    'https://drive.usercontent.google.com/download?id=1AbCdEfGhIjKlMnOpQrStUv&export=download&confirm=t'
  );
  assert.equal(
    normalizeApkDownloadUrl('https://drive.google.com/open?id=9XyZ12345'),
    'https://drive.usercontent.google.com/download?id=9XyZ12345&export=download&confirm=t'
  );
  assert.equal(
    normalizeApkDownloadUrl('https://www.dropbox.com/scl/fi/abc/Hoglabunia-Voter-App.apk?rlkey=xyz&dl=0'),
    'https://www.dropbox.com/scl/fi/abc/Hoglabunia-Voter-App.apk?rlkey=xyz&dl=1'
  );
});

test('pickNewestRemoteRelease chooses the strictly newest version across GitHub and RTDB sources', async () => {
  const { pickNewestRemoteRelease } = await import('./appUpdateUtils');
  const staleRtdb = {
    versionCode: 104,
    versionName: '1.0.4',
    apkUrl: 'https://example.com/old.apk',
    releaseNotes: 'Old RTDB',
  };
  const freshGithub = {
    versionCode: 106,
    versionName: '1.0.6',
    apkUrl: 'https://github.com/rahatshari/hoglabunia-union-voter/releases/download/v1.0.6/Hoglabunia-Voter-App-v1.0.6.apk',
    releaseNotes: 'New public GitHub release',
  };
  const winner = pickNewestRemoteRelease([staleRtdb, freshGithub, null]);
  assert.ok(winner);
  assert.equal(winner.versionName, '1.0.6');
  assert.equal(winner.versionCode, 106);
});

test('normalizeVersionJson rejects version manifests from a different repository to prevent cross-app updates', async () => {
  const { normalizeVersionJson, buildLiveVersionUrl } = await import('./appUpdateUtils');

  assert.equal(
    buildLiveVersionUrl('rahatshari/Voter-for-hoglabunia'),
    'https://rahatshari.github.io/Voter-for-hoglabunia/version.json'
  );

  // Manifest from hoglabunia-union-voter MUST be rejected when installed app repo is Voter-for-hoglabunia
  const rejected = normalizeVersionJson(
    {
      versionCode: 110,
      versionName: '1.0.10',
      repo: 'rahatshari/hoglabunia-union-voter',
    },
    'rahatshari/Voter-for-hoglabunia'
  );
  assert.equal(rejected, null);

  // Matching repo succeeds
  const accepted = normalizeVersionJson(
    {
      versionCode: 110,
      versionName: '1.0.10',
      repo: 'rahatshari/hoglabunia-union-voter',
    },
    'rahatshari/hoglabunia-union-voter'
  );
  assert.ok(accepted);
  assert.equal(accepted.versionName, '1.0.10');
});

