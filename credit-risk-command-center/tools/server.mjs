// =============================================================================
//  server.mjs — fast backend for the Credit Risk Command Center.
//
//  On first boot it ingests the 31 row shards into a SQLite DB (data/crcc.db),
//  builds indexes on every filterable column, then serves:
//    • all static files (index.html, /js, /css, /pages, /data/*.json)
//    • a REST API that the browser's idb.js client proxies to.
//
//  Ingestion is idempotent: if the DB already holds ~all rows it is reused, so
//  restarts are instant. Delete data/crcc.db to force a fresh rebuild.
//
//  Run:  node tools/server.mjs       (http://localhost:4321)
// =============================================================================
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import Database from 'better-sqlite3';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PORT = process.env.PORT || 4321;
const DB_PATH = path.join(ROOT, 'data', 'crcc.db');
const ROWS_DIR = path.join(ROOT, 'data', 'rows');

// ---- columns -----------------------------------------------------------------
// Indexed columns power filters/sorts. Everything else is stored in a JSON blob
// so we never have to migrate the schema when the row shape changes.
const INDEXED = [
  'id', 'name', 'age', 'income', 'loanAmount', 'cibil', 'riskBand', 'fraudFlag',
  'defaultProb', 'fraudProb', 'status', 'city', 'cityTier', 'employmentType',
  'dpdBucket', 'pan', 'phone',
];
const TYPE = (c) =>
  ['age', 'income', 'loanAmount', 'cibil', 'fraudFlag', 'cityTier', 'id'].includes(c) ? 'INTEGER'
  : ['defaultProb', 'fraudProb'].includes(c) ? 'REAL'
  : 'TEXT';
const SEARCH_COLS = ['name', 'id', 'pan', 'phone', 'city', 'riskBand', 'employmentType'];
// Precomputed lowercase haystack, also fed to an FTS5 index for fast text search.
const searchKey = (r) => SEARCH_COLS.map((c) => String(r[c] ?? '')).join(' ').toLowerCase();
// Turn a user term into an FTS5 prefix query: "raj sharma" -> "raj* sharma*".
// Returns null if the term has no usable tokens (caller falls back to LIKE).
function toMatch(term) {
  const toks = String(term || '').toLowerCase().match(/[a-z0-9]+/g);
  if (!toks || !toks.length) return null;
  return toks.map((t) => '"' + t + '"*').join(' ');
}

// =============================================================================
//  Ingest
// =============================================================================
function manifest() {
  try { return JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'manifest.json'), 'utf8')); }
  catch { return { rows: 0, shards: 31 }; }
}

function buildDb() {
  const man = manifest();
  const db = new Database(DB_PATH);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = NORMAL');

  const cols = INDEXED.map((c) => `"${c}" ${TYPE(c)}`).join(', ');
  db.exec(`CREATE TABLE IF NOT EXISTS customers (${cols}, _search TEXT, _json TEXT, PRIMARY KEY(id));`);
  // FTS5 full-text index for sub-10ms search. 'id' is the customers PK (external content).
  db.exec(`CREATE VIRTUAL TABLE IF NOT EXISTS customers_fts USING fts5(_search, content='customers', content_rowid='id', tokenize='unicode61');`);

  const have = db.prepare('SELECT COUNT(*) n FROM customers').get().n;
  if (have >= (man.rows || 1) * 0.95) {
    console.log(`✓ SQLite ready — ${have.toLocaleString()} rows (reusing ${path.basename(DB_PATH)})`);
    ensureIndexes(db);
    return db;
  }

  console.log(`⏳ Building SQLite from shards (${have.toLocaleString()}/${(man.rows||0).toLocaleString()} present)…`);
  const placeholders = INDEXED.map(() => '?').join(', ');
  const insert = db.prepare(
    `INSERT OR REPLACE INTO customers (${INDEXED.map((c) => `"${c}"`).join(', ')}, _search, _json) VALUES (${placeholders}, ?, ?)`
  );
  const insertMany = db.transaction((rows) => {
    for (const r of rows) {
      const vals = INDEXED.map((c) => (r[c] === undefined ? null : r[c]));
      vals.push(searchKey(r), JSON.stringify(r));
      insert.run(vals);
    }
  });
  const fts = db.prepare(`INSERT INTO customers_fts(rowid, _search) VALUES (?, ?)`);
  const ftsMany = db.transaction((rows) => {
    for (const r of rows) fts.run(r.id, searchKey(r));
  });

  const shards = man.shards || 31;
  let total = 0;
  for (let i = 0; i < shards; i++) {
    const name = `shard-${String(i).padStart(3, '0')}.json`;
    const fp = path.join(ROWS_DIR, name);
    if (!fs.existsSync(fp)) continue;
    const rows = JSON.parse(fs.readFileSync(fp, 'utf8'));
    insertMany(rows);
    ftsMany(rows);
    total += rows.length;
    process.stdout.write(`\r   ${name} → ${total.toLocaleString()} rows`);
  }
  process.stdout.write('\n');
  ensureIndexes(db);
  console.log(`✓ Ingested ${total.toLocaleString()} rows into SQLite.`);
  return db;
}

