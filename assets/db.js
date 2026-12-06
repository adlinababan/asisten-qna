// Penyimpanan dokumen di IndexedDB browser (tidak dikirim ke server kecuali potongan yang relevan saat menjawab).

const DB_NAME = 'asisten-qna';
const STORE = 'docs';
let dbPromise;

function open() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const t = db.transaction(STORE, mode);
    const store = t.objectStore(STORE);
    const req = fn(store);
    t.oncomplete = () => resolve(req?.result);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function listDocs() {
  const docs = (await tx('readonly', (s) => s.getAll())) || [];
  return docs.sort((a, b) => (a.addedAt || 0) - (b.addedAt || 0));
}

export const putDoc = (doc) => tx('readwrite', (s) => s.put(doc));
export const deleteDoc = (id) => tx('readwrite', (s) => s.delete(id));
