import {
  ref,
  get,
  set,
  update,
  remove,
  onValue,
  query,
  orderByChild,
  equalTo,
  Unsubscribe,
} from 'firebase/database';
import { database, auth } from './firebase';
import {
  AdminPanelData,
  AppGlobalConfig,
  AppUserRecord,
  SessionHistoryItem,
  UserAccessOverride,
  VoterAnnotation,
} from '../types';
import {
  calculateAdminSummary,
  isEmailAdmin,
  mergeHistoryRecords,
  normalizeHistoryRecord,
} from './adminUtils';
import {
  DEFAULT_APP_CONFIG,
  loadStoredAdminEmails,
  loadStoredAppConfig,
  loadStoredSessions,
  loadStoredUsers,
  replaceStoredHistoryExact,
  saveStoredAdminEmails,
  saveStoredAppConfig,
  saveStoredSessions,
  saveStoredUsers,
} from './clientAdminStore';
import { isDeviceOffline, withTimeout } from './offlineVoterCache';

export const DEFAULT_ADMIN_EMAILS = [
  'rahatsharif10448@gmail.com',
  'rahatsharif504@gmail.com',
];

const RTDB_IS_ADMIN_EXPR =
  "auth != null && auth.token.email != null && (auth.token.email.toLowerCase() === 'rahatsharif10448@gmail.com' || auth.token.email.toLowerCase() === 'rahatsharif504@gmail.com' || root.child('admin_emails').child(auth.token.email.toLowerCase().replace('.', ',')).val() === true)";

export const SECURE_RTDB_RULES_JSON = JSON.stringify(
  {
    rules: {
      admin_emails: {
        '.read': 'auth != null && auth.token.email != null',
        '.write': RTDB_IS_ADMIN_EXPR,
      },
      app_config: {
        '.read': 'auth != null && auth.token.email != null',
        '.write': RTDB_IS_ADMIN_EXPR,
      },
      app_release: {
        '.read': 'auth != null && auth.token.email != null',
        '.write': RTDB_IS_ADMIN_EXPR,
      },
      shared_annotations: {
        '.read': 'auth != null && auth.token.email != null',
        '.write': 'auth != null && auth.token.email != null',
      },
      cloud_villages: {
        '.read': 'auth != null && auth.token.email != null',
        '.write': RTDB_IS_ADMIN_EXPR,
      },
      cloud_pdfs: {
        '.read': 'auth != null && auth.token.email != null',
        '.write': RTDB_IS_ADMIN_EXPR,
      },
      users: {
        '.read': RTDB_IS_ADMIN_EXPR,
        $emailKey: {
          '.read': `auth != null && auth.token.email != null && (auth.token.email.toLowerCase().replace('.', ',') === $emailKey || (${RTDB_IS_ADMIN_EXPR}))`,
          '.write': `auth != null && auth.token.email != null && ((auth.token.email.toLowerCase().replace('.', ',') === $emailKey && newData.exists() && (data.child('status').val() !== 'blocked' || newData.child('status').val() === 'blocked') && (newData.child('role').val() !== 'admin' || data.child('role').val() === 'admin')) || (${RTDB_IS_ADMIN_EXPR}))`,
        },
      },
      sessions: {
        '.indexOn': ['email'],
        '.read': `auth != null && auth.token.email != null && ((query.orderByChild === 'email' && query.equalTo === auth.token.email.toLowerCase()) || (${RTDB_IS_ADMIN_EXPR}))`,
        $sessionId: {
          '.read': `auth != null && auth.token.email != null && (!data.exists() || (data.child('email').isString() && data.child('email').val().toLowerCase() === auth.token.email.toLowerCase()) || (${RTDB_IS_ADMIN_EXPR}))`,
          '.write': `auth != null && auth.token.email != null && (((!data.exists() && newData.child('email').isString() && newData.child('email').val().toLowerCase() === auth.token.email.toLowerCase()) || (data.exists() && data.child('email').isString() && data.child('email').val().toLowerCase() === auth.token.email.toLowerCase() && (!newData.exists() || (newData.child('email').isString() && newData.child('email').val().toLowerCase() === auth.token.email.toLowerCase())))) || (${RTDB_IS_ADMIN_EXPR}))`,
        },
      },
      history: {
        '.indexOn': ['email'],
        '.read': `auth != null && auth.token.email != null && ((query.orderByChild === 'email' && query.equalTo === auth.token.email.toLowerCase()) || (${RTDB_IS_ADMIN_EXPR}))`,
        '.write': RTDB_IS_ADMIN_EXPR,
        $histId: {
          '.read': `auth != null && auth.token.email != null && (!data.exists() || (data.child('email').isString() && data.child('email').val().toLowerCase() === auth.token.email.toLowerCase()) || (${RTDB_IS_ADMIN_EXPR}))`,
          '.write': `auth != null && auth.token.email != null && ((newData.exists() && newData.child('email').isString() && newData.child('email').val().toLowerCase() === auth.token.email.toLowerCase() && (!data.exists() || (data.child('email').isString() && data.child('email').val().toLowerCase() === auth.token.email.toLowerCase()))) || (${RTDB_IS_ADMIN_EXPR}))`,
        },
      },
    },
  },
  null,
  2
);

/**
 * RTDB path keys cannot contain '.', '#', '$', '[', or ']'
 */
export function encodeEmailKey(email: string): string {
  return email.trim().toLowerCase().replace(/\./g, ',');
}

export function decodeEmailKey(key: string): string {
  return key.replace(/,/g, '.');
}

export interface CloudSessionDoc {
  sessionId: string;
  email: string;
  deviceName?: string;
  registeredAt: number;
  lastActive: number;
  visitStartedAt?: number;
  visitHistId?: string;
  isForeground?: boolean;
  lastExitAt?: number;
  lastVisitDurationSeconds?: number;
}

export interface CloudHistoryDoc {
  id: string;
  email: string;
  sessionId: string;
  deviceName?: string;
  loginAt: number;
  logoutAt?: number | null;
  lastActive?: number;
  durationMinutes: number;
  durationSeconds?: number;
  endReason: 'active' | 'app_exit' | 'logout' | 'another_device' | 'kicked';
  timestamp: number;
}

/**
 * Parses a raw RTDB `history` snapshot object into normalized SessionHistoryItem[].
 * Zero truncation — keeps all past & future dates intact.
 */
export function parseCloudHistorySnapshot(rawHistory: unknown): SessionHistoryItem[] {
  if (!rawHistory || typeof rawHistory !== 'object') return [];
  const items: SessionHistoryItem[] = [];
  Object.entries(rawHistory as Record<string, any>).forEach(([key, val]) => {
    const normalized = normalizeHistoryRecord(key, val);
    if (normalized) {
      items.push(normalized);
    }
  });
  return mergeHistoryRecords(items);
}

/**
 * Fetch all authorized admin emails from Firebase Realtime Database.
 * Always merges with hardcoded default super-admin emails.
 */
export async function getCloudAdminEmails(): Promise<string[]> {
  if (isDeviceOffline()) {
    return loadStoredAdminEmails();
  }
  try {
    const adminRef = ref(database, 'admin_emails');
    const snapshot = await withTimeout(get(adminRef), 3500, null as any);
    const setAdmins = new Set<string>(DEFAULT_ADMIN_EMAILS.map((e) => e.toLowerCase()));

    if (snapshot && snapshot.exists()) {
      const val = snapshot.val();
      if (typeof val === 'object' && val !== null) {
        Object.keys(val).forEach((k) => {
          if (val[k] !== false) {
            setAdmins.add(decodeEmailKey(k));
          }
        });
      }
      const result = Array.from(setAdmins);
      saveStoredAdminEmails(result);
      return result;
    }
    return loadStoredAdminEmails();
  } catch (err) {
    console.warn('Could not fetch cloud admin emails, using local fallback:', err);
    return loadStoredAdminEmails();
  }
}

