// Verifies the STATIC / preview-only deploy path (the mode Vercel serves):
// no API backend, no row shards — app must fall back to IndexedDB on preview.json,
// load the operational home, populate a queue, and work a case end-to-end.
import puppeteer from 'puppeteer-core';
const BASE = process.env.BASE || 'http://localhost:4321';
const CHROME = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const results = [];
const ok = (n, c, d = '') => { results.push({ n, c, d }); console.log(`  ${c ? '✓' : '✗'} ${n}${d ? ' — ' + d : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const browser = await puppeteer.launch({ executablePath: CHROME, headless: 'new', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 1440, height: 900 });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push('PAGEERROR: ' + e.message));
async function waitGone(s, t = 25000) { try { await page.waitForSelector(s, { hidden: true, timeout: t }); } catch {} }

try {
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.clear(); localStorage.setItem('crcc_role', 'Admin'); });
  await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 40000 });
  await waitGone('#boot-loader');
  await sleep(1500);

  const mode = await page.evaluate(() => IDB.backend());
  ok('backend falls back to local (no API)', mode === 'local', mode);
  const count = await page.evaluate(() => IDB.count());
  ok('IndexedDB hydrated from preview set', count > 500, count + ' rows');
  const tiles = await page.$$eval('#ho-tiles .action-tile', (e) => e.length);
  ok('command center renders', tiles >= 5, tiles + ' tiles');
  await page.waitForSelector('#ho-worklist tr[data-cid]', { timeout: 20000 });
  const wl = await page.$$eval('#ho-worklist tr[data-cid]', (r) => r.length);
  ok('priority worklist populates from preview', wl > 0, wl + ' cases');

  // work a case in static mode (writes go to IndexedDB)
  await page.goto(BASE + '/pages/decision-engine.html', { waitUntil: 'networkidle2', timeout: 40000 });
  await waitGone('#boot-loader');
  await page.waitForSelector('#uw-tbody tr[data-id]', { timeout: 20000 });
  const id = await page.$eval('#uw-tbody tr[data-id]', (tr) => tr.dataset.id);
  await page.click(`#uw-tbody tr[data-id="${id}"] [data-dec]`);
  await page.waitForSelector('.modal-back.show .workspace', { timeout: 8000 });
  await page.evaluate(() => { [...document.querySelectorAll('[data-chips="dec"] .chip')].find((x) => x.dataset.v === 'Approve').click(); });
  await sleep(150);
  await page.evaluate(() => document.querySelector('.modal-back.show .modal__foot .btn--primary').click());
  await sleep(600);
  const flipped = await page.evaluate((cid) => IDB.get(cid).then((c) => c.status), id);
  ok('decision persists in static mode', flipped === 'Approved', flipped);

  // Benign: Chrome logs a network 404 for absent optional shards in preview mode.
  // The loader catches these and stops after the first miss (≤2, not 31).
  const benign404 = errors.filter((e) => /Failed to load resource.*404/i.test(e));
  const real = errors.filter((e) => !/favicon/i.test(e) && !/Failed to load resource.*404/i.test(e));
  // Two pages load in this test; each makes at most one shard probe before the
  // loader bails. Anything well under the 31-shard count proves early-stop works.
  ok('graceful early-stop (≪31 shard probes)', benign404.length <= 6, benign404.length + ' resource 404s across 2 pages');
  if (real.length) console.log('  captured:', JSON.stringify(real.slice(0, 5)));
  ok('no real JS errors/exceptions', real.length === 0, real.slice(0, 2).join(' | ') || 'clean');
} catch (e) { ok('harness completed', false, e.message); }
finally { await browser.close(); }

const failed = results.filter((r) => !r.c);
console.log(`\n${'='.repeat(48)}\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.n).join('; ')); process.exit(1); }
console.log('STATIC / PREVIEW-ONLY DEPLOY VERIFIED ✓');
