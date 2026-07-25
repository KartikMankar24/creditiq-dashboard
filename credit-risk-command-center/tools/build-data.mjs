// =============================================================================
//  Enterprise Credit Risk Command Center — Build-time Data Processor
// -----------------------------------------------------------------------------
//  Streams the REAL Kaggle "Home Credit Default Risk" application_train.csv
//  (307,511 rows) straight out of the zip (nothing extracted to disk), derives
//  a digital-lender (Indian fintech) schema from real signals, synthesizes only
//  the legally-impossible PII, and emits:
//     data/aggregates.json   — every KPI + chart series over ALL rows (tiny)
//     data/preview.json      — ~2,000 stratified rows for instant first paint
//     data/rows/shard-NNN.json — full per-customer records, 10k/shard (→ IndexedDB)
//
//  Run once:  node tools/build-data.mjs
// =============================================================================

import { spawn } from 'node:child_process';
import readline from 'node:readline';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT  = path.resolve(__dirname, '..');
const DATA_DIR = path.join(PROJECT, 'data');
const ROWS_DIR = path.join(DATA_DIR, 'rows');

// The source zip lives one level up from the project folder, under Dataset/.
const ZIP = path.resolve(PROJECT, '..', 'Dataset', 'home-credit-default-risk.zip');
const CSV_MEMBER = 'application_train.csv';

const SHARD_SIZE = 10000;
const PREVIEW_TARGET = 2000;

fs.mkdirSync(ROWS_DIR, { recursive: true });

// ---------------------------------------------------------------------------
//  Tiny deterministic PRNG (mulberry32) seeded by customer id — so every run
//  produces the SAME synthetic PII / behavioural fields. Reproducible builds.
// ---------------------------------------------------------------------------
function rng(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const pick = (r, arr) => arr[Math.floor(r() * arr.length)];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const round = (v, d = 0) => { const p = 10 ** d; return Math.round(v * p) / p; };

// ---------------------------------------------------------------------------
//  Synthetic PII pools (Indian)
// ---------------------------------------------------------------------------
const FIRST_M = ['Aarav','Vivaan','Aditya','Vihaan','Arjun','Sai','Reyansh','Krishna','Ishaan','Rohan','Karan','Rahul','Amit','Vikram','Suresh','Rajesh','Manish','Deepak','Ankit','Nikhil','Pranav','Harsh','Yash','Kabir','Dhruv','Gaurav','Siddharth','Varun','Aakash','Tarun'];
const FIRST_F = ['Aanya','Aadhya','Diya','Saanvi','Pari','Ananya','Riya','Isha','Priya','Neha','Pooja','Kavya','Sneha','Anjali','Divya','Shreya','Meera','Nisha','Swati','Ritu','Aishwarya','Kritika','Tanvi','Sakshi','Naina','Ishita','Payal','Bhavna','Sonal','Rashmi'];
const SURNAMES = ['Sharma','Verma','Gupta','Kumar','Singh','Patel','Reddy','Nair','Iyer','Rao','Mehta','Joshi','Desai','Shah','Kapoor','Malhotra','Chopra','Bose','Das','Banerjee','Mukherjee','Pillai','Menon','Naidu','Agarwal','Bhat','Chauhan','Yadav','Mishra','Tiwari'];

// (city, tier) — tier drives city-tier analytics
const CITIES = [
  ['Mumbai',1],['Delhi',1],['Bengaluru',1],['Hyderabad',1],['Chennai',1],['Kolkata',1],['Pune',1],['Ahmedabad',1],
  ['Jaipur',2],['Lucknow',2],['Indore',2],['Bhopal',2],['Nagpur',2],['Surat',2],['Coimbatore',2],['Kochi',2],['Visakhapatnam',2],['Chandigarh',2],
  ['Guwahati',3],['Ranchi',3],['Raipur',3],['Jodhpur',3],['Madurai',3],['Hubli',3],['Bareilly',3],['Aligarh',3],['Gorakhpur',3],['Nashik',3],
];
const LOAN_PURPOSES = ['Personal Loan','Home Renovation','Medical Emergency','Education','Vehicle Purchase','Business Working Capital','Debt Consolidation','Wedding','Travel','Consumer Durable'];

function panFor(r) {
  const L = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';
  let p = '';
  for (let i = 0; i < 5; i++) p += L[Math.floor(r() * 26)];
  p += String(Math.floor(1000 + r() * 9000));
  p += L[Math.floor(r() * 26)];
  return p;
}
function phoneFor(r) {
  const lead = pick(r, ['9','8','7','6']);
  let n = lead;
  for (let i = 0; i < 9; i++) n += Math.floor(r() * 10);
  return n;
}

// Map Home Credit OCCUPATION / INCOME_TYPE → digital-lender employment buckets
function employmentType(occupation, incomeType, daysEmployed) {
  if (incomeType === 'Pensioner' || daysEmployed === 365243) return 'Retired / Pensioner';
  if (incomeType === 'State servant') return 'Government Employee';
  if (incomeType === 'Commercial associate') return 'Private — Salaried';
  if (incomeType === 'Businessman') return 'Self-Employed (Business)';
  if (incomeType === 'Student') return 'Student';
  if (occupation === 'Drivers' || occupation === 'Laborers' || occupation === 'Cooking staff' || occupation === 'Cleaning staff' || occupation === 'Low-skill Laborers' || occupation === 'Waiters/barmen staff') return 'Self-Employed (Gig)';
  if (occupation === 'Accountants' || occupation === 'Managers' || occupation === 'Core staff' || occupation === 'HR staff' || occupation === 'IT staff' || occupation === 'High skill tech staff') return 'Private — Salaried';
  return 'Private — Salaried';
}

// ---------------------------------------------------------------------------
//  RFC-ish CSV line parser (handles quoted fields w/ embedded commas + "")
// ---------------------------------------------------------------------------
function parseLine(line) {
  const out = [];
  let cur = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; }
      else cur += c;
    } else {
      if (c === '"') q = true;
      else if (c === ',') { out.push(cur); cur = ''; }
      else cur += c;
    }
  }
  out.push(cur);
  return out;
}

