// ============================================================
//  IndexedDB: записи, медиа-блобы, kv
//  (localStorage слишком мал для фото/видео — блобы живут тут)
// ============================================================
'use strict';

const DB = (() => {
  const NAME = 'diary-db';
  const VERSION = 1;
  let db = null;

  function open() {
    if (db) return Promise.resolve(db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(NAME, VERSION);
      req.onupgradeneeded = (e) => {
        const d = req.result;
        if (e.oldVersion < 1) {
          const entries = d.createObjectStore('entries', { keyPath: 'id' });
          entries.createIndex('day', 'day');
          entries.createIndex('updatedAt', 'updatedAt');
          d.createObjectStore('blobs', { keyPath: 'id' });
          d.createObjectStore('kv', { keyPath: 'k' });
        }
      };
      req.onsuccess = () => { db = req.result; resolve(db); };
      req.onerror = () => reject(req.error || new Error('IndexedDB недоступна'));
      req.onblocked = () => reject(new Error('База заблокирована другим окном'));
    });
  }

  function tx(store, mode) {
    return db.transaction(store, mode).objectStore(store);
  }

  function wrap(req) {
    return new Promise((resolve, reject) => {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  const get = (store, key) => open().then(() => wrap(tx(store, 'readonly').get(key)));
  const getAll = (store) => open().then(() => wrap(tx(store, 'readonly').getAll()));
  const put = (store, val) => open().then(() => wrap(tx(store, 'readwrite').put(val)));
  const del = (store, key) => open().then(() => wrap(tx(store, 'readwrite').delete(key)));
  const clear = (store) => open().then(() => wrap(tx(store, 'readwrite').clear()));

  function bulkPut(store, items) {
    return open().then(() => new Promise((resolve, reject) => {
      const t = db.transaction(store, 'readwrite');
      const os = t.objectStore(store);
      items.forEach(i => os.put(i));
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  // ---------- kv ----------
  async function kvGet(k, dflt) {
    const v = await get('kv', k);
    return v === undefined ? dflt : v.v;
  }
  function kvSet(k, v) { return put('kv', { k, v }); }
  function kvDel(k) { return del('kv', k); }

  return { open, get, getAll, put, del, clear, bulkPut, kvGet, kvSet, kvDel };
})();