/**
 * Save updated admin emails list to Firebase Realtime Database
 */
export async function saveCloudAdminEmails(emails: string[]): Promise<void> {
  const cleanList = Array.from(
    new Set([...DEFAULT_ADMIN_EMAILS, ...emails].map((e) => e.trim().toLowerCase()).filter(Boolean))
  );
  saveStoredAdminEmails(cleanList);

  const payload: Record<string, boolean> = {};
  cleanList.forEach((email) => {
    payload[encodeEmailKey(email)] = true;
  });
  await set(ref(database, 'admin_emails'), payload);
}

/**
 * Fetch App Global Control configuration from Firebase RTDB
 */
export async function getCloudAppConfig(): Promise<AppGlobalConfig> {
  if (isDeviceOffline()) {
    return loadStoredAppConfig();
  }
  try {
    const snap = await withTimeout(get(ref(database, 'app_config')), 3500, null as any);
    if (snap && snap.exists() && typeof snap.val() === 'object') {
      const merged = { ...DEFAULT_APP_CONFIG, ...snap.val() };
      saveStoredAppConfig(merged);
      return merged;
    }
  } catch {
    // fallback to stored
  }
  return loadStoredAppConfig();
}

/**
 * Save App Global Control configuration to Firebase RTDB + local cache
 */
export async function saveCloudAppConfig(
  cfg: AppGlobalConfig,
  updatedBy?: string
): Promise<AppGlobalConfig> {
  const cleanCfg: AppGlobalConfig = {
    ...DEFAULT_APP_CONFIG,
    ...cfg,
    updatedAt: Date.now(),
    updatedBy: updatedBy || cfg.updatedBy || '',
  };
  saveStoredAppConfig(cleanCfg);
  await set(ref(database, 'app_config'), cleanCfg);
  return cleanCfg;
}

/**
 * Real-time listener for App Global Control configuration (Maintenance mode, broadcast banner, etc.)
 */
export function subscribeAppGlobalConfig(
  onUpdate: (cfg: AppGlobalConfig) => void
): Unsubscribe {
  let fallbackTimer: ReturnType<typeof setInterval> | null = null;
  const fetchServerCfg = async () => {
    try {
      const res = await fetch('/api/admin/config/app');
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const json = await res.json();
        if (json?.appConfig && typeof json.appConfig === 'object') {
          const merged = { ...DEFAULT_APP_CONFIG, ...json.appConfig };
          saveStoredAppConfig(merged);
          onUpdate(merged);
          return;
        }
      }
    } catch {}
    onUpdate(loadStoredAppConfig());
  };

  const configRef = ref(database, 'app_config');
  const unsub = onValue(
    configRef,
    (snap) => {
      if (fallbackTimer) {
        clearInterval(fallbackTimer);
        fallbackTimer = null;
      }
      if (snap.exists() && typeof snap.val() === 'object') {
        const merged = { ...DEFAULT_APP_CONFIG, ...snap.val() };
        saveStoredAppConfig(merged);
        onUpdate(merged);
      } else {
        onUpdate(loadStoredAppConfig());
      }
    },
    () => {
      fetchServerCfg();
      if (!fallbackTimer) {
        fallbackTimer = setInterval(fetchServerCfg, 5000);
      }
    }
  );

  return () => {
    try {
      unsub();
    } catch {}
    if (fallbackTimer) clearInterval(fallbackTimer);
  };
}

/**
 * Fetch & Save OTA App Release metadata (/app_release) in Firebase RTDB
 */
export async function getCloudAppRelease(): Promise<import('../types').RemoteReleaseInfo | null> {
  if (isDeviceOffline()) return null;
  try {
    const snap = await withTimeout(get(ref(database, 'app_release')), 3500, null as any);
    if (snap && snap.exists() && typeof snap.val() === 'object') {
      const val = snap.val();
      if (val.versionName || val.versionCode) {
        return {
          versionCode: Number(val.versionCode || 100),
          versionName: String(val.versionName || '1.0.0').replace(/^v/i, ''),
          apkUrl: String(val.apkUrl || ''),
          releaseNotes: String(val.releaseNotes || ''),
          publishedAt: val.publishedAt ? String(val.publishedAt) : undefined,
        };
      }
    }
  } catch {}
  return null;
}

export async function saveCloudAppRelease(
  release: import('../types').RemoteReleaseInfo
): Promise<void> {
  await set(ref(database, 'app_release'), {
    versionCode: Number(release.versionCode || 100),
    versionName: String(release.versionName || '').replace(/^v/i, '').trim(),
    apkUrl: String(release.apkUrl || '').trim(),
    releaseNotes: String(release.releaseNotes || '').trim(),
    publishedAt: release.publishedAt || new Date().toISOString(),
  });
}

export function subscribeCloudAppRelease(
  onUpdate: (release: import('../types').RemoteReleaseInfo | null) => void
): Unsubscribe {
  return onValue(
    ref(database, 'app_release'),
    (snap) => {
      if (snap.exists() && typeof snap.val() === 'object') {
        const val = snap.val();
        if (val.versionName || val.versionCode) {
          onUpdate({
            versionCode: Number(val.versionCode || 100),
            versionName: String(val.versionName || '').replace(/^v/i, ''),
            apkUrl: String(val.apkUrl || ''),
            releaseNotes: String(val.releaseNotes || ''),
            publishedAt: val.publishedAt ? String(val.publishedAt) : undefined,
          });
          return;
        }
      }
      onUpdate(null);
    },
    () => {
      // Ignore permission errors prior to login
    }
  );
}

/**
 * Check if a user is blocked or maintenance mode applies before allowing entry
 */
export async function checkCloudAccessForUser(email: string): Promise<{
  isBlocked: boolean;
  maintenanceBlocked: boolean;
  maintenanceMessage?: string;
}> {
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  try {
    const [userRes, adminRes, cfgRes] = await Promise.allSettled([
      withTimeout(get(ref(database, `users/${emailKey}`)), 2000, null as any),
      getCloudAdminEmails(),
      getCloudAppConfig(),
    ]);

    let isBlocked = false;
    if (userRes.status === 'fulfilled' && userRes.value && typeof userRes.value.exists === 'function' && userRes.value.exists()) {
      isBlocked = userRes.value.val()?.status === 'blocked';
    }

    const admins = adminRes.status === 'fulfilled' ? adminRes.value : loadStoredAdminEmails();
    const isAdmin = isEmailAdmin(cleanEmail, admins);
    const cfg = cfgRes.status === 'fulfilled' ? cfgRes.value : loadStoredAppConfig();

    const maintenanceBlocked = Boolean(cfg.maintenanceMode && !isAdmin);
    return {
      isBlocked,
      maintenanceBlocked,
      maintenanceMessage: cfg.maintenanceMessage,
    };
  } catch {
    return { isBlocked: false, maintenanceBlocked: false };
  }
}

/**
 * Register a user's session in Firebase Realtime Database.
 * - Enforces block & maintenance mode.
 * - Closes any stale/previous active sessions and orphaned 'active' history rows for that email.
 * - Writes permanent history entry in `history/{histId}`.
 * - Updates user profile while preserving custom fields (`name`, `phone`, `notes`, `totalMinutesSpent`, `loginCount`).
 */