// ---------------------------------------------------------------------------
//  Aggregators
// ---------------------------------------------------------------------------
function newHist(min, max, bins, labelFn) {
  return { min, max, bins, counts: new Array(bins).fill(0), labelFn };
}
function addHist(h, v) {
  if (v == null || isNaN(v)) return;
  let i = Math.floor(((v - h.min) / (h.max - h.min)) * h.bins);
  i = clamp(i, 0, h.bins - 1);
  h.counts[i]++;
}
function histOut(h) {
  const labels = [];
  const step = (h.max - h.min) / h.bins;
  for (let i = 0; i < h.bins; i++) labels.push(h.labelFn(h.min + i * step, h.min + (i + 1) * step));
  return { labels, counts: h.counts };
}
const inr = (lo, hi) => `₹${(lo/1e5).toFixed(1)}L–${(hi/1e5).toFixed(1)}L`;

const A = {
  customers: 0, approved: 0, rejected: 0, underReview: 0,
  defaults: 0, fraud: 0,
  sumCibil: 0, sumRisk: 0, sumDP: 0, sumEL: 0, sumCredit: 0, sumIncome: 0, sumRevenue: 0,
  riskBand: { P1: 0, P2: 0, P3: 0, P4: 0, P5: 0 },
  bandDefaults: { P1: 0, P2: 0, P3: 0, P4: 0, P5: 0 },
  bandCredit: { P1: 0, P2: 0, P3: 0, P4: 0, P5: 0 },
  bandEL: { P1: 0, P2: 0, P3: 0, P4: 0, P5: 0 },
  segments: {},                 // customer segment → count
  purpose: {},                  // loan purpose → count
  cityTier: { 1: { n: 0, def: 0, credit: 0 }, 2: { n: 0, def: 0, credit: 0 }, 3: { n: 0, def: 0, credit: 0 } },
  employment: {},               // employment type → { n, def }
  dpd: { 'Current': 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 },
  dpdRecovery: { 'Current': 0, '1-30': 0, '31-60': 0, '61-90': 0, '90+': 0 },
  fraudBuckets: { Low: 0, Medium: 0, High: 0, Critical: 0 },
  funnel: { applied: 0, screened: 0, eligible: 0, approved: 0, disbursed: 0 },
  income: newHist(0, 4_000_000, 16, inr),
  loanAmt: newHist(0, 5_000_000, 16, inr),
  cibilHist: newHist(300, 900, 12, (a, b) => `${Math.round(a)}-${Math.round(b)}`),
  vintage: {},                  // vintage year-bucket → count
  monthly: {},                  // YYYY-MM → { apps, approved, defaults, volume }
};

