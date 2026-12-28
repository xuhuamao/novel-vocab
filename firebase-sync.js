import { initializeApp } from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js';
import {
  getAuth,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  createUserWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  GoogleAuthProvider,
  sendPasswordResetEmail,
  signOut
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js';
import {
  initializeFirestore,
  getFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  deleteDoc,
  writeBatch,
  onSnapshot
} from 'https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js';

const firebaseConfig = {
  apiKey: 'AIzaSyAfPcjkzXo57etZv7SKidTPK5EHW5ja6Pc',
  authDomain: 'novel-vocab.firebaseapp.com',
  projectId: 'novel-vocab',
  storageBucket: 'novel-vocab.firebasestorage.app',
  messagingSenderId: '833197329124',
  appId: '1:833197329124:web:4e80e49117d7b4e20ffaf1'
};

const VALID_CATEGORIES = new Set(['单词', '词组', '美式口语', '吐槽/反讽']);
const VALID_STATUSES = new Set(['new', 'learning', 'mastered']);
const VALID_SCOPES = new Set(['due', 'unmastered', 'all']);
const MAX_EPOCH_MS = 8640000000000000;

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);

let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch (e) {
  db = getFirestore(app);
}

function clampStr(val, maxLen) {
  const s = String(val == null ? '' : val);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function clampEpoch(val) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < 0) return 0;
  return n > MAX_EPOCH_MS ? MAX_EPOCH_MS : Math.floor(n);
}

function clampInt(val, minVal, maxVal) {
  const n = Math.floor(Number(val));
  if (!Number.isFinite(n) || n < minVal) return minVal;
  return n > maxVal ? maxVal : n;
}

function clampNum(val, minVal, maxVal) {
  const n = Number(val);
  if (!Number.isFinite(n) || n < minVal) return minVal;
  return n > maxVal ? maxVal : n;
}

