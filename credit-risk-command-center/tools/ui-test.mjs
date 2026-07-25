// Headless UI smoke test — drives real Chrome against http://localhost:4321
// Verifies live page JS: charts render, Customers filter/sort/search/paginate,
// global search dropdown, and Profile load. Exits non-zero on any failure.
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
page.on('requestfailed', (r) => errors.push('REQFAIL: ' + r.url()));
page.on('response', (r) => { if (r.status() === 404) errors.push('HTTP404: ' + r.url()); });

async function waitGone(sel, t = 15000) { try { await page.waitForSelector(sel, { hidden: true, timeout: t }); return true; } catch { return false; } }

try {
  // ---------------- HOME (operational command center) ----------------
  console.log('\n[Home]');
  await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  const mode = await page.evaluate(() => IDB.backend());
  ok('IDB backend = remote', mode === 'remote', mode);
  const tiles = await page.$$eval('#ho-tiles .action-tile', (e) => e.length);
  ok('action tiles render', tiles >= 5, tiles + ' tiles');
  await page.waitForSelector('#ho-worklist tr[data-cid]', { timeout: 15000 });
  const wl = await page.$$eval('#ho-worklist tr[data-cid]', (r) => r.length);
  ok('priority worklist populates', wl > 0, wl + ' cases');

  // ---------------- CUSTOMERS ----------------
  console.log('\n[Customers]');
  await page.goto(BASE + '/pages/customers.html', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await page.waitForSelector('#tbody tr[data-id]', { timeout: 15000 });
  const firstRows = await page.$$eval('#tbody tr[data-id]', (rs) => rs.length);
  ok('initial rows load', firstRows > 0, firstRows + ' rows');
  const totalInfo = await page.$eval('#pginfo', (e) => e.innerText);
  const totalN = parseInt(totalInfo.replace(/[^\d]/g, '').slice(-6)) || 0;
  // ≥ baseline (CRUD/test-created applications may have grown the population)
  ok('pager shows full population', totalN >= 307511, totalInfo.replace(/\s+/g, ' '));

  // filter by risk band P4
  await page.select('#f-band', 'P4');
  await sleep(600);
  const p4info = await page.$eval('#pginfo', (e) => e.innerText);
  const p4N = parseInt(p4info.replace(/[^\d]/g, '').slice(-5)) || 0;
  ok('filter P4 narrows population', p4N > 5000 && p4N < 20000, p4info.replace(/\s+/g, ' '));
  const allP4 = await page.$$eval('#tbody tr[data-id] td:nth-child(8)', (tds) => tds.map((t) => t.innerText.trim()));
  ok('every visible row is P4', allP4.length > 0 && allP4.every((b) => b === 'P4'), allP4.slice(0, 3).join(','));

  // clear, then search
  await page.click('#f-clear');
  await sleep(500);
  await page.type('#f-search', 'sharma');
  await sleep(700);
  const sInfo = await page.$eval('#pginfo', (e) => e.innerText);
  const sRows = await page.$$eval('#tbody tr[data-id] .cell-name', (es) => es.map((e) => e.innerText));
  ok('search "sharma" filters', sRows.length > 0 && sRows.every((n) => /sharma/i.test(n)), sRows.slice(0, 3).join(', '));

  // sort by CIBIL asc via header click
  await page.click('#f-clear'); await sleep(400);
  await page.click('th[data-sort="cibil"]'); await sleep(600);
  const cibils = await page.$$eval('#tbody tr[data-id] td:nth-child(7)', (tds) => tds.map((t) => parseInt(t.innerText) || 0));
  const sortedAsc = cibils.every((v, i) => i === 0 || cibils[i - 1] <= v);
  ok('sort by CIBIL ascending', cibils.length > 0 && sortedAsc, cibils.slice(0, 6).join(','));

  // paginate to page 2
  const pg1First = await page.$eval('#tbody tr[data-id] .cell-id', (e) => e.innerText);
  await page.evaluate(() => { const b = [...document.querySelectorAll('#pgctrls [data-pg]')].find((x) => x.innerText === '2'); b && b.click(); });
  await sleep(600);
  const pg2First = await page.$eval('#tbody tr[data-id] .cell-id', (e) => e.innerText);
  ok('pagination changes rows', pg1First !== pg2First, `p1=${pg1First} p2=${pg2First}`);

  // ---------------- GLOBAL SEARCH ----------------
  console.log('\n[Global search]');
  await page.click('#global-search');
  await page.type('#global-search', 'Harsh');
  await sleep(700);
  const gResults = await page.$$eval('#search-results *', (es) => es.length);
  ok('global search dropdown populates', gResults > 0, gResults + ' nodes');

  // ---------------- PROFILE ----------------
  console.log('\n[Profile]');
  await page.goto(BASE + '/pages/profile.html?id=100002', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await sleep(800);
  const profHasName = await page.evaluate(() => /Harsh Verma/.test(document.body.innerText));
  ok('profile #100002 loads correct customer', profHasName, profHasName ? 'Harsh Verma' : 'not found');

  // ---------------- console errors ----------------
  console.log('\n[Console]');
  const realErrors = errors.filter((e) => !/favicon/i.test(e));
  if (realErrors.length) console.log('  captured:', JSON.stringify(realErrors, null, 0));
  ok('no JS console errors', realErrors.length === 0, realErrors.slice(0, 3).join(' | ') || 'clean');

} catch (e) {
  ok('test harness completed', false, e.message);
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.c);
console.log(`\n${'='.repeat(50)}\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.n).join('; ')); process.exit(1); }
console.log('ALL UI INTERACTIONS VERIFIED ✓');
