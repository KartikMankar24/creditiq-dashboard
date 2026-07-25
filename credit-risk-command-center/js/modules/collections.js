// =============================================================================
//  collections.js — Collections Worklist.
//  A compact recovery header (KPIs + DPD mix + recovery forecast) over the
//  working part: a prioritized account worklist where every row is a case you
//  can action — log contact, set a promise-to-pay, restructure or escalate —
//  via Casework.collections(). PTP commitments are tracked inline.
// =============================================================================
window.CollectionsPage = (function () {
  let state = { bucket: '', status: 'open', mine: false, rows: [] };
  const selected = new Set();
  const seed = {};

  function kpi(label, val, accent, bg) {
    return `<div class="kpi" style="--accent:${accent};--accent-bg:${bg}"><div class="kpi__top"><div class="kpi__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M3 3v18h18"/><path d="m7 14 4-4 4 4 5-6"/></svg></div></div>
      <div class="kpi__value">${val}</div><div class="kpi__label">${label}</div></div>`;
  }

  async function init(root) {
    const a = DATA.aggregates;
    const dpd = a.dpd;
    const delinquent = (dpd['1-30']||0)+(dpd['31-60']||0)+(dpd['61-90']||0)+(dpd['90+']||0);
    const npa = dpd['90+']||0;
    const total = Object.values(dpd).reduce((s,v)=>s+v,0);
    const overallRecovery = a.dpdRecovery;
    const wAvgRecovery = ['1-30','31-60','61-90','90+'].reduce((s,k)=>s+(overallRecovery[k]||0)*(dpd[k]||0),0)/Math.max(1,delinquent);

    root.innerHTML = `<div class="page">
      <div class="page__head"><div>
        <div class="page__title">Collections Worklist</div>
        <div class="page__sub">Prioritized recovery queue · log contact, set promise-to-pay, restructure or escalate</div></div></div>

      <div class="kpi-grid">
        ${kpi('Delinquent Accounts', F.num(delinquent), 'var(--risk-amber)', 'var(--risk-amber-bg)')}
        ${kpi('NPA (90+ DPD)', F.num(npa), 'var(--risk-red)', 'var(--risk-red-bg)')}
        ${kpi('Avg Recovery Rate', wAvgRecovery.toFixed(0)+'%', 'var(--risk-green)', 'var(--risk-green-bg)')}
        ${kpi('Collection Efficiency', (100 - (npa/Math.max(1,total)*100)).toFixed(1)+'%', 'var(--brand)', 'var(--brand-glow)')}
      </div>

      <div class="grid-3 mt-4">
        <div class="card chart-box"><div class="card__head"><div class="card__title">DPD Bucket Mix</div></div>
          <div class="card__body"><div style="height:210px"><canvas id="cl-dpd"></canvas></div></div></div>
        <div class="card"><div class="card__head"><div class="card__title">Recovery Forecast</div></div><div class="card__body" id="cl-forecast"></div></div>
        <div class="card"><div class="card__head"><div class="card__title">Queue Allocation</div></div><div class="card__body" id="cl-prio"></div></div>
      </div>

      <div class="card mt-3"><div class="card__head">
          <div><div class="card__title">Account Worklist</div><div class="card__sub">Prioritized by exposure × delinquency</div></div>
          <div class="flex gap-2 items-center">
            <select class="field" id="cl-bucket"><option value="">All buckets</option><option>90+</option><option>61-90</option><option>31-60</option><option>1-30</option></select>
            <select class="field" id="cl-status"><option value="open">Open</option><option value="Pending">PTP / Pending</option><option value="Escalated">Escalated</option><option value="Resolved">Resolved</option><option value="all">All</option></select>
            <label class="chip" style="user-select:none"><input type="checkbox" id="cl-mine" style="margin-right:6px"/>Mine</label>
            <button class="btn btn--ghost btn--sm" id="cl-assign" disabled>Assign to me (<span id="cl-seln">0</span>)</button>
          </div>
        </div>
        <div class="card__body" style="padding-top:6px"><div class="table-wrap"><table class="data"><thead><tr>
          <th class="no-sort"><input type="checkbox" id="cl-all"/></th>
          <th class="no-sort">Priority</th><th class="no-sort">Customer</th><th class="no-sort">DPD</th><th class="no-sort">Outstanding</th>
          <th class="no-sort">Late</th><th class="no-sort">Default Prob</th><th class="no-sort">Promise to Pay</th>
          <th class="no-sort">SLA</th><th class="no-sort">Case</th><th class="no-sort"></th>
        </tr></thead><tbody id="cl-tbody"><tr><td colspan="11"><div class="empty"><span class="spinner" style="margin:0 auto"></span></div></td></tr></tbody></table></div></div>
      </div>
    </div>`;

    requestAnimationFrame(() => renderChart(a));
    renderPanels(a, dpd, delinquent, npa);
    document.getElementById('cl-bucket').onchange = (e) => { state.bucket = e.target.value; loadWorklist(); };
    document.getElementById('cl-status').onchange = (e) => { state.status = e.target.value; loadWorklist(); };
    document.getElementById('cl-mine').onchange = (e) => { state.mine = e.target.checked; loadWorklist(); };
    document.getElementById('cl-assign').onclick = () => Casework.assign([...selected], seed, () => { selected.clear(); syncSel(); loadWorklist(); Shell.refreshBadges && Shell.refreshBadges(); });
    document.getElementById('cl-all').onchange = (e) => { state.rows.forEach((it) => e.target.checked ? selected.add(it.case.id) : selected.delete(it.case.id)); syncSel(); renderRows(); };
    loadWorklist();
  }

  function renderChart(a) {
    const P = Charts.palette(); const dpd = a.dpd; const L = ['Current','1-30','31-60','61-90','90+'];
    Charts.make('cl-dpd', { type:'bar', data:{ labels:L, datasets:[{ data:L.map((d)=>dpd[d]||0), backgroundColor:['#16a34a','#84cc16','#d97706','#ea580c','#dc2626'], borderRadius:6 }] },
      options:Object.assign(Charts.baseOpts(),{ plugins:{legend:{display:false}}, scales:{ x:{grid:{display:false},ticks:{color:P.text}}, y:{grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v},beginAtZero:true} } }) });
  }

  function renderPanels(a, dpd, delinquent, npa) {
    const expRecPct = ((a.dpdRecovery['1-30']||0)*0.5 + (a.dpdRecovery['31-60']||0)*0.3 + (a.dpdRecovery['61-90']||0)*0.15 + (a.dpdRecovery['90+']||0)*0.05)/100;
    document.getElementById('cl-forecast').innerHTML = `
      <div class="dl"><dt>Delinquent accounts</dt><dd>${F.num(delinquent)}</dd>
        <dt>Est. recoverable</dt><dd>${(expRecPct*100).toFixed(0)}%</dd>
        <dt>30-day target</dt><dd>${F.num(Math.round(delinquent*0.35))}</dd>
        <dt>90-day target</dt><dd>${F.num(Math.round(delinquent*expRecPct))}</dd></div>
      <p class="text-xs muted mt-3">Stage-weighted recovery curve — earlier-stage accounts dominate recoverable value.</p>`;
    document.getElementById('cl-prio').innerHTML = `
      <div class="dl"><dt>🔴 Critical (90+)</dt><dd>${F.num(npa)}</dd>
        <dt>🟠 Hard (61-90)</dt><dd>${F.num(dpd['61-90']||0)}</dd>
        <dt>🟡 Soft (31-60)</dt><dd>${F.num(dpd['31-60']||0)}</dd>
        <dt>🟢 Early (1-30)</dt><dd>${F.num(dpd['1-30']||0)}</dd></div>
      <p class="text-xs muted mt-3">Route high-exposure 90+ accounts to senior agents; early-stage to automated reminders.</p>`;
  }

  async function loadWorklist() {
    const buckets = state.bucket ? [state.bucket] : ['90+','61-90','31-60','1-30'];
    let rows = [];
    try {
      for (const b of buckets) { const r = await IDB.query({ filter:{dpdBucket:b}, sort:'loanAmount', dir:'desc', page:1, pageSize: state.bucket?40:12 }); rows = rows.concat(r.rows); if (rows.length>=48) break; }
    } catch (e) { rows = []; }
    let items = rows.map((row) => { const k = Cases.ensureFor(row, 'collections'); seed[k.id] = row; return { case: k, row }; });
    const role = Store.getRole();
    if (state.mine) items = items.filter((it) => it.case.assignee === role);
    items = items.filter((it) => {
      const s = it.case.status;
      if (state.status === 'all') return true;
      if (state.status === 'open') return Cases.OPEN_STATUSES.includes(s);
      return s === state.status;
    });
    items.sort((a, b) => (Cases.PRIO_RANK[a.case.priority] - Cases.PRIO_RANK[b.case.priority]) || (a.case.slaDueTs - b.case.slaDueTs));
    state.rows = items.slice(0, 40);
    renderRows();
  }

  function renderRows() {
    const tb = document.getElementById('cl-tbody');
    if (!state.rows.length) { tb.innerHTML = `<tr><td colspan="11"><div class="empty">No delinquent accounts match this filter.</div></td></tr>`; return; }
    const dpdCls = {'90+':'r-red','61-90':'r-red','31-60':'r-amber','1-30':'r-amber'};
    tb.innerHTML = state.rows.map((it) => {
      const c = it.row, k = it.case; const sla = Cases.slaState(k);
      const ptp = k.meta && k.meta.ptp;
      const ptpCell = ptp ? `<span class="badge-pill r-blue">${F.inrCompact(ptp.amount)} · ${F.date(ptp.date)}</span>` : '<span class="muted text-xs">—</span>';
      return `<tr data-id="${c.id}">
        <td onclick="event.stopPropagation()"><input type="checkbox" class="cl-sel" data-cid="${k.id}" ${selected.has(k.id)?'checked':''}/></td>
        <td><span class="priority ${k.priority}">${k.priority}</span></td>
        <td><span class="avatar-sm">${F.initials(c.name)}</span><span class="cell-name">${c.name}</span> <span class="cell-id">#${c.id}</span></td>
        <td><span class="badge-pill ${dpdCls[c.dpdBucket]||'r-gray'}">${c.dpdBucket}</span></td>
        <td class="cell-strong">${F.inrCompact(c.loanAmount)}</td>
        <td>${c.latePayments}</td>
        <td><b style="color:var(--risk-red)">${(c.defaultProb*100).toFixed(0)}%</b></td>
        <td>${ptpCell}</td>
        <td><span class="sla sla--${sla.cls}">${Cases.slaText(k)}</span></td>
        <td><span class="badge-pill ${Cases.STATUS_CLS[k.status]}">${k.status}</span></td>
        <td onclick="event.stopPropagation()"><button class="btn btn--primary btn--sm" data-act="${c.id}">Action</button></td>
      </tr>`;
    }).join('');
    tb.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => location.href = DATA.ROOT + 'pages/profile.html?id=' + tr.dataset.id);
    tb.querySelectorAll('[data-act]').forEach((b) => b.onclick = () => Casework.collections(+b.dataset.act, () => { loadWorklist(); Shell.refreshBadges && Shell.refreshBadges(); }));
    tb.querySelectorAll('.cl-sel').forEach((cb) => cb.onchange = () => { cb.checked ? selected.add(cb.dataset.cid) : selected.delete(cb.dataset.cid); syncSel(); });
  }

  function syncSel() {
    document.getElementById('cl-seln').textContent = selected.size;
    document.getElementById('cl-assign').disabled = selected.size === 0;
  }

  return { key:'collections', init, needsRows:true };
})();