const SEG_OF = (income, cibil) => {
  if (income >= 400_000 && cibil >= 760) return 'Prime — Affluent';
  if (cibil >= 740) return 'Prime';
  if (cibil >= 670) return 'Near-Prime';
  if (cibil >= 600) return 'Sub-Prime';
  return 'Deep Sub-Prime';
};
const RATE_OF = (band) => ({ P1: 0.12, P2: 0.15, P3: 0.18, P4: 0.22, P5: 0.28 }[band]);

// ---------------------------------------------------------------------------
//  Per-row transform: raw Home Credit cols → fintech customer record
// ---------------------------------------------------------------------------
const COL = { // 0-indexed positions we use
  ID: 0, TARGET: 1, CONTRACT: 2, GENDER: 3, OWN_CAR: 4, OWN_REALTY: 5, CHILDREN: 6,
  INCOME: 7, CREDIT: 8, ANNUITY: 9, GOODS: 10, INCOME_TYPE: 12, EDU: 13, FAMILY: 14, HOUSING: 15,
  DAYS_BIRTH: 17, DAYS_EMPLOYED: 18, DAYS_REG: 19, OWN_CAR_AGE: 21,
  FLAG_MOBIL: 22, FLAG_EMP_PHONE: 23, FLAG_WORK_PHONE: 24, FLAG_PHONE: 26, FLAG_EMAIL: 27,
  OCCUPATION: 28, FAM_MEMBERS: 29, REGION_RATING: 30,
  REG_NOT_LIVE: 37, REG_NOT_WORK: 38, LIVE_NOT_WORK: 39, ORG: 40,
  EXT1: 41, EXT2: 42, EXT3: 43,
};
const num = (v) => { const n = parseFloat(v); return isNaN(n) ? null : n; };