export async function cloudRegisterSession(
  email: string,
  sessionId: string,
  deviceName: string
): Promise<{ success: boolean; isBlocked: boolean; maintenanceBlocked?: boolean; maintenanceMessage?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  const now = Date.now();

  const buildLocalFallback = () => {
    const localUsers = loadStoredUsers();
    const localUser = localUsers[cleanEmail];
    if (localUser && localUser.status === 'blocked') {
      return { success: false, isBlocked: true };
    }
    const localSessions = loadStoredSessions();
    localSessions[sessionId] = {
      sessionId,
      email: cleanEmail,
      deviceName,
      registeredAt: now,
      lastActive: now,
    };
    saveStoredSessions(localSessions);
    return { success: true, isBlocked: false };
  };

  if (isDeviceOffline()) {
    return buildLocalFallback();
  }

  try {
    const initialReads = await withTimeout(
      Promise.all([
        get(ref(database, `users/${emailKey}`)),
        getCloudAdminEmails(),
        getCloudAppConfig(),
      ]),
      4000,
      null as any
    );

    if (!initialReads) {
      return buildLocalFallback();
    }

    const [userSnap, admins, cfg] = initialReads;

    const existingUserData: any = userSnap.exists() ? userSnap.val() : null;
    if (existingUserData && existingUserData.status === 'blocked') {
      return { success: false, isBlocked: true };
    }

    const isAdmin = isEmailAdmin(cleanEmail, admins);
    if (cfg.maintenanceMode && !isAdmin) {
      return {
        success: false,
        isBlocked: false,
        maintenanceBlocked: true,
        maintenanceMessage: cfg.maintenanceMessage,
      };
    }

    let sessionsSnap: any = null;
    try {
      sessionsSnap = await get(
        query(ref(database, 'sessions'), orderByChild('email'), equalTo(cleanEmail))
      );
    } catch {
      sessionsSnap = await get(ref(database, 'sessions')).catch(() => null);
    }
    let existingSameSession: CloudSessionDoc | null = null;

    if (sessionsSnap && sessionsSnap.exists()) {
      const allSessions = sessionsSnap.val() as Record<string, CloudSessionDoc>;
      for (const [oldSid, s] of Object.entries(allSessions)) {
        if (!s || !s.email) continue;
        if (s.email.toLowerCase() === cleanEmail) {
          if (oldSid === sessionId) {
            existingSameSession = s;
          } else if (cfg.enforceSingleDevice !== false) {
            const startTs = s.visitStartedAt || s.registeredAt || now;
            const endTs = s.lastExitAt || s.lastActive || now;
            const durationSeconds = Math.max(1, Math.round((endTs - startTs) / 1000));
            const duration = Math.max(1, Math.round(durationSeconds / 60));
            const histId = s.visitHistId || `hist_${startTs}_${oldSid.slice(-6)}`;
            await update(ref(database, `history/${histId}`), {
              id: histId,
              email: cleanEmail,
              sessionId: oldSid,
              deviceName: s.deviceName || 'Mobile',
              loginAt: startTs,
              logoutAt: now,
              lastActive: now,
              durationSeconds,
              durationMinutes: duration,
              endReason: 'another_device',
            }).catch(() => null);

            await remove(ref(database, `sessions/${oldSid}`)).catch(() => null);
          }
        }
      }
    }

    if (cfg.enforceSingleDevice !== false) {
      try {
        let histSnap: any = null;
        try {
          histSnap = await get(
            query(ref(database, 'history'), orderByChild('email'), equalTo(cleanEmail))
          );
        } catch {
          histSnap = await get(ref(database, 'history')).catch(() => null);
        }
        if (histSnap && histSnap.exists()) {
          const allHist = histSnap.val() as Record<string, any>;
          for (const [hKey, hVal] of Object.entries(allHist)) {
            if (
              hVal &&
              typeof hVal.email === 'string' &&
              hVal.email.toLowerCase() === cleanEmail &&
              hVal.endReason === 'active' &&
              hVal.sessionId !== sessionId
            ) {
              const closedAt = hVal.lastActive || hVal.loginAt || now;
              const durSec = Math.max(1, Math.round((closedAt - (hVal.loginAt || closedAt)) / 1000));
              const dur = Math.max(1, Math.round(durSec / 60));
              await update(ref(database, `history/${hKey}`), {
                logoutAt: closedAt,
                durationSeconds: durSec,
                durationMinutes: dur,
                endReason: 'another_device',
              }).catch(() => null);
            }
          }
        }
      } catch {}
    }

    // Determine whether this is a continuation of a still-live foreground visit (<25s) or a fresh app entry
    const isStillLiveForegroundVisit =
      existingSameSession &&
      existingSameSession.isForeground !== false &&
      Boolean(existingSameSession.visitHistId) &&
      now - (existingSameSession.lastActive || 0) < 25000;

    let visitStartedAt = now;
    let visitHistId = `visit_${now}_${sessionId.slice(-6)}`;

    if (isStillLiveForegroundVisit && existingSameSession) {
      visitStartedAt = existingSameSession.visitStartedAt || existingSameSession.registeredAt || now;
      visitHistId = existingSameSession.visitHistId!;
    } else if (existingSameSession) {
      // Close the previous unclosed visit for this same device session at its exact lastActive timestamp!
      const prevStart = existingSameSession.visitStartedAt || existingSameSession.registeredAt || now;
      const prevExit = existingSameSession.lastExitAt || existingSameSession.lastActive || prevStart;
      const prevSec = Math.max(1, Math.round((prevExit - prevStart) / 1000));
      const prevMin = Math.max(1, Math.round(prevSec / 60));
      const prevHistId =
        existingSameSession.visitHistId || `hist_${existingSameSession.registeredAt}_${sessionId.slice(-6)}`;
      await update(ref(database, `history/${prevHistId}`), {
        id: prevHistId,
        email: cleanEmail,
        sessionId,
        deviceName: existingSameSession.deviceName || deviceName,
        loginAt: prevStart,
        logoutAt: prevExit,
        lastActive: prevExit,
        durationSeconds: prevSec,
        durationMinutes: prevMin,
        endReason: 'app_exit',
      }).catch(() => null);
    }

    const regAt = existingSameSession?.registeredAt || now;
    const currentSessionData: CloudSessionDoc = {
      sessionId,
      email: cleanEmail,
      deviceName,
      registeredAt: regAt,
      visitStartedAt,
      visitHistId,
      isForeground: true,
      lastActive: now,
      ...(existingSameSession?.lastExitAt ? { lastExitAt: existingSameSession.lastExitAt } : {}),
      ...(existingSameSession?.lastVisitDurationSeconds
        ? { lastVisitDurationSeconds: existingSameSession.lastVisitDurationSeconds }
        : {}),
    };
    await set(ref(database, `sessions/${sessionId}`), currentSessionData);

    if (!isStillLiveForegroundVisit) {
      const historyRecord: CloudHistoryDoc = {
        id: visitHistId,
        email: cleanEmail,
        sessionId,
        deviceName,
        loginAt: visitStartedAt,
        logoutAt: null,
        lastActive: now,
        durationMinutes: 1,
        durationSeconds: 1,
        endReason: 'active',
        timestamp: visitStartedAt,
      };
      await set(ref(database, `history/${visitHistId}`), historyRecord);
    } else {
      await update(ref(database, `history/${visitHistId}`), {
        lastActive: now,
        deviceName,
      }).catch(() => null);
    }

    const updatedUser: AppUserRecord = {
      email: cleanEmail,
      name: existingUserData?.name || cleanEmail.split('@')[0],
      phone: existingUserData?.phone || '',
      notes: existingUserData?.notes || '',
      role: isAdmin ? 'admin' : existingUserData?.role || 'user',
      status: 'active',
      createdAt: existingUserData?.createdAt || now,
      lastLoginAt: now,
      lastEntryAt: visitStartedAt,
      lastExitAt: existingUserData?.lastExitAt || null,
      lastVisitDurationSeconds: existingUserData?.lastVisitDurationSeconds || 0,
      lastVisitDurationMinutes: existingUserData?.lastVisitDurationMinutes || 0,
      totalMinutesSpent: existingUserData?.totalMinutesSpent || 0,
      lastPasswordChangedAt: existingUserData?.lastPasswordChangedAt || null,
      loginCount: (existingUserData?.loginCount || 0) + (isStillLiveForegroundVisit ? 0 : 1),
      deviceName,
      lastActive: now,
    };
    await set(ref(database, `users/${emailKey}`), updatedUser);

    return { success: true, isBlocked: false };
  } catch (err) {
    console.warn('Cloud session register error, falling back to local:', err);
    return buildLocalFallback();
  }
}