function ensureIndexes(db) {
  for (const c of ['riskBand', 'status', 'fraudFlag', 'cityTier', 'dpdBucket', 'cibil', 'defaultProb', 'city', 'employmentType', 'name', 'loanAmount', 'fraudProb', 'income', 'age']) {
    db.exec(`CREATE INDEX IF NOT EXISTS idx_${c} ON customers("${c}");`);
  }
}

// =============================================================================
//  Query builder — mirrors the old IDB.query() contract exactly.
// =============================================================================
function buildWhere(filter, search) {
  const clauses = [];
  const params = [];
  if (filter) {
    for (const k in filter) {
      const v = filter[k];
      if (v === '' || v == null) continue;
      if (INDEXED.includes(k)) { clauses.push(`"${k}" = ?`); params.push(v); }
      else { clauses.push(`json_extract(_json, '$.${k}') = ?`); params.push(v); }
    }
  }
  if (search) {
    const m = toMatch(search);
    if (m) {
      // FTS5 prefix match — fast (indexed). Restrict main table by matching rowids.
      clauses.push('id IN (SELECT rowid FROM customers_fts WHERE customers_fts MATCH ?)');
      params.push(m);
    } else {
      clauses.push('_search LIKE ?');
      params.push('%' + String(search).toLowerCase() + '%');
    }
  }
  return { sql: clauses.length ? 'WHERE ' + clauses.join(' AND ') : '', params };
}

function query(db, { filter = null, sort = null, dir = 'asc', page = 1, pageSize = 50, search = null } = {}) {
  const { sql, params } = buildWhere(filter, search);
  const total = db.prepare(`SELECT COUNT(*) n FROM customers ${sql}`).get(...params).n;

  let order = '';
  if (sort && INDEXED.includes(sort)) {
    order = `ORDER BY "${sort}" ${dir === 'desc' ? 'DESC' : 'ASC'}`;
  } else if (sort) {
    order = `ORDER BY json_extract(_json, '$.${sort}') ${dir === 'desc' ? 'DESC' : 'ASC'}`;
  }
  const offset = (Math.max(1, page) - 1) * pageSize;
  const rows = db.prepare(`SELECT _json FROM customers ${sql} ${order} LIMIT ? OFFSET ?`)
    .all(...params, pageSize, offset)
    .map((r) => JSON.parse(r._json));
  return { rows, total, page, pageSize };
}

function getOne(db, id) {
  const r = db.prepare('SELECT _json FROM customers WHERE id = ?').get(Number(id));
  return r ? JSON.parse(r._json) : null;
}

function search(db, term, limit = 12) {
  const m = toMatch(term);
  if (m) {
    return db.prepare(
      `SELECT c._json FROM customers_fts f JOIN customers c ON c.id = f.rowid WHERE f.customers_fts MATCH ? LIMIT ?`
    ).all(m, limit).map((r) => JSON.parse(r._json));
  }
  const t = String(term || '').toLowerCase().trim();
  if (!t) return [];
  return db.prepare(`SELECT _json FROM customers WHERE _search LIKE ? LIMIT ?`)
    .all('%' + t + '%', limit).map((r) => JSON.parse(r._json));
}

function countBy(db, field) {
  const col = INDEXED.includes(field) ? `"${field}"` : `json_extract(_json, '$.${field}')`;
  const out = {};
  for (const r of db.prepare(`SELECT ${col} k, COUNT(*) n FROM customers GROUP BY ${col}`).all())
    out[r.k] = r.n;
  return out;
}