function transform(f) {
  const id = parseInt(f[COL.ID], 10);
  const r = rng(id);
  const target = parseInt(f[COL.TARGET], 10) || 0;

  // --- real signals ---
  const e1 = num(f[COL.EXT1]), e2 = num(f[COL.EXT2]), e3 = num(f[COL.EXT3]);
  const exts = [e1, e2, e3].filter((x) => x != null);
  const extBlend = exts.length ? exts.reduce((a, b) => a + b, 0) / exts.length : 0.45;

  const income = clamp(Math.round((num(f[COL.INCOME]) || 0) ), 0, 50_000_000);
  const credit = Math.round(num(f[COL.CREDIT]) || 0);
  const annuity = Math.round(num(f[COL.ANNUITY]) || 0);
  const daysBirth = num(f[COL.DAYS_BIRTH]) || -12000;
  const daysEmp = num(f[COL.DAYS_EMPLOYED]);
  const age = clamp(Math.floor(-daysBirth / 365), 18, 90);
  const tenureYrs = daysEmp === 365243 || daysEmp == null ? 0 : clamp(round(-daysEmp / 365, 1), 0, 50);

  const gender = f[COL.GENDER] === 'F' ? 'F' : 'M';
  const occupation = f[COL.OCCUPATION] || '';
  const incomeType = f[COL.INCOME_TYPE] || '';
  const empType = employmentType(occupation, incomeType, daysEmp);

  // --- CIBIL from real EXT_SOURCE blend (300–900) ---
  const cibil = clamp(Math.round(300 + extBlend * 600 + (r() - 0.5) * 30), 300, 900);

  // --- PD: model-style score from real features (monotonic in 1-extBlend).
  //     Calibrated so mean PD ≈ 0.11 and good EXT_SOURCE → ~0.02, poor → ~0.4. ---
  const logit = 0.05 - 4.5 * extBlend + (r() - 0.5) * 0.7;
  const defaultProb = clamp(round(1 / (1 + Math.exp(-logit)), 4), 0.005, 0.97);
  const riskScore = Math.round(defaultProb * 100);

  // --- risk band (digital-lender P1..P5) ---
  const band = defaultProb < 0.08 ? 'P1' : defaultProb < 0.18 ? 'P2' : defaultProb < 0.32 ? 'P3' : defaultProb < 0.50 ? 'P4' : 'P5';
  const bandLabel = { P1: 'Very Low', P2: 'Low', P3: 'Medium', P4: 'High', P5: 'Very High' }[band];

  // --- ratios (AMT_ANNUITY is already an ANNUAL payment in this dataset) ---
  const dti = income > 0 ? clamp(round(annuity / income, 3), 0, 5) : 0;
  const lti = income > 0 ? clamp(round(credit / income, 2), 0, 50) : 0;
  const creditUtil = clamp(round(0.25 + (1 - extBlend) * 0.55 + (r() - 0.5) * 0.2, 2), 0.02, 0.99);

  // --- fraud: anomaly from real flag columns + outliers ---
  let fr = 0;
  if (parseInt(f[COL.REG_NOT_LIVE], 10)) fr += 0.18;
  if (parseInt(f[COL.REG_NOT_WORK], 10)) fr += 0.10;
  if (parseInt(f[COL.LIVE_NOT_WORK], 10)) fr += 0.08;
  if (parseInt(f[COL.FLAG_EMP_PHONE], 10) === 0) fr += 0.06;
  if (parseInt(f[COL.FLAG_MOBIL], 10) === 0) fr += 0.20;
  if (income > 0 && lti > 8) fr += 0.12;            // credit wildly exceeds income
  if (daysEmp === 365243 && incomeType !== 'Pensioner') fr += 0.15; // employment anomaly
  if (age < 23 && credit > 1_000_000) fr += 0.10;
  fr += (r() - 0.5) * 0.06;
  const fraudProb = clamp(round(fr, 3), 0.002, 0.98);
  const fraudFlag = fraudProb >= 0.4 ? 1 : 0;
  const fraudBucket = fraudProb >= 0.5 ? 'Critical' : fraudProb >= 0.35 ? 'High' : fraudProb >= 0.2 ? 'Medium' : 'Low';

  // sub-scores shown on profile
  const deviceRisk = clamp(Math.round(fraudProb * 70 + r() * 30), 1, 100);
  const geoRisk = clamp(Math.round((parseInt(f[COL.REG_NOT_LIVE], 10) ? 55 : 15) + r() * 35), 1, 100);
  const identityRisk = clamp(Math.round(fraudProb * 60 + (parseInt(f[COL.FLAG_EMAIL], 10) ? 0 : 20) + r() * 25), 1, 100);
  const digitalTrust = clamp(100 - Math.round(fraudProb * 80 + r() * 15), 1, 100);
  const bureauRisk = clamp(Math.round((900 - cibil) / 6 + (r() - 0.5) * 8), 1, 100);
  const syntheticId = (identityRisk > 65 && deviceRisk > 60) ? 1 : 0;

  // --- decision / status from policy (approve ~55% / review ~30% / reject ~15%) ---
  let status;
  if (fraudFlag || defaultProb >= 0.45 || dti > 0.60) status = 'Rejected';
  else if (defaultProb >= 0.22 || dti > 0.45 || cibil < 580) status = 'Under Review';
  else status = 'Approved';

  // --- collections / DPD (only meaningful for booked accounts) ---
  const roll = r();
  let dpd = 'Current', latePayments = 0;
  if (status !== 'Rejected') {
    const pressure = defaultProb + (target ? 0.25 : 0);
    if (pressure > 0.6 && roll < 0.5) dpd = '90+';
    else if (pressure > 0.45 && roll < 0.5) dpd = '61-90';
    else if (pressure > 0.32 && roll < 0.55) dpd = '31-60';
    else if (pressure > 0.2 && roll < 0.6) dpd = '1-30';
    else dpd = 'Current';
    latePayments = dpd === 'Current' ? Math.floor(r() * 2) : clamp(Math.round(pressure * 10 + r() * 3), 1, 12);
  }
  const recoveryRate = dpd === 'Current' ? 1 : clamp(round(0.85 - defaultProb * 0.7 + (r() - 0.5) * 0.15, 2), 0.05, 0.98);

  // --- economics ---
  const rate = RATE_OF(band);
  const lgd = 0.45;
  const expectedLoss = Math.round(defaultProb * lgd * credit);
  const revenue = status === 'Approved' ? Math.round(credit * rate) : 0;

  // --- PII (synthetic, deterministic) ---
  const first = gender === 'F' ? pick(r, FIRST_F) : pick(r, FIRST_M);
  const name = `${first} ${pick(r, SURNAMES)}`;
  const [city, tier] = pick(r, CITIES);
  const purpose = pick(r, LOAN_PURPOSES);
  const segment = SEG_OF(income, cibil);

  // --- synthetic but plausible application date (last 24 months) ---
  const monthsAgo = Math.floor(r() * 24);
  const base = new Date(2026, 5, 1);            // Jun 2026 reference
  const d = new Date(base.getFullYear(), base.getMonth() - monthsAgo, 1 + Math.floor(r() * 27));
  const appDate = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
  const vintageYrs = clamp(round(-(num(f[COL.DAYS_REG]) || -1000) / 365, 1), 0, 40);
  const vintageBucket = vintageYrs < 1 ? '<1 yr' : vintageYrs < 3 ? '1-3 yr' : vintageYrs < 5 ? '3-5 yr' : vintageYrs < 10 ? '5-10 yr' : '10+ yr';

  const rec = {
    id, name, gender, age,
    phone: phoneFor(r), pan: panFor(r), city, cityTier: tier,
    email: `${first.toLowerCase()}.${id}@example.in`,
    employmentType: empType, occupation: occupation || '—', incomeType,
    education: f[COL.EDU] || '—', familyStatus: f[COL.FAMILY] || '—', housing: f[COL.HOUSING] || '—',
    children: parseInt(f[COL.CHILDREN], 10) || 0, famMembers: Math.round(num(f[COL.FAM_MEMBERS]) || 1),
    tenureYrs, organization: f[COL.ORG] || '—',
    income, loanAmount: credit, annuity, goodsPrice: Math.round(num(f[COL.GOODS]) || 0),
    contractType: f[COL.CONTRACT] || 'Cash loans', loanPurpose: purpose,
    cibil, riskScore, defaultProb, riskBand: band, riskBandLabel: bandLabel,
    dti, lti, creditUtil, latePayments, dpdBucket: dpd,
    fraudProb, fraudFlag, fraudBucket, syntheticId,
    deviceRisk, geoRisk, identityRisk, bureauRisk, digitalTrust,
    expectedLoss, intRate: rate, revenue, recoveryRate,
    status, segment, appDate, vintageYrs, vintageBucket,
    extBlend: round(extBlend, 3), actualDefault: target,
    ownCar: f[COL.OWN_CAR] === 'Y' ? 1 : 0, ownRealty: f[COL.OWN_REALTY] === 'Y' ? 1 : 0,
  };

  // --- fold into aggregates ---
  A.customers++;
  A.sumCibil += cibil; A.sumRisk += riskScore; A.sumDP += defaultProb;
  A.sumEL += expectedLoss; A.sumCredit += credit; A.sumIncome += income; A.sumRevenue += revenue;
  if (status === 'Approved') A.approved++; else if (status === 'Rejected') A.rejected++; else A.underReview++;
  if (target) A.defaults++;
  if (fraudFlag) A.fraud++;
  A.riskBand[band]++; A.bandCredit[band] += credit; A.bandEL[band] += expectedLoss;
  if (target) A.bandDefaults[band]++;
  A.segments[segment] = (A.segments[segment] || 0) + 1;
  A.purpose[purpose] = (A.purpose[purpose] || 0) + 1;
  A.cityTier[tier].n++; A.cityTier[tier].credit += credit; if (target) A.cityTier[tier].def++;
  A.employment[empType] = A.employment[empType] || { n: 0, def: 0 };
  A.employment[empType].n++; if (target) A.employment[empType].def++;
  A.dpd[dpd]++; A.dpdRecovery[dpd] += recoveryRate;
  A.fraudBuckets[fraudBucket]++;
  A.funnel.applied++;
  if (cibil >= 580) A.funnel.screened++;
  if (status !== 'Rejected') A.funnel.eligible++;
  if (status === 'Approved') { A.funnel.approved++; A.funnel.disbursed++; }
  addHist(A.income, income); addHist(A.loanAmt, credit); addHist(A.cibilHist, cibil);
  A.vintage[vintageBucket] = (A.vintage[vintageBucket] || 0) + 1;
  A.monthly[ym] = A.monthly[ym] || { apps: 0, approved: 0, defaults: 0, volume: 0 };
  A.monthly[ym].apps++; if (status === 'Approved') { A.monthly[ym].approved++; A.monthly[ym].volume += credit; }
  if (target) A.monthly[ym].defaults++;

  return rec;
}