function safeDocId(rawId) {
  let id = String(rawId || '').trim().replace(/\//g, '_');
  if (!id || id === '.' || id === '..') {
    id = 'entry_' + Date.now() + '_' + Math.random().toString(36).slice(2, 8);
  }
  return id.slice(0, 128);
}

function sanitizeEntry(raw, fallbackTs = Date.now()) {
  const id = safeDocId(raw && raw.id);
  const expr = clampStr(raw && raw.expression ? String(raw.expression).trim() : '', 300) || '(未命名词条)';
  const cat = VALID_CATEGORIES.has(raw && raw.category) ? raw.category : '单词';
  const status = VALID_STATUSES.has(raw && raw.status) ? raw.status : 'new';
  const updatedAt = clampEpoch(raw && raw.updatedAt != null ? raw.updatedAt : fallbackTs) || fallbackTs;
  return {
    id,
    expression: expr,
    phonetic: clampStr(raw && raw.phonetic, 200),
    syllables: clampStr(raw && raw.syllables, 300),
    category: cat,
    sentence: clampStr(raw && raw.sentence, 1000),
    meaning: clampStr(raw && raw.meaning, 1000),
    nuance: clampStr(raw && raw.nuance, 1000),
    collocations: clampStr(raw && raw.collocations, 600),
    dialogue: clampStr(raw && raw.dialogue, 1500),
    book: clampStr(raw && raw.book, 200),
    date: clampStr(raw && raw.date, 32),
    status,
    intervalDays: clampNum(raw && raw.intervalDays, 0, 36500),
    reviewCount: clampInt(raw && raw.reviewCount, 0, 1000000),
    streak: clampInt(raw && raw.streak, 0, 1000000),
    nextReviewAt: clampEpoch(raw && raw.nextReviewAt),
    isSample: Boolean(raw && raw.isSample),
    fsrsStability: clampNum(raw && raw.fsrsStability, 0, 36500),
    fsrsDifficulty: clampNum(raw && raw.fsrsDifficulty, 0, 10),
    fsrsLapses: clampInt(raw && raw.fsrsLapses, 0, 1000000),
    lastReviewedAt: clampEpoch(raw && raw.lastReviewedAt),
    updatedAt
  };
}

function sanitizeSession(raw, entriesInitialized = true) {
  const now = Date.now();
  let customQueueOrder = null;
  if (Array.isArray(raw && raw.customQueueOrder)) {
    const cleaned = raw.customQueueOrder
      .map(x => String(x || '').trim().slice(0, 128))
      .filter(Boolean)
      .slice(0, 2000);
    customQueueOrder = cleaned.length > 0 ? cleaned : null;
  }
  const lastCardId = raw && raw.lastCardId != null && String(raw.lastCardId).trim()
    ? clampStr(String(raw.lastCardId).trim(), 128)
    : null;

  return {
    lastCardId,
    scope: VALID_SCOPES.has(raw && raw.scope) ? raw.scope : 'due',
    category: clampStr((raw && raw.category) || 'all', 64),
    book: clampStr((raw && raw.book) || 'all', 200),
    accent: raw && raw.accent === 'uk' ? 'uk' : 'us',
    showSyllables: typeof (raw && raw.showSyllables) === 'boolean' ? raw.showSyllables : true,
    customQueueOrder,
    entriesInitialized: Boolean(entriesInitialized),
    updatedAt: clampEpoch(now)
  };
}

function entryFingerprint(e) {
  return JSON.stringify([
    e.id, e.expression, e.phonetic || '', e.syllables, e.category, e.sentence, e.meaning,
    e.nuance, e.collocations, e.dialogue, e.book, e.date, e.status,
    e.intervalDays, e.reviewCount, e.streak, e.nextReviewAt, e.isSample,
    e.fsrsStability || 0, e.fsrsDifficulty || 0, e.fsrsLapses || 0, e.lastReviewedAt || 0
  ]);
}

function friendlyAuthError(err) {
  const code = (err && err.code) || '';
  switch (code) {
    case 'auth/invalid-email':
      return '邮箱格式不正确，请检查后再试。';
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return '邮箱或密码不正确，请重试（首次使用请切换到「注册新账号」）。';
    case 'auth/email-already-in-use':
      return '该邮箱已注册，请直接切换到「登录」。';
    case 'auth/weak-password':
      return '密码至少需要 6 位字符。';
    case 'auth/too-many-requests':
      return '尝试次数过多，请稍后再试。';
    case 'auth/network-request-failed':
      return '网络连接失败，请检查网络或代理后重试。';
    case 'auth/popup-closed-by-user':
      return '已取消 Google 登录窗口。';
    case 'auth/popup-blocked':
      return '浏览器拦截了登录弹窗，正在改用跳转登录…';
    case 'auth/unauthorized-domain':
      return '当前域名尚未在 Firebase 控制台加入授权域名（Authentication → Settings → Authorized domains → 添加 xuhuamao.github.io），你可以先用邮箱+密码登录。';
    default:
      return (err && err.message) ? `操作失败：${err.message}` : '登录失败，请稍后重试。';
  }
}

let currentUser = null;
let unsubEntries = null;
let unsubSession = null;
let cloudEntriesFingerprint = new Map();
let sessionWriteTimer = null;
let lastLocalSessionWriteAt = 0;
let syncReady = false;
let hostBridge = null;

function notifySyncState(status, text) {
  if (hostBridge && typeof hostBridge.onSyncStatus === 'function') {
    hostBridge.onSyncStatus(status, text);
  }
}

function stopListeners() {
  if (unsubEntries) {
    try { unsubEntries(); } catch (e) {}
    unsubEntries = null;
  }
  if (unsubSession) {
    try { unsubSession(); } catch (e) {}
    unsubSession = null;
  }
  if (sessionWriteTimer) {
    clearTimeout(sessionWriteTimer);
    sessionWriteTimer = null;
  }
  cloudEntriesFingerprint = new Map();
  syncReady = false;
}

async function ensureUserProfile(user) {
  const ref = doc(db, 'users', user.uid);
  const now = Date.now();
  const email = clampStr(user.email || '', 254);
  const displayName = clampStr(user.displayName || (email ? email.split('@')[0] : ''), 100);
  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        email,
        displayName,
        createdAt: now,
        updatedAt: now
      });
    } else {
      await setDoc(ref, {
        email,
        displayName,
        updatedAt: now
      }, { merge: true });
    }
  } catch (e) {
    // Non-fatal if offline; entries/session sync still proceeds
  }
}