function upsert(db, rec) {
  const placeholders = INDEXED.map(() => '?').join(', ');
  const vals = INDEXED.map((c) => (rec[c] === undefined ? null : rec[c]));
  const sk = searchKey(rec);
  vals.push(sk, JSON.stringify(rec));
  const tx = db.transaction(() => {
    db.prepare(`INSERT OR REPLACE INTO customers (${INDEXED.map((c) => `"${c}"`).join(', ')}, _search, _json) VALUES (${placeholders}, ?, ?)`).run(vals);
    db.prepare(`DELETE FROM customers_fts WHERE rowid = ?`).run(rec.id);
    db.prepare(`INSERT INTO customers_fts(rowid, _search) VALUES (?, ?)`).run(rec.id, sk);
  });
  tx();
  return rec;
}

function removeOne(db, id) {
  const n = Number(id);
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM customers_fts WHERE rowid = ?`).run(n);
    return db.prepare('DELETE FROM customers WHERE id = ?').run(n).changes;
  });
  return tx();
}

// =============================================================================
//  HTTP
// =============================================================================
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon' };

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache', 'Access-Control-Allow-Origin': '*' });
  res.end(JSON.stringify(obj));
}

function readBody(req) {
  return new Promise((resolve) => {
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch { resolve({}); } });
  });
}

function start(db) {
  http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = decodeURIComponent(url.pathname);

    // ---- API ----
    if (p.startsWith('/api/')) {
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET,POST,DELETE,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' }); return res.end(); }
      try {
        if (p === '/api/health') return json(res, 200, { ok: true });
        
        // Proxy credit scoring, SHAP explainability, and underwriter memos to Python FastAPI
        if ((p === '/api/predict' || p === '/api/explain' || p === '/api/memo') && req.method === 'POST') {
          const body = await readBody(req);
          const pyPath = p.replace('/api/', '/');
          try {
            const pyRes = await fetch(`http://127.0.0.1:8000${pyPath}`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body)
            });
            if (pyRes.ok) {
              const pyData = await pyRes.json();
              return json(res, 200, pyData);
            } else {
              throw new Error(`Python server returned status: ${pyRes.status}`);
            }
          } catch (err) {
            console.warn(`[Node Gateway] Python server offline. Falling back to simulated logic for ${pyPath}:`, err.message);
            if (p === '/api/predict') return json(res, 200, scoreSimulated(body));
            if (p === '/api/explain') return json(res, 200, explainSimulated(body));
            if (p === '/api/memo') return json(res, 200, { memo: memoSimulated(body), sourced_from: 'Gateway Simulated Fallback' });
          }
        }

        if (p === '/api/count') return json(res, 200, { count: db.prepare('SELECT COUNT(*) n FROM customers').get().n });
        if (p === '/api/query' && req.method === 'POST') return json(res, 200, query(db, await readBody(req)));
        if (p === '/api/search') return json(res, 200, search(db, url.searchParams.get('q'), +(url.searchParams.get('limit') || 12)));
        if (p === '/api/countBy') return json(res, 200, countBy(db, url.searchParams.get('field')));
        if (p === '/api/customers' && req.method === 'POST') return json(res, 200, upsert(db, await readBody(req)));
        const m = p.match(/^\/api\/customers\/(\d+)$/);
        if (m && req.method === 'GET') { const c = getOne(db, m[1]); return c ? json(res, 200, c) : json(res, 404, { error: 'not found' }); }
        if (m && req.method === 'DELETE') return json(res, 200, { deleted: removeOne(db, m[1]) });
        return json(res, 404, { error: 'unknown endpoint' });
      } catch (e) {
        console.error('API error', e);
        return json(res, 500, { error: String(e.message || e) });
      }
    }

    // ---- runtime config ----
    // The committed js/config.js ships CRCC_MODE='static' (for static hosts). When
    // the Node server is running we override it so the browser uses the SQLite API.
    if (p === '/js/config.js') {
      res.writeHead(200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' });
      return res.end("window.CRCC_MODE = 'remote';\n");
    }

    // ---- static ----
    let fp = p === '/' ? '/index.html' : p;
    const file = path.join(ROOT, fp);
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); return res.end('Not found');
    }
    res.writeHead(200, { 'Content-Type': TYPES[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    fs.createReadStream(file).pipe(res);
  }).listen(PORT, () => {
    console.log(`\n🚀 Credit Risk Command Center → http://localhost:${PORT}`);
    console.log(`   API: POST /api/query · GET /api/customers/:id · /api/search · /api/countBy\n`);
  });
}

start(buildDb());