/**
 * Start or resume a foreground app visit when user returns to the app after minimizing/closing
 */
export async function cloudStartOrResumeVisit(
  sessionId: string,
  email: string,
  deviceName: string
): Promise<void> {
  if (isDeviceOffline()) return;
  try {
    const sessionRef = ref(database, `sessions/${sessionId}`);
    const snap = await get(sessionRef);
    const now = Date.now();
    if (!snap.exists()) {
      await cloudRegisterSession(email, sessionId, deviceName);
      return;
    }
    const sess = snap.val() as CloudSessionDoc;
    if (sess.isForeground !== false && sess.visitHistId && now - (sess.lastActive || 0) < 25000) {
      await update(sessionRef, { lastActive: now, isForeground: true }).catch(() => null);
      return;
    }
    await cloudRegisterSession(email, sessionId, deviceName || sess.deviceName || 'Mobile Web');
  } catch {
    // ignore network glitch
  }
}

/**
 * Record exact exit timestamp & visit duration when user minimizes / closes / leaves the app
 * while keeping `sessions/{sessionId}` registered for persistent login & single-device enforcement.
 */
export async function cloudExitAppVisit(sessionId: string, email: string): Promise<void> {
  if (isDeviceOffline()) return;
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  const now = Date.now();

  try {
    const sessionRef = ref(database, `sessions/${sessionId}`);
    const snap = await get(sessionRef);
    if (!snap.exists()) return;

    const sess = snap.val() as CloudSessionDoc;
    if (sess.isForeground === false && sess.lastExitAt && now - sess.lastExitAt < 3000) {
      return;
    }

    const visitStart = sess.visitStartedAt || sess.registeredAt || now;
    const durationSeconds = Math.max(1, Math.round((now - visitStart) / 1000));
    const durationMinutes = Math.max(1, Math.round(durationSeconds / 60));
    const deltaSeconds = Math.max(0, (now - (sess.lastActive || now)) / 1000);
    const histId = sess.visitHistId || `hist_${sess.registeredAt}_${sessionId.slice(-6)}`;

    await Promise.allSettled([
      update(sessionRef, {
        isForeground: false,
        lastActive: now,
        lastExitAt: now,
        lastVisitDurationSeconds: durationSeconds,
      }),
      update(ref(database, `history/${histId}`), {
        id: histId,
        email: cleanEmail,
        sessionId,
        deviceName: sess.deviceName || 'Mobile Web',
        loginAt: visitStart,
        logoutAt: now,
        lastActive: now,
        durationSeconds,
        durationMinutes,
        endReason: 'app_exit',
      }),
      (async () => {
        const userRef = ref(database, `users/${emailKey}`);
        const userSnap = await get(userRef);
        if (userSnap.exists()) {
          const u = userSnap.val();
          const currentTotal = Number(u.totalMinutesSpent || 0);
          const addedMin =
            sess.isForeground !== false && deltaSeconds > 0 && deltaSeconds < 300
              ? deltaSeconds / 60
              : 0;
          await update(userRef, {
            totalMinutesSpent: Math.round((currentTotal + addedMin) * 100) / 100,
            lastExitAt: now,
            lastActive: now,
            lastVisitDurationSeconds: durationSeconds,
            lastVisitDurationMinutes: durationMinutes,
          });
        }
      })(),
    ]);
  } catch {
    // ignore network drops during app close; stale timeout fallback will synthesize exact exit at lastActive!
  }
}

/**
 * Cloud Heartbeat: keeps foreground visit active and tracks exact seconds/minutes in Cloud
 */
export async function cloudHeartbeat(sessionId: string, email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  const now = Date.now();

  try {
    const sessionRef = ref(database, `sessions/${sessionId}`);
    const snap = await get(sessionRef);
    if (!snap.exists()) return;

    const sess = snap.val() as CloudSessionDoc;
    // If session was marked backgrounded earlier and user is now sending foreground heartbeats, start a fresh visit!
    if (sess.isForeground === false || now - (sess.lastActive || 0) >= 60000) {
      await cloudRegisterSession(cleanEmail, sessionId, sess.deviceName || 'Mobile Web');
      return;
    }

    const deltaSeconds = Math.max(0, (now - sess.lastActive) / 1000);
    const visitStart = sess.visitStartedAt || sess.registeredAt || now;
    const visitDurationSec = Math.max(1, Math.round((now - visitStart) / 1000));
    const visitDurationMin = Math.max(1, Math.round(visitDurationSec / 60));

    await update(sessionRef, { lastActive: now, isForeground: true });

    const historyId = sess.visitHistId || `hist_${sess.registeredAt}_${sessionId.slice(-6)}`;
    await update(ref(database, `history/${historyId}`), {
      durationSeconds: visitDurationSec,
      durationMinutes: visitDurationMin,
      lastActive: now,
    }).catch(() => null);

    if (deltaSeconds > 0 && deltaSeconds < 300) {
      const addedMinutes = deltaSeconds / 60;
      const userRef = ref(database, `users/${emailKey}`);
      const userSnap = await get(userRef);
      if (userSnap.exists()) {
        const u = userSnap.val();
        const currentTotal = u.totalMinutesSpent || 0;
        const newTotal = Math.round((currentTotal + addedMinutes) * 100) / 100;
        await update(userRef, {
          totalMinutesSpent: newTotal,
          lastActive: now,
        });
      }
    }
  } catch {
    // Silent catch on heartbeat network glitches
  }
}

/**
 * Terminate a session cleanly in Cloud (on manual logout)
 */
export async function cloudEndSession(
  sessionId: string,
  email: string,
  reason: 'logout' | 'kicked' | 'another_device' = 'logout'
): Promise<void> {
  const now = Date.now();
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  try {
    const sessionRef = ref(database, `sessions/${sessionId}`);
    const snap = await get(sessionRef);
    if (snap.exists()) {
      const sess = snap.val() as CloudSessionDoc;
      const visitStart = sess.visitStartedAt || sess.registeredAt || now;
      const durationSeconds = Math.max(1, Math.round((now - visitStart) / 1000));
      const duration = Math.max(1, Math.round(durationSeconds / 60));
      const histId = sess.visitHistId || `hist_${sess.registeredAt}_${sessionId.slice(-6)}`;

      await update(ref(database, `history/${histId}`), {
        id: histId,
        email: cleanEmail,
        sessionId,
        deviceName: sess.deviceName || 'Mobile Web',
        loginAt: visitStart,
        logoutAt: now,
        lastActive: now,
        durationSeconds,
        durationMinutes: duration,
        endReason: reason,
      }).catch(() => null);

      await update(ref(database, `users/${emailKey}`), {
        lastExitAt: now,
        lastActive: now,
        lastVisitDurationSeconds: durationSeconds,
        lastVisitDurationMinutes: duration,
      }).catch(() => null);

      await remove(sessionRef).catch(() => null);
    }
  } catch (err) {
    console.warn('Cloud end session error:', err);
  }
}

function isCloudSessionLive(s: CloudSessionDoc, now: number): boolean {
  return s.isForeground !== false && now - s.lastActive < 45000;
}

/**
 * Build unified AdminPanelData from raw Firebase RTDB snapshots
 */
