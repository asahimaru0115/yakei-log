// IndexedDB への保存・読み込み
// 夜景地 1 件の形：
// { id, name, address, lat, lng, urls: [], visited: bool, visitedDate: 'YYYY-MM-DD' | '', memo, createdAt, updatedAt }

const DB_NAME = 'yakei-log';
const STORE = 'spots';
let dbp = null;

function open() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    let result;
    Promise.resolve(fn(store)).then((r) => { result = r; });
    t.oncomplete = () => resolve(result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export function newId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

export async function getAll() {
  return tx('readonly', (s) => new Promise((res) => {
    const r = s.getAll();
    r.onsuccess = () => res(r.result);
  }));
}

export async function put(spot) {
  spot.updatedAt = Date.now();
  if (!spot.createdAt) spot.createdAt = spot.updatedAt;
  await tx('readwrite', (s) => { s.put(spot); });
  return spot;
}

export async function putMany(spots) {
  const now = Date.now();
  await tx('readwrite', (s) => {
    spots.forEach((spot, i) => {
      spot.updatedAt = now;
      if (!spot.createdAt) spot.createdAt = now + i; // 並び順を保つため 1ms ずつずらす
      s.put(spot);
    });
  });
}

export async function remove(id) {
  await tx('readwrite', (s) => { s.delete(id); });
}

// ブラウザに勝手に消されにくくする（対応ブラウザのみ）
export async function requestPersist() {
  try {
    if (navigator.storage && navigator.storage.persist && !(await navigator.storage.persisted())) {
      await navigator.storage.persist();
    }
  } catch { /* 何もしない */ }
}
