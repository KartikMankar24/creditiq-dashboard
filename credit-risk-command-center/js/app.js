// =============================================================================
//  app.js — per-page bootstrap. Each page sets window.PAGE = {key, init}.
//  app.js mounts the shell, loads core data, optionally hydrates rows, then
//  calls PAGE.init(root). Global `App`.
// =============================================================================
window.App = (function () {

  function showLoader(text = 'Initializing Command Center…') {
    let ov = document.getElementById('boot-loader');
    if (ov) return ov;
    ov = document.createElement('div');
    ov.id = 'boot-loader'; ov.className = 'loader-overlay';
    ov.innerHTML = `<div class="loader-logo">C</div>
      <div style="text-align:center">
        <div style="font-size:15px;font-weight:700;margin-bottom:4px">Credit Risk Command Center</div>
        <div class="loader-text" id="boot-text">${text}</div>
      </div>
      <div class="progress-track"><div class="progress-fill" id="boot-fill"></div></div>`;
    document.body.appendChild(ov);
    return ov;
  }
  function setProgress(pct, text) {
    const f = document.getElementById('boot-fill'); if (f) f.style.width = pct + '%';
    const t = document.getElementById('boot-text'); if (t && text) t.textContent = text;
  }
  function hideLoader() {
    const ov = document.getElementById('boot-loader');
    if (ov) { ov.classList.add('done'); setTimeout(() => ov.remove(), 450); }
  }

  async function boot(page) {
    Store.applyTheme();
    showLoader();
    const root = Shell.mount(page.key);

    try {
      setProgress(15, 'Loading portfolio aggregates…');
      await DATA.loadCore();
      setProgress(45, `Portfolio: ${DATA.manifest.rows.toLocaleString()} customers`);

      if (page.needsRows) {
        // Page needs row-level data up front (customers/profile) — hydrate now.
        await DATA.ensureRows((done, total, pct) => {
          setProgress(45 + pct * 0.5, `Loading customer records… ${done.toLocaleString()} / ${total.toLocaleString()}`);
        });
      }
      setProgress(96, 'Rendering…');
      await page.init(root);
      setProgress(100, 'Ready');
      setTimeout(hideLoader, 220);

      // Pages that don't block on rows still need them for search — hydrate in background.
      if (!page.needsRows) hydrateInBackground();
    } catch (e) {
      console.error(e);
      setProgress(100, 'Error — see console');
      const t = document.getElementById('boot-text');
      if (t) { t.style.color = 'var(--risk-red)';
        t.innerHTML = `Failed to load data.<br><span style="font-size:11px">Serve over http (e.g. <b>npx serve</b>) — file:// blocks fetch.</span>`; }
    }
  }

  // Background hydration: silent, non-blocking. Updates a tiny status pill.
  let _bgStarted = false;
  async function hydrateInBackground() {
    if (_bgStarted) return; _bgStarted = true;
    try {
      // With the SQLite backend there's nothing to hydrate — search hits the server.
      if (IDB.backend && (await IDB.backend()) === 'remote') { window.dispatchEvent(new Event('rows-ready')); return; }
      const have = await IDB.count();
      if (have >= (DATA.manifest?.rows || 1) * 0.95) { window.dispatchEvent(new Event('rows-ready')); return; }
      const pill = document.createElement('div'); pill.className = 'bg-hydrate';
      pill.innerHTML = `<span class="spinner" style="width:13px;height:13px"></span><span id="bg-h-txt">Loading search index…</span>`;
      document.body.appendChild(pill);
      await DATA.ensureRows((done, total, pct) => {
        const t = document.getElementById('bg-h-txt'); if (t) t.textContent = `Indexing customers… ${pct}%`;
      });
      pill.querySelector('.spinner')?.remove();
      pill.querySelector('#bg-h-txt').textContent = 'Search index ready';
      pill.classList.add('done');
      window.dispatchEvent(new Event('rows-ready'));
      setTimeout(() => pill.remove(), 2600);
    } catch (e) { console.warn('bg hydrate failed', e); }
  }

  function ready(page) {
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => boot(page));
    else boot(page);
  }

  return { ready, boot, showLoader, setProgress, hideLoader };
})();
