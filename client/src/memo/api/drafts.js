const DATABASE_NAME = 'home-server-memo-drafts';
const DATABASE_VERSION = 1;
const STORE_NAME = 'shared';
const DRAFT_TTL_MS = 7 * 24 * 60 * 60 * 1000;

let databasePromise;

function openDatabase() {
  if (databasePromise) return databasePromise;
  databasePromise = new Promise((resolve, reject) => {
    if (!('indexedDB' in window)) {
      reject(new Error('このブラウザーでは一時保存を利用できません'));
      return;
    }
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_NAME))
        database.createObjectStore(STORE_NAME, { keyPath: 'key' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('一時保存を開けません'));
    request.onblocked = () => reject(new Error('一時保存を更新できません'));
  }).catch(error => {
    databasePromise = null;
    throw error;
  });
  return databasePromise;
}

function recordKey(username, localId) {
  return `${username}:${localId}`;
}

async function transact(mode, action) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = action(transaction.objectStore(STORE_NAME));
    let result;
    if (request) {
      request.onsuccess = () => { result = request.result; };
      request.onerror = () => reject(request.error || new Error('一時保存に失敗しました'));
    }
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error('一時保存に失敗しました'));
    transaction.onabort = () => reject(transaction.error || new Error('一時保存を完了できません'));
  });
}

export async function saveSharedDraft(username, localId, draft) {
  const database = await openDatabase();
  const key = recordKey(username, localId);
  const now = new Date().toISOString();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const existingRequest = store.get(key);
    let record;
    existingRequest.onsuccess = () => {
      const existing = existingRequest.result;
      const savedAt = typeof existing?.saved_at === 'string' && Number.isFinite(Date.parse(existing.saved_at))
        ? existing.saved_at
        : typeof draft.saved_at === 'string' && Number.isFinite(Date.parse(draft.saved_at))
          ? draft.saved_at
          : now;
      record = {
        ...existing,
        ...draft,
        key,
        username,
        local_id: localId,
        saved_at: savedAt,
        last_saved_at: now
      };
      store.put(record);
    };
    existingRequest.onerror = () => reject(existingRequest.error || new Error('一時保存に失敗しました'));
    transaction.oncomplete = () => resolve(record);
    transaction.onerror = () => reject(transaction.error || new Error('一時保存に失敗しました'));
    transaction.onabort = () => reject(transaction.error || new Error('一時保存を完了できません'));
  });
}

export async function getSharedDraft(username, localId) {
  return await transact('readonly', store => store.get(recordKey(username, localId))) || null;
}

export async function getSharedDrafts(username) {
  const records = await transact('readonly', store => store.getAll());
  return (records || []).filter(record => record.username === username);
}

export async function removeSharedDraft(username, localId) {
  await transact('readwrite', store => store.delete(recordKey(username, localId)));
}

export async function expireSharedDrafts(now = new Date()) {
  const database = await openDatabase();
  const nowMs = now.getTime();
  const nowIso = now.toISOString();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    const store = transaction.objectStore(STORE_NAME);
    const request = store.getAll();
    let expired = 0;
    let timestamped = 0;
    request.onsuccess = () => {
      for (const record of request.result || []) {
        const savedMs = typeof record.saved_at === 'string' ? Date.parse(record.saved_at) : NaN;
        if (!Number.isFinite(savedMs) || savedMs > nowMs) {
          const lastSavedAt = typeof record.last_saved_at === 'string' && Number.isFinite(Date.parse(record.last_saved_at))
            ? record.last_saved_at
            : nowIso;
          store.put({
            ...record,
            saved_at: nowIso,
            last_saved_at: lastSavedAt
          });
          timestamped += 1;
        } else if (nowMs - savedMs >= DRAFT_TTL_MS) {
          store.delete(record.key);
          expired += 1;
        }
      }
    };
    request.onerror = () => reject(request.error || new Error('一時保存を確認できません'));
    transaction.oncomplete = () => resolve({ expired, timestamped });
    transaction.onerror = () => reject(transaction.error || new Error('一時保存を確認できません'));
    transaction.onabort = () => reject(transaction.error || new Error('一時保存の確認を完了できません'));
  });
}

export async function requestPersistentBrowserStorage() {
  try {
    if (navigator.storage?.persist)
      await navigator.storage.persist();
  } catch {
    // IndexedDB remains usable when the browser declines persistent storage.
  }
}