async function writeEntriesInBatches(uid, entriesList) {
  const CHUNK = 400;
  for (let i = 0; i < entriesList.length; i += CHUNK) {
    const batch = writeBatch(db);
    const slice = entriesList.slice(i, i + CHUNK);
    for (const item of slice) {
      batch.set(doc(db, 'users', uid, 'entries', item.id), item);
    }
    await batch.commit();
  }
}

async function bootstrapUserSync(user) {
  stopListeners();
  currentUser = user;
  notifySyncState('syncing', '正在同步云端词库与进度…');

  const uid = user.uid;
  ensureUserProfile(user);

  const sessionRef = doc(db, 'users', uid, 'state', 'session');
  const entriesCol = collection(db, 'users', uid, 'entries');

  let sessionData = null;
  let cloudEntries = [];

  try {
    const [sessionSnap, entriesSnap] = await Promise.all([
      getDoc(sessionRef),
      getDocs(entriesCol)
    ]);
    if (sessionSnap.exists()) {
      sessionData = sessionSnap.data();
    }
    entriesSnap.forEach((docSnap) => {
      const data = docSnap.data();
      if (data && data.id) {
        cloudEntries.push(sanitizeEntry(data));
      }
    });
  } catch (e) {
    // Offline first-boot fallback: load per-user local cache if available
    if (hostBridge && typeof hostBridge.onCloudBootstrap === 'function') {
      hostBridge.onCloudBootstrap({
        user,
        entries: null,
        session: null,
        migrated: false,
        offlineFallback: true
      });
    }
    notifySyncState('offline', '离线模式（联网后自动云同步）');
  }

  const alreadyInitialized = Boolean((sessionData && sessionData.entriesInitialized) || cloudEntries.length > 0);
  let migratedFromLocal = false;

  if (!alreadyInitialized && hostBridge && typeof hostBridge.getSeedDataForNewUser === 'function') {
    const seed = hostBridge.getSeedDataForNewUser(uid);
    const now = Date.now();
    const sanitizedEntries = (seed.entries || []).map((e, idx) => sanitizeEntry(e, now - idx));
    const sanitizedSession = sanitizeSession(seed.session || {}, true);

    try {
      await writeEntriesInBatches(uid, sanitizedEntries);
      lastLocalSessionWriteAt = sanitizedSession.updatedAt;
      await setDoc(sessionRef, sanitizedSession);
      cloudEntries = sanitizedEntries;
      sessionData = sanitizedSession;
      migratedFromLocal = Boolean(seed.isFromLegacyLocal);
      if (migratedFromLocal && typeof hostBridge.markLegacyMigrated === 'function') {
        hostBridge.markLegacyMigrated(uid);
      }
    } catch (err) {
      cloudEntries = sanitizedEntries;
      sessionData = sanitizedSession;
      notifySyncState('error', '云端初始化失败，将在联网后重试');
    }
  }

  // Record fingerprints of current cloud entries and initialize session timestamp watermark
  cloudEntriesFingerprint = new Map();
  for (const e of cloudEntries) {
    cloudEntriesFingerprint.set(e.id, entryFingerprint(e));
  }
  if (sessionData && sessionData.updatedAt) {
    lastLocalSessionWriteAt = Math.max(lastLocalSessionWriteAt, Number(sessionData.updatedAt) || 0);
  }

  syncReady = true;

  if (hostBridge && typeof hostBridge.onCloudBootstrap === 'function') {
    hostBridge.onCloudBootstrap({
      user,
      entries: cloudEntries,
      session: sessionData,
      migrated: migratedFromLocal,
      offlineFallback: false
    });
  }

  // Subscribe to realtime cross-device entry updates
  unsubEntries = onSnapshot(entriesCol, (snapshot) => {
    if (!currentUser || currentUser.uid !== uid) return;
    const incoming = [];
    const nextFp = new Map();
    snapshot.forEach((docSnap) => {
      const clean = sanitizeEntry(docSnap.data());
      incoming.push(clean);
      nextFp.set(clean.id, entryFingerprint(clean));
    });

    // Check if anything actually differs from our known cloud state
    let changed = nextFp.size !== cloudEntriesFingerprint.size;
    if (!changed) {
      for (const [id, fp] of nextFp.entries()) {
        if (cloudEntriesFingerprint.get(id) !== fp) {
          changed = true;
          break;
        }
      }
    }
    cloudEntriesFingerprint = nextFp;

    if (snapshot.metadata.fromCache && navigator.onLine === false) {
      notifySyncState('offline', '离线缓存模式（联网后自动同步）');
    } else if (!snapshot.metadata.hasPendingWrites) {
      notifySyncState('synced', '云端已同步');
    }

    if (changed && !snapshot.metadata.hasPendingWrites && hostBridge && typeof hostBridge.onRemoteEntries === 'function') {
      hostBridge.onRemoteEntries(incoming);
    }
  }, () => {
    notifySyncState('error', '云端监听断开，已保存到本地缓存');
  });

  // Subscribe to realtime cross-device session updates
  unsubSession = onSnapshot(sessionRef, (docSnap) => {
    if (!currentUser || currentUser.uid !== uid || !docSnap.exists()) return;
    if (docSnap.metadata.hasPendingWrites) return;
    const data = docSnap.data();
    if (!data) return;
    if (data.updatedAt && data.updatedAt <= lastLocalSessionWriteAt) return;
    if (hostBridge && typeof hostBridge.onRemoteSession === 'function') {
      hostBridge.onRemoteSession(data);
    }
  }, () => {});

  notifySyncState(navigator.onLine === false ? 'offline' : 'synced', navigator.onLine === false ? '离线缓存中' : '云端已同步');
}