export function buildAdminDataFromSnapshots(params: {
  currentUserEmail: string;
  adminEmailsRaw: Record<string, any> | null;
  usersRaw: Record<string, any> | null;
  sessionsRaw: Record<string, any> | null;
  historyRaw: Record<string, any> | null;
  appConfigRaw: AppGlobalConfig | null;
  cloudError?: string | null;
}): AdminPanelData {
  const now = Date.now();
  const cleanEmail = params.currentUserEmail.trim().toLowerCase();

  const setAdmins = new Set<string>(DEFAULT_ADMIN_EMAILS.map((e) => e.toLowerCase()));
  if (params.adminEmailsRaw && typeof params.adminEmailsRaw === 'object') {
    Object.entries(params.adminEmailsRaw).forEach(([k, v]) => {
      if (v !== false) setAdmins.add(decodeEmailKey(k).toLowerCase());
    });
  }
  const adminEmails = Array.from(setAdmins);
  const isAdmin = isEmailAdmin(cleanEmail, adminEmails);

  const cloudUsersMap: Record<string, AppUserRecord> = {};
  if (params.usersRaw && typeof params.usersRaw === 'object') {
    Object.entries(params.usersRaw).forEach(([key, val]: [string, any]) => {
      if (!val || typeof val !== 'object') return;
      const email = String(val.email || decodeEmailKey(key)).trim().toLowerCase();
      cloudUsersMap[email] = {
        ...val,
        email,
        role: isEmailAdmin(email, adminEmails) ? 'admin' : val.role || 'user',
        status: val.status === 'blocked' ? 'blocked' : 'active',
        totalMinutesSpent: Number(val.totalMinutesSpent || 0),
        createdAt: Number(val.createdAt || now),
      };
    });
  }

  DEFAULT_ADMIN_EMAILS.forEach((adm) => {
    const lower = adm.toLowerCase();
    if (!cloudUsersMap[lower]) {
      cloudUsersMap[lower] = {
        email: lower,
        name: lower.includes('10448') ? 'সুপার অ্যাডমিন' : 'সহকারী অ্যাডমিন',
        role: 'admin',
        status: 'active',
        createdAt: now - 3600000 * 48,
        lastLoginAt: null,
        totalMinutesSpent: 0,
        lastPasswordChangedAt: null,
      };
    }
  });

  const activeSessions: CloudSessionDoc[] = [];
  if (params.sessionsRaw && typeof params.sessionsRaw === 'object') {
    Object.entries(params.sessionsRaw).forEach(([sid, s]: [string, any]) => {
      if (s && s.email) {
        activeSessions.push({
          ...s,
          sessionId: s.sessionId || sid,
          email: String(s.email).trim().toLowerCase(),
          registeredAt: Number(s.registeredAt || now),
          visitStartedAt: s.visitStartedAt ? Number(s.visitStartedAt) : undefined,
          visitHistId: s.visitHistId ? String(s.visitHistId) : undefined,
          isForeground: s.isForeground !== false,
          lastExitAt: s.lastExitAt ? Number(s.lastExitAt) : undefined,
          lastVisitDurationSeconds: s.lastVisitDurationSeconds
            ? Number(s.lastVisitDurationSeconds)
            : undefined,
          lastActive: Number(s.lastActive || s.registeredAt || now),
        });
      }
    });
  }

  const liveSessionIds = new Set(
    activeSessions.filter((s) => isCloudSessionLive(s, now)).map((s) => s.sessionId)
  );
  const liveVisitHistIds = new Set(
    activeSessions
      .filter((s) => isCloudSessionLive(s, now) && s.visitHistId)
      .map((s) => s.visitHistId!)
  );

  // Parse all history rows & auto-close any stale 'active' visit whose heartbeat ended >=45s ago
  const parsedRawHistory = parseCloudHistorySnapshot(params.historyRaw);
  const historyList: SessionHistoryItem[] = parsedRawHistory.map((h) => {
    if (h.endReason === 'active' && !h.logoutAt) {
      const matchedSess = activeSessions.find((s) => s.sessionId === h.sessionId);
      const isLive =
        liveVisitHistIds.has(h.id) ||
        (liveSessionIds.has(h.sessionId) &&
          (!matchedSess?.visitHistId || matchedSess.visitHistId === h.id) &&
          now - (h.lastActive || matchedSess?.lastActive || h.loginAt) < 45000);

      if (isLive) {
        const liveSec = Math.max(1, Math.round((now - h.loginAt) / 1000));
        return {
          ...h,
          durationSeconds: liveSec,
          durationMinutes: Math.max(1, Math.round(liveSec / 60)),
        };
      }

      // User closed/minimized app without network exit write -> infer exact exit from lastActive!
      const candidateExit =
        h.lastActive ||
        (matchedSess && (!matchedSess.visitHistId || matchedSess.visitHistId === h.id)
          ? matchedSess.lastExitAt || matchedSess.lastActive
          : 0) ||
        h.loginAt + Math.max(1, (h.durationMinutes || 1)) * 60000;
      const safeExit = Math.min(now, Math.max(h.loginAt + 1000, candidateExit));
      const durSec = Math.max(1, Math.round((safeExit - h.loginAt) / 1000));
      return {
        ...h,
        logoutAt: safeExit,
        durationSeconds: durSec,
        durationMinutes: Math.max(1, Math.round(durSec / 60)),
        endReason: 'app_exit',
      };
    }
    return h;
  });

  historyList.forEach((h) => {
    const lower = h.email.toLowerCase();
    if (!cloudUsersMap[lower]) {
      cloudUsersMap[lower] = {
        email: lower,
        name: lower.split('@')[0],
        role: isEmailAdmin(lower, adminEmails) ? 'admin' : 'user',
        status: 'active',
        createdAt: h.loginAt,
        lastLoginAt: h.loginAt,
        lastEntryAt: h.loginAt,
        lastExitAt: h.logoutAt || null,
        totalMinutesSpent: h.durationMinutes || 0,
      };
    }
  });

  const onlineCount = activeSessions.filter((s) => isCloudSessionLive(s, now)).length;

  const enrichedUsers: AppUserRecord[] = Object.values(cloudUsersMap).map((u) => {
    const lowerEmail = u.email.toLowerCase();
    const userSessions = activeSessions.filter((s) => s.email.toLowerCase() === lowerEmail);
    const liveSess = [...userSessions]
      .filter((s) => isCloudSessionLive(s, now))
      .sort((a, b) => b.lastActive - a.lastActive)[0];
    const latestSess = [...userSessions].sort((a, b) => b.lastActive - a.lastActive)[0];

    const userHistory = historyList.filter((h) => h.email.toLowerCase() === lowerEmail);
    const latestHist = userHistory[0];
    const latestClosedHist = userHistory.find((h) => Boolean(h.logoutAt));

    const isOnline = Boolean(liveSess);
    const entryAt = isOnline
      ? liveSess.visitStartedAt || liveSess.registeredAt
      : latestHist?.loginAt || u.lastEntryAt || u.lastLoginAt || null;

    const exitAt = isOnline
      ? null
      : [
          u.lastExitAt || 0,
          latestClosedHist?.logoutAt || 0,
          latestSess ? latestSess.lastExitAt || latestSess.lastActive || 0 : 0,
        ].reduce((max, ts) => (ts > max ? ts : max), 0) || null;

    const currentOrLastVisitSec = isOnline
      ? Math.max(1, Math.round((now - (liveSess.visitStartedAt || liveSess.registeredAt)) / 1000))
      : latestClosedHist?.durationSeconds ||
        u.lastVisitDurationSeconds ||
        latestSess?.lastVisitDurationSeconds ||
        (latestClosedHist?.durationMinutes ? latestClosedHist.durationMinutes * 60 : 0) ||
        (u.lastVisitDurationMinutes ? u.lastVisitDurationMinutes * 60 : 0) ||
        0;

    const currentDurationMin =
      currentOrLastVisitSec > 0 ? Math.max(1, Math.round(currentOrLastVisitSec / 60)) : 0;

    return {
      ...u,
      isOnline,
      activeSessionId: (liveSess || latestSess)?.sessionId,
      activeSessionCount: userSessions.filter((s) => isCloudSessionLive(s, now)).length,
      lastEntryAt: entryAt,
      lastExitAt: exitAt,
      currentSessionDuration: currentDurationMin,
      currentSessionDurationSeconds: currentOrLastVisitSec,
      lastVisitDurationSeconds: !isOnline ? currentOrLastVisitSec : u.lastVisitDurationSeconds,
      lastVisitDurationMinutes: !isOnline ? currentDurationMin : u.lastVisitDurationMinutes,
      deviceName:
        (liveSess || latestSess)?.deviceName || u.deviceName || latestHist?.deviceName || undefined,
      lastActive:
        (liveSess || latestSess)?.lastActive || exitAt || u.lastActive || u.lastLoginAt || undefined,
    };
  });

  enrichedUsers.sort((a, b) => {
    if (a.isOnline && !b.isOnline) return -1;
    if (!a.isOnline && b.isOnline) return 1;
    if (a.status === 'blocked' && b.status !== 'blocked') return 1;
    if (a.status !== 'blocked' && b.status === 'blocked') return -1;
    const aRecent = a.lastExitAt || a.lastEntryAt || a.lastActive || 0;
    const bRecent = b.lastExitAt || b.lastEntryAt || b.lastActive || 0;
    if (bRecent !== aRecent) return bRecent - aRecent;
    return (b.totalMinutesSpent || 0) - (a.totalMinutesSpent || 0);
  });

  const summary = calculateAdminSummary(enrichedUsers, onlineCount);
  const appConfig: AppGlobalConfig = {
    ...DEFAULT_APP_CONFIG,
    ...(params.appConfigRaw || {}),
  };

  if (!params.cloudError) {
    saveStoredAdminEmails(adminEmails);
    saveStoredUsers(cloudUsersMap);
    replaceStoredHistoryExact(historyList);
    saveStoredAppConfig(appConfig);
  }

  return {
    success: true,
    isAdmin,
    adminEmails,
    users: enrichedUsers,
    activeUsers: activeSessions.map((s) => {
      const visitStart = s.visitStartedAt || s.registeredAt;
      const live = isCloudSessionLive(s, now);
      const endRef = live ? now : s.lastExitAt || s.lastActive;
      return {
        ...s,
        isOnline: live,
        durationMinutes: Math.max(1, Math.round((endRef - visitStart) / 60000)),
        lastSeenSecondsAgo: Math.max(0, Math.round((now - s.lastActive) / 1000)),
      };
    }),
    history: historyList,
    summary,
    appConfig,
    dataSource: 'firebase',
    cloudConnected: !params.cloudError,
    cloudError: params.cloudError || null,
    lastSyncedAt: now,
  };
}

