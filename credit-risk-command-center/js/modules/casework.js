// =============================================================================
//  casework.js — the disposition dialogs (global `Casework`).
//
//  Built ONCE and reused by the Work Queue hub, the three domain worklists
//  (Underwriting / Fraud / Collections) and the customer Profile, so the same
//  action behaves identically everywhere a case can be worked.
//
//  Every disposition writes through all three layers:
//    • CRUD.updateStatus(...)  → customer schema fields (status, fraudFlag, dpd)
//    • Cases.update(...)       → process metadata (status, disposition, activity)
//    • Store.logAudit(...)     → tamper-evident audit trail (shown in Admin)
//  …and is gated by Store.can() RBAC. onDone(rec, caseObj) fires on success.
// =============================================================================
window.Casework = (function () {
  const HOUR = 3600e3;

  // ---- small UI helpers -----------------------------------------------------
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (m) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[m]));
  const pill = (cls, txt) => `<span class="badge-pill ${cls}">${txt}</span>`;

  function chipRow(group, items, multi = true) {
    return `<div class="reason-grid" data-chips="${group}" data-multi="${multi ? 1 : 0}">` +
      items.map((t) => `<button type="button" class="chip" data-v="${esc(t)}">${esc(t)}</button>`).join('') + `</div>`;
  }
  function wireChips(host) {
    host.querySelectorAll('[data-chips]').forEach((grid) => {
      const multi = grid.dataset.multi === '1';
      grid.querySelectorAll('.chip').forEach((c) => c.onclick = () => {
        if (!multi) grid.querySelectorAll('.chip').forEach((x) => { if (x !== c) x.classList.remove('active'); });
        c.classList.toggle('active');
      });
    });
  }
  const selectedChips = (group) => [...document.querySelectorAll(`[data-chips="${group}"] .chip.active`)].map((c) => c.dataset.v);

  // signal bar (0–100 risk dimension)
  function signal(label, v) {
    const col = v >= 60 ? 'var(--risk-red)' : v >= 35 ? 'var(--risk-amber)' : 'var(--risk-green)';
    return `<div class="mbar"><div class="mbar__top"><span>${label}</span><span style="color:${col}">${v}/100</span></div>
      <div class="mbar__track"><div class="mbar__fill" style="width:${Math.min(100, v)}%;background:${col}"></div></div></div>`;
  }
  const fact = (k, v) => `<div class="ws-fact"><span>${k}</span><b>${v}</b></div>`;

  async function resolve(custOrId) {
    if (custOrId && typeof custOrId === 'object') return custOrId;
    return await IDB.get(custOrId);
  }

  // Central commit: applies schema patch (if any) + case patch + audit + toast.
  function commit({ c, type, schemaPatch, casePatch, disposition, note, auditAction, auditDetail, onDone }) {
    const cid = Cases.caseId(c.id, type);
    const finishCase = (rec) => {
      Cases.update(cid, Object.assign({
        type, customerId: c.id, customerName: c.name,
        assignee: Store.getRole(), disposition: disposition || null,
      }, casePatch || {}), note || disposition || null, c);
      Store.logAudit(auditAction, auditDetail, c.id);
      onDone && onDone(rec || c, Cases.get(cid));
    };
    if (schemaPatch && Object.keys(schemaPatch).length) {
      CRUD.updateStatus(c, schemaPatch, auditDetail, (rec) => finishCase(rec));
    } else {
      finishCase(c);
    }
  }

  function footHint(text) {
    // inject a left-aligned hint into the modal foot
    const foot = document.querySelector('.modal-back .modal__foot');
    if (foot && !foot.querySelector('.ws-hint')) {
      const span = document.createElement('span');
      span.className = 'ws-hint muted text-xs'; span.style.cssText = 'margin-right:auto;align-self:center';
      span.textContent = text; foot.prepend(span);
    }
  }

  // ===========================================================================
  //  UNDERWRITING — credit decision
  // ===========================================================================
  async function decision(custOrId, onDone) {
    if (!(Store.can('decision'))) return Store.toast('Permission denied', 'Your role cannot make underwriting decisions', 'err');
    const c = await resolve(custOrId);
    if (!c) return Store.toast('Not found', 'Customer record unavailable', 'err');
    const ai = await AI.explain(c);
    const k = Cases.ensureFor(c, 'underwriting');
    const decCls = { Approve: 'r-green', Review: 'r-amber', Reject: 'r-red' };

    Modal.open({
      title: `Underwriting — ${c.name}`, wide: true, okText: 'Submit decision',
      body: `<div class="workspace">
        <div class="ws-context">
          <div class="ws-sub">Application</div>
          <div class="ws-facts">
            ${fact('Customer', '#' + c.id)}${fact('Loan', F.inrCompact(c.loanAmount))}
            ${fact('Income', F.inrCompact(c.income))}${fact('CIBIL', c.cibil)}
            ${fact('PD', (c.defaultProb * 100).toFixed(1) + '%')}${fact('Band', c.riskBand)}
            ${fact('DTI', (c.dti * 100).toFixed(0) + '%')}${fact('LTI', c.lti + '×')}
          </div>
          <div class="ai-reco mt-3"><b>Model recommendation — ${ai.decision}</b>
            <p>${ai.recommendation}</p></div>
          <div class="ws-sub mt-3">Top risk factors</div>
          <ul class="ai-list neg" style="margin-top:6px">${ai.negatives.slice(0, 3).map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
        </div>
        <div class="ws-action">
          <label class="lbl">Decision</label>
          ${chipRow('dec', ['Approve', 'Approve with conditions', 'Refer to senior', 'Reject'], false)}
          <div id="dec-reason-wrap" class="mt-3" style="display:none">
            <label class="lbl" id="dec-reason-lbl">Reason codes</label>
            <div id="dec-reason-host"></div>
          </div>
          <div id="dec-cond-wrap" class="mt-3" style="display:none">
            <label class="lbl">Conditions / sanction note</label>
            <input class="field" id="dec-cond" style="width:100%" placeholder="e.g. reduce sanction to ₹6L, verify salary slips"/>
          </div>
          <label class="lbl mt-3">Underwriter note</label>
          <textarea class="field" id="dec-note" rows="2" style="width:100%;resize:vertical" placeholder="Optional rationale recorded to the audit trail"></textarea>
          <div class="ws-current mt-3">Current status: ${pill(F.statusPill(c.status), c.status)} · SLA ${Cases.slaText(k)}</div>
        </div>
      </div>`,
      onOk: () => {
        const dec = selectedChips('dec')[0];
        if (!dec) { Store.toast('Choose a decision', '', 'warn'); return false; }
        const reasons = selectedChips('decr');
        const note = document.getElementById('dec-note').value.trim();
        const cond = (document.getElementById('dec-cond') || {}).value || '';
        let schemaPatch = {}, casePatch = {}, disposition = dec;
        const noteFull = [reasons.length ? 'Reasons: ' + reasons.join(', ') : '', cond ? 'Conditions: ' + cond : '', note].filter(Boolean).join(' · ');
        if (dec === 'Approve' || dec === 'Approve with conditions') {
          schemaPatch = { status: 'Approved' }; casePatch = { status: 'Resolved', meta: { conditions: cond || null } };
        } else if (dec === 'Reject') {
          schemaPatch = { status: 'Rejected' }; casePatch = { status: 'Resolved' };
        } else { // Refer to senior
          casePatch = { status: 'Escalated' };
        }
        commit({ c, type: 'underwriting', schemaPatch, casePatch, disposition, note: noteFull || disposition,
          auditAction: 'DECISION', auditDetail: `${dec} · ${c.name}${reasons.length ? ' · ' + reasons.join('/') : ''}`,
          onDone });
        Store.toast('Decision recorded', `${dec} · ${c.name}`, dec === 'Reject' ? 'warn' : 'ok');
        return true;
      },
    });

    // dynamic reveal of reason codes / conditions
    const back = document.querySelector('.modal-back');
    wireChips(back);
    const REASONS = {
      'Approve': ['Strong bureau', 'Low leverage', 'Clean history', 'Stable employment'],
      'Approve with conditions': ['Income verification', 'Reduced sanction', 'Co-applicant', 'Collateral', 'Step-up pricing'],
      'Refer to senior': ['Borderline PD', 'Manual income review', 'Document discrepancy', 'High-value exposure'],
      'Reject': ['Sub-prime score', 'High DTI/leverage', 'Adverse bureau', 'Insufficient income', 'Policy exclusion', 'Fraud indicators'],
    };
    back.querySelectorAll('[data-chips="dec"] .chip').forEach((chip) => chip.addEventListener('click', () => {
      const dec = chip.classList.contains('active') ? chip.dataset.v : null;
      const rw = document.getElementById('dec-reason-wrap'); const cw = document.getElementById('dec-cond-wrap');
      const host = document.getElementById('dec-reason-host');
      if (dec) {
        host.innerHTML = chipRow('decr', REASONS[dec] || []);
        wireChips(host);
        document.getElementById('dec-reason-lbl').textContent = dec === 'Reject' ? 'Decline reason codes' : 'Reason codes';
        rw.style.display = ''; cw.style.display = dec === 'Approve with conditions' ? '' : 'none';
      } else { rw.style.display = 'none'; cw.style.display = 'none'; }
    }));
  }

  // ===========================================================================
  //  FRAUD — investigation disposition
  // ===========================================================================
  async function fraud(custOrId, onDone) {
    if (!(Store.can('decision') || Store.can('risk'))) return Store.toast('Permission denied', 'Your role cannot work fraud cases', 'err');
    const c = await resolve(custOrId);
    if (!c) return Store.toast('Not found', 'Customer record unavailable', 'err');
    const k = Cases.ensureFor(c, 'fraud');

    Modal.open({
      title: `Fraud Investigation — ${c.name}`, wide: true, okText: 'Submit disposition',
      body: `<div class="workspace">
        <div class="ws-context">
          <div class="ws-sub">Identity & device signals</div>
          ${signal('Device risk', c.deviceRisk || 0)}
          ${signal('Geolocation risk', c.geoRisk || 0)}
          ${signal('Identity risk', c.identityRisk || 0)}
          ${signal('Bureau risk', c.bureauRisk || 0)}
          <div class="ws-facts mt-3">
            ${fact('Fraud prob', (c.fraudProb * 100).toFixed(0) + '%')}${fact('Bucket', c.fraudBucket)}
            ${fact('Synthetic ID', c.syntheticId ? 'ALERT' : 'Clear')}${fact('City', `${c.city} · T${c.cityTier}`)}
          </div>
        </div>
        <div class="ws-action">
          <label class="lbl">Disposition</label>
          ${chipRow('frd', ['Clear — no fraud', 'Confirm fraud', 'Escalate to SIU', 'Request documents'], false)}
          <label class="lbl mt-3">Investigation note</label>
          <textarea class="field" id="frd-note" rows="3" style="width:100%;resize:vertical" placeholder="Findings recorded to the audit trail"></textarea>
          <div class="ws-current mt-3">Case status: ${pill(Cases.STATUS_CLS[k.status], k.status)} · SLA ${Cases.slaText(k)}</div>
        </div>
      </div>`,
      onOk: () => {
        const d = selectedChips('frd')[0];
        if (!d) { Store.toast('Choose a disposition', '', 'warn'); return false; }
        const note = document.getElementById('frd-note').value.trim();
        let schemaPatch = {}, casePatch = {};
        if (d === 'Clear — no fraud') { schemaPatch = { fraudFlag: 0 }; casePatch = { status: 'Resolved' }; }
        else if (d === 'Confirm fraud') { schemaPatch = { fraudFlag: 1, status: 'Rejected' }; casePatch = { status: 'Resolved' }; }
        else if (d === 'Escalate to SIU') { casePatch = { status: 'Escalated' }; }
        else { casePatch = { status: 'Pending' }; } // request documents
        commit({ c, type: 'fraud', schemaPatch, casePatch, disposition: d, note: note || d,
          auditAction: 'INVESTIGATE', auditDetail: `${d} · ${c.name}`, onDone });
        Store.toast('Disposition recorded', `${d} · ${c.name}`, d === 'Confirm fraud' ? 'warn' : 'ok');
        return true;
      },
    });
    wireChips(document.querySelector('.modal-back'));
  }

  // ===========================================================================
  //  COLLECTIONS — recovery action
  // ===========================================================================
  async function collections(custOrId, onDone) {
    if (!(Store.can('collections') || Store.can('decision'))) return Store.toast('Permission denied', 'Your role cannot work collections', 'err');
    const c = await resolve(custOrId);
    if (!c) return Store.toast('Not found', 'Customer record unavailable', 'err');
    const k = Cases.ensureFor(c, 'collections');
    const dpdCls = { 'Current': 'r-green', '1-30': 'r-amber', '31-60': 'r-amber', '61-90': 'r-red', '90+': 'r-red' };

    Modal.open({
      title: `Collections — ${c.name}`, wide: true, okText: 'Save action',
      body: `<div class="workspace">
        <div class="ws-context">
          <div class="ws-sub">Account</div>
          <div class="ws-facts">
            ${fact('Customer', '#' + c.id)}${fact('Outstanding', F.inrCompact(c.loanAmount))}
            ${fact('DPD', `<span class="badge-pill ${dpdCls[c.dpdBucket] || 'r-gray'}">${c.dpdBucket}</span>`)}
            ${fact('Late pmts', c.latePayments)}${fact('Default prob', (c.defaultProb * 100).toFixed(0) + '%')}
            ${fact('Recovery', (c.recoveryRate * 100).toFixed(0) + '%')}
          </div>
          <div class="ai-reco mt-3"><b>Phone</b><p class="mono">${c.phone || '—'}</p></div>
        </div>
        <div class="ws-action">
          <label class="lbl">Action</label>
          ${chipRow('col', ['Log contact', 'Promise to pay', 'Restructure / settle', 'Escalate'], false)}
          <div id="col-contact-wrap" class="mt-3" style="display:none">
            <label class="lbl">Contact outcome</label>
            ${chipRow('colout', ['Reached — will pay', 'Reached — refused', 'No answer', 'Wrong number'], false)}
          </div>
          <div id="col-ptp-wrap" class="mt-3" style="display:none">
            <div class="form-grid">
              <div><label class="lbl">PTP date</label><input type="date" class="field" id="col-ptp-date" style="width:100%"/></div>
              <div><label class="lbl">PTP amount (₹)</label><input type="number" class="field" id="col-ptp-amt" style="width:100%" value="${Math.round((c.loanAmount || 0) * 0.1)}"/></div>
            </div>
          </div>
          <label class="lbl mt-3">Note</label>
          <textarea class="field" id="col-note" rows="2" style="width:100%;resize:vertical" placeholder="Recorded to the audit trail"></textarea>
          <div class="ws-current mt-3">Case status: ${pill(Cases.STATUS_CLS[k.status], k.status)} · SLA ${Cases.slaText(k)}</div>
        </div>
      </div>`,
      onOk: () => {
        const a = selectedChips('col')[0];
        if (!a) { Store.toast('Choose an action', '', 'warn'); return false; }
        const note = document.getElementById('col-note').value.trim();
        let casePatch = {}, disposition = a, detail = `${a} · ${c.name}`, extraNote = note;
        if (a === 'Log contact') {
          const out = selectedChips('colout')[0] || 'Logged';
          casePatch = { status: 'In Progress', meta: Object.assign({}, k.meta, { lastContact: out }) };
          disposition = 'Contacted'; detail = `Contact: ${out} · ${c.name}`; extraNote = [out, note].filter(Boolean).join(' · ');
        } else if (a === 'Promise to pay') {
          const date = document.getElementById('col-ptp-date').value;
          const amt = +document.getElementById('col-ptp-amt').value || 0;
          if (!date) { Store.toast('Set a PTP date', '', 'warn'); return false; }
          casePatch = { status: 'Pending', meta: Object.assign({}, k.meta, { ptp: { date, amount: amt } }) };
          disposition = 'PTP'; detail = `PTP ${F.inrCompact(amt)} by ${date} · ${c.name}`;
          extraNote = [`PTP ${F.inrCompact(amt)} by ${date}`, note].filter(Boolean).join(' · ');
        } else if (a === 'Restructure / settle') {
          casePatch = { status: 'Resolved' }; disposition = 'Restructured';
        } else { casePatch = { status: 'Escalated' }; }
        commit({ c, type: 'collections', schemaPatch: {}, casePatch, disposition, note: extraNote || disposition,
          auditAction: 'COLLECTIONS', auditDetail: detail, onDone });
        Store.toast('Action saved', detail, 'ok');
        return true;
      },
    });
    const back = document.querySelector('.modal-back');
    wireChips(back);
    back.querySelectorAll('[data-chips="col"] .chip').forEach((chip) => chip.addEventListener('click', () => {
      const a = chip.classList.contains('active') ? chip.dataset.v : null;
      document.getElementById('col-contact-wrap').style.display = a === 'Log contact' ? '' : 'none';
      document.getElementById('col-ptp-wrap').style.display = a === 'Promise to pay' ? '' : 'none';
    }));
  }

  // ===========================================================================
  //  ASSIGN — claim cases to the current role
  // ===========================================================================
  function assign(caseIds, seedRows, onDone) {
    const ids = Array.isArray(caseIds) ? caseIds : [caseIds];
    const n = Cases.assign(ids, seedRows || {});
    if (n) {
      Store.logAudit('ASSIGN', `${n} case${n > 1 ? 's' : ''} assigned to ${Store.ROLES[Store.getRole()].label}`);
      Store.toast('Assigned', `${n} case${n > 1 ? 's' : ''} now in your queue`, 'ok');
    }
    onDone && onDone(n);
  }

  // Open the right dialog for a case type.
  function open(type, custOrId, onDone) {
    if (type === 'underwriting') return decision(custOrId, onDone);
    if (type === 'fraud') return fraud(custOrId, onDone);
    if (type === 'collections') return collections(custOrId, onDone);
  }

  return { decision, fraud, collections, assign, open };
})();