// =============================================================================
//  Simulated Credit Risk Fallback Heuristics
// =============================================================================
function scoreSimulated({ income, loanAmount, cibil, creditUtil, latePayments, existingLoans, employmentType }) {
  income = +income || 0; loanAmount = +loanAmount || 0; cibil = +cibil || 600;
  creditUtil = +creditUtil || 0; latePayments = +latePayments || 0; existingLoans = +existingLoans || 0;
  const extBlend = (cibil - 300) / 600;
  const lti = income > 0 ? loanAmount / income : 50;
  const annuityEst = loanAmount * 0.18;
  const dti = income > 0 ? annuityEst / income : 1;
  let logit = 0.05 - 4.5 * extBlend;
  logit += creditUtil * 1.2 + latePayments * 0.18 + Math.min(lti, 10) * 0.08 + existingLoans * 0.12;
  if (employmentType === 'Self-Employed (Gig)') logit += 0.25;
  if (employmentType === 'Government Employee') logit -= 0.2;
  const pd = Math.max(0.005, Math.min(0.97, 1 / (1 + Math.exp(-logit))));
  
  const getBand = (p) => {
    if (p < 0.08) return ['P1', 'Very Low', 0.12];
    if (p < 0.18) return ['P2', 'Low', 0.15];
    if (p < 0.32) return ['P3', 'Medium', 0.18];
    if (p < 0.50) return ['P4', 'High', 0.22];
    return ['P5', 'Very High', 0.28];
  };
  const [band, band_label, rate] = getBand(pd);
  const expectedLoss = pd * 0.45 * loanAmount;
  
  let decision = 'Approve';
  let guidance = 'Approve — applicant clears automated credit policy.';
  if (pd >= 0.45 || dti > 0.6) {
    decision = 'Reject';
    guidance = 'Decline recommended — modelled default probability and/or leverage exceed policy limits.';
  } else if (pd >= 0.22 || dti > 0.45 || cibil < 600) {
    decision = 'Review';
    guidance = 'Approve with conditions — proceed subject to additional verification and manual sign-off.';
  }
  
  return {
    defaultProb: Math.round(pd * 10000) / 10000,
    riskBand: band,
    riskBandLabel: band_label,
    intRate: rate,
    expectedLoss: Math.round(expectedLoss),
    dti: Math.round(dti * 1000) / 1000,
    lti: Math.round(lti * 100) / 100,
    decision,
    guidance
  };
}

function explainSimulated(c) {
  const negatives = [], positives = [];
  const add = (cond, arr, text) => { if (cond) arr.push(text); };
  
  const cibil = +c.cibil || 600;
  const creditUtil = +c.creditUtil || 0;
  const dti = +c.dti || 0;
  const lti = +c.lti || 0;
  const latePayments = +c.latePayments || 0;
  
  add(creditUtil >= 0.7, negatives, 'Very high credit utilization (' + (creditUtil*100).toFixed(0) + '%)');
  add(creditUtil >= 0.5 && creditUtil < 0.7, negatives, 'Elevated credit utilization (' + (creditUtil*100).toFixed(0) + '%)');
  add(dti >= 0.45, negatives, 'High debt-to-income ratio (' + (dti*100).toFixed(0) + '%)');
  add(cibil < 650, negatives, 'Sub-prime CIBIL score (' + cibil + ')');
  add(lti >= 6, negatives, 'Loan amount large relative to income (' + lti + 'x LTI)');
  add(latePayments >= 3, negatives, latePayments + ' recent late payments');
  
  add(cibil >= 720, positives, 'Strong CIBIL score (' + cibil + ')');
  add(cibil >= 670 && cibil < 720, positives, 'Healthy CIBIL score (' + cibil + ')');
  add(c.income >= 300000, positives, 'Strong income');
  add(dti < 0.3, positives, 'Comfortable debt-to-income ratio (' + (dti*100).toFixed(0) + '%)');
  add(creditUtil < 0.3, positives, 'Low credit utilization (' + (creditUtil*100).toFixed(0) + '%)');
  
  if (!negatives.length) negatives.push('No material risk factors identified');
  if (!positives.length) positives.push('Limited positive credit signals');
  
  return { negatives: negatives.slice(0, 5), positives: positives.slice(0, 5) };
}

function memoSimulated(body) {
  const p = scoreSimulated(body);
  const expl = explainSimulated(body);
  return `UNDERWRITING MEMO (GATEWAY FALLBACK)\n===================================\nVerdict: ${p.decision.toUpperCase()} | Risk Band: ${p.riskBand}\n\nPositive Factors:\n` + 
         expl.positives.map(x => ` - ${x}`).join('\n') + `\n\nNegative Factors:\n` + 
         expl.negatives.map(x => ` - ${x}`).join('\n') + `\n\nGuidance: ${p.guidance}`;
}