// ---------------------------------------------------------------------------
//  Stream the CSV out of the zip → transform → shard
// ---------------------------------------------------------------------------
console.log(`[build] source: ${ZIP}`);
if (!fs.existsSync(ZIP)) { console.error(`[build] ERROR: zip not found at ${ZIP}`); process.exit(1); }

const child = spawn('unzip', ['-p', ZIP, CSV_MEMBER]);
child.on('error', (e) => { console.error('[build] unzip failed:', e.message); process.exit(1); });
const rl = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });

let header = null, n = 0, shardIdx = 0, shardBuf = [];
const preview = [];
let previewEvery = 154;             // ≈ 307511 / 2000

function flushShard(final = false) {
  if (shardBuf.length === 0 && !final) return;
  if (shardBuf.length === 0) return;
  const file = path.join(ROWS_DIR, `shard-${String(shardIdx).padStart(3, '0')}.json`);
  fs.writeFileSync(file, JSON.stringify(shardBuf));
  shardIdx++; shardBuf = [];
}

rl.on('line', (line) => {
  if (!header) { header = parseLine(line); return; }
  if (!line) return;
  const f = parseLine(line);
  if (f.length < 44) return;
  const rec = transform(f);
  shardBuf.push(rec);
  if (rec.id % previewEvery === 0 && preview.length < PREVIEW_TARGET) preview.push(rec);
  n++;
  if (shardBuf.length >= SHARD_SIZE) flushShard();
  if (n % 50000 === 0) process.stdout.write(`\r[build] processed ${n.toLocaleString()} rows…`);
});