/**
 * Fetch complete shared admin data from Firebase Realtime Database (one-shot tolerant fetch)
 */
export async function fetchCloudAdminData(currentUserEmail: string): Promise<AdminPanelData> {
  const results = await Promise.allSettled([
    get(ref(database, 'admin_emails')),
    get(ref(database, 'users')),
    get(ref(database, 'sessions')),
    get(ref(database, 'history')),
    get(ref(database, 'app_config')),
  ]);

  const errors: string[] = [];
  const getVal = (idx: number, label: string) => {
    const r = results[idx];
    if (r.status === 'fulfilled') {
      return r.value.exists() ? r.value.val() : null;
    }
    errors.push(`${label}: ${r.reason?.message || 'Permission denied'}`);
    return null;
  };

  const adminEmailsRaw = getVal(0, 'admin_emails');
  const usersRaw = getVal(1, 'users');
  const sessionsRaw = getVal(2, 'sessions');
  const historyRaw = getVal(3, 'history');
  const appConfigRaw = getVal(4, 'app_config');

  if (results[1].status === 'rejected' && results[3].status === 'rejected') {
    const reason =
      results[3].reason?.message ||
      results[1].reason?.message ||
      'Firebase RTDB Permission denied';
    throw new Error(
      !auth.currentUser
        ? `Firebase Auth সাইন-ইন নেই (${reason})`
        : reason
    );
  }

  return buildAdminDataFromSnapshots({
    currentUserEmail,
    adminEmailsRaw,
    usersRaw,
    sessionsRaw,
    historyRaw,
    appConfigRaw,
    cloudError: errors.length > 0 ? errors.join(' | ') : null,
  });
}

/**
 * Real-time RTDB multi-node subscription for the Admin Panel.
 * Streams EVERY change across `history`, `users`, `sessions`, `admin_emails`, `app_config` live!
 */
export function subscribeCloudAdminData(
  currentUserEmail: string,
  onUpdate: (data: AdminPanelData) => void,
  onFatalError?: (errMessage: string) => void
): Unsubscribe {
  const state = {
    adminEmailsRaw: null as Record<string, any> | null,
    usersRaw: null as Record<string, any> | null,
    sessionsRaw: null as Record<string, any> | null,
    historyRaw: null as Record<string, any> | null,
    appConfigRaw: null as AppGlobalConfig | null,
  };

  const nodeErrors: Record<string, string | null> = {};
  const loadedNodes = new Set<string>();

  const emit = () => {
    if (loadedNodes.size === 0) return;

    const coreDenied = Boolean(nodeErrors.users && nodeErrors.history);
    if (coreDenied) {
      const msg = !auth.currentUser
        ? `Firebase Auth সাইন-ইন সক্রিয় নয় (${nodeErrors.history})`
        : String(nodeErrors.history || nodeErrors.users);
      if (onFatalError) onFatalError(msg);
      return;
    }

    const errMessages = Object.entries(nodeErrors)
      .filter(([, v]) => Boolean(v))
      .map(([k, v]) => `${k}: ${v}`);

    const data = buildAdminDataFromSnapshots({
      currentUserEmail,
      adminEmailsRaw: state.adminEmailsRaw,
      usersRaw: state.usersRaw,
      sessionsRaw: state.sessionsRaw,
      historyRaw: state.historyRaw,
      appConfigRaw: state.appConfigRaw,
      cloudError: errMessages.length > 0 ? errMessages.join(' | ') : null,
    });
    onUpdate(data);
  };

  const unsubs: Unsubscribe[] = [];

  const watchNode = (
    key: keyof typeof state,
    path: string
  ) => {
    const unsub = onValue(
      ref(database, path),
      (snap) => {
        nodeErrors[path] = null;
        loadedNodes.add(path);
        state[key] = snap.exists() ? snap.val() : null;
        emit();
      },
      (err) => {
        nodeErrors[path] = err?.message || 'Permission denied';
        loadedNodes.add(path);
        emit();
      }
    );
    unsubs.push(unsub);
  };

  watchNode('historyRaw', 'history');
  watchNode('usersRaw', 'users');
  watchNode('sessionsRaw', 'sessions');
  watchNode('adminEmailsRaw', 'admin_emails');
  watchNode('appConfigRaw', 'app_config');

  return () => {
    unsubs.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
  };
}

/**
 * Add a new user in Cloud Database
 */
export async function cloudAddUser(data: {
  email: string;
  name?: string;
  phone?: string;
  notes?: string;
  role?: 'user' | 'admin';
}): Promise<AppUserRecord> {
  const cleanEmail = data.email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  const now = Date.now();

  const userRef = ref(database, `users/${emailKey}`);
  const snap = await get(userRef);
  const existing = snap.exists() ? snap.val() : null;

  const newUser: AppUserRecord = {
    email: cleanEmail,
    name: data.name?.trim() || existing?.name || cleanEmail.split('@')[0],
    phone: data.phone?.trim() ?? existing?.phone ?? '',
    notes: data.notes?.trim() ?? existing?.notes ?? '',
    role: data.role || existing?.role || 'user',
    status: existing?.status || 'active',
    createdAt: existing?.createdAt || now,
    lastLoginAt: existing?.lastLoginAt || null,
    totalMinutesSpent: existing?.totalMinutesSpent || 0,
    lastPasswordChangedAt: existing?.lastPasswordChangedAt || null,
  };

  await set(userRef, newUser);

  if (data.role === 'admin') {
    await set(ref(database, `admin_emails/${emailKey}`), true);
  }

  return newUser;
}

