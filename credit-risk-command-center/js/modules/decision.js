// =============================================================================
//  decision.js — Underwriting workspace.
//    • Queue (default): worklist of applications awaiting a credit decision,
//      enriched with case state; each row opens the Casework.decision dialog.
//    • What-if Simulator: the standalone scorecard calculator (kept intact).
//  Uses the shared AI.score()/AI.explain() so the queue and simulator agree
//  with the live portfolio scoring.
// =============================================================================
window.DecisionPage = (function () {
  const EMP = ['Private — Salaried','Government Employee','Self-Employed (Business)','Self-Employed (Gig)','Retired / Pensioner','Student'];
  let view = 'queue';
  let q = { page: 1, pageSize: 25, band: '', sla: '', mine: false, total: 0, rows: [] };
  const selected = new Set();
  const seed = {};

  function policyDecision(pd, dti, cibil) {
    if (pd >= 0.45 || dti > 0.60) return 'Reject';
    if (pd >= 0.22 || dti > 0.45 || cibil < 600) return 'Review';
    return 'Approve';
  }

  function init(root) {
    root.innerHTML = `<div class="page">
      <div class="page__head">
        <div><div class="page__title">Underwriting</div>
          <div class="page__sub">Work the credit decision queue · or simulate a scorecard outcome</div></div>
        <div class="seg" id="uw-tabs">
          <button data-v="queue" class="${view==='queue'?'active':''}">Decision Queue</button>
          <button data-v="sim" class="${view==='sim'?'active':''}">What-if Simulator</button>
        </div>
      </div>
      <div id="uw-body"></div>
    </div>`;
    document.querySelectorAll('#uw-tabs button').forEach((b) => b.onclick = () => {
      view = b.dataset.v;
      document.querySelectorAll('#uw-tabs button').forEach((x) => x.classList.toggle('active', x === b));
      route();
    });
    route();
  }

  function route() {
    const body = document.getElementById('uw-body');
    if (view === 'sim') return renderSimulator(body);
    renderQueue(body);
  }

  // ===========================================================================
  //  DECISION QUEUE
  // ===========================================================================
  function renderQueue(body) {
    body.innerHTML = `
      <div class="card"><div class="card__body">
        <div class="toolbar">
          <div class="muted text-sm" style="margin-right:auto" id="uw-count">Loading queue…</div>
          <select class="field" id="uw-band"><option value="">All bands</option><option>P1</option><option>P2</option><option>P3</option><option>P4</option><option>P5</option></select>
          <select class="field" id="uw-sla"><option value="">Any SLA</option><option value="breach">Breached</option><option value="soon">Due soon</option></select>
          <label class="chip" id="uw-mine-wrap" style="user-select:none"><input type="checkbox" id="uw-mine" style="margin-right:6px"/>Assigned to me</label>
          <button class="btn btn--ghost btn--sm" id="uw-assign" disabled>Assign to me (<span id="uw-seln">0</span>)</button>
        </div>
        <div class="table-wrap"><table class="data"><thead><tr>
          <th class="no-sort"><input type="checkbox" id="uw-all"/></th>
          <th class="no-sort">Priority</th><th class="no-sort">Applicant</th><th class="no-sort">Loan</th><th class="no-sort">CIBIL</th>
          <th class="no-sort">PD</th><th class="no-sort">Band</th><th class="no-sort">Model</th><th class="no-sort">SLA</th>
          <th class="no-sort">Status</th><th class="no-sort"></th>
        </tr></thead><tbody id="uw-tbody"><tr><td colspan="11"><div class="empty"><span class="spinner" style="margin:0 auto"></span></div></td></tr></tbody></table></div>
        <div class="pager"><div class="pager__info" id="uw-pginfo">—</div><div class="pager__ctrls" id="uw-pgctrls"></div></div>
      </div></div>`;

    document.getElementById('uw-band').onchange = (e) => { q.band = e.target.value; q.page = 1; loadQueue(); };
    document.getElementById('uw-sla').onchange = (e) => { q.sla = e.target.value; q.page = 1; loadQueue(); };
    document.getElementById('uw-mine').onchange = (e) => { q.mine = e.target.checked; q.page = 1; loadQueue(); };
    document.getElementById('uw-assign').onclick = () => Casework.assign([...selected], seed, () => { selected.clear(); syncSel(); loadQueue(); Shell.refreshBadges && Shell.refreshBadges(); });
    document.getElementById('uw-all').onchange = (e) => { q.rows.forEach((it) => e.target.checked ? selected.add(it.case.id) : selected.delete(it.case.id)); syncSel(); renderRows(); };
    loadQueue();
    window.addEventListener('rows-ready', () => loadQueue(), { once: true });
  }

  async function loadQueue() {
    const filter = { status: 'Under Review' };
    if (q.band) filter.riskBand = q.band;
    let res;
    try { res = await IDB.query({ filter, sort: 'defaultProb', dir: 'desc', page: q.page, pageSize: q.pageSize }); }
    catch (e) { res = { rows: [], total: 0 }; }
    q.total = res.total;
    let items = res.rows.map((row) => { const k = Cases.ensureFor(row, 'underwriting'); seed[k.id] = row; return { case: k, row }; });
    // case-derived filters apply to the current page
    const role = Store.getRole();
    if (q.mine) items = items.filter((it) => it.case.assignee === role);
    if (q.sla) items = items.filter((it) => Cases.slaState(it.case).cls === q.sla);
    items.sort((a, b) => (Cases.PRIO_RANK[a.case.priority] - Cases.PRIO_RANK[b.case.priority]) || (a.case.slaDueTs - b.case.slaDueTs));
    q.rows = items;
    document.getElementById('uw-count').innerHTML = `<b>${F.num(q.total)}</b> applications awaiting decision`;
    renderRows(); renderPager();
  }

  function renderRows() {
    const tb = document.getElementById('uw-tbody');
    if (!q.rows.length) { tb.innerHTML = `<tr><td colspan="11"><div class="empty">No applications match the current filters.</div></td></tr>`; return; }
    const decCls = { Approve: 'r-green', Review: 'r-amber', Reject: 'r-red' };
    tb.innerHTML = q.rows.map((it) => {
      const c = it.row, k = it.case; const sla = Cases.slaState(k);
      const reco = policyDecision(c.defaultProb, c.dti, c.cibil);
      return `<tr data-id="${c.id}">
        <td onclick="event.stopPropagation()"><input type="checkbox" class="uw-sel" data-cid="${k.id}" ${selected.has(k.id)?'checked':''}/></td>
        <td><span class="priority ${k.priority}">${k.priority}</span></td>
        <td><span class="avatar-sm">${F.initials(c.name)}</span><span class="cell-name">${c.name}</span> <span class="cell-id">#${c.id}</span></td>
        <td class="cell-strong">${F.inrCompact(c.loanAmount)}</td>
        <td>${c.cibil}</td>
        <td><b style="color:${F.riskLevel(c.defaultProb).color}">${(c.defaultProb*100).toFixed(1)}%</b></td>
        <td><span class="badge-pill ${F.BAND_CLS[c.riskBand]}">${c.riskBand}</span></td>
        <td><span class="badge-pill ${decCls[reco]}">${reco}</span></td>
        <td><span class="sla sla--${sla.cls}">${Cases.slaText(k)}</span></td>
        <td><span class="badge-pill ${Cases.STATUS_CLS[k.status]}">${k.status}</span></td>
        <td onclick="event.stopPropagation()"><button class="btn btn--primary btn--sm" data-dec="${c.id}">Decide</button></td>
      </tr>`;
    }).join('');
    tb.querySelectorAll('tr[data-id]').forEach((tr) => tr.onclick = () => location.href = DATA.ROOT + 'pages/profile.html?id=' + tr.dataset.id);
    tb.querySelectorAll('[data-dec]').forEach((b) => b.onclick = () => Casework.decision(+b.dataset.dec, () => { loadQueue(); Shell.refreshBadges && Shell.refreshBadges(); }));
    tb.querySelectorAll('.uw-sel').forEach((cb) => cb.onchange = () => { cb.checked ? selected.add(cb.dataset.cid) : selected.delete(cb.dataset.cid); syncSel(); });
  }

  function syncSel() {
    document.getElementById('uw-seln').textContent = selected.size;
    document.getElementById('uw-assign').disabled = selected.size === 0;
  }

  function renderPager() {
    const pages = Math.max(1, Math.ceil(q.total / q.pageSize));
    const from = q.total ? (q.page - 1) * q.pageSize + 1 : 0;
    const to = Math.min(q.page * q.pageSize, q.total);
    document.getElementById('uw-pginfo').innerHTML = `Showing <b>${F.num(from)}–${F.num(to)}</b> of <b>${F.num(q.total)}</b>`;
    const ctr = document.getElementById('uw-pgctrls');
    ctr.innerHTML = `<button ${q.page<=1?'disabled':''} data-pg="${q.page-1}">‹ Prev</button>
      <button disabled>Page ${q.page} / ${pages}</button>
      <button ${q.page>=pages?'disabled':''} data-pg="${q.page+1}">Next ›</button>`;
    ctr.querySelectorAll('[data-pg]').forEach((b) => b.onclick = () => { q.page = +b.dataset.pg; selected.clear(); syncSel(); loadQueue(); window.scrollTo({top:0,behavior:'smooth'}); });
  }

  // ===========================================================================
  //  WHAT-IF SIMULATOR  (preserved scorecard calculator)
  // ===========================================================================
  function renderSimulator(body) {
    body.innerHTML = `
      <div class="grid-2" style="align-items:start">
        <div class="card"><div class="card__head"><div class="card__title">Applicant Inputs</div></div>
          <div class="card__body">
            <div class="form-grid">
              <div><label class="lbl">Annual Income (₹)</label><input class="field" id="d-income" type="number" value="600000" style="width:100%"/></div>
              <div><label class="lbl">Loan Amount (₹)</label><input class="field" id="d-loan" type="number" value="900000" style="width:100%"/></div>
              <div class="full"><label class="lbl">Requested Amount <span id="d-loan-l" class="muted"></span></label>
                <input type="range" id="d-loan-r" min="50000" max="5000000" step="50000" value="900000" style="width:100%"/></div>
              <div><label class="lbl">CIBIL Score <span id="d-cibil-l" class="muted"></span></label>
                <input type="range" id="d-cibil" min="300" max="900" step="5" value="710" style="width:100%"/></div>
              <div><label class="lbl">Credit Utilization <span id="d-util-l" class="muted"></span></label>
                <input type="range" id="d-util" min="0" max="100" step="1" value="35" style="width:100%"/></div>
              <div><label class="lbl">Late Payments (12 mo)</label><input class="field" id="d-late" type="number" value="0" min="0" max="24" style="width:100%"/></div>
              <div><label class="lbl">Existing Loans</label><input class="field" id="d-loans" type="number" value="1" min="0" max="10" style="width:100%"/></div>
              <div class="full"><label class="lbl">Employment Type</label>
                <select class="field" id="d-emp" style="width:100%">${EMP.map((e)=>`<option ${e==='Private — Salaried'?'selected':''}>${e}</option>`).join('')}</select></div>
            </div>
            <div class="flex gap-2 mt-4">
              <button class="btn btn--primary grow" id="d-run">Run Decision</button>
              <button class="btn btn--ghost" id="d-reset">Reset</button>
            </div>
          </div>
        </div>

        <div class="card" id="d-result-card"><div class="card__head"><div class="card__title">Decision Output</div><div class="card__sub" id="d-result-sub">Adjust inputs and run</div></div>
          <div class="card__body" id="d-result">
            <div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M12 2v4m0 12v4M2 12h4m12 0h4"/><circle cx="12" cy="12" r="3.2"/></svg>
              <p class="muted">Enter applicant details to generate a credit decision.</p></div>
          </div>
        </div>
      </div>`;
    wireSim();
    runSim();
  }

  function syncLabels() {
    const cibil = +document.getElementById('d-cibil').value;
    const util = +document.getElementById('d-util').value;
    const loan = +document.getElementById('d-loan-r').value;
    document.getElementById('d-cibil-l').textContent = cibil + ' · ' + F.cibilBand(cibil).label;
    document.getElementById('d-util-l').textContent = util + '%';
    document.getElementById('d-loan-l').textContent = '· ' + F.inrCompact(loan);
    document.getElementById('d-loan').value = loan;
  }

  function wireSim() {
    ['d-cibil','d-util','d-loan-r'].forEach((id) => document.getElementById(id).addEventListener('input', () => { syncLabels(); runSim(); }));
    document.getElementById('d-loan').addEventListener('input', (e) => { document.getElementById('d-loan-r').value = e.target.value; syncLabels(); runSim(); });
    ['d-income','d-late','d-loans','d-emp'].forEach((id) => document.getElementById(id).addEventListener('input', runSim));
    document.getElementById('d-run').onclick = runSim;
    document.getElementById('d-reset').onclick = () => renderSimulator(document.getElementById('uw-body'));
    syncLabels();
  }

  async function runSim() {
    if (!Store.can('decision')) {
      document.getElementById('d-result').innerHTML = `<div class="empty"><p class="muted">Your role does not have underwriting decision rights.</p></div>`;
      return;
    }
    const input = {
      income: +document.getElementById('d-income').value,
      loanAmount: +document.getElementById('d-loan').value,
      cibil: +document.getElementById('d-cibil').value,
      creditUtil: +document.getElementById('d-util').value / 100,
      latePayments: +document.getElementById('d-late').value,
      existingLoans: +document.getElementById('d-loans').value,
      employmentType: document.getElementById('d-emp').value,
    };
    const r = await AI.score(input);
    const decColor = { Approve:'var(--risk-green)', Review:'var(--risk-amber)', Reject:'var(--risk-red)' };
    const card = document.getElementById('d-result-card');
    card.style.boxShadow = `0 0 0 2px ${decColor[r.decision]}, var(--shadow)`;
    document.getElementById('d-result-sub').textContent = 'Generated from current inputs';

    const stat = (label, val, sub) => `<div class="dstat"><span>${label}</span><b>${val}</b>${sub?`<small>${sub}</small>`:''}</div>`;
    document.getElementById('d-result').innerHTML = `
      <div class="dverdict" style="background:${decColor[r.decision]}1a;border:1px solid ${decColor[r.decision]}">
        <div class="dverdict__big" style="color:${decColor[r.decision]}">${r.decision.toUpperCase()}</div>
        <div class="dverdict__band">${F.BAND_LABEL[r.band]} risk · Band ${r.band}</div>
      </div>
      <div class="grid-2 mt-3">
        ${stat('Default Probability', (r.pd*100).toFixed(1)+'%')}
        ${stat('Risk Band', r.band, F.BAND_LABEL[r.band])}
        ${stat('Recommended Rate', (r.rate*100).toFixed(1)+'%', 'per annum')}
        ${stat('Expected Loss', F.inrCompact(r.expectedLoss), 'PD × LGD × EAD')}
        ${stat('Debt-to-Income', (r.dti*100).toFixed(0)+'%')}
        ${stat('Loan-to-Income', r.lti.toFixed(2)+'×')}
      </div>
      <div class="ai-reco mt-3"><b>Underwriter Guidance</b><p>${guidance(r, input)}</p></div>
      <button class="btn btn--ghost btn--sm mt-3" id="d-save">Save scenario to audit log</button>`;

    document.getElementById('d-save').onclick = () => {
      Store.logAudit('SIMULATE', `Decision ${r.decision} · ${r.band} · PD ${(r.pd*100).toFixed(1)}% · loan ${F.inrCompact(input.loanAmount)}`);
      Store.toast('Scenario saved', 'Recorded in audit trail', 'ok');
    };
  }

  function guidance(r, i) {
    if (r.decision === 'Approve') return `Applicant clears automated policy. Eligible for straight-through processing at ${(r.rate*100).toFixed(1)}% p.a. Consider cross-sell given low risk profile.`;
    if (r.decision === 'Review') return `Borderline profile (PD ${(r.pd*100).toFixed(1)}%). Recommend manual review: verify income documents, reduce sanction to ~${F.inrCompact(i.loanAmount*0.7)}, and price at ${(r.rate*100).toFixed(1)}% p.a. with step-up on default.`;
    return `Decline recommended — modelled default probability (${(r.pd*100).toFixed(1)}%) and/or leverage exceed policy limits. If relationship value is high, consider a secured product or a co-applicant.`;
  }

  return { key: 'decision', init, needsRows: false };
})();