async function syncEntriesToCloud(entriesList) {
  if (!currentUser || !syncReady) return;
  const uid = currentUser.uid;
  const now = Date.now();
  const nextMap = new Map();
  const toUpsert = [];

  for (const raw of entriesList) {
    const clean = sanitizeEntry(raw, now);
    const fp = entryFingerprint(clean);
    nextMap.set(clean.id, fp);
    if (cloudEntriesFingerprint.get(clean.id) !== fp) {
      clean.updatedAt = now;
      toUpsert.push(clean);
    }
  }

  const toDelete = [];
  for (const oldId of cloudEntriesFingerprint.keys()) {
    if (!nextMap.has(oldId)) {
      toDelete.push(oldId);
    }
  }

  if (toUpsert.length === 0 && toDelete.length === 0) return;

  // Optimistically update fingerprint map so rapid edits don't double-write
  cloudEntriesFingerprint = nextMap;
  notifySyncState('syncing', '正在同步至云端…');

  try {
    const ops = [
      ...toUpsert.map(item => ({ type: 'set', item })),
      ...toDelete.map(id => ({ type: 'delete', id }))
    ];
    const CHUNK = 400;
    for (let i = 0; i < ops.length; i += CHUNK) {
      const batch = writeBatch(db);
      for (const op of ops.slice(i, i + CHUNK)) {
        const ref = doc(db, 'users', uid, 'entries', op.type === 'set' ? op.item.id : op.id);
        if (op.type === 'set') batch.set(ref, op.item);
        else batch.delete(ref);
      }
      await batch.commit();
    }
    notifySyncState('synced', '云端已同步');
  } catch (e) {
    notifySyncState(navigator.onLine === false ? 'offline' : 'error',
      navigator.onLine === false ? '已离线缓存，联网后自动同步' : '云同步暂不可用，已保存到本地');
  }
}

