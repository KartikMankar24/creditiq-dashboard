// =============================================================================
//  work.js — Work Queue: the unified case inbox (global `WorkPage`).
//
//  The ServiceNow/Jira spine. One screen to see and action every open work item
//  across Underwriting, Fraud and Collections — filter to "my work", claim cases,
//  and open the right disposition dialog. Queues are a live IDB cohort query
//  enriched with persisted case state (assignee / status / SLA) via Cases.
// =============================================================================
window.WorkPage = (function () {
  let state = { tab: 'mine', status: 'open', rows: [] };
  const selected = new Set();
  const seedRows = {}; // caseId -> customer row, so a derived case can be claimed

  const TABS = [
    { key: 'mine', label: 'My Work' },
    { key: 'underwriting', label: 'Underwriting' },
    { key: 'fraud', label: 'Fraud' },
    { key: 'collections', label: 'Collections' },
    { key: 'all', label: 'All Queues' },
  ];
  const TYPE_PILL = { underwriting: 'r-blue', fraud: 'r-red', collections: 'r-amber' };

  async function init(root) {
    root.innerHTML = `<div class="page">
      <div class="page__head">
        <div><div class="page__title">Work Queue</div>
          <div class="page__sub">Your operational inbox · claim, work and resolve cases across all risk functions</div></div>
        <div class="flex gap-2 wrap">
          <button class="btn btn--ghost btn--sm" id="wq-assign" disabled><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M19 8v6M22 11h-6"/></svg>Assign to me (<span id="wq-seln">0</span>)</button>
          <button class="btn btn--primary btn--sm" id="wq-new"><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>New Application</button>
        </div>
      </div>

      <div class="grid-4 mb-3" id="wq-stats"></div>

      <div class="card"><div class="card__body">
        <div class="flex justify-between items-center wrap gap-3 mb-3">
          <div class="seg" id="wq-tabs">${TABS.map((t) => `<button data-tab="${t.key}" class="${t.key === state.tab ? 'active' : ''}">${t.label}</button>`).join('')}</div>
          <div class="flex gap-2 items-center">
            <select class="field" id="wq-status">
              <option value="open">Open cases</option>
              <option value="New">New</option>
              <option value="In Progress">In Progress</option>
              <option value="Pending">Pending</option>
              <option value="Escalated">Escalated</option>
              <option value="Resolved">Resolved</option>
              <option value="all">All statuses</option>
            </select>
            <button class="btn btn--ghost btn--sm" id="wq-refresh">Refresh</button>
          </div>
        </div>
        <div class="table-wrap"><table class="data"><thead><tr>
          <th class="no-sort"><input type="checkbox" id="wq-all"/></th>
          <th class="no-sort">Priority</th><th class="no-sort">Customer</th><th class="no-sort">Queue</th>
          <th class="no-sort">Age</th><th class="no-sort">SLA</th><th class="no-sort">Status</th>
          <th class="no-sort">Assignee</th><th class="no-sort"></th>
        </tr></thead><tbody id="wq-tbody"><tr><td colspan="9"><div class="empty"><span class="spinner" style="margin:0 auto"></span></div></td></tr></tbody></table></div>
      </div></div>
    </div>`;

    renderStats();
    wire();
    load();
  }

  function renderStats() {
    const m = Cases.metrics();
    const stat = (label, val, color) => `<div class="dstat"><span>${label}</span><b style="${color ? 'color:' + color : ''}">${val}</b></div>`;
    document.getElementById('wq-stats').innerHTML =
      stat('My Open Cases', F.num(m.myOpen), 'var(--brand)') +
      stat('SLA Breaches', F.num(m.slaBreaches), m.slaBreaches ? 'var(--risk-red)' : '') +
      stat('Open Across Team', F.num(m.openCases), '') +
      stat('Resolved (24h)', F.num(m.resolvedToday), 'var(--risk-green)');
  }

  function wire() {
    document.querySelectorAll('#wq-tabs button').forEach((b) => b.onclick = () => {
      state.tab = b.dataset.tab; selected.clear(); updateSel();
      document.querySelectorAll('#wq-tabs button').forEach((x) => x.classList.toggle('active', x === b));
      load();
    });
    document.getElementById('wq-status').onchange = (e) => { state.status = e.target.value; load(); };
    document.getElementById('wq-refresh').onclick = () => { load(); renderStats(); };
    document.getElementById('wq-new').onclick = () => CRUD.addCustomer(() => { load(); renderStats(); });
    document.getElementById('wq-assign').onclick = () => {
      Casework.assign([...selected], seedRows, () => { selected.clear(); updateSel(); load(); renderStats(); Shell.refreshBadges && Shell.refreshBadges(); });
    };
    document.getElementById('wq-all').onchange = (e) => {
      state.rows.forEach((r) => e.target.checked ? selected.add(r.case.id) : selected.delete(r.case.id));
      updateSel(); renderBody();
    };
  }

  // ---- cohort loaders (live IDB query, enriched with case state) ----
  async function cohort(type) {
    let rows = [];
    if (type === 'underwriting') {
      rows = (await IDB.query({ filter: { status: 'Under Review' }, sort: 'defaultProb', dir: 'desc', page: 1, pageSize: 60 })).rows;
    } else if (type === 'fraud') {
      rows = (await IDB.query({ filter: { fraudFlag: 1 }, sort: 'fraudProb', dir: 'desc', page: 1, pageSize: 60 })).rows;
    } else if (type === 'collections') {
      for (const b of ['90+', '61-90', '31-60', '1-30']) {
        const r = await IDB.query({ filter: { dpdBucket: b }, sort: 'loanAmount', dir: 'desc', page: 1, pageSize: 20 });
        rows = rows.concat(r.rows); if (rows.length >= 60) break;
      }
    }
    return rows.map((row) => { const k = Cases.ensureFor(row, type); seedRows[k.id] = row; return { case: k, row }; });
  }

  async function load() {
    const tb = document.getElementById('wq-tbody');
    tb.innerHTML = `<tr><td colspan="9"><div class="empty"><span class="spinner" style="margin:0 auto"></span></div></td></tr>`;
    let items = [];
    try {
      if (state.tab === 'mine') {
        const role = Store.getRole();
        items = Cases.all().filter((k) => k.assignee === role).map((k) => ({ case: k, row: null }));
      } else if (state.tab === 'all') {
        const [u, f, c] = await Promise.all([cohort('underwriting'), cohort('fraud'), cohort('collections')]);
        items = [].concat(u.slice(0, 25), f.slice(0, 25), c.slice(0, 25));
      } else {
        items = await cohort(state.tab);
      }
    } catch (e) { console.warn(e); }

    // status filter
    items = items.filter((it) => {
      const s = it.case.status;
      if (state.status === 'all') return true;
      if (state.status === 'open') return Cases.OPEN_STATUSES.includes(s);
      return s === state.status;
    });
    // sort by priority then SLA urgency
    items.sort((a, b) => (Cases.PRIO_RANK[a.case.priority] - Cases.PRIO_RANK[b.case.priority]) || (a.case.slaDueTs - b.case.slaDueTs));
    state.rows = items;
    renderBody();
  }

  function renderBody() {
    const tb = document.getElementById('wq-tbody');
    if (!state.rows.length) {
      tb.innerHTML = `<tr><td colspan="9"><div class="empty">${state.tab === 'mine'
        ? 'No cases assigned to you yet. Claim work from the queues above.'
        : 'No cases match this filter.'}</div></td></tr>`;
      return;
    }
    const role = Store.getRole();
    tb.innerHTML = state.rows.map((it) => {
      const k = it.case; const sla = Cases.slaState(k);
      const assignee = k.assignee ? (Store.ROLES[k.assignee]?.label || k.assignee) : '<span class="muted">Unassigned</span>';
      const mineTag = k.assignee === role ? ' <span class="badge-pill r-blue" style="padding:1px 7px">me</span>' : '';
      return `<tr data-cid="${k.id}" class="${selected.has(k.id) ? 'selected' : ''}">
        <td onclick="event.stopPropagation()"><input type="checkbox" class="wq-sel" data-cid="${k.id}" ${selected.has(k.id) ? 'checked' : ''}/></td>
        <td><span class="priority ${k.priority}">${k.priority}</span></td>
        <td><span class="avatar-sm">${F.initials(k.customerName)}</span><span class="cell-name">${k.customerName}</span> <span class="cell-id">#${k.customerId}</span></td>
        <td><span class="badge-pill ${TYPE_PILL[k.type]}">${Cases.TYPE_LABEL[k.type]}</span></td>
        <td class="muted">${Cases.ageText(k)}</td>
        <td><span class="sla sla--${sla.cls}">${Cases.slaText(k)}</span></td>
        <td><span class="badge-pill ${Cases.STATUS_CLS[k.status]}">${k.status}</span></td>
        <td class="text-sm">${assignee}${mineTag}</td>
        <td onclick="event.stopPropagation()"><button class="btn btn--primary btn--sm" data-work="${k.id}">Work</button></td>
      </tr>`;
    }).join('');

    tb.querySelectorAll('tr[data-cid]').forEach((tr) => tr.onclick = () => location.href = DATA.ROOT + 'pages/profile.html?id=' + tr.dataset.cid.split('-')[1]);
    tb.querySelectorAll('[data-work]').forEach((b) => b.onclick = () => {
      const k = state.rows.find((r) => r.case.id === b.dataset.work).case;
      Casework.open(k.type, k.customerId, () => { load(); renderStats(); Shell.refreshBadges && Shell.refreshBadges(); });
    });
    tb.querySelectorAll('.wq-sel').forEach((cb) => cb.onchange = () => {
      cb.checked ? selected.add(cb.dataset.cid) : selected.delete(cb.dataset.cid);
      cb.closest('tr').classList.toggle('selected', cb.checked); updateSel();
    });
  }

  function updateSel() {
    document.getElementById('wq-seln').textContent = selected.size;
    document.getElementById('wq-assign').disabled = selected.size === 0;
  }

  return { key: 'work', init, needsRows: true };
})();