rl.on('close', () => {
  flushShard(true);
  process.stdout.write(`\r[build] processed ${n.toLocaleString()} rows. ✓            \n`);
  writeAggregates();
  // pad preview if sampling under-shot
  fs.writeFileSync(path.join(DATA_DIR, 'preview.json'), JSON.stringify(preview));
  const manifest = { rows: n, shards: shardIdx, shardSize: SHARD_SIZE, generated: '2026-06-10', source: 'Home Credit Default Risk — application_train.csv' };
  fs.writeFileSync(path.join(DATA_DIR, 'manifest.json'), JSON.stringify(manifest, null, 2));

  const defaultRate = (A.defaults / A.customers);
  console.log(`[build] shards=${shardIdx}  preview=${preview.length}`);
  console.log(`[build] rows=${n}  defaultRate=${defaultRate.toFixed(4)}  fraudRate=${(A.fraud / A.customers).toFixed(4)}`);
  console.log(`[build] approved=${A.approved} review=${A.underReview} rejected=${A.rejected}`);
  console.log(`[build] avgCibil=${Math.round(A.sumCibil / A.customers)}  totalVolume=₹${(A.sumCredit / 1e7).toFixed(0)}Cr`);
  console.log('[build] DONE → data/aggregates.json, data/preview.json, data/rows/, data/manifest.json');
});

