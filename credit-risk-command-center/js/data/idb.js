// =============================================================================
//  idb.js — data access layer (global `IDB`).
//
//  FAST PATH (default): proxies every call to the SQLite-backed REST server
//  (tools/server.mjs). Queries over all 307k rows return in a few ms and the
//  browser never downloads or stores the full dataset.
//
//  FALLBACK: if the server is unreachable (app opened as a static site with no
//  backend), it transparently switches to the original in-browser IndexedDB
//  engine, preserved as `IDBLocal` in idb.local.js. Every page keeps working.
//
//  The public surface is identical to the old engine, so no page changed:
//    open, count, bulkPut, get, delete, clear, query, search, countBy, STORE, DB
// =============================================================================
window.IDB = (function () {
  const ROOT = location.pathname.includes('/pages/') ? '../' : './';
  const API = ROOT + 'api';
  const STORE = 'customers';
  const DB = 'crcc';

  let mode = null;            // 'remote' | 'local' (decided on first health check)
  let _probe = null;

  // ---- backend detection (cached) ----
  async function backend() {
    if (mode) return mode;
    if (_probe) return _probe;
    // Static deploy (no Node backend): config.js sets CRCC_MODE='static', so we
    // skip the /api/health probe entirely — no failed request, no console 404 —
    // and serve everything from the in-browser IndexedDB engine (preview set).
    if (window.CRCC_MODE === 'static') { mode = 'local'; return mode; }
    _probe = (async () => {
      try {
        const r = await fetch(API + '/health', { cache: 'no-store' });
        if (r.ok) { mode = 'remote'; console.info('[IDB] SQLite backend online — fast mode'); return mode; }
      } catch (_) { /* fall through */ }
      mode = 'local';
      console.info('[IDB] No backend detected — using in-browser IndexedDB engine');
      return mode;
    })();
    return _probe;
  }
  function isRemote() { return mode === 'remote'; }

  async function jpost(path, body) {
    const r = await fetch(API + path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    if (!r.ok) throw new Error('API ' + path + ' → ' + r.status);
    return r.json();
  }
  async function jget(path) {
    const r = await fetch(API + path);
    if (!r.ok) throw new Error('API ' + path + ' → ' + r.status);
    return r.json();
  }

  // ---------------------------------------------------------------------------
  //  Public API — each method tries remote, falls back to IDBLocal on failure.
  // ---------------------------------------------------------------------------
  async function count() {
    if (await backend() === 'remote') {
      try { return (await jget('/count')).count; } catch (e) { return demote(e, () => IDBLocal.count()); }
    }
    return IDBLocal.count();
  }

  async function query(opts = {}) {
    if (await backend() === 'remote') {
      try { return await jpost('/query', opts); } catch (e) { return demote(e, () => IDBLocal.query(opts)); }
    }
    return IDBLocal.query(opts);
  }

  async function get(id) {
    if (await backend() === 'remote') {
      try {
        const r = await fetch(API + '/customers/' + Number(id));
        if (r.status === 404) return undefined;
        if (!r.ok) throw new Error('get ' + r.status);
        return await r.json();
      } catch (e) { return demote(e, () => IDBLocal.get(id)); }
    }
    return IDBLocal.get(id);
  }

  async function search(term, limit = 12) {
    if (await backend() === 'remote') {
      try { return await jget('/search?q=' + encodeURIComponent(term || '') + '&limit=' + limit); }
      catch (e) { return demote(e, () => IDBLocal.search(term, limit)); }
    }
    return IDBLocal.search(term, limit);
  }

  async function countBy(field) {
    if (await backend() === 'remote') {
      try { return await jget('/countBy?field=' + encodeURIComponent(field)); }
      catch (e) { return demote(e, () => IDBLocal.countBy(field)); }
    }
    return IDBLocal.countBy(field);
  }

  // Create / update. Mirrors old bulkPut(rows[]) signature; also used for single edits.
  async function bulkPut(rows) {
    const arr = Array.isArray(rows) ? rows : [rows];
    if (await backend() === 'remote') {
      try { for (const rec of arr) await jpost('/customers', rec); return arr.length; }
      catch (e) { return demote(e, () => IDBLocal.bulkPut(arr)); }
    }
    return IDBLocal.bulkPut(arr);
  }

  async function del(id) {
    if (await backend() === 'remote') {
      try {
        const r = await fetch(API + '/customers/' + Number(id), { method: 'DELETE' });
        if (!r.ok) throw new Error('delete ' + r.status);
        return (await r.json()).deleted;
      } catch (e) { return demote(e, () => IDBLocal.delete(id)); }
    }
    return IDBLocal.delete(id);
  }

  // clear()/open()/STORE are IndexedDB-specific; in remote mode they are no-ops
  // or delegate locally so legacy callers don't break.
  async function clear() { return isRemote() ? undefined : IDBLocal.clear(); }
  async function open() { return IDBLocal.open(); }   // only crud.js delete path used this; now uses del()

  // If a remote call fails mid-session, permanently demote to local so we don't
  // keep paying failed round-trips, then satisfy the call locally.
  function demote(err, localFn) {
    console.warn('[IDB] remote call failed, switching to local engine:', err.message);
    mode = 'local';
    return localFn();
  }

  return { open, count, bulkPut, get, delete: del, clear, query, search, countBy, backend, isRemote, STORE, DB };
})();
