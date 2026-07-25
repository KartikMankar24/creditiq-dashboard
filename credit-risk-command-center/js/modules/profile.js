// =============================================================================
//  profile.js — Customer 360 profile + Risk Analysis + AI Underwriter panel.
//  Loads a single customer from IDB by ?id=, renders all sections, the SVG
//  risk gauge (ported from credit_risk_prototype.jsx), colour-coded metrics,
//  and per-customer downloads + CRUD actions.
// =============================================================================
window.ProfilePage = (function () {
  let cust = null;
  let custAi = null;

  function gauge(p) {
    // half-doughnut style SVG gauge, value = default probability 0..1
    const angle = -90 + p * 180;
    const r = 80, cx = 100, cy = 100;
    const arc = (a0, a1, color) => {
      const s = (a0 * Math.PI) / 180, e = (a1 * Math.PI) / 180;
      const x1 = cx + r * Math.cos(s), y1 = cy + r * Math.sin(s);
      const x2 = cx + r * Math.cos(e), y2 = cy + r * Math.sin(e);
      return `<path d="M ${x1} ${y1} A ${r} ${r} 0 0 1 ${x2} ${y2}" stroke="${color}" stroke-width="16" fill="none" stroke-linecap="round"/>`;
    };
    const nx = cx + (r - 6) * Math.cos((angle * Math.PI) / 180);
    const ny = cy + (r - 6) * Math.sin((angle * Math.PI) / 180);
    const rl = F.riskLevel(p);
    return `<svg width="200" height="120" viewBox="0 0 200 118">
      ${arc(180, 240, '#16a34a')}${arc(240, 300, '#d97706')}${arc(300, 360, '#dc2626')}
      <line x1="${cx}" y1="${cy}" x2="${nx}" y2="${ny}" stroke="${rl.color}" stroke-width="3.5" stroke-linecap="round"/>
      <circle cx="${cx}" cy="${cy}" r="6" fill="${rl.color}"/>
      <text x="${cx}" y="${cy - 14}" text-anchor="middle" font-size="26" font-weight="800" fill="${rl.color}" font-family="JetBrains Mono">${(p*100).toFixed(0)}%</text>
      <text x="${cx}" y="${cy + 2}" text-anchor="middle" font-size="10" fill="var(--text-3)" font-family="Inter">DEFAULT PROBABILITY</text>
    </svg>`;
  }

  function metricBar(label, value, display, tone) {
    const colors = { ok: 'var(--risk-green)', warn: 'var(--risk-amber)', bad: 'var(--risk-red)' };
    return `<div class="mbar"><div class="mbar__top"><span>${label}</span><span style="color:${colors[tone]}">${display}</span></div>
      <div class="mbar__track"><div class="mbar__fill" style="width:${Math.min(100, value)}%;background:${colors[tone]}"></div></div></div>`;
  }
  const dl = (pairs) => `<dl class="dl">${pairs.map(([k, v]) => `<dt>${k}</dt><dd>${v ?? '—'}</dd>`).join('')}</dl>`;
  const pill = (cls, txt) => `<span class="badge-pill ${cls}">${txt}</span>`;

  async function init(root) {
    const id = new URLSearchParams(location.search).get('id');
    if (!id) return notFound(root, id);

    // Fast path: try IDB (already hydrated from a prior visit), else seed preview.
    let c = await IDB.get(id);
    if (!c) {
      const pv = await DATA.loadPreview();
      await IDB.bulkPut(pv);
      c = await IDB.get(id);
    }
    // Slow path: customer not in preview — hydrate full set with progress, then retry.
    if (!c) {
      App.showLoader && App.showLoader();
      await DATA.ensureRows((done, total, pct) => App.setProgress && App.setProgress(pct, `Locating customer… ${pct}%`));
      App.hideLoader && App.hideLoader();
      c = await IDB.get(id);
    }
    if (!c) return notFound(root, id);
    cust = c;
    custAi = await AI.explain(c);
    render(root);
  }

  function notFound(root, id) {
    root.innerHTML = `<div class="page"><div class="empty"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/></svg>
      <h3>Customer not found</h3><p class="muted">No record for ID ${id || '—'}.</p>
      <a class="btn btn--primary mt-3" href="${DATA.ROOT}pages/customers.html">Back to customers</a></div></div>`;
  }

  function render(root) {
    const c = cust;
    const rl = F.riskLevel(c.defaultProb);
    const ai = custAi;
    const cb = F.cibilBand(c.cibil);

    root.innerHTML = `<div class="page">
      <div class="flex items-center gap-2 mb-3 text-sm"><a class="muted" href="${DATA.ROOT}pages/customers.html">Customers</a><span class="muted">/</span><b>#${c.id}</b></div>

      <!-- Header -->
      <div class="card mb-3"><div class="card__body">
        <div class="flex items-center justify-between wrap gap-4">
          <div class="flex items-center gap-4">
            <div class="prof-avatar" style="background:linear-gradient(135deg,${rl.color},${rl.color}99)">${F.initials(c.name)}</div>
            <div>
              <h2 style="font-size:21px;font-weight:760;letter-spacing:-.4px">${c.name}</h2>
              <div class="muted text-sm mt-2">Customer <span class="mono">#${c.id}</span> · ${c.age} yrs · ${c.gender==='F'?'Female':'Male'} · ${c.city} (Tier ${c.cityTier})</div>
              <div class="flex gap-2 wrap mt-2">
                ${pill(F.BAND_CLS[c.riskBand], c.riskBand+' · '+F.BAND_LABEL[c.riskBand])}
                ${pill(F.statusPill(c.status), c.status)}
                ${c.fraudFlag?pill('r-red','Fraud Flag'):''}
                ${pill('r-gray', c.segment)}
              </div>
            </div>
          </div>
          <div class="flex gap-2 wrap" id="prof-actions"></div>
        </div>
      </div></div>

      <div class="grid-3" style="align-items:start">
        <!-- LEFT: identity + financial -->
        <div class="flex" style="flex-direction:column;gap:14px">
          ${card('Personal Information', dl([
            ['PAN', `<span class="mono">${c.pan}</span>`], ['Phone', `<span class="mono">${c.phone}</span>`],
            ['Email', c.email], ['Education', c.education], ['Family Status', c.familyStatus],
            ['Dependents', c.children], ['Household Size', c.famMembers], ['Owns Property', c.ownRealty?'Yes':'No']]))}
          ${card('Employment Information', dl([
            ['Type', c.employmentType], ['Occupation', c.occupation], ['Organization', c.organization],
            ['Tenure', c.tenureYrs+' yrs'], ['Income Type', c.incomeType||'—']]))}
          ${card('Financial Information', dl([
            ['Annual Income', F.inr(c.income)], ['Loan Amount', F.inr(c.loanAmount)], ['Annuity', F.inr(c.annuity)],
            ['Goods Price', F.inr(c.goodsPrice)], ['Contract', c.contractType], ['Loan Purpose', c.loanPurpose],
            ['Interest Rate', (c.intRate*100).toFixed(1)+'% p.a.']]))}
        </div>

        <!-- MIDDLE: risk gauge + metrics -->
        <div class="flex" style="flex-direction:column;gap:14px">
          <div class="card"><div class="card__body" style="text-align:center">
            <div class="sec-title" style="justify-content:center">Risk Assessment</div>
            ${gauge(c.defaultProb)}
            <div class="flex gap-2 justify-between mt-3" style="text-align:center">
              <div class="stat-mini"><b style="color:${rl.color}">${c.riskBand}</b><span>Risk Band</span></div>
              <div class="stat-mini"><b>${c.riskScore}</b><span>Risk Score</span></div>
              <div class="stat-mini"><b>${c.cibil}</b><span>CIBIL</span></div>
            </div>
          </div></div>
          ${card('Risk Metrics', riskMetrics(c))}
          ${card('Credit Bureau Information', dl([
            ['CIBIL Score', `${c.cibil} ${pill(cb.cls, cb.label)}`], ['Bureau Risk', c.bureauRisk+'/100'],
            ['Credit Utilization', (c.creditUtil*100).toFixed(0)+'%'], ['DTI Ratio', (c.dti*100).toFixed(1)+'%'],
            ['LTI Ratio', c.lti+'×'], ['Late Payments', c.latePayments], ['DPD Bucket', c.dpdBucket]]))}
        </div>

        <!-- RIGHT: AI underwriter + fraud + collections -->
        <div class="flex" style="flex-direction:column;gap:14px">
          ${aiPanel(ai, c)}
          ${card('Fraud Indicators', fraudPanel(c))}
          ${card('Behavioral & Digital', dl([
            ['Digital Trust', `${c.digitalTrust}/100`], ['Device Risk', `${c.deviceRisk}/100`],
            ['Geolocation Risk', `${c.geoRisk}/100`], ['Identity Risk', `${c.identityRisk}/100`],
            ['Synthetic ID Alert', c.syntheticId?pill('r-red','Yes'):pill('r-green','No')]]))}
          ${card('Loan & Payment History', historyPanel(c))}
        </div>
      </div>

      <div class="card mt-3"><div class="card__head"><div class="card__title">Case &amp; Activity Timeline</div><div class="card__sub">Work history, dispositions and audit for this customer</div></div>
        <div class="card__body" id="prof-timeline"></div></div>
    </div>`;

    renderActions();
    renderTimeline();
    
    // Wire up AI memo draft button
    const memoBtn = document.getElementById('btn-ai-memo');
    if (memoBtn) {
      memoBtn.onclick = async () => {
        Store.toast('Generating Memo...', 'Drafting memo from decision signals', 'info');
        try {
          const res = await AI.memo(c);
          Modal.open({
            title: `AI Underwriter Memo — #${c.id}`,
            wide: true,
            body: `<div style="padding:10px 0">
              <label class="lbl">MEMORANDUM (Grounded in SHAP explanations · Sourced from ${res.sourced_from})</label>
              <pre style="background:var(--bg-2);padding:14px;border:1px solid var(--border);border-radius:6px;font-family:'JetBrains Mono', monospace;font-size:12px;white-space:pre-wrap;line-height:1.5;color:var(--text-1);max-height:350px;overflow-y:auto" id="memo-content">${res.memo}</pre>
            </div>`,
            okText: 'Copy to Clipboard',
            onOk: () => {
              const el = document.getElementById('memo-content');
              navigator.clipboard.writeText(el.textContent);
              Store.toast('Copied', 'Memo copied to clipboard', 'ok');
              return true;
            }
          });
        } catch (err) {
          Store.toast('Generation failed', err.message, 'err');
        }
      };
    }
  }

  function reload() { render(document.getElementById('page-root')); }

  // The single most relevant next action for this record's operational state.
  function contextualAction(c) {
    if (c.fraudFlag && (Store.can('decision') || Store.can('risk'))) return { label: 'Investigate Fraud', type: 'fraud' };
    if (c.dpdBucket && c.dpdBucket !== 'Current' && (Store.can('collections') || Store.can('decision'))) return { label: 'Collections Action', type: 'collections' };
    if (c.status === 'Under Review' && Store.can('decision')) return { label: 'Make Decision', type: 'underwriting' };
    return null;
  }

  function renderTimeline() {
    const c = cust;
    const host = document.getElementById('prof-timeline');
    const cases = Cases.byCustomer(c.id);
    // case summary chips
    const chips = cases.length ? `<div class="flex gap-2 wrap mb-3">${cases.map((k) => {
      const sla = Cases.slaState(k);
      return `<span class="badge-pill ${Cases.STATUS_CLS[k.status]}">${Cases.TYPE_LABEL[k.type]} · ${k.status}${k.disposition ? ' · ' + k.disposition : ''}</span>`;
    }).join('')}</div>` : '';

    // merge case activity + audit entries for this entity
    const ev = [];
    cases.forEach((k) => (k.activity || []).forEach((e) => ev.push({ ts: e.ts, role: e.role, action: e.action, note: e.note })));
    Store.getAudit().filter((a) => String(a.entity) === String(c.id)).forEach((a) => ev.push({ ts: new Date(a.ts).getTime(), role: a.role, action: a.action, note: a.detail }));
    ev.sort((a, b) => b.ts - a.ts);

    const tone = (act) => /reject|confirm|escalat|delete|breach/i.test(act) ? 'bad' : /approve|clear|resolved|create|met/i.test(act) ? 'ok' : /pending|ptp|review|contact|docs/i.test(act) ? 'warn' : '';
    const rel = (ts) => { const m = Math.round((Date.now() - ts) / 60000); return m < 60 ? m + 'm ago' : m < 1440 ? Math.round(m / 60) + 'h ago' : Math.round(m / 1440) + 'd ago'; };

    if (!ev.length) {
      host.innerHTML = chips + `<div class="empty" style="padding:24px 10px"><p class="muted text-sm">No activity yet. Use the actions above to work this customer — every step is recorded here.</p></div>`;
      return;
    }
    host.innerHTML = chips + `<ul class="timeline">${ev.slice(0, 30).map((e) => `
      <li class="${tone(e.action)}">
        <div class="tl-act">${e.action}</div>
        ${e.note ? `<div class="tl-note">${e.note}</div>` : ''}
        <div class="tl-meta">${Store.ROLES[e.role]?.label || e.role || 'System'} · ${rel(e.ts)}</div>
      </li>`).join('')}</ul>`;
  }

  function card(title, body) {
    return `<div class="card"><div class="card__head"><div class="card__title">${title}</div></div><div class="card__body">${body}</div></div>`;
  }

  function riskMetrics(c) {
    const m = [
      ['Default Probability', c.defaultProb*100, (c.defaultProb*100).toFixed(1)+'%', F.tone(c.defaultProb, 0.15, 0.32)],
      ['Fraud Probability', c.fraudProb*100, (c.fraudProb*100).toFixed(1)+'%', F.tone(c.fraudProb, 0.2, 0.4)],
      ['Credit Utilization', c.creditUtil*100, (c.creditUtil*100).toFixed(0)+'%', F.tone(c.creditUtil, 0.5, 0.7)],
      ['Debt-to-Income', c.dti*100, (c.dti*100).toFixed(0)+'%', F.tone(c.dti, 0.4, 0.55)],
      ['Loan-to-Income', Math.min(100, c.lti*12), c.lti+'×', F.tone(c.lti, 5, 8)],
    ];
    return m.map((x) => metricBar(...x)).join('') +
      `<div class="flex justify-between mt-3 text-sm" style="padding-top:12px;border-top:1px solid var(--border)">
        <span class="muted">Expected Loss</span><b style="color:var(--risk-red)">${F.inr(c.expectedLoss)}</b></div>`;
  }

  function aiPanel(ai, c) {
    const toneCls = { Low: 'r-green', Medium: 'r-amber', High: 'r-red' };
    const decCls = { Approve: 'r-green', Review: 'r-amber', Reject: 'r-red' };
    return `<div class="card ai-card"><div class="card__head">
        <div class="flex items-center gap-2"><div class="ai-spark">✦</div><div><div class="card__title">AI Underwriter</div><div class="card__sub">Explainable assessment</div></div></div>
        ${pill(decCls[ai.decision], ai.decision)}
      </div><div class="card__body">
        <div class="flex gap-3 mb-3">
          <div class="ai-stat"><span>Risk Level</span><b class="${toneCls[ai.level].replace('r-','c-')}" style="color:var(--risk-${ai.level==='Low'?'green':ai.level==='Medium'?'amber':'red'})">${ai.level}</b></div>
          <div class="ai-stat"><span>Default Prob</span><b>${(ai.defaultProb*100).toFixed(1)}%</b></div>
          <div class="ai-stat"><span>Fraud Prob</span><b>${(ai.fraudProb*100).toFixed(1)}%</b></div>
        </div>
        <div class="ai-sec"><div class="ai-sec__t" style="color:var(--risk-red)">▾ Key Risk Factors</div>
          <ul class="ai-list neg">${ai.negatives.map((x)=>`<li>${x}</li>`).join('')}</ul></div>
        <div class="ai-sec"><div class="ai-sec__t" style="color:var(--risk-green)">▴ Positive Factors</div>
          <ul class="ai-list pos">${ai.positives.map((x)=>`<li>${x}</li>`).join('')}</ul></div>
        <div class="ai-reco"><b>Recommendation</b><p>${ai.recommendation}</p></div>
        <button class="btn btn--primary btn--sm mt-3" style="width:100%" id="btn-ai-memo">✦ Draft Underwriting Memo</button>
      </div></div>`;
  }

  function fraudPanel(c) {
    const bucketCls = { Low:'r-green', Medium:'r-amber', High:'r-red', Critical:'r-red' };
    return dl([
      ['Fraud Probability', `${(c.fraudProb*100).toFixed(1)}% ${pill(bucketCls[c.fraudBucket], c.fraudBucket)}`],
      ['Device Risk', c.deviceRisk+'/100'], ['Geolocation Risk', c.geoRisk+'/100'],
      ['Identity Risk', c.identityRisk+'/100'], ['Synthetic Identity', c.syntheticId?'⚠ Alert':'Clear'],
      ['Overall', c.fraudFlag?pill('r-red','Flagged for review'):pill('r-green','No anomaly')]]);
  }

  function historyPanel(c) {
    const recov = (c.recoveryRate*100).toFixed(0);
    const dpdCls = c.dpdBucket==='Current' ? 'r-green' : c.dpdBucket==='90+' ? 'r-red' : 'r-amber';
    return dl([
      ['Application Date', F.date(c.appDate)], ['Vintage', c.vintageBucket],
      ['Current DPD', pill(dpdCls, c.dpdBucket)], ['Late Payments', c.latePayments],
      ['Recovery Rate', recov+'%'], ['Actual Outcome', c.actualDefault?pill('r-red','Defaulted'):pill('r-green','Performing')]]);
  }

  function renderActions() {
    const c = cust;
    const host = document.getElementById('prof-actions');
    const dlBtn = (label, fn) => { const b = document.createElement('button'); b.className = 'btn btn--ghost btn--sm'; b.textContent = label; b.onclick = fn; return b; };

    // contextual primary action — the next best step for this record's state
    const ctx = contextualAction(c);
    if (ctx) {
      const b = document.createElement('button');
      b.className = 'btn btn--primary btn--sm'; b.textContent = ctx.label;
      b.onclick = () => Casework.open(ctx.type, c.id, (rec) => { if (rec) cust = rec; reload(); Shell.refreshBadges && Shell.refreshBadges(); });
      host.appendChild(b);
    }

    const items = [
      ['PDF Profile', () => Downloads.customerPDF(c, 'profile')],
      ['Credit Report', () => Downloads.customerPDF(c, 'credit')],
      ['Risk Report', () => Downloads.customerPDF(c, 'risk')],
      ['Underwriting', () => Downloads.customerPDF(c, 'underwriting')],
      ['JSON', () => Downloads.customerJSON(c)],
      ['CSV', () => Downloads.customerCSV(c)],
    ];
    items.forEach(([l, f]) => host.appendChild(dlBtn(l, f)));

    if (Store.can('decision') || Store.can('collections')) {
      const upd = document.createElement('button'); upd.className = 'btn btn--ghost btn--sm'; upd.textContent = 'Update Status';
      upd.onclick = openStatusModal; host.appendChild(upd);
    }
    if (Store.can('edit')) {
      const edit = document.createElement('button'); edit.className = 'btn btn--primary btn--sm'; edit.textContent = 'Edit';
      edit.onclick = () => CRUD.editCustomer(c, (rec) => { cust = rec; render(document.getElementById('page-root')); });
      host.appendChild(edit);
      const del = document.createElement('button'); del.className = 'btn btn--danger btn--sm'; del.textContent = 'Delete';
      del.onclick = () => CRUD.deleteCustomer(c, () => setTimeout(()=>location.href=DATA.ROOT+'pages/customers.html', 700));
      host.appendChild(del);
    }
  }

  function openStatusModal() {
    const c = cust;
    Modal.open({ title: `Update — ${c.name}`, body: `
      <div class="form-grid">
        <div><label class="lbl">Approval Status</label><select class="field" id="u-status" style="width:100%">
          <option ${c.status==='Approved'?'selected':''}>Approved</option><option ${c.status==='Under Review'?'selected':''}>Under Review</option><option ${c.status==='Rejected'?'selected':''}>Rejected</option></select></div>
        <div><label class="lbl">Risk Category</label><select class="field" id="u-band" style="width:100%">
          ${['P1','P2','P3','P4','P5'].map((b)=>`<option ${c.riskBand===b?'selected':''}>${b}</option>`).join('')}</select></div>
        <div><label class="lbl">DPD / Collections</label><select class="field" id="u-dpd" style="width:100%">
          ${['Current','1-30','31-60','61-90','90+'].map((d)=>`<option ${c.dpdBucket===d?'selected':''}>${d}</option>`).join('')}</select></div>
        <div><label class="lbl">Fraud Flag</label><select class="field" id="u-fraud" style="width:100%">
          <option value="0" ${!c.fraudFlag?'selected':''}>Clear</option><option value="1" ${c.fraudFlag?'selected':''}>Flagged</option></select></div>
      </div>`,
      okText: 'Apply update',
      onOk: () => {
        const patch = {
          status: document.getElementById('u-status').value,
          riskBand: document.getElementById('u-band').value,
          riskBandLabel: F.BAND_LABEL[document.getElementById('u-band').value],
          dpdBucket: document.getElementById('u-dpd').value,
          fraudFlag: +document.getElementById('u-fraud').value,
        };
        CRUD.updateStatus(c, patch, 'Status updated', (rec) => { cust = rec; render(document.getElementById('page-root')); });
        return true;
      } });
  }

  return { key: 'customers', init, needsRows: false };
})();
