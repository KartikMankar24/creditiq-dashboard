// =============================================================================
//  store.js — app state, RBAC roles, audit trail, toasts, notifications.
//  Persists to localStorage. Global `Store`.
// =============================================================================
window.Store = (function () {
  const K = { role: 'crcc_role', theme: 'crcc_theme', audit: 'crcc_audit', notes: 'crcc_notes', edits: 'crcc_edits' };

  const ROLES = {
    Admin:       { label: 'Administrator',   can: ['*'] },
    RiskManager: { label: 'Risk Manager',    can: ['view', 'decision', 'risk', 'export', 'edit'] },
    Underwriter: { label: 'Underwriter',     can: ['view', 'decision', 'edit', 'export'] },
    Analyst:     { label: 'Credit Analyst',  can: ['view', 'export'] },
    Collections: { label: 'Collections Officer', can: ['view', 'collections', 'export'] },
    Viewer:      { label: 'Viewer',          can: ['view'] },
  };

  function getRole() { return localStorage.getItem(K.role) || 'Admin'; }
  function setRole(r) { localStorage.setItem(K.role, r); logAudit('ROLE_SWITCH', `Active role set to ${ROLES[r]?.label || r}`); }
  function can(perm) {
    const r = ROLES[getRole()]; if (!r) return false;
    return r.can.includes('*') || r.can.includes(perm);
  }

  // ---- Theme ----
  function getTheme() { return localStorage.getItem(K.theme) || 'light'; }
  function setTheme(t) { localStorage.setItem(K.theme, t); document.documentElement.setAttribute('data-theme', t); }
  function applyTheme() { document.documentElement.setAttribute('data-theme', getTheme()); }

  // ---- Audit trail ----
  function logAudit(action, detail, entity) {
    const log = getAudit();
    log.unshift({ ts: new Date().toISOString(), role: getRole(), action, detail, entity: entity || null });
    localStorage.setItem(K.audit, JSON.stringify(log.slice(0, 500)));
  }
  function getAudit() { try { return JSON.parse(localStorage.getItem(K.audit) || '[]'); } catch { return []; } }
  function clearAudit() { localStorage.removeItem(K.audit); }

  // ---- Local edits (CRUD overlay on IDB) ----
  function getEdits() { try { return JSON.parse(localStorage.getItem(K.edits) || '{}'); } catch { return {}; } }
  function saveEdit(id, patch) {
    const e = getEdits(); e[id] = { ...(e[id] || {}), ...patch, _editedAt: new Date().toISOString() };
    localStorage.setItem(K.edits, JSON.stringify(e));
  }

  // ---- Toast / notifications ----
  function ensureHost() {
    let h = document.querySelector('.toast-host');
    if (!h) { h = document.createElement('div'); h.className = 'toast-host'; document.body.appendChild(h); }
    return h;
  }
  const ICONS = {
    ok: '<path d="M20 6 9 17l-5-5"/>',
    err: '<path d="M18 6 6 18M6 6l12 12"/>',
    warn: '<path d="M12 9v4m0 4h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
    info: '<path d="M12 16v-4m0-4h.01M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z"/>',
  };
  function toast(title, msg, type = 'info', ms = 3800) {
    const host = ensureHost();
    const el = document.createElement('div');
    el.className = `toast ${type}`;
    el.innerHTML = `<svg class="toast__icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${ICONS[type] || ICONS.info}</svg>
      <div class="toast__body"><b>${title}</b>${msg ? `<span>${msg}</span>` : ''}</div>`;
    host.appendChild(el);
    requestAnimationFrame(() => el.classList.add('show'));
    setTimeout(() => { el.classList.remove('show'); setTimeout(() => el.remove(), 400); }, ms);
  }

  // ---- Risk alerts (notification feed) ----
  function getNotes() {
    try { const n = JSON.parse(localStorage.getItem(K.notes) || 'null'); if (n) return n; } catch {}
    const seed = [
      { ts: Date.now() - 3600e3, type: 'warn', title: 'Fraud spike — Tier-3 cities', msg: '37 critical-risk applications flagged in last 24h' },
      { ts: Date.now() - 7200e3, type: 'err', title: 'DPD 90+ breach', msg: '677 accounts rolled into 90+ bucket' },
      { ts: Date.now() - 10800e3, type: 'info', title: 'Portfolio review due', msg: 'Q2 stress-test scenarios ready for sign-off' },
      { ts: Date.now() - 86400e3, type: 'ok', title: 'Approval SLA met', msg: 'Avg decision time 2.3h, within target' },
    ];
    localStorage.setItem(K.notes, JSON.stringify(seed));
    return seed;
  }

  return { ROLES, getRole, setRole, can, getTheme, setTheme, applyTheme,
           logAudit, getAudit, clearAudit, getEdits, saveEdit, toast, getNotes };
})();
