// =============================================================================
//  customers.js — customer list view backed by IndexedDB.
//  Server-side-style table: paged / sorted / filtered / column-searched over
//  307k rows without ever holding them all in memory. Bulk select + export.
// =============================================================================
window.CustomersPage = (function () {
  let state = { page: 1, pageSize: 50, sort: 'defaultProb', dir: 'desc', search: '', filter: {}, total: 0, rows: [] };
  const selected = new Set();

  const COLUMNS = [
    { key: 'sel', label: '', sortable: false },
    { key: 'id', label: 'Customer ID', sortable: true },
    { key: 'name', label: 'Customer', sortable: true },
    { key: 'age', label: 'Age', sortable: true },
    { key: 'income', label: 'Income', sortable: true, fmt: (v) => F.inrCompact(v) },
    { key: 'loanAmount', label: 'Loan Amount', sortable: true, fmt: (v) => F.inrCompact(v) },
    { key: 'cibil', label: 'CIBIL', sortable: true },
    { key: 'riskBand', label: 'Risk Band', sortable: true },
    { key: 'fraudFlag', label: 'Fraud', sortable: true },
    { key: 'defaultProb', label: 'Default Prob', sortable: true, fmt: (v) => (v*100).toFixed(1)+'%' },
    { key: 'status', label: 'Status', sortable: true },
    { key: 'case', label: 'Case', sortable: false },
    { key: 'actions', label: '', sortable: false },
  ];

  async function init(root) {
    root.innerHTML = `<div class="page">
      <div class="page__head">
        <div><div class="page__title">Customers</div>
          <div class="page__sub"><span id="cust-count">${F.num(DATA.manifest.rows)}</span> records · sortable, filterable, exportable</div></div>
        <div class="flex gap-2 wrap">
          <button class="btn btn--ghost btn--sm" id="exp-csv"><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg>Export CSV</button>
          <button class="btn btn--ghost btn--sm" id="exp-xlsx"><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg>Export Excel</button>
          <button class="btn btn--ghost btn--sm" id="bulk-dl" disabled><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>Bulk Download (<span id="sel-n">0</span>)</button>
          <button class="btn btn--ghost btn--sm" id="bulk-assign" disabled><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>Assign to Queue</button>
          <button class="btn btn--ghost btn--sm" id="bulk-status" disabled><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m9 11 3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>Set Status</button>
          <button class="btn btn--primary btn--sm" id="add-cust"><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>New Application</button>
        </div>
      </div>

      <div class="card"><div class="card__body">
        <div class="toolbar">
          <div class="field field--search" style="flex:1;min-width:220px">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
            <input id="f-search" type="text" placeholder="Search name, ID, PAN, phone, city…" style="width:100%"/>
          </div>
          <select class="field" id="f-band"><option value="">All risk bands</option><option>P1</option><option>P2</option><option>P3</option><option>P4</option><option>P5</option></select>
          <select class="field" id="f-status"><option value="">All statuses</option><option>Approved</option><option>Under Review</option><option>Rejected</option></select>
          <select class="field" id="f-fraud"><option value="">Fraud: any</option><option value="1">Flagged</option><option value="0">Clean</option></select>
          <select class="field" id="f-tier"><option value="">All city tiers</option><option value="1">Tier 1</option><option value="2">Tier 2</option><option value="3">Tier 3</option></select>
          <select class="field" id="f-size"><option value="25">25 / page</option><option value="50" selected>50 / page</option><option value="100">100 / page</option></select>
          <button class="btn btn--ghost btn--sm" id="f-clear">Clear</button>
        </div>
        <div class="table-wrap"><table class="data"><thead id="thead"></thead><tbody id="tbody"></tbody></table></div>
        <div class="pager"><div class="pager__info" id="pginfo">—</div><div class="pager__ctrls" id="pgctrls"></div></div>
      </div></div>
    </div>`;

    renderHead();
    wire();
    // Wait for rows if hydrating in background
    const have = await IDB.count();
    if (have < DATA.manifest.rows * 0.5) {
      document.getElementById('tbody').innerHTML = `<tr><td colspan="13"><div class="empty"><span class="spinner" style="margin:0 auto 10px"></span><div>Loading customer records…</div></div></td></tr>`;
      window.addEventListener('rows-ready', () => load(), { once: true });
    }
    load();
  }

  function renderHead() {
    const allSel = state.rows.length && state.rows.every((r) => selected.has(r.id));
    document.getElementById('thead').innerHTML = '<tr>' + COLUMNS.map((c) => {
      if (c.key === 'sel') return `<th class="no-sort"><input type="checkbox" id="sel-all" ${allSel?'checked':''}/></th>`;
      if (!c.sortable) return `<th class="no-sort">${c.label}</th>`;
      const sorted = state.sort === c.key;
      const ar = sorted ? (state.dir === 'asc' ? '▲' : '▼') : '↕';
      return `<th data-sort="${c.key}" class="${sorted?'sorted':''}">${c.label}<span class="sort-ar">${ar}</span></th>`;
    }).join('') + '</tr>';
    document.querySelectorAll('th[data-sort]').forEach((th) => th.onclick = () => {
      const k = th.dataset.sort;
      if (state.sort === k) state.dir = state.dir === 'asc' ? 'desc' : 'asc';
      else { state.sort = k; state.dir = 'asc'; }
      state.page = 1; load();
    });
    document.getElementById('sel-all').onchange = (e) => {
      state.rows.forEach((r) => e.target.checked ? selected.add(r.id) : selected.delete(r.id));
      updateSel(); renderBody();
    };
  }

  async function load() {
    const res = await IDB.query({ filter: state.filter, sort: state.sort, dir: state.dir, page: state.page, pageSize: state.pageSize, search: state.search });
    state.rows = res.rows; state.total = res.total;
    renderHead(); renderBody(); renderPager();
  }

  function pill(cls, txt) { return `<span class="badge-pill ${cls}">${txt}</span>`; }

  function caseCell(c) {
    const open = Cases.byCustomer(c.id).filter((k) => Cases.OPEN_STATUSES.includes(k.status));
    if (!open.length) return '<span class="muted text-xs">—</span>';
    const k = open[0];
    return `<span class="badge-pill ${Cases.STATUS_CLS[k.status]}">${Cases.TYPE_LABEL[k.type]} · ${k.status}</span>`;
  }

  function renderBody() {
    const tb = document.getElementById('tbody');
    if (!state.rows.length) { tb.innerHTML = `<tr><td colspan="13"><div class="empty">No customers match your filters.</div></td></tr>`; return; }
    tb.innerHTML = state.rows.map((c) => {
      const rl = F.riskLevel(c.defaultProb);
      return `<tr data-id="${c.id}" class="${selected.has(c.id)?'selected':''}">
        <td onclick="event.stopPropagation()"><input type="checkbox" class="row-sel" data-id="${c.id}" ${selected.has(c.id)?'checked':''}/></td>
        <td class="cell-id">#${c.id}</td>
        <td><span class="avatar-sm">${F.initials(c.name)}</span><span class="cell-name">${c.name}</span><div class="text-xs muted" style="margin-left:37px">${c.city} · ${c.employmentType}</div></td>
        <td>${c.age}</td>
        <td class="cell-strong">${F.inrCompact(c.income)}</td>
        <td class="cell-strong">${F.inrCompact(c.loanAmount)}</td>
        <td>${pill(F.cibilBand(c.cibil).cls, c.cibil)}</td>
        <td>${pill(F.BAND_CLS[c.riskBand], c.riskBand)}</td>
        <td>${c.fraudFlag ? pill('r-red','Flag') : '<span class="muted text-xs">—</span>'}</td>
        <td><b style="color:${rl.color}">${(c.defaultProb*100).toFixed(1)}%</b></td>
        <td>${pill(F.statusPill(c.status), c.status)}</td>
        <td>${caseCell(c)}</td>
        <td onclick="event.stopPropagation()"><button class="btn btn--ghost btn--sm" data-prof="${c.id}">View</button></td>
      </tr>`;
    }).join('');

    tb.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => go(tr.dataset.id));
    tb.querySelectorAll('[data-prof]').forEach((b) => b.onclick = () => go(b.dataset.prof));
    tb.querySelectorAll('.row-sel').forEach((cb) => cb.onchange = () => {
      const id = +cb.dataset.id; cb.checked ? selected.add(id) : selected.delete(id);
      cb.closest('tr').classList.toggle('selected', cb.checked); updateSel();
    });
  }

  function go(id) { location.href = DATA.ROOT + 'pages/profile.html?id=' + id; }

  function renderPager() {
    const pages = Math.max(1, Math.ceil(state.total / state.pageSize));
    const from = state.total ? (state.page - 1) * state.pageSize + 1 : 0;
    const to = Math.min(state.page * state.pageSize, state.total);
    document.getElementById('pginfo').innerHTML = `Showing <b>${F.num(from)}–${F.num(to)}</b> of <b>${F.num(state.total)}</b>`;
    const ctr = document.getElementById('pgctrls');
    const btn = (label, pg, dis, act) => `<button ${dis?'disabled':''} class="${act?'active':''}" data-pg="${pg}">${label}</button>`;
    let html = btn('‹', state.page - 1, state.page <= 1);
    const win = [];
    const around = [1, 2, state.page - 1, state.page, state.page + 1, pages - 1, pages].filter((p) => p >= 1 && p <= pages);
    const uniq = [...new Set(around)].sort((a, b) => a - b);
    let prev = 0;
    for (const p of uniq) { if (p - prev > 1) html += `<button disabled>…</button>`; html += btn(p, p, false, p === state.page); prev = p; }
    html += btn('›', state.page + 1, state.page >= pages);
    ctr.innerHTML = html;
    ctr.querySelectorAll('[data-pg]').forEach((b) => b.onclick = () => { const p = +b.dataset.pg; if (p >= 1 && p <= pages) { state.page = p; load(); window.scrollTo({top:0,behavior:'smooth'}); } });
  }

  function updateSel() {
    document.getElementById('sel-n').textContent = selected.size;
    const none = selected.size === 0;
    document.getElementById('bulk-dl').disabled = none;
    document.getElementById('bulk-assign').disabled = none;
    document.getElementById('bulk-status').disabled = none;
  }

  // Map a customer to the queue it belongs in.
  function caseTypeOf(c) {
    if (c.fraudFlag) return 'fraud';
    if (c.dpdBucket && c.dpdBucket !== 'Current') return 'collections';
    return 'underwriting';
  }

  async function bulkAssign() {
    const ids = [...selected]; const caseIds = []; const seed = {};
    for (const id of ids) { const c = await IDB.get(id); if (!c) continue; const k = Cases.ensureFor(c, caseTypeOf(c)); caseIds.push(k.id); seed[k.id] = c; }
    Casework.assign(caseIds, seed, () => { selected.clear(); updateSel(); load(); Shell.refreshBadges && Shell.refreshBadges(); });
  }

  function bulkStatus() {
    Modal.open({
      title: `Update status — ${selected.size} customer${selected.size > 1 ? 's' : ''}`,
      body: `<p class="muted mb-3">Apply a new approval status to the selected records. Each change is written to the audit trail.</p>
        <label class="lbl">New status</label>
        <select class="field" id="bs-status" style="width:100%"><option>Approved</option><option>Under Review</option><option>Rejected</option></select>`,
      okText: 'Apply to selection',
      onOk: () => {
        const status = document.getElementById('bs-status').value;
        const ids = [...selected];
        (async () => {
          let n = 0;
          for (const id of ids) { const c = await IDB.get(id); if (!c) continue; await CRUD.updateStatus(c, { status }, `Bulk status → ${status}`); n++; }
          Store.logAudit('UPDATE', `Bulk status ${status} · ${n} customers`);
          Store.toast('Status updated', `${n} customer${n > 1 ? 's' : ''} → ${status}`, 'ok');
          selected.clear(); updateSel(); load();
        })();
        return true;
      },
    });
  }

  function wire() {
    let t;
    document.getElementById('f-search').oninput = (e) => { clearTimeout(t); t = setTimeout(() => { state.search = e.target.value.trim(); state.page = 1; load(); }, 220); };
    const setF = (key, val) => { if (val === '') delete state.filter[key]; else state.filter[key] = key==='fraudFlag'||key==='cityTier' ? +val : val; state.page = 1; load(); };
    document.getElementById('f-band').onchange = (e) => setF('riskBand', e.target.value);
    document.getElementById('f-status').onchange = (e) => setF('status', e.target.value);
    document.getElementById('f-fraud').onchange = (e) => setF('fraudFlag', e.target.value);
    document.getElementById('f-tier').onchange = (e) => setF('cityTier', e.target.value);
    document.getElementById('f-size').onchange = (e) => { state.pageSize = +e.target.value; state.page = 1; load(); };
    document.getElementById('f-clear').onclick = () => {
      state.filter = {}; state.search = ''; state.page = 1;
      ['f-band','f-status','f-fraud','f-tier'].forEach((id) => document.getElementById(id).value = '');
      document.getElementById('f-search').value = ''; load();
    };

    document.getElementById('exp-csv').onclick = () => exportCurrent('csv');
    document.getElementById('exp-xlsx').onclick = () => exportCurrent('xlsx');
    document.getElementById('bulk-dl').onclick = bulkDownload;
    document.getElementById('bulk-assign').onclick = bulkAssign;
    document.getElementById('bulk-status').onclick = bulkStatus;
    document.getElementById('add-cust').onclick = () => CRUD.addCustomer(() => load());
  }

  async function exportCurrent(kind) {
    Store.toast('Preparing export…', 'Gathering filtered rows', 'info', 1500);
    // export up to 20k filtered rows
    const res = await IDB.query({ filter: state.filter, sort: state.sort, dir: state.dir, page: 1, pageSize: 20000, search: state.search });
    const rows = res.rows.map(Downloads.flat);
    if (kind === 'csv') Downloads.csvDL(rows, `customers_${Downloads.ts()}.csv`);
    else Downloads.xlsxDL(rows, `customers_${Downloads.ts()}.xlsx`, 'Customers');
    Store.logAudit('EXPORT', `${kind.toUpperCase()} ${rows.length} customers`);
    Store.toast('Export ready', `${F.num(rows.length)} rows`, 'ok');
  }

  async function bulkDownload() {
    const ids = [...selected];
    const rows = [];
    for (const id of ids) { const c = await IDB.get(id); if (c) rows.push(Downloads.flat(c)); }
    Downloads.csvDL(rows, `bulk_customers_${Downloads.ts()}.csv`);
    Store.logAudit('EXPORT', `Bulk download ${rows.length} customers`);
    Store.toast('Bulk download ready', `${rows.length} customer profiles`, 'ok');
  }

  return { key: 'customers', init, needsRows: true };
})();