/**
 * Update existing user profile, role, status, or reset minutes in Cloud Database
 */
export async function cloudUpdateUser(
  email: string,
  updates: Partial<Pick<AppUserRecord, 'name' | 'phone' | 'notes' | 'role' | 'status' | 'totalMinutesSpent'>>
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);

  const patch: Record<string, any> = {};
  if (updates.name !== undefined) patch.name = updates.name.trim();
  if (updates.phone !== undefined) patch.phone = updates.phone.trim();
  if (updates.notes !== undefined) patch.notes = updates.notes.trim();
  if (updates.role !== undefined) patch.role = updates.role;
  if (updates.status !== undefined) patch.status = updates.status;
  if (updates.totalMinutesSpent !== undefined) {
    patch.totalMinutesSpent = Math.max(0, Number(updates.totalMinutesSpent) || 0);
  }

  await update(ref(database, `users/${emailKey}`), patch);

  if (updates.role === 'admin') {
    await set(ref(database, `admin_emails/${emailKey}`), true).catch(() => null);
  } else if (updates.role === 'user' && !DEFAULT_ADMIN_EMAILS.includes(cleanEmail)) {
    await remove(ref(database, `admin_emails/${emailKey}`)).catch(() => null);
  }

  if (updates.status === 'blocked') {
    await cloudKickSession(cleanEmail);
  }
}

/**
 * Delete a user record from Cloud RTDB & kick any active sessions
 */
export async function cloudDeleteUser(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  await cloudKickSession(cleanEmail).catch(() => null);
  await remove(ref(database, `users/${emailKey}`));
  if (!DEFAULT_ADMIN_EMAILS.includes(cleanEmail)) {
    await remove(ref(database, `admin_emails/${emailKey}`)).catch(() => null);
  }
}

/**
 * Delete specific history record(s) permanently from Firebase RTDB
 */
export async function cloudDeleteHistoryItems(ids: string[]): Promise<void> {
  if (!Array.isArray(ids) || ids.length === 0) return;
  const updates: Record<string, null> = {};
  ids.forEach((id) => {
    if (id) updates[`history/${id}`] = null;
  });
  await update(ref(database), updates);
}

/**
 * Clear ALL history records permanently from Firebase RTDB
 */
export async function cloudClearAllHistory(): Promise<void> {
  await remove(ref(database, 'history'));
}

/**
 * Toggle user block status in Cloud
 */
export async function cloudToggleBlock(
  email: string,
  newStatus: 'active' | 'blocked'
): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);

  await update(ref(database, `users/${emailKey}`), { status: newStatus });

  if (newStatus === 'blocked') {
    await cloudKickSession(cleanEmail);
  }
}

/**
 * Remotely kick a user's active sessions from Admin Panel
 */
export async function cloudKickSession(email: string): Promise<void> {
  const cleanEmail = email.trim().toLowerCase();
  const emailKey = encodeEmailKey(cleanEmail);
  const now = Date.now();

  const sessionsSnap = await get(ref(database, 'sessions'));
  if (sessionsSnap.exists()) {
    const allSessions = sessionsSnap.val() as Record<string, CloudSessionDoc>;
    for (const [sId, s] of Object.entries(allSessions)) {
      if (s && s.email && s.email.toLowerCase() === cleanEmail) {
        const startTs = s.visitStartedAt || s.registeredAt || now;
        const endTs = s.isForeground === false && s.lastExitAt ? s.lastExitAt : now;
        const durSec = Math.max(1, Math.round((endTs - startTs) / 1000));
        const durMin = Math.max(1, Math.round(durSec / 60));
        const histId = s.visitHistId || `hist_${s.registeredAt}_${sId.slice(-6)}`;
        await update(ref(database, `history/${histId}`), {
          logoutAt: endTs,
          lastActive: endTs,
          durationSeconds: durSec,
          durationMinutes: durMin,
          endReason: 'kicked',
        }).catch(() => null);

        await update(ref(database, `users/${emailKey}`), {
          lastExitAt: endTs,
          lastVisitDurationSeconds: durSec,
          lastVisitDurationMinutes: durMin,
        }).catch(() => null);

        await remove(ref(database, `sessions/${sId}`)).catch(() => null);
      }
    }
  }
}

/**
 * Remotely kick ALL active user sessions (optionally excluding current admin)
 */
export async function cloudKickAllSessions(excludeEmail?: string): Promise<number> {
  const now = Date.now();
  const exclude = (excludeEmail || '').trim().toLowerCase();
  const sessionsSnap = await get(ref(database, 'sessions'));
  if (!sessionsSnap.exists()) return 0;

  let kickedCount = 0;
  const allSessions = sessionsSnap.val() as Record<string, CloudSessionDoc>;
  for (const [sId, s] of Object.entries(allSessions)) {
    if (!s || !s.email) continue;
    if (exclude && s.email.toLowerCase() === exclude) continue;
    kickedCount++;
    const startTs = s.visitStartedAt || s.registeredAt || now;
    const endTs = s.isForeground === false && s.lastExitAt ? s.lastExitAt : now;
    const durSec = Math.max(1, Math.round((endTs - startTs) / 1000));
    const durMin = Math.max(1, Math.round(durSec / 60));
    const histId = s.visitHistId || `hist_${s.registeredAt}_${sId.slice(-6)}`;
    await update(ref(database, `history/${histId}`), {
      logoutAt: endTs,
      lastActive: endTs,
      durationSeconds: durSec,
      durationMinutes: durMin,
      endReason: 'kicked',
    }).catch(() => null);

    await update(ref(database, `users/${encodeEmailKey(s.email)}`), {
      lastExitAt: endTs,
      lastVisitDurationSeconds: durSec,
      lastVisitDurationMinutes: durMin,
    }).catch(() => null);

    await remove(ref(database, `sessions/${sId}`)).catch(() => null);
  }
  return kickedCount;
}

/**
 * Real-time listener for current device's session AND live user block status.
 * If another device logs in, admin kicks this session, or admin blocks this user, triggers immediately.
 */
export function listenForSessionTermination(
  sessionId: string,
  onTerminated: (reason: 'session_removed' | 'user_blocked') => void,
  userEmail?: string
): Unsubscribe {
  const sessionRef = ref(database, `sessions/${sessionId}`);
  let hasEverExisted = false;

  const unsubSession = onValue(sessionRef, (snap) => {
    if (snap.exists()) {
      hasEverExisted = true;
    } else if (hasEverExisted) {
      onTerminated('session_removed');
    }
  });

  let unsubUser: Unsubscribe | null = null;
  if (userEmail) {
    const emailKey = encodeEmailKey(userEmail);
    unsubUser = onValue(ref(database, `users/${emailKey}/status`), (snap) => {
      if (snap.exists() && snap.val() === 'blocked') {
        onTerminated('user_blocked');
      }
    });
  }

  return () => {
    unsubSession();
    if (unsubUser) unsubUser();
  };
}

// ============================================================================
// PER-GMAIL GRANULAR ACCESS CONTROL (গ্রাম ও ভোটার স্লিপ প্রিন্ট পারমিশন)
// ============================================================================

export function getUserAccessOverrideFromConfig(
  appConfig?: AppGlobalConfig | null,
  email?: string | null
): UserAccessOverride {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { email: '', allowSlipPrint: true, disabledVillages: [] };
  }
  const overrides = appConfig?.userAccessOverrides;
  const encodedKey = encodeEmailKey(cleanEmail);
  const raw = overrides?.[encodedKey] || overrides?.[cleanEmail];
  return {
    email: cleanEmail,
    allowSlipPrint: raw?.allowSlipPrint !== false,
    disabledVillages: Array.isArray(raw?.disabledVillages) ? raw.disabledVillages : [],
    updatedAt: raw?.updatedAt,
    updatedBy: raw?.updatedBy,
  };
}