function pctMap(obj, total) { const o = {}; for (const k in obj) o[k] = round((obj[k] / total) * 100, 2); return o; }

function writeAggregates() {
  const total = A.customers;
  const monthsSorted = Object.keys(A.monthly).sort();
  const out = {
    generated: '2026-06-10',
    source: 'Kaggle Home Credit Default Risk — application_train.csv (307,511 rows), processed into a digital-lending schema.',
    kpis: {
      totalCustomers: total,
      totalApplications: total,
      approved: A.approved,
      rejected: A.rejected,
      underReview: A.underReview,
      avgCreditScore: Math.round(A.sumCibil / total),
      avgRiskScore: round(A.sumRisk / total, 1),
      defaultRate: round((A.defaults / total) * 100, 2),
      fraudRate: round((A.fraud / total) * 100, 2),
      expectedLoss: A.sumEL,
      totalLoanVolume: A.sumCredit,
      avgLoanAmount: Math.round(A.sumCredit / total),
      avgIncome: Math.round(A.sumIncome / total),
      revenueForecast: A.sumRevenue,
      approvalRate: round((A.approved / total) * 100, 2),
    },
    riskBand: A.riskBand,
    riskBandPct: pctMap(A.riskBand, total),
    defaultRateByBand: {
      P1: round((A.bandDefaults.P1 / Math.max(1, A.riskBand.P1)) * 100, 2),
      P2: round((A.bandDefaults.P2 / Math.max(1, A.riskBand.P2)) * 100, 2),
      P3: round((A.bandDefaults.P3 / Math.max(1, A.riskBand.P3)) * 100, 2),
      P4: round((A.bandDefaults.P4 / Math.max(1, A.riskBand.P4)) * 100, 2),
      P5: round((A.bandDefaults.P5 / Math.max(1, A.riskBand.P5)) * 100, 2),
    },
    bandEL: A.bandEL,
    bandCredit: A.bandCredit,
    segments: A.segments,
    purpose: A.purpose,
    cityTier: {
      labels: ['Tier 1', 'Tier 2', 'Tier 3'],
      counts: [A.cityTier[1].n, A.cityTier[2].n, A.cityTier[3].n],
      defaultRate: [
        round((A.cityTier[1].def / Math.max(1, A.cityTier[1].n)) * 100, 2),
        round((A.cityTier[2].def / Math.max(1, A.cityTier[2].n)) * 100, 2),
        round((A.cityTier[3].def / Math.max(1, A.cityTier[3].n)) * 100, 2),
      ],
      volume: [A.cityTier[1].credit, A.cityTier[2].credit, A.cityTier[3].credit],
    },
    employment: Object.fromEntries(Object.entries(A.employment).map(([k, v]) => [k, { n: v.n, defaultRate: round((v.def / v.n) * 100, 2) }])),
    dpd: A.dpd,
    dpdRecovery: Object.fromEntries(Object.entries(A.dpdRecovery).map(([k, v]) => [k, round((v / Math.max(1, A.dpd[k])) * 100, 1)])),
    fraudBuckets: A.fraudBuckets,
    funnel: A.funnel,
    income: histOut(A.income),
    loanAmount: histOut(A.loanAmt),
    creditScore: histOut(A.cibilHist),
    vintage: A.vintage,
    monthly: {
      labels: monthsSorted,
      apps: monthsSorted.map((m) => A.monthly[m].apps),
      approved: monthsSorted.map((m) => A.monthly[m].approved),
      defaults: monthsSorted.map((m) => A.monthly[m].defaults),
      volume: monthsSorted.map((m) => A.monthly[m].volume),
    },
  };
  fs.writeFileSync(path.join(DATA_DIR, 'aggregates.json'), JSON.stringify(out));
}
