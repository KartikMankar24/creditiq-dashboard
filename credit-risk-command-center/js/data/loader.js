// =============================================================================
//  loader.js — loads aggregates + preview, hydrates IndexedDB from shards.
//  Exposes global `DATA` with: aggregates, manifest, ready (promise),
//  and ensureRows() that guarantees IDB is populated (one-time, cached).
//
//  // API INTEGRATION POINT:
//  In production, replace the static fetch() calls below with REST calls:
//    GET /api/aggregates           -> aggregates.json
//    GET /api/customers?page&size  -> server-side paged rows (skip IDB hydration)
//    GET /api/customers/:id        -> single customer
//  The rest of the app talks only to IDB.query()/IDB.get(), so swapping the
//  loader to proxy a backend keeps every page unchanged.
// =============================================================================
window.DATA = (function () {
  // Resolve data dir relative to page location (root vs /pages/*).
  const ROOT = location.pathname.includes('/pages/') ? '../' : './';
  const HYDRATED_KEY = 'crcc_hydrated_v1';

  let aggregates = null, manifest = null, preview = null;
  let _readyResolve;
  const ready = new Promise((r) => (_readyResolve = r));

  async function loadCore() {
    const [agg, man] = await Promise.all([
      fetch(ROOT + 'data/aggregates.json').then((r) => r.json()),
      fetch(ROOT + 'data/manifest.json').then((r) => r.json()).catch(() => ({ rows: 0, shards: 0 })),
    ]);
    aggregates = agg; manifest = man;
    _readyResolve({ aggregates, manifest });
    return aggregates;
  }

  async function loadPreview() {
    if (preview) return preview;
    preview = await fetch(ROOT + 'data/preview.json').then((r) => r.json()).catch(() => []);
    return preview;
  }

  // Make sure the data the UI needs is available. onProgress(done, total, pct).
  async function ensureRows(onProgress) {
    // Remote SQLite backend: every row lives on the server and queries hit the
    // API directly, so there is nothing to hydrate — return instantly.
    if (IDB.backend && (await IDB.backend()) === 'remote') {
      const n = manifest?.rows || 0;
      onProgress && onProgress(n, n, 100);
      return n;
    }
    // Static / no-backend mode: run on the bundled preview set. We deliberately do
    // NOT stream row shards from the browser — on a static deploy they aren't
    // shipped (so each fetch would 404 and spam the console), and the full 307k
    // dataset is served by `node tools/server.mjs` instead. Seeding is idempotent.
    const pv = await loadPreview();
    const have = await IDB.count();
    if (pv.length && have < pv.length) await IDB.bulkPut(pv);
    localStorage.setItem(HYDRATED_KEY, '1');
    const n = await IDB.count();
    onProgress && onProgress(n, n, 100);
    return n;
  }

  async function resetRows() {
    await IDB.clear();
    localStorage.removeItem(HYDRATED_KEY);
  }

  return {
    get aggregates() { return aggregates; },
    get manifest() { return manifest; },
    get preview() { return preview; },
    ready, loadCore, loadPreview, ensureRows, resetRows, ROOT,
  };
})();
