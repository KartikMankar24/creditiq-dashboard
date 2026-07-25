// Headless smoke test for the operational reframe — drives real Chrome.
// Verifies: Home command center (tiles + worklist), Work Queue hub, Underwriting
// queue + a real decision that persists & flips status, Fraud & Collections
// dialogs, Profile timeline, nav rename, and that Portfolio absorbed the charts.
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
page.on('response', (r) => { if (r.status() === 404) errors.push('HTTP404: ' + r.url()); });
async function waitGone(sel, t = 20000) { try { await page.waitForSelector(sel, { hidden: true, timeout: t }); return true; } catch { return false; } }

try {
  // start each run from a clean operational slate
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.evaluate(() => { localStorage.removeItem('crcc_cases'); localStorage.removeItem('crcc_audit'); localStorage.removeItem('crcc_edits'); localStorage.setItem('crcc_role', 'Admin'); });

  // ---------------- HOME (command center) ----------------
  console.log('\n[Home — Command Center]');
  await page.goto(BASE + '/', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await sleep(400);
  const tiles = await page.$$eval('#ho-tiles .action-tile', (e) => e.length);
  ok('action tiles render', tiles >= 5, tiles + ' tiles');
  const noCharts = await page.$$eval('canvas', (c) => c.length);
  ok('home has no charts (moved to Portfolio)', noCharts === 0, noCharts + ' canvases');
  await page.waitForSelector('#ho-worklist tr[data-cid]', { timeout: 15000 });
  const wl = await page.$$eval('#ho-worklist tr[data-cid]', (r) => r.length);
  ok('priority worklist populates', wl > 0, wl + ' cases');
  const navWork = await page.evaluate(() => [...document.querySelectorAll('.nav__item span')].some((s) => s.textContent === 'Work Queue'));
  ok('nav has Work Queue', navWork);
  const navUw = await page.evaluate(() => [...document.querySelectorAll('.nav__item span')].some((s) => s.textContent === 'Underwriting'));
  ok('nav renamed Decision Engine → Underwriting', navUw);

  // ---------------- UNDERWRITING QUEUE + real decision ----------------
  console.log('\n[Underwriting Queue — decision persists]');
  await page.goto(BASE + '/pages/decision-engine.html', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await page.waitForSelector('#uw-tbody tr[data-id]', { timeout: 15000 });
  const decId = await page.$eval('#uw-tbody tr[data-id]', (tr) => tr.dataset.id);
  await page.click(`#uw-tbody tr[data-id="${decId}"] [data-dec]`);
  await page.waitForSelector('.modal-back.show .workspace', { timeout: 8000 });
  ok('decision workspace opens', true, '#' + decId);
  // choose Approve, then submit
  await page.evaluate(() => { const c = [...document.querySelectorAll('[data-chips="dec"] .chip')].find((x) => x.dataset.v === 'Approve'); c.click(); });
  await sleep(200);
  await page.evaluate(() => { const ok = [...document.querySelectorAll('.modal-back.show .modal__foot .btn--primary')][0]; ok.click(); });
  await sleep(700);
  const persisted = await page.evaluate((id) => { const k = JSON.parse(localStorage.getItem('crcc_cases') || '{}'); return k['C-' + id + '-underwriting']; }, decId);
  ok('case persisted to localStorage', !!persisted, persisted ? persisted.status + '/' + persisted.disposition : 'missing');
  const statusFlipped = await page.evaluate(async (id) => { const r = await fetch('/api/customers/' + id); const c = await r.json(); return c.status; }, decId);
  ok('customer status flipped to Approved', statusFlipped === 'Approved', statusFlipped);
  const audited = await page.evaluate(() => (JSON.parse(localStorage.getItem('crcc_audit') || '[]')).some((a) => a.action === 'DECISION'));
  ok('DECISION written to audit trail', audited);

  // ---------------- WORK QUEUE hub ----------------
  console.log('\n[Work Queue hub]');
  await page.goto(BASE + '/pages/work.html', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await page.waitForSelector('#wq-tabs button', { timeout: 10000 });
  const tabs = await page.$$eval('#wq-tabs button', (b) => b.map((x) => x.textContent));
  ok('queue tabs present', tabs.includes('My Work') && tabs.includes('Underwriting'), tabs.join('/'));
  // switch to Underwriting tab, select first, assign to me
  await page.evaluate(() => { const b = [...document.querySelectorAll('#wq-tabs button')].find((x) => x.dataset.tab === 'underwriting'); b.click(); });
  await page.waitForSelector('#wq-tbody tr[data-cid]', { timeout: 15000 });
  await page.evaluate(() => { document.querySelector('#wq-tbody .wq-sel').click(); });
  await sleep(150);
  await page.click('#wq-assign');
  await sleep(500);
  const mineCount = await page.evaluate(() => { const k = JSON.parse(localStorage.getItem('crcc_cases') || '{}'); return Object.values(k).filter((c) => c.assignee === 'Admin').length; });
  ok('assign-to-me persists owner', mineCount >= 1, mineCount + ' mine');

  // ---------------- FRAUD dialog ----------------
  console.log('\n[Fraud Case Management]');
  await page.goto(BASE + '/pages/fraud.html', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await page.waitForSelector('#fr-tbody tr[data-id]', { timeout: 15000 });
  const frId = await page.$eval('#fr-tbody tr[data-id]', (tr) => tr.dataset.id);
  await page.click(`#fr-tbody tr[data-id="${frId}"] [data-inv]`);
  await page.waitForSelector('.modal-back.show .workspace', { timeout: 8000 });
  await page.evaluate(() => { const c = [...document.querySelectorAll('[data-chips="frd"] .chip')].find((x) => /Escalate/.test(x.dataset.v)); c.click(); });
  await sleep(150);
  await page.evaluate(() => { document.querySelector('.modal-back.show .modal__foot .btn--primary').click(); });
  await sleep(600);
  const frCase = await page.evaluate((id) => { const k = JSON.parse(localStorage.getItem('crcc_cases') || '{}'); return k['C-' + id + '-fraud']; }, frId);
  ok('fraud disposition persists (Escalated)', frCase && frCase.status === 'Escalated', frCase ? frCase.status : 'missing');

  // ---------------- COLLECTIONS PTP ----------------
  console.log('\n[Collections Worklist — PTP]');
  await page.goto(BASE + '/pages/collections.html', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await page.waitForSelector('#cl-tbody tr[data-id]', { timeout: 15000 });
  const clId = await page.$eval('#cl-tbody tr[data-id]', (tr) => tr.dataset.id);
  await page.click(`#cl-tbody tr[data-id="${clId}"] [data-act]`);
  await page.waitForSelector('.modal-back.show .workspace', { timeout: 8000 });
  await page.evaluate(() => { const c = [...document.querySelectorAll('[data-chips="col"] .chip')].find((x) => x.dataset.v === 'Promise to pay'); c.click(); });
  await sleep(200);
  await page.evaluate(() => { document.getElementById('col-ptp-date').value = '2026-07-01'; });
  await page.evaluate(() => { document.querySelector('.modal-back.show .modal__foot .btn--primary').click(); });
  await sleep(600);
  const ptp = await page.evaluate((id) => { const k = JSON.parse(localStorage.getItem('crcc_cases') || '{}'); const c = k['C-' + id + '-collections']; return c && c.meta && c.meta.ptp; }, clId);
  ok('promise-to-pay persists', !!ptp, ptp ? JSON.stringify(ptp) : 'missing');

  // ---------------- PROFILE timeline + contextual action ----------------
  console.log('\n[Profile — timeline]');
  await page.goto(BASE + '/pages/profile.html?id=' + decId, { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await page.waitForSelector('#prof-timeline', { timeout: 10000 });
  await sleep(300);
  const tl = await page.$$eval('#prof-timeline .timeline li', (l) => l.length);
  ok('decided customer shows timeline events', tl > 0, tl + ' events');

  // ---------------- PORTFOLIO absorbed charts ----------------
  console.log('\n[Portfolio — absorbed charts]');
  await page.goto(BASE + '/pages/portfolio.html', { waitUntil: 'networkidle2', timeout: 30000 });
  await waitGone('#boot-loader');
  await sleep(900);
  const pfCanvas = await page.$$eval('canvas', (c) => c.filter((x) => x.width > 0).length);
  ok('portfolio renders chart set', pfCanvas >= 8, pfCanvas + ' canvases');
  const hasFunnel = await page.evaluate(() => !!document.getElementById('pf-funnel') && !!document.getElementById('pf-monthly'));
  ok('migrated charts present (funnel + monthly)', hasFunnel);

  // ---------------- console ----------------
  console.log('\n[Console]');
  const real = errors.filter((e) => !/favicon/i.test(e));
  if (real.length) console.log('  captured:', JSON.stringify(real.slice(0, 6), null, 0));
  ok('no JS console errors', real.length === 0, real.slice(0, 2).join(' | ') || 'clean');

} catch (e) {
  ok('test harness completed', false, e.message);
} finally {
  await browser.close();
}

const failed = results.filter((r) => !r.c);
console.log(`\n${'='.repeat(52)}\n${results.length - failed.length}/${results.length} checks passed`);
if (failed.length) { console.log('FAILED:', failed.map((f) => f.n).join('; ')); process.exit(1); }
console.log('OPERATIONAL REFRAME VERIFIED ✓');
