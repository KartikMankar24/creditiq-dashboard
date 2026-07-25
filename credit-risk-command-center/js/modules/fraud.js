// =============================================================================
//  fraud.js — Fraud Case Management.
//  A slim signal header (KPIs + bucket chart + dimension heatmap) over the
//  working part: an investigation queue where each flagged customer is a case
//  you can claim, investigate and dispose via Casework.fraud().
// =============================================================================
window.FraudPage = (function () {
  let state = { status: 'open', mine: false, rows: [] };
  const selected = new Set();
  const seed = {};

  function kpi(label, val, accent, bg, icon) {
    return `<div class="kpi" style="--accent:${accent};--accent-bg:${bg}">
      <div class="kpi__top"><div class="kpi__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${icon}</svg></div></div>
      <div class="kpi__value">${val}</div><div class="kpi__label">${label}</div></div>`;
  }

  async function init(root) {
    const a = DATA.aggregates;
    const fb = a.fraudBuckets;
    const I = { shield:'<path d="M12 2 4 5v6c0 5 3.4 8.3 8 10 4.6-1.7 8-5 8-10V5z"/>', alert:'<path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><path d="M12 9v4m0 4h.01"/>', eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7z"/><circle cx="12" cy="12" r="3"/>', id:'<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="9" cy="12" r="2.5"/><path d="M14 10h4M14 14h4"/>' };

    root.innerHTML = `<div class="page">
      <div class="page__head"><div>
        <div class="page__title">Fraud Case Management</div>
        <div class="page__sub">Investigate flagged identities · device, geolocation & synthetic-ID signals</div></div>
        <button class="btn btn--ghost btn--sm" id="fr-report"><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg>Fraud Report</button>
      </div>

      <div class="kpi-grid">
        ${kpi('Critical Alerts', F.num(fb.Critical||0), 'var(--risk-red)', 'var(--risk-red-bg)', I.alert)}
        ${kpi('High-Risk Applications', F.num(fb.High||0), '#ea580c', 'rgba(234,88,12,.12)', I.shield)}
        ${kpi('Medium Risk', F.num(fb.Medium||0), 'var(--risk-amber)', 'var(--risk-amber-bg)', I.eye)}
        ${kpi('Portfolio Fraud Rate', a.kpis.fraudRate+'%', 'var(--brand)', 'var(--brand-glow)', I.id)}
      </div>

      <div class="grid-3 mt-4">
        <div class="card chart-box"><div class="card__head"><div class="card__title">Fraud Risk Distribution</div></div>
          <div class="card__body"><div style="height:230px"><canvas id="fc-buckets"></canvas></div></div></div>
        <div class="card span-2"><div class="card__head"><div class="card__title">Risk Dimension Heatmap</div><div class="card__sub">Mean signal strength · flagged vs clean cohort</div></div>
          <div class="card__body" id="fc-heat"></div></div>
      </div>

      <div class="card mt-3"><div class="card__head">
          <div><div class="card__title">Investigation Queue</div><div class="card__sub">Flagged identities awaiting disposition</div></div>
          <div class="flex gap-2 items-center">
            <select class="field" id="fr-status"><option value="open">Open cases</option><option value="Escalated">Escalated</option><option value="Pending">Pending docs</option><option value="Resolved">Resolved</option><option value="all">All</option></select>
            <label class="chip" style="user-select:none"><input type="checkbox" id="fr-mine" style="margin-right:6px"/>Mine</label>
            <button class="btn btn--ghost btn--sm" id="fr-assign" disabled>Assign to me (<span id="fr-seln">0</span>)</button>
          </div>
        </div>
        <div class="card__body" style="padding-top:6px"><div class="table-wrap"><table class="data"><thead><tr>
          <th class="no-sort"><input type="checkbox" id="fr-all"/></th>
          <th class="no-sort">Priority</th><th class="no-sort">Customer</th><th class="no-sort">Fraud Prob</th>
          <th class="no-sort">Device</th><th class="no-sort">Geo</th><th class="no-sort">Identity</th><th class="no-sort">Synthetic</th>
          <th class="no-sort">SLA</th><th class="no-sort">Case</th><th class="no-sort"></th>
        </tr></thead><tbody id="fr-tbody"><tr><td colspan="11"><div class="empty"><span class="spinner" style="margin:0 auto"></span></div></td></tr></tbody></table></div></div>
      </div>
    </div>`;

    requestAnimationFrame(() => renderChart(a));
    document.getElementById('fr-report').onclick = () => Downloads.portfolioReport(a, 'fraud');
    document.getElementById('fr-status').onchange = (e) => { state.status = e.target.value; loadQueue(); };
    document.getElementById('fr-mine').onchange = (e) => { state.mine = e.target.checked; loadQueue(); };
    document.getElementById('fr-assign').onclick = () => Casework.assign([...selected], seed, () => { selected.clear(); syncSel(); loadQueue(); Shell.refreshBadges && Shell.refreshBadges(); });
    document.getElementById('fr-all').onchange = (e) => { state.rows.forEach((it) => e.target.checked ? selected.add(it.case.id) : selected.delete(it.case.id)); syncSel(); renderRows(); };
    loadQueue();
  }

  function renderChart(a) {
    const fb = a.fraudBuckets;
    Charts.doughnut('fc-buckets', ['Low','Medium','High','Critical'], ['Low','Medium','High','Critical'].map((k)=>fb[k]||0), ['#16a34a','#d97706','#ea580c','#dc2626'], { legend:'bottom' });
    renderHeat();
  }

  async function renderHeat() {
    const flagged = await IDB.query({ filter:{fraudFlag:1}, page:1, pageSize:400 });
    const clean = await IDB.query({ filter:{fraudFlag:0}, page:1, pageSize:400 });
    const mean = (rows, key) => rows.length ? Math.round(rows.reduce((s,r)=>s+(r[key]||0),0)/rows.length) : 0;
    const dims = [['Device','deviceRisk'],['Geolocation','geoRisk'],['Identity','identityRisk'],['Bureau','bureauRisk']];
    const cell = (v) => { const c = v>=60?'var(--risk-red)':v>=35?'var(--risk-amber)':'var(--risk-green)'; return `<td style="background:${c}22;color:${c};font-weight:700;text-align:center">${v}</td>`; };
    document.getElementById('fc-heat').innerHTML = `<table class="data" style="font-size:12.5px"><thead><tr><th>Signal</th><th style="text-align:center">Flagged</th><th style="text-align:center">Clean</th></tr></thead><tbody>
      ${dims.map(([l,k])=>`<tr><td class="fw-6">${l} Risk</td>${cell(mean(flagged.rows,k))}${cell(mean(clean.rows,k))}</tr>`).join('')}
      </tbody></table><p class="text-xs muted mt-3">Higher values indicate greater anomaly. Flagged cohort shows elevated device & identity risk — consistent with synthetic-identity patterns.</p>`;
  }

  async function loadQueue() {
    let res;
    try { res = await IDB.query({ filter:{fraudFlag:1}, sort:'fraudProb', dir:'desc', page:1, pageSize:50 }); }
    catch (e) { res = { rows: [] }; }
    let items = res.rows.map((row) => { const k = Cases.ensureFor(row, 'fraud'); seed[k.id] = row; return { case: k, row }; });
    const role = Store.getRole();
    if (state.mine) items = items.filter((it) => it.case.assignee === role);
    items = items.filter((it) => {
      const s = it.case.status;
      if (state.status === 'all') return true;
      if (state.status === 'open') return Cases.OPEN_STATUSES.includes(s);
      return s === state.status;
    });
    items.sort((a, b) => (Cases.PRIO_RANK[a.case.priority] - Cases.PRIO_RANK[b.case.priority]) || (a.case.slaDueTs - b.case.slaDueTs));
    state.rows = items;
    renderRows();
  }

  function renderRows() {
    const tb = document.getElementById('fr-tbody');
    if (!state.rows.length) { tb.innerHTML = `<tr><td colspan="11"><div class="empty">No flagged customers match this filter.</div></td></tr>`; return; }
    tb.innerHTML = state.rows.map((it) => {
      const c = it.row, k = it.case; const sla = Cases.slaState(k);
      return `<tr data-id="${c.id}">
        <td onclick="event.stopPropagation()"><input type="checkbox" class="fr-sel" data-cid="${k.id}" ${selected.has(k.id)?'checked':''}/></td>
        <td><span class="priority ${k.priority}">${k.priority}</span></td>
        <td><span class="avatar-sm">${F.initials(c.name)}</span><span class="cell-name">${c.name}</span> <span class="cell-id">#${c.id}</span><div class="text-xs muted" style="margin-left:37px">${c.city} · T${c.cityTier}</div></td>
        <td><b style="color:var(--risk-red)">${(c.fraudProb*100).toFixed(0)}%</b></td>
        <td>${c.deviceRisk}</td><td>${c.geoRisk}</td><td>${c.identityRisk}</td>
        <td>${c.syntheticId?'<span class="badge-pill r-red">Alert</span>':'<span class="badge-pill r-green">Clear</span>'}</td>
        <td><span class="sla sla--${sla.cls}">${Cases.slaText(k)}</span></td>
        <td><span class="badge-pill ${Cases.STATUS_CLS[k.status]}">${k.status}</span></td>
        <td onclick="event.stopPropagation()"><button class="btn btn--primary btn--sm" data-inv="${c.id}">Investigate</button></td>
      </tr>`;
    }).join('');
    tb.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => location.href = DATA.ROOT + 'pages/profile.html?id=' + tr.dataset.id);
    tb.querySelectorAll('[data-inv]').forEach((b) => b.onclick = () => Casework.fraud(+b.dataset.inv, () => { loadQueue(); Shell.refreshBadges && Shell.refreshBadges(); }));
    tb.querySelectorAll('.fr-sel').forEach((cb) => cb.onchange = () => { cb.checked ? selected.add(cb.dataset.cid) : selected.delete(cb.dataset.cid); syncSel(); });
  }

  function syncSel() {
    document.getElementById('fr-seln').textContent = selected.size;
    document.getElementById('fr-assign').disabled = selected.size === 0;
  }

  return { key:'fraud', init, needsRows:true };
})();