function syncSessionToCloud(sessionObj) {
  if (!currentUser || !syncReady) return;
  const uid = currentUser.uid;
  // Advance local watermark immediately so stale snapshots during the debounce window are ignored
  lastLocalSessionWriteAt = Math.max(lastLocalSessionWriteAt, Date.now());
  if (sessionWriteTimer) clearTimeout(sessionWriteTimer);
  sessionWriteTimer = setTimeout(async () => {
    if (!currentUser || currentUser.uid !== uid) return;
    const payload = sanitizeSession(sessionObj, true);
    lastLocalSessionWriteAt = Math.max(lastLocalSessionWriteAt, payload.updatedAt);
    try {
      await setDoc(doc(db, 'users', uid, 'state', 'session'), payload);
      notifySyncState('synced', '云端已同步');
    } catch (e) {
      if (navigator.onLine === false) {
        notifySyncState('offline', '已离线缓存，联网后自动同步');
      }
    }
  }, 350);
}

const cloudApi = {
  init(bridge) {
    hostBridge = bridge;

    // Handle redirect result if iOS PWA fell back to redirect sign-in
    getRedirectResult(auth).catch((err) => {
      if (hostBridge && typeof hostBridge.onAuthError === 'function') {
        hostBridge.onAuthError(friendlyAuthError(err));
      }
    });

    onAuthStateChanged(auth, (user) => {
      if (user) {
        bootstrapUserSync(user);
      } else {
        stopListeners();
        currentUser = null;
        if (hostBridge && typeof hostBridge.onSignedOut === 'function') {
          hostBridge.onSignedOut();
        }
      }
    });

    window.addEventListener('online', () => {
      if (currentUser) notifySyncState('synced', '网络已恢复，云端自动同步中');
    });
    window.addEventListener('offline', () => {
      if (currentUser) notifySyncState('offline', '当前离线，修改将在联网后自动同步');
    });
  },

  async signInEmail(email, password) {
    try {
      await signInWithEmailAndPassword(auth, email.trim(), password);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: friendlyAuthError(err) };
    }
  },

  async registerEmail(email, password) {
    try {
      await createUserWithEmailAndPassword(auth, email.trim(), password);
      return { ok: true };
    } catch (err) {
      return { ok: false, message: friendlyAuthError(err) };
    }
  },

  async signInGoogle() {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const isStandalonePWA = window.matchMedia && window.matchMedia('(display-mode: standalone)').matches
      || window.navigator.standalone === true;

    try {
      if (isStandalonePWA) {
        await signInWithRedirect(auth, provider);
        return { ok: true, redirecting: true };
      }
      await signInWithPopup(auth, provider);
      return { ok: true };
    } catch (err) {
      if (err && (err.code === 'auth/popup-blocked' || err.code === 'auth/operation-not-supported-in-this-environment')) {
        try {
          await signInWithRedirect(auth, provider);
          return { ok: true, redirecting: true };
        } catch (err2) {
          return { ok: false, message: friendlyAuthError(err2) };
        }
      }
      return { ok: false, message: friendlyAuthError(err) };
    }
  },

  async resetPassword(email) {
    try {
      await sendPasswordResetEmail(auth, email.trim());
      return { ok: true };
    } catch (err) {
      return { ok: false, message: friendlyAuthError(err) };
    }
  },

  async signOut() {
    stopListeners();
    currentUser = null;
    await signOut(auth);
  },

  syncEntries(entriesList) {
    syncEntriesToCloud(entriesList);
  },

  syncSession(sessionObj) {
    syncSessionToCloud(sessionObj);
  },

  getCurrentUser() {
    return currentUser;
  }
};

window.NovelVocabCloud = cloudApi;
window.dispatchEvent(new CustomEvent('novel-vocab-cloud-ready', { detail: cloudApi }));
