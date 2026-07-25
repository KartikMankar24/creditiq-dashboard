// =============================================================================
//  crud.js — customer create / edit / delete + status updates.
//  Writes through to IndexedDB and records an audit entry + localStorage overlay
//  so changes survive a rebuild-free reload. Global `CRUD`.
//
//  // API INTEGRATION POINT: replace IDB writes with
//    POST   /api/customers          (create)
//    PATCH  /api/customers/:id      (edit / status updates)
//    DELETE /api/customers/:id      (delete)
// =============================================================================
window.CRUD = (function () {
  const EMP = ['Private — Salaried','Government Employee','Self-Employed (Business)','Self-Employed (Gig)','Retired / Pensioner','Student'];
  const PURP = ['Personal Loan','Home Renovation','Medical Emergency','Education','Vehicle Purchase','Business Working Capital','Debt Consolidation','Wedding','Travel','Consumer Durable'];

  function field(label, id, type = 'text', val = '', opts) {
    if (opts) return `<div><label class="lbl">${label}</label><select class="field" id="${id}" style="width:100%">${opts.map((o)=>`<option ${String(o)===String(val)?'selected':''}>${o}</option>`).join('')}</select></div>`;
    return `<div><label class="lbl">${label}</label><input class="field" id="${id}" type="${type}" value="${val}" style="width:100%"/></div>`;
  }

  function formHtml(c = {}) {
    return `<div class="form-grid">
      ${field('Full Name','c-name','text',c.name||'')}
      ${field('Age','c-age','number',c.age||30)}
      ${field('Gender','c-gender','text',c.gender||'M',['M','F'])}
      ${field('City','c-city','text',c.city||'Mumbai')}
      ${field('City Tier','c-tier','number',c.cityTier||1,[1,2,3])}
      ${field('PAN','c-pan','text',c.pan||'')}
      ${field('Phone','c-phone','text',c.phone||'')}
      ${field('Employment Type','c-emp','text',c.employmentType||EMP[0],EMP)}
      ${field('Annual Income (₹)','c-income','number',c.income||300000)}
      ${field('Loan Amount (₹)','c-loan','number',c.loanAmount||500000)}
      ${field('CIBIL Score','c-cibil','number',c.cibil||700)}
      ${field('Credit Utilization (0–1)','c-util','number',c.creditUtil??0.3)}
      ${field('Late Payments','c-late','number',c.latePayments||0)}
      ${field('Loan Purpose','c-purpose','text',c.loanPurpose||PURP[0],PURP)}
    </div>`;
  }

  function readForm() {
    const g = (id) => document.getElementById(id).value;
    return {
      name: g('c-name'), age: +g('c-age'), gender: g('c-gender'), city: g('c-city'), cityTier: +g('c-tier'),
      pan: g('c-pan').toUpperCase(), phone: g('c-phone'), employmentType: g('c-emp'),
      income: +g('c-income'), loanAmount: +g('c-loan'), cibil: +g('c-cibil'),
      creditUtil: +g('c-util'), latePayments: +g('c-late'), loanPurpose: g('c-purpose'),
    };
  }

  // derive risk fields from inputs using the shared scorer
  async function derive(base) {
    const s = await AI.score({ income: base.income, loanAmount: base.loanAmount, cibil: base.cibil,
      creditUtil: base.creditUtil, latePayments: base.latePayments, employmentType: base.employmentType, existingLoans: 0 });
    const fraudProb = base.cibil < 500 ? 0.3 : 0.05;
    return Object.assign({
      riskScore: Math.round(s.pd * 100), defaultProb: +s.pd.toFixed(4), riskBand: s.band, riskBandLabel: F.BAND_LABEL[s.band],
      intRate: s.rate, expectedLoss: Math.round(s.expectedLoss), dti: +s.dti.toFixed(3), lti: +s.lti.toFixed(2),
      status: s.decision === 'Approve' ? 'Approved' : s.decision === 'Reject' ? 'Rejected' : 'Under Review',
      fraudProb, fraudFlag: fraudProb >= 0.4 ? 1 : 0, fraudBucket: fraudProb>=0.5?'Critical':fraudProb>=0.35?'High':fraudProb>=0.2?'Medium':'Low',
      dpdBucket: 'Current', recoveryRate: 1, segment: base.cibil>=740?'Prime':base.cibil>=670?'Near-Prime':base.cibil>=600?'Sub-Prime':'Deep Sub-Prime',
      digitalTrust: 80, deviceRisk: 15, geoRisk: 15, identityRisk: 15, bureauRisk: Math.round((900-base.cibil)/6),
      annuity: Math.round(base.loanAmount*0.18), email: (base.name||'user').split(' ')[0].toLowerCase()+'@example.in',
      vintageBucket: '<1 yr', vintageYrs: 0, appDate: new Date().toISOString().slice(0,10),
      occupation: '—', education: '—', familyStatus: '—', housing: '—', children: 0, famMembers: 1, tenureYrs: 1,
      organization: '—', goodsPrice: base.loanAmount, contractType: 'Cash loans', ownCar: 0, ownRealty: 0, extBlend: +((base.cibil-300)/600).toFixed(3), actualDefault: 0,
    }, base);
  }

  function addCustomer(onDone) {
    if (!Store.can('edit')) return Store.toast('Permission denied', 'Your role cannot add customers', 'err');
    Modal.open({ title: 'Add New Customer', wide: true, body: formHtml(), okText: 'Create customer',
      onOk: async () => {
        const base = readForm();
        if (!base.name) { Store.toast('Name required', '', 'warn'); return false; }
        const id = 900000 + Math.floor(performance.now() % 99999);
        const rec = await derive(Object.assign({ id }, base));
        await IDB.bulkPut([rec]);
        Store.saveEdit(id, { _created: true });
        Store.logAudit('CREATE', `New customer ${rec.name}`, id);
        Store.toast('Customer created', `${rec.name} · ${rec.riskBand} · ${rec.status}`, 'ok');
        onDone && onDone();
        setTimeout(() => location.href = DATA.ROOT + 'pages/profile.html?id=' + id, 700);
        return true;
      } });
  }

  function editCustomer(c, onDone) {
    if (!Store.can('edit')) return Store.toast('Permission denied', 'Your role cannot edit', 'err');
    Modal.open({ title: `Edit Customer #${c.id}`, wide: true, body: formHtml(c), okText: 'Save changes',
      onOk: async () => {
        const base = readForm();
        const rec = await derive(Object.assign({}, c, base));
        await IDB.bulkPut([rec]);
        Store.saveEdit(c.id, base);
        Store.logAudit('EDIT', `Edited ${rec.name}`, c.id);
        Store.toast('Saved', `${rec.name} updated`, 'ok');
        onDone && onDone(rec);
        return true;
      } });
  }

  function deleteCustomer(c, onDone) {
    if (!Store.can('edit')) return Store.toast('Permission denied', 'Your role cannot delete', 'err');
    Modal.confirm('Delete customer', `Permanently remove <b>${c.name}</b> (#${c.id})? This cannot be undone.`, async () => {
      await IDB.delete(c.id);
      Store.logAudit('DELETE', `Deleted ${c.name}`, c.id);
      Store.toast('Customer deleted', `#${c.id} removed`, 'ok');
      onDone && onDone();
    }, true);
  }

  // quick status updates (loan / approval / risk / collections)
  async function updateStatus(c, patch, label, onDone) {
    if (!Store.can('decision') && !Store.can('collections')) return Store.toast('Permission denied', '', 'err');
    const rec = Object.assign({}, c, patch);
    await IDB.bulkPut([rec]);
    Store.saveEdit(c.id, patch);
    Store.logAudit('UPDATE', `${label}: ${c.name}`, c.id);
    Store.toast('Updated', label, 'ok');
    onDone && onDone(rec);
  }

  return { addCustomer, editCustomer, deleteCustomer, updateStatus, derive };
})();
