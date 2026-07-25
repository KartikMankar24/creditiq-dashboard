// =============================================================================
//  home.js — Command Center: an operational home, not a dashboard.
//  Leads with work — action tiles, a prioritized worklist, live alerts and the
//  team activity stream. Portfolio analytics live on the Portfolio page.
// =============================================================================
window.HomePage = (function () {
  const ic = (k) => Shell.icon(k);
  const TYPE_PILL = { underwriting: 'r-blue', fraud: 'r-red', collections: 'r-amber' };

  function greeting() {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  }
  function relTime(ts) {
    const m = Math.max(0, Math.round((Date.now() - ts) / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return m + 'm ago';
    const h = Math.round(m / 60); if (h < 24) return h + 'h ago';
    return Math.round(h / 24) + 'd ago';
  }

  function tile(label, value, hint, icon, accent, accentBg, href) {
    return `<div class="action-tile" style="--accent:${accent};--accent-bg:${accentBg}" data-href="${href}">
      <div class="action-tile__top">
        <div class="action-tile__icon">${ic(icon)}</div>
      </div>
      <div class="action-tile__val" style="color:${accent}">${value}</div>
      <div class="action-tile__label">${label}</div>
      <div class="action-tile__hint">${hint}</div>
      <div class="action-tile__go">${ic('chevron')}</div>
    </div>`;
  }

  async function init(root) {
    const a = DATA.aggregates, k = a.kpis;
    const m = Cases.metrics();
    const fb = a.fraudBuckets || {};
    const role = Store.ROLES[Store.getRole()];
    const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

    root.innerHTML = `<div class="page">
      <div class="page__head">
        <div>
          <div class="page__title">${greeting()}, ${role.label}</div>
          <div class="page__sub">${today} · <b>${F.num(m.openCases || 0)}</b> open cases across the team · <b>${F.num(m.slaBreaches)}</b> breaching SLA</div>
        </div>
        <div class="flex gap-2 wrap">
          <a class="btn btn--ghost" href="${DATA.ROOT}pages/work.html"><svg viewBox="0 0 24 24" width="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5.5 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.5-6.5A2 2 0 0 0 16.7 4H7.3a2 2 0 0 0-1.8 1.5z"/></svg>Open Work Queue</a>
          <button class="btn btn--primary" id="ho-new"><svg viewBox="0 0 24 24" width="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>New Application</button>
        </div>
      </div>

      <div class="sec-title">${ic('bell')} Needs your attention</div>
      <div class="tile-grid" id="ho-tiles">
        ${tile('Pending Underwriting', F.num(m.pendingUnderwriting), 'Applications awaiting a credit decision', 'engine', 'var(--brand)', 'var(--brand-glow)', DATA.ROOT + 'pages/decision-engine.html')}
        ${tile('SLA Breaches', F.num(m.slaBreaches), 'Open cases past their target time', 'bell', 'var(--risk-red)', 'var(--risk-red-bg)', DATA.ROOT + 'pages/work.html')}
        ${tile('Fraud Alerts', F.num(fb.Critical || 0), 'Critical anomalies to investigate', 'fraud', '#ea580c', 'rgba(234,88,12,.12)', DATA.ROOT + 'pages/fraud.html')}
        ${tile('Collections Due', F.num(m.collectionsDue), 'Delinquent accounts to action', 'collections', 'var(--risk-amber)', 'var(--risk-amber-bg)', DATA.ROOT + 'pages/collections.html')}
        ${tile('My Open Cases', F.num(m.myOpen), 'Assigned to you', 'queue', '#06b6d4', 'rgba(6,182,212,.12)', DATA.ROOT + 'pages/work.html')}
        ${tile('Resolved (24h)', F.num(m.resolvedToday), 'Cases you cleared today', 'collections', 'var(--risk-green)', 'var(--risk-green-bg)', DATA.ROOT + 'pages/work.html')}
      </div>

      <div class="grid-3 mt-4" style="align-items:start">
        <div class="card span-2"><div class="card__head">
            <div><div class="card__title">Priority Worklist</div><div class="card__sub">Highest-risk open cases across all queues — work them in place</div></div>
            <a class="btn btn--ghost btn--sm" href="${DATA.ROOT}pages/work.html">View all</a>
          </div>
          <div class="card__body" style="padding-top:6px"><div class="table-wrap"><table class="data"><thead><tr>
            <th class="no-sort">Priority</th><th class="no-sort">Customer</th><th class="no-sort">Queue</th><th class="no-sort">SLA</th><th class="no-sort">Status</th><th class="no-sort"></th>
          </tr></thead><tbody id="ho-worklist"><tr><td colspan="6"><div class="empty"><span class="spinner" style="margin:0 auto"></span></div></td></tr></tbody></table></div></div>
        </div>

        <div class="flex" style="flex-direction:column;gap:14px">
          <div class="card"><div class="card__head"><div class="card__title">Risk Alerts</div></div>
            <div class="card__body" id="ho-alerts"></div></div>
          <div class="card"><div class="card__head"><div class="card__title">Today's Activity</div><div class="card__sub">Team audit stream</div></div>
            <div class="card__body" id="ho-activity"></div></div>
        </div>
      </div>

      <div class="card mt-3"><div class="card__head">
          <div><div class="card__title">Portfolio at a glance</div><div class="card__sub">Headline numbers · full analytics on the Portfolio page</div></div>
          <a class="btn btn--ghost btn--sm" href="${DATA.ROOT}pages/portfolio.html">Portfolio Analytics</a>
        </div>
        <div class="card__body"><div class="grid-4">
          <div class="dstat"><span>Total Customers</span><b>${F.num(k.totalCustomers)}</b></div>
          <div class="dstat"><span>Approval Rate</span><b style="color:var(--risk-green)">${F.pctRaw(k.approvalRate)}</b></div>
          <div class="dstat"><span>Default Rate</span><b style="color:var(--risk-red)">${F.pctRaw(k.defaultRate, 2)}</b></div>
          <div class="dstat"><span>Expected Loss</span><b>${F.inrCompact(k.expectedLoss)}</b></div>
        </div></div>
      </div>
    </div>`;

    // tiles → navigate
    document.querySelectorAll('#ho-tiles .action-tile').forEach((t) => t.onclick = () => location.href = t.dataset.href);
    document.getElementById('ho-new').onclick = () => CRUD.addCustomer(() => { loadWorklist(); Shell.refreshBadges && Shell.refreshBadges(); });

    renderAlerts();
    renderActivity();
    loadWorklist();
    // In local-fallback mode rows hydrate in the background; refresh once ready.
    window.addEventListener('rows-ready', () => loadWorklist(), { once: true });
  }

  function renderAlerts() {
    const notes = Store.getNotes();
    document.getElementById('ho-alerts').innerHTML = `<div class="note-list">${notes.slice(0, 4).map((n) => `
      <div class="note-item ${n.type}"><div class="note-bar"></div>
        <div><b>${n.title}</b><p>${n.msg}</p><span class="note-time">${relTime(n.ts)}</span></div></div>`).join('')}</div>`;
  }

  function renderActivity() {
    const audit = Store.getAudit();
    const host = document.getElementById('ho-activity');
    if (!audit.length) {
      host.innerHTML = `<div class="empty" style="padding:24px 10px"><p class="muted text-sm">No activity yet. Work a case to start the audit stream.</p></div>`;
      return;
    }
    const ACT_CLS = { DECISION: 'r-green', INVESTIGATE: 'r-amber', COLLECTIONS: 'r-amber', ASSIGN: 'r-blue', CREATE: 'r-green', EDIT: 'r-amber', DELETE: 'r-red', UPDATE: 'r-amber', EXPORT: 'r-gray', ROLE_SWITCH: 'r-blue', SIMULATE: 'r-blue' };
    host.innerHTML = `<div class="activity-feed">${audit.slice(0, 8).map((e) => `
      <div class="activity-row">
        <span class="badge-pill ${ACT_CLS[e.action] || 'r-gray'}" style="padding:2px 8px">${e.action}</span>
        <span class="act-detail">${e.detail || '—'}</span>
        <span class="act-time">${relTime(new Date(e.ts).getTime())}</span>
      </div>`).join('')}</div>`;
  }

  // Top open cases across the three queues, by priority then SLA urgency.
  async function loadWorklist() {
    const seed = {};
    async function cohort(type, filter, sort, dir, n) {
      const rows = (await IDB.query({ filter, sort, dir, page: 1, pageSize: n })).rows;
      return rows.map((row) => { const c = Cases.ensureFor(row, type); seed[c.id] = row; return c; });
    }
    let cases = [];
    try {
      const [u, f] = await Promise.all([
        cohort('underwriting', { status: 'Under Review' }, 'defaultProb', 'desc', 8),
        cohort('fraud', { fraudFlag: 1 }, 'fraudProb', 'desc', 5),
      ]);
      let col = [];
      for (const b of ['90+', '61-90']) {
        const rows = (await IDB.query({ filter: { dpdBucket: b }, sort: 'loanAmount', dir: 'desc', page: 1, pageSize: 4 })).rows;
        col = col.concat(rows.map((row) => { const c = Cases.ensureFor(row, 'collections'); seed[c.id] = row; return c; }));
      }
      cases = [].concat(u, f, col);
    } catch (e) { console.warn(e); }

    cases = cases.filter((c) => Cases.OPEN_STATUSES.includes(c.status))
      .sort((a, b) => (Cases.PRIO_RANK[a.priority] - Cases.PRIO_RANK[b.priority]) || (a.slaDueTs - b.slaDueTs))
      .slice(0, 9);

    const tb = document.getElementById('ho-worklist');
    if (!cases.length) { tb.innerHTML = `<tr><td colspan="6"><div class="empty">All clear — no open cases in the priority queues.</div></td></tr>`; return; }
    tb.innerHTML = cases.map((c) => {
      const sla = Cases.slaState(c);
      return `<tr data-cid="${c.id}">
        <td><span class="priority ${c.priority}">${c.priority}</span></td>
        <td><span class="avatar-sm">${F.initials(c.customerName)}</span><span class="cell-name">${c.customerName}</span> <span class="cell-id">#${c.customerId}</span></td>
        <td><span class="badge-pill ${TYPE_PILL[c.type]}">${Cases.TYPE_LABEL[c.type]}</span></td>
        <td><span class="sla sla--${sla.cls}">${Cases.slaText(c)}</span></td>
        <td><span class="badge-pill ${Cases.STATUS_CLS[c.status]}">${c.status}</span></td>
        <td onclick="event.stopPropagation()"><button class="btn btn--primary btn--sm" data-work="${c.id}">Work</button></td>
      </tr>`;
    }).join('');
    tb.querySelectorAll('tr[data-cid]').forEach((tr) => tr.onclick = () => location.href = DATA.ROOT + 'pages/profile.html?id=' + tr.dataset.cid.split('-')[1]);
    tb.querySelectorAll('[data-work]').forEach((b) => b.onclick = () => {
      const c = cases.find((x) => x.id === b.dataset.work);
      Casework.open(c.type, c.customerId, () => { loadWorklist(); renderActivity(); Shell.refreshBadges && Shell.refreshBadges(); });
    });
  }

  return { key: 'home', init, needsRows: false };
})();
