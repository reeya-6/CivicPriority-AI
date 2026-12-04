// IndexedDB-backed offline draft queue (with localStorage fallback)
const DB_NAME = 'civicpriority_offline_v1';
const STORE_NAME = 'drafts';
const FALLBACK_KEY = 'cp_offline_drafts_v1';

function openIdb() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'clientDraftId' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export function generateDraftId() {
  return `draft-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export async function saveOfflineDraft(draft) {
  const item = {
    ...draft,
    clientDraftId: draft.clientDraftId || generateDraftId(),
    savedAt: new Date().toISOString(),
    syncStatus: 'pending',
  };
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(item);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (_err) {
    const existing = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]').filter(
      (x) => x.clientDraftId !== item.clientDraftId
    );
    existing.push(item);
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(existing));
  }
  return item;
}

export async function listOfflineDrafts(roleFilter = null) {
  let items = [];
  try {
    const db = await openIdb();
    items = await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });
    db.close();
  } catch (_err) {
    items = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]');
  }
  return roleFilter ? items.filter((d) => d.draftType === roleFilter) : items;
}

export async function deleteOfflineDraft(clientDraftId) {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(clientDraftId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (_err) {
    const existing = JSON.parse(localStorage.getItem(FALLBACK_KEY) || '[]').filter(
      (x) => x.clientDraftId !== clientDraftId
    );
    localStorage.setItem(FALLBACK_KEY, JSON.stringify(existing));
  }
}

export async function clearAllOfflineDrafts() {
  try {
    const db = await openIdb();
    await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch (_err) {}
  localStorage.removeItem(FALLBACK_KEY);
}
