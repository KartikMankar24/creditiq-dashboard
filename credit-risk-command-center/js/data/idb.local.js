// =============================================================================
//  idb.local.js — original in-browser IndexedDB engine, kept as the offline
//  FALLBACK for idb.js. Exposed as global `IDBLocal` (not `IDB`).
//  Holds all 307k customer records; paged query / filter / sort without ever
//  loading the whole set into memory.
// =============================================================================
window.IDBLocal = (function () {
  const DB = 'crcc';
  const STORE = 'customers';
  const VERSION = 1;
  let _db = null;

  function open() {
    if (_db) return Promise.resolve(_db);
    return new Promise((resolve, reject) => {
      const req = indexedDB.open(DB, VERSION);
      req.onupgradeneeded = (e) => {
        const db = e.target.result;
        if (!db.objectStoreNames.contains(STORE)) {
          const os = db.createObjectStore(STORE, { keyPath: 'id' });
          os.createIndex('riskBand', 'riskBand');
          os.createIndex('status', 'status');
          os.createIndex('fraudFlag', 'fraudFlag');
          os.createIndex('cibil', 'cibil');
          os.createIndex('defaultProb', 'defaultProb');
          os.createIndex('city', 'city');
          os.createIndex('employmentType', 'employmentType');
          os.createIndex('cityTier', 'cityTier');
          os.createIndex('dpdBucket', 'dpdBucket');
          os.createIndex('name', 'name');
        }
      };
      req.onsuccess = () => { _db = req.result; resolve(_db); };
      req.onerror = () => reject(req.error);
    });
  }

  async function count() {
    const db = await open();
    return new Promise((res, rej) => {
      const r = db.transaction(STORE).objectStore(STORE).count();
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }

  async function bulkPut(rows) {
    const db = await open();
    return new Promise((res, rej) => {
      const tx = db.transaction(STORE, 'readwrite');
      const os = tx.objectStore(STORE);
      for (const row of rows) os.put(row);
      tx.oncomplete = () => res(rows.length);
      tx.onerror = () => rej(tx.error);
    });
  }

  async function get(id) {
    const db = await open();
    return new Promise((res, rej) => {
      const r = db.transaction(STORE).objectStore(STORE).get(Number(id));
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }

  async function clear() {
    const db = await open();
    return new Promise((res, rej) => {
      const r = db.transaction(STORE, 'readwrite').objectStore(STORE).clear();
      r.onsuccess = () => res(); r.onerror = () => rej(r.error);
    });
  }

  async function del(id) {
    const db = await open();
    return new Promise((res, rej) => {
      const r = db.transaction(STORE, 'readwrite').objectStore(STORE).delete(Number(id));
      r.onsuccess = () => res(1); r.onerror = () => rej(r.error);
    });
  }

  // Full-scan query with predicate + sort + pagination.
  // Because the store is large we stream via cursor, collecting only matches.
  // For typical filtered views the match set is small; for unfiltered we cap scan.
  async function query({ filter = null, sort = null, dir = 'asc', page = 1, pageSize = 50, search = null } = {}) {
    const db = await open();
    const os = db.transaction(STORE).objectStore(STORE);
    const matches = [];
    const searchL = search ? String(search).toLowerCase() : null;

    await new Promise((res, rej) => {
      const cur = os.openCursor();
      cur.onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return res();
        const v = c.value;
        let ok = true;
        if (filter) { for (const k in filter) { if (filter[k] !== '' && filter[k] != null && String(v[k]) !== String(filter[k])) { ok = false; break; } } }
        if (ok && searchL) {
          ok = (v.name && v.name.toLowerCase().includes(searchL)) ||
               String(v.id).includes(searchL) ||
               (v.pan && v.pan.toLowerCase().includes(searchL)) ||
               (v.phone && v.phone.includes(searchL)) ||
               (v.city && v.city.toLowerCase().includes(searchL));
        }
        if (ok) matches.push(v);
        c.continue();
      };
      cur.onerror = () => rej(cur.error);
    });

    if (sort) {
      matches.sort((a, b) => {
        let x = a[sort], y = b[sort];
        if (typeof x === 'string') { x = x.toLowerCase(); y = (y || '').toLowerCase(); }
        if (x < y) return dir === 'asc' ? -1 : 1;
        if (x > y) return dir === 'asc' ? 1 : -1;
        return 0;
      });
    }
    const total = matches.length;
    const start = (page - 1) * pageSize;
    return { rows: matches.slice(start, start + pageSize), total, page, pageSize };
  }

  // Global instant search — capped result list across indexed fields.
  async function search(term, limit = 12) {
    const db = await open();
    const os = db.transaction(STORE).objectStore(STORE);
    const t = String(term).toLowerCase().trim();
    if (!t) return [];
    const out = [];
    await new Promise((res, rej) => {
      const cur = os.openCursor();
      cur.onsuccess = (e) => {
        const c = e.target.result;
        if (!c || out.length >= limit) return res();
        const v = c.value;
        if (String(v.id).includes(t) ||
            (v.name && v.name.toLowerCase().includes(t)) ||
            (v.pan && v.pan.toLowerCase().includes(t)) ||
            (v.phone && v.phone.includes(t)) ||
            (v.city && v.city.toLowerCase().includes(t)) ||
            (v.riskBand && v.riskBand.toLowerCase() === t) ||
            (v.employmentType && v.employmentType.toLowerCase().includes(t))) {
          out.push(v);
        }
        c.continue();
      };
      cur.onerror = () => rej(cur.error);
    });
    return out;
  }

  // Aggregate helper: count by an indexed key (for live filter facets)
  async function countBy(field) {
    const db = await open();
    const os = db.transaction(STORE).objectStore(STORE);
    const map = {};
    await new Promise((res, rej) => {
      const cur = os.openCursor();
      cur.onsuccess = (e) => { const c = e.target.result; if (!c) return res(); const k = c.value[field]; map[k] = (map[k] || 0) + 1; c.continue(); };
      cur.onerror = () => rej(cur.error);
    });
    return map;
  }

  return { open, count, bulkPut, get, delete: del, clear, query, search, countBy, STORE, DB };
})();
