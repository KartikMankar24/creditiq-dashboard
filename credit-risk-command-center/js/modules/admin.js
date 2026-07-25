// =============================================================================
//  admin.js — Admin & Audit. Role-based access matrix, current role switcher,
//  audit trail, approval logs, and change history (from Store audit log).
// =============================================================================
window.AdminPage = (function () {
  const PERMS = ['view','decision','risk','edit','collections','export'];
  const PERM_LABEL = { view:'View', decision:'Decisions', risk:'Risk Config', edit:'Edit/CRUD', collections:'Collections', export:'Export' };

  function init(root) {
    const audit = Store.getAudit();
    const role = Store.getRole();

    root.innerHTML = `<div class="page">
      <div class="page__head"><div>
        <div class="page__title">Admin & Audit</div>
        <div class="page__sub">Role-based access control, audit trail & change history</div></div>
        <div class="flex gap-2">
          <button class="btn btn--ghost btn--sm" id="ad-export">Export Audit Log</button>
          <button class="btn btn--danger btn--sm" id="ad-clear">Clear Log</button>
        </div>
      </div>

      <div class="card mb-3"><div class="card__head"><div class="card__title">Access Control Matrix</div>
        <div class="card__sub">Active role: <b>${Store.ROLES[role].label}</b></div></div>
        <div class="card__body"><div class="table-wrap"><table class="data"><thead><tr>
          <th>Role</th>${PERMS.map((p)=>`<th style="text-align:center">${PERM_LABEL[p]}</th>`).join('')}<th></th>
        </tr></thead><tbody>
          ${Object.entries(Store.ROLES).map(([k,v])=>`<tr class="${k===role?'selected':''}">
            <td class="fw-6">${v.label}</td>
            ${PERMS.map((p)=>{ const has = v.can.includes('*')||v.can.includes(p); return `<td style="text-align:center">${has?'<span style="color:var(--risk-green);font-weight:800">✓</span>':'<span class="muted">—</span>'}</td>`; }).join('')}
            <td>${k===role?'<span class="badge-pill r-blue">Active</span>':`<button class="btn btn--ghost btn--sm" data-role="${k}">Switch</button>`}</td>
          </tr>`).join('')}
        </tbody></table></div></div>
      </div>

      <div class="grid-3 mb-3">
        <div class="dstat"><span>Total Audit Events</span><b>${F.num(audit.length)}</b></div>
        <div class="dstat"><span>Exports Logged</span><b>${F.num(audit.filter((a)=>a.action==='EXPORT').length)}</b></div>
        <div class="dstat"><span>Data Changes</span><b>${F.num(audit.filter((a)=>['CREATE','EDIT','DELETE','UPDATE','COMMIT'].includes(a.action)).length)}</b></div>
      </div>

      <div class="card"><div class="card__head"><div class="card__title">Audit Trail</div><div class="card__sub">Most recent activity (chronological)</div></div>
        <div class="card__body"><div class="table-wrap"><table class="data"><thead><tr>
          <th>Timestamp</th><th>Role</th><th>Action</th><th>Detail</th><th>Entity</th>
        </tr></thead><tbody id="ad-tbody">${renderRows(audit)}</tbody></table></div></div>
      </div>
    </div>`;

    document.querySelectorAll('[data-role]').forEach((b)=>b.onclick=()=>{ Store.setRole(b.dataset.role); Store.toast('Role switched', Store.ROLES[b.dataset.role].label, 'ok'); setTimeout(()=>location.reload(), 500); });
    document.getElementById('ad-export').onclick = () => { Downloads.csvDL(audit.length?audit:[{ts:'',role:'',action:'',detail:'',entity:''}], `audit_log_${Downloads.ts()}.csv`); Store.toast('Audit log exported', '', 'ok'); };
    document.getElementById('ad-clear').onclick = () => Modal.confirm('Clear audit log', 'Permanently delete all audit events? This cannot be undone.', () => { Store.clearAudit(); Store.toast('Audit log cleared', '', 'ok'); init(root); }, true);
  }

  const ACT_CLS = { ROLE_SWITCH:'r-blue', EXPORT:'r-gray', CREATE:'r-green', EDIT:'r-amber', DELETE:'r-red', UPDATE:'r-amber', SIMULATE:'r-blue', UPLOAD:'r-blue', COMMIT:'r-green', DECISION:'r-green', INVESTIGATE:'r-amber', COLLECTIONS:'r-amber', ASSIGN:'r-blue' };
  function renderRows(audit) {
    if (!audit.length) return `<tr><td colspan="5"><div class="empty">No audit events yet. Actions across the platform are recorded here.</div></td></tr>`;
    return audit.slice(0, 200).map((a) => `<tr>
      <td class="cell-id">${new Date(a.ts).toLocaleString('en-IN', { dateStyle:'medium', timeStyle:'short' })}</td>
      <td>${Store.ROLES[a.role]?.label || a.role}</td>
      <td><span class="badge-pill ${ACT_CLS[a.action]||'r-gray'}">${a.action}</span></td>
      <td>${a.detail || '—'}</td>
      <td class="cell-id">${a.entity != null ? '#'+a.entity : '—'}</td></tr>`).join('');
  }

  return { key: 'admin', init, needsRows: false };
})();
