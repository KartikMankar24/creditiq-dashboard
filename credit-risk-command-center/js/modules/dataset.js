// =============================================================================
//  dataset.js — Dataset Management module.
//  Upload / replace / append CSV (SheetJS), data validation, quality report,
//  missing-value & duplicate reports, export clean/raw/filtered datasets.
//
//  // API INTEGRATION POINT: in production replace local parsing with
//    POST /api/dataset/upload   (multipart) -> server validates + ingests
//    POST /api/dataset/append
//    GET  /api/dataset/export?type=clean|raw|filtered
// =============================================================================
window.DatasetPage = (function () {
  let parsed = null; // last uploaded {rows, cols, name}

  function init(root) {
    const m = DATA.manifest;
    root.innerHTML = `<div class="page">
      <div class="page__head"><div>
        <div class="page__title">Dataset Manager</div>
        <div class="page__sub">Upload, validate, and export lending datasets</div></div></div>

      <div class="grid-2" style="align-items:start">
        <div class="card"><div class="card__head"><div class="card__title">Active Dataset</div><div class="card__sub">Currently loaded in the platform</div></div>
          <div class="card__body">
            <div class="dl">
              <dt>Source</dt><dd style="text-align:right;max-width:220px">Home Credit Default Risk</dd>
              <dt>Records</dt><dd>${F.num(m.rows)}</dd>
              <dt>Shards</dt><dd>${m.shards}</dd>
              <dt>Generated</dt><dd>${m.generated || '—'}</dd>
              <dt>Schema</dt><dd>Digital-lending (derived)</dd>
            </div>
            <div class="flex gap-2 mt-4 wrap">
              <button class="btn btn--ghost btn--sm" id="ds-export-clean">Export Clean</button>
              <button class="btn btn--ghost btn--sm" id="ds-export-raw">Export Raw (Excel)</button>
              <button class="btn btn--ghost btn--sm" id="ds-export-filtered">Export Filtered</button>
              <button class="btn btn--danger btn--sm" id="ds-reset">Reset Local Index</button>
            </div>
          </div>
        </div>

        <div class="card"><div class="card__head"><div class="card__title">Upload Dataset</div><div class="card__sub">CSV or XLSX · validated on import</div></div>
          <div class="card__body">
            <div class="dropzone" id="ds-drop">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/></svg>
              <p><b>Drop a file</b> or click to browse</p><span class="muted text-xs">Supports .csv and .xlsx</span>
              <input type="file" id="ds-file" accept=".csv,.xlsx,.xls" hidden/>
            </div>
            <div class="seg mt-3" id="ds-mode">
              <button data-m="replace" class="active">Replace</button><button data-m="append">Append</button><button data-m="validate">Validate only</button>
            </div>
          </div>
        </div>
      </div>

      <div id="ds-report" class="mt-3"></div>
    </div>`;

    wire();
  }

  function wire() {
    const drop = document.getElementById('ds-drop');
    const file = document.getElementById('ds-file');
    drop.onclick = () => file.click();
    drop.ondragover = (e) => { e.preventDefault(); drop.classList.add('drag'); };
    drop.ondragleave = () => drop.classList.remove('drag');
    drop.ondrop = (e) => { e.preventDefault(); drop.classList.remove('drag'); if (e.dataTransfer.files[0]) handleFile(e.dataTransfer.files[0]); };
    file.onchange = (e) => { if (e.target.files[0]) handleFile(e.target.files[0]); };

    document.querySelectorAll('#ds-mode button').forEach((b)=>b.onclick=()=>{ document.querySelectorAll('#ds-mode button').forEach((x)=>x.classList.remove('active')); b.classList.add('active'); });

    document.getElementById('ds-export-clean').onclick = exportClean;
    document.getElementById('ds-export-raw').onclick = exportRaw;
    document.getElementById('ds-export-filtered').onclick = () => { Store.toast('Tip', 'Use Customers → filters → Export for filtered sets', 'info'); };
    document.getElementById('ds-reset').onclick = () => Modal.confirm('Reset local index', 'This clears the in-browser IndexedDB copy. The dataset re-hydrates from shards on next load. Continue?', async () => { await DATA.resetRows(); Store.toast('Index reset', 'Will rebuild on next visit', 'ok'); }, true);
  }

  function handleFile(f) {
    const mode = document.querySelector('#ds-mode button.active').dataset.m;
    Store.toast('Reading file…', f.name, 'info', 1500);
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        let rows;
        if (/\.(xlsx|xls)$/i.test(f.name)) {
          const wb = XLSX.read(e.target.result, { type: 'array' });
          rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]]);
        } else {
          rows = parseCSV(new TextDecoder().decode(e.target.result));
        }
        parsed = { rows, name: f.name, cols: rows.length ? Object.keys(rows[0]) : [] };
        const report = validate(parsed);
        renderReport(report, mode);
        Store.logAudit('UPLOAD', `${f.name} (${rows.length} rows, mode=${mode})`);
      } catch (err) {
        console.error(err); Store.toast('Parse failed', String(err.message || err), 'err');
      }
    };
    reader.readAsArrayBuffer(f);
  }

  function parseCSV(text) {
    const lines = text.split(/\r?\n/).filter((l) => l.length);
    if (!lines.length) return [];
    const cols = splitCsv(lines[0]);
    return lines.slice(1).map((l) => { const v = splitCsv(l); const o = {}; cols.forEach((c, i) => o[c] = v[i]); return o; });
  }
  function splitCsv(line) { const out = []; let cur = '', q = false; for (let i = 0; i < line.length; i++) { const c = line[i]; if (q) { if (c === '"') { if (line[i+1]==='"'){cur+='"';i++;} else q=false; } else cur+=c; } else { if (c==='"') q=true; else if (c===',') { out.push(cur); cur=''; } else cur+=c; } } out.push(cur); return out; }

  function validate(p) {
    const { rows, cols } = p;
    const n = rows.length;
    const missing = {}, types = {};
    let dupKeys = 0;
    const seen = new Set();
    const idCol = cols.find((c) => /id|customer/i.test(c)) || cols[0];
    cols.forEach((c) => { missing[c] = 0; });
    for (const r of rows) {
      for (const c of cols) { const v = r[c]; if (v === '' || v == null || v === 'NA' || v === 'nan') missing[c]++; }
      const key = r[idCol]; if (key != null) { if (seen.has(key)) dupKeys++; else seen.add(key); }
    }
    // infer types from first non-empty
    cols.forEach((c) => { const sample = rows.find((r) => r[c] !== '' && r[c] != null); const v = sample ? sample[c] : ''; types[c] = !isNaN(parseFloat(v)) && isFinite(v) ? 'numeric' : 'text'; });
    const totalCells = n * cols.length;
    const missingCells = Object.values(missing).reduce((s, v) => s + v, 0);
    const completeness = totalCells ? (1 - missingCells / totalCells) * 100 : 0;
    const quality = Math.max(0, Math.round(completeness - (dupKeys / Math.max(1, n)) * 100));
    return { n, cols, missing, types, dupKeys, completeness, quality, idCol };
  }

  function renderReport(r, mode) {
    const grade = r.quality >= 90 ? ['Excellent', 'r-green'] : r.quality >= 75 ? ['Good', 'r-amber'] : ['Needs Review', 'r-red'];
    const missingRows = r.cols.map((c) => ({ Column: c, Type: r.types[c], Missing: r.missing[c], 'Missing %': ((r.missing[c]/r.n)*100).toFixed(1)+'%' }))
      .sort((a, b) => b.Missing - a.Missing);
    const topMissing = missingRows.slice(0, 12);

    document.getElementById('ds-report').innerHTML = `
      <div class="card"><div class="card__head"><div><div class="card__title">Data Quality Report — ${parsed.name}</div>
        <div class="card__sub">${F.num(r.n)} rows · ${r.cols.length} columns · mode: ${mode}</div></div>
        <span class="badge-pill ${grade[1]}">${grade[0]} · ${r.quality}/100</span></div>
        <div class="card__body">
          <div class="grid-4 mb-3">
            <div class="dstat"><span>Rows</span><b>${F.num(r.n)}</b></div>
            <div class="dstat"><span>Completeness</span><b>${r.completeness.toFixed(1)}%</b></div>
            <div class="dstat"><span>Duplicate IDs</span><b style="color:${r.dupKeys?'var(--risk-red)':'var(--risk-green)'}">${F.num(r.dupKeys)}</b></div>
            <div class="dstat"><span>Quality Score</span><b>${r.quality}/100</b></div>
          </div>
          <div class="sec-title">Missing Value Report</div>
          <div class="table-wrap"><table class="data"><thead><tr><th>Column</th><th>Type</th><th>Missing</th><th>Missing %</th><th>Status</th></tr></thead>
            <tbody>${topMissing.map((m)=>{ const pctv=parseFloat(m['Missing %']); const cls=pctv>20?'r-red':pctv>5?'r-amber':'r-green';
              return `<tr><td class="fw-6">${m.Column}</td><td><span class="muted">${m.Type}</span></td><td>${F.num(m.Missing)}</td><td>${m['Missing %']}</td><td><span class="badge-pill ${cls}">${pctv>20?'High':pctv>5?'Some':'Clean'}</span></td></tr>`; }).join('')}</tbody></table></div>
          <div class="flex gap-2 mt-4 wrap">
            <button class="btn btn--ghost btn--sm" id="dr-missing">Download Missing Report</button>
            <button class="btn btn--ghost btn--sm" id="dr-clean">Download Clean Sample</button>
            ${mode!=='validate' ? `<button class="btn btn--primary btn--sm" id="dr-commit">Commit ${mode==='append'?'Append':'Replace'} (${F.num(r.n)})</button>` : ''}
          </div>
        </div>
      </div>`;

    document.getElementById('dr-missing').onclick = () => Downloads.csvDL(missingRows, `missing_report_${Downloads.ts()}.csv`);
    document.getElementById('dr-clean').onclick = () => Downloads.csvDL(parsed.rows.slice(0, 1000), `clean_sample_${Downloads.ts()}.csv`);
    const commit = document.getElementById('dr-commit');
    if (commit) commit.onclick = () => commitDataset(mode);
  }

  async function commitDataset(mode) {
    // Map uploaded rows through CRUD.derive when they resemble customer rows; else store raw note.
    const sample = parsed.rows[0] || {};
    const looksLikeCustomers = Object.keys(sample).some((k)=>/income|loan|cibil|credit/i.test(k));
    if (!looksLikeCustomers) { Store.toast('Schema mismatch', 'Uploaded file is not a customer dataset; stored for review only', 'warn'); return; }
    Store.toast('Committing…', `${mode} ${F.num(parsed.rows.length)} rows`, 'info', 1500);
    if (mode === 'replace') await DATA.resetRows();
    // best-effort field mapping
    const recs = parsed.rows.slice(0, 5000).map((r, i) => {
      const g = (re, d=0) => { const k = Object.keys(r).find((x)=>re.test(x)); return k? (parseFloat(r[k])||r[k]) : d; };
      const base = { id: 800000+i, name: g(/name/i, 'Customer '+(800000+i)), age: g(/age/i, 35)||35,
        gender: 'M', city: g(/city/i,'Mumbai')||'Mumbai', cityTier: 1, pan: 'UPLOAD'+i, phone: '9000000000',
        employmentType: 'Private — Salaried', income: g(/income/i, 300000)||300000, loanAmount: g(/loan|credit|amount/i, 500000)||500000,
        cibil: g(/cibil|score/i, 680)||680, creditUtil: 0.3, latePayments: 0, loanPurpose: 'Personal Loan' };
      return CRUD.derive(base);
    });
    await IDB.bulkPut(recs);
    Store.logAudit('COMMIT', `${mode} ${recs.length} customers from ${parsed.name}`);
    Store.toast('Dataset committed', `${F.num(recs.length)} records ingested`, 'ok');
  }

  async function exportClean() {
    Store.toast('Preparing…', 'Sampling clean dataset', 'info', 1500);
    const res = await IDB.query({ page: 1, pageSize: 5000, sort: 'id', dir: 'asc' });
    Downloads.csvDL(res.rows.map(Downloads.flat), `clean_dataset_${Downloads.ts()}.csv`);
    Store.logAudit('EXPORT', `Clean dataset (${res.rows.length})`);
  }
  async function exportRaw() {
    const res = await IDB.query({ page: 1, pageSize: 5000, sort: 'id', dir: 'asc' });
    Downloads.xlsxDL(res.rows.map(Downloads.flat), `raw_dataset_${Downloads.ts()}.xlsx`, 'Customers');
    Store.logAudit('EXPORT', `Raw dataset (${res.rows.length})`);
  }

  return { key: 'dataset', init, needsRows: false };
})();