export function computeEffectiveUserAccess(params: {
  isAdmin: boolean;
  appConfig?: AppGlobalConfig | null;
  userEmail?: string | null;
}): {
  allowSlipPrint: boolean;
  disabledVillages: string[];
  userOverride: UserAccessOverride;
} {
  const { isAdmin, appConfig, userEmail } = params;
  const userOverride = getUserAccessOverrideFromConfig(appConfig, userEmail);
  if (isAdmin) {
    return {
      allowSlipPrint: true,
      disabledVillages: [],
      userOverride,
    };
  }
  const globalAllowSlip = appConfig?.allowSlipPrint !== false;
  const globalDisabled = Array.isArray(appConfig?.disabledVillages)
    ? appConfig!.disabledVillages!
    : [];
  const combinedDisabled = Array.from(
    new Set([...globalDisabled, ...(userOverride.disabledVillages || [])])
  );
  return {
    allowSlipPrint: globalAllowSlip && userOverride.allowSlipPrint !== false,
    disabledVillages: combinedDisabled,
    userOverride,
  };
}

export async function saveCloudUserAccessOverride(
  targetEmail: string,
  patch: { allowSlipPrint?: boolean; disabledVillages?: string[] },
  adminEmail?: string,
  baseConfig?: AppGlobalConfig | null
): Promise<AppGlobalConfig> {
  const cleanTarget = targetEmail.trim().toLowerCase();
  const encodedKey = encodeEmailKey(cleanTarget);
  const currentCfg = baseConfig || loadStoredAppConfig();
  const prevOverride = getUserAccessOverrideFromConfig(currentCfg, cleanTarget);

  const nextOverride: UserAccessOverride = {
    email: cleanTarget,
    allowSlipPrint:
      patch.allowSlipPrint !== undefined ? patch.allowSlipPrint : prevOverride.allowSlipPrint,
    disabledVillages:
      patch.disabledVillages !== undefined
        ? Array.from(new Set(patch.disabledVillages))
        : prevOverride.disabledVillages || [],
    updatedAt: Date.now(),
    updatedBy: adminEmail || auth.currentUser?.email || '',
  };

  const isDefaultClean =
    nextOverride.allowSlipPrint !== false &&
    (!nextOverride.disabledVillages || nextOverride.disabledVillages.length === 0);

  const nextOverridesMap: Record<string, UserAccessOverride> = {
    ...(currentCfg.userAccessOverrides || {}),
  };

  if (isDefaultClean) {
    delete nextOverridesMap[encodedKey];
    delete nextOverridesMap[cleanTarget];
  } else {
    nextOverridesMap[encodedKey] = nextOverride;
  }

  const nextCfg: AppGlobalConfig = {
    ...DEFAULT_APP_CONFIG,
    ...currentCfg,
    userAccessOverrides: nextOverridesMap,
    updatedAt: Date.now(),
    updatedBy: adminEmail || auth.currentUser?.email || '',
  };

  saveStoredAppConfig(nextCfg);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('voter_app_config_changed', { detail: nextCfg }));
  }

  // Persist to Express server fallback if running in local/preview environment
  fetch('/api/admin/config/app', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(adminEmail ? { 'x-admin-email': adminEmail } : {}),
    },
    body: JSON.stringify({ adminEmail, appConfig: nextCfg }),
  }).catch(() => null);

  // Atomic per-user write in Firebase RTDB under app_config/userAccessOverrides/<emailKey>
  try {
    if (isDefaultClean) {
      await remove(ref(database, `app_config/userAccessOverrides/${encodedKey}`));
    } else {
      await set(ref(database, `app_config/userAccessOverrides/${encodedKey}`), nextOverride);
    }
  } catch (err) {
    console.warn('Cloud user access override notice:', err);
  }

  return nextCfg;
}

// ============================================================================
// SHARED MULTI-ACCOUNT VOTER BOOKMARKS, SUPPORTERS & VOTED SYNC (/shared_annotations)
// ============================================================================

export function encodeVoterRtdbKey(voterKey: string): string {
  return encodeURIComponent(voterKey)
    .replace(/\./g, '%2E')
    .replace(/!/g, '%21')
    .replace(/\*/g, '%2A')
    .replace(/'/g, '%27')
    .replace(/\(/g, '%28')
    .replace(/\)/g, '%29');
}

export function decodeVoterRtdbKey(rtdbKey: string): string {
  try {
    return decodeURIComponent(rtdbKey);
  } catch {
    return rtdbKey;
  }
}

export async function pushSharedVoterAnnotation(
  voterKey: string,
  annotation: VoterAnnotation | null
): Promise<void> {
  const safeKey = encodeVoterRtdbKey(voterKey);

  // Sync with Express server fallback (for Preview / multi-tab instant sync)
  fetch('/api/shared-annotations', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ key: voterKey, annotation }),
  }).catch(() => null);

  try {
    if (!annotation) {
      await remove(ref(database, `shared_annotations/${safeKey}`));
    } else {
      await set(ref(database, `shared_annotations/${safeKey}`), annotation);
    }
  } catch {
    // Handled gracefully if offline or rules pending
  }
}

export async function pushBatchSharedVoterAnnotations(
  map: Record<string, VoterAnnotation>
): Promise<void> {
  fetch('/api/shared-annotations/batch', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ annotations: map }),
  }).catch(() => null);

  try {
    const payload: Record<string, VoterAnnotation> = {};
    for (const [k, v] of Object.entries(map)) {
      if (v && typeof v === 'object') {
        payload[encodeVoterRtdbKey(k)] = v;
      }
    }
    if (Object.keys(payload).length > 0) {
      await update(ref(database, 'shared_annotations'), payload);
    }
  } catch {
    // ignore
  }
}

export function subscribeSharedVoterAnnotations(
  onUpdate: (map: Record<string, VoterAnnotation>, source: 'firebase' | 'server') => void,
  onRulesNeeded?: (needed: boolean) => void
): Unsubscribe {
  let fallbackInterval: ReturnType<typeof setInterval> | null = null;
  let rtdbConnected = false;

  const fetchServerFallback = async () => {
    try {
      const res = await fetch('/api/shared-annotations');
      const ct = res.headers.get('content-type') || '';
      if (res.ok && ct.includes('application/json')) {
        const json = await res.json();
        if (json?.annotations && typeof json.annotations === 'object') {
          onUpdate(json.annotations, 'server');
        }
      }
    } catch {
      // Static/APK host without Express
    }
  };

  const sharedRef = ref(database, 'shared_annotations');
  const unsubRtdb = onValue(
    sharedRef,
    (snap) => {
      rtdbConnected = true;
      onRulesNeeded?.(false);
      if (fallbackInterval) {
        clearInterval(fallbackInterval);
        fallbackInterval = null;
      }
      const parsed: Record<string, VoterAnnotation> = {};
      if (snap.exists() && typeof snap.val() === 'object') {
        for (const [rawKey, val] of Object.entries(snap.val() as Record<string, any>)) {
          if (val && typeof val === 'object') {
            const origKey = String(val.key || decodeVoterRtdbKey(rawKey));
            parsed[origKey] = {
              ...(val as VoterAnnotation),
              key: origKey,
              updatedAt: Number(val.updatedAt || Date.now()),
            };
          }
        }
      }
      onUpdate(parsed, 'firebase');
    },
    (err) => {
      const msg = String(err?.message || '').toLowerCase();
      if (msg.includes('permission_denied') || msg.includes('permission denied')) {
        onRulesNeeded?.(true);
      }
      if (!rtdbConnected) {
        fetchServerFallback();
        if (!fallbackInterval) {
          fallbackInterval = setInterval(fetchServerFallback, 4000);
        }
      }
    }
  );

  return () => {
    try {
      unsubRtdb();
    } catch {}
    if (fallbackInterval) clearInterval(fallbackInterval);
  };
}

