// =============================================================================
//  cases.js — work-item / case model (global `Cases`).
//
//  The operational spine: every underwriting review, fraud investigation and
//  collections account is a *case* with a status, priority, assignee, SLA and
//  an activity log. This is what turns the analytics screens into worklists.
//
//  Storage mirrors Store's edit overlay — a localStorage map keyed by case id,
//  so operational state (assignee / disposition / notes / promise-to-pay) that
//  doesn't live in the customer schema survives a reload without a data rebuild.
//  Schema fields (status, fraudFlag, dpdBucket…) are still written through to
//  the record via CRUD; cases hold the *process* metadata around them.
//
//  // API INTEGRATION POINT: replace localStorage with
//  //   GET/POST/PATCH /api/cases   (one row per work item)
// =============================================================================
window.Cases = (function () {
  const KEY = 'crcc_cases';
  const HOUR = 3600e3;

  // SLA window per case type (hours from open → due).
  const SLA = { underwriting: 24, fraud: 4, collections: 48 };
  const TYPES = ['underwriting', 'fraud', 'collections'];
  const TYPE_LABEL = { underwriting: 'Underwriting', fraud: 'Fraud', collections: 'Collections' };
  const STATUSES = ['New', 'In Progress', 'Pending', 'Escalated', 'Resolved'];
  const OPEN_STATUSES = ['New', 'In Progress', 'Pending', 'Escalated'];
  const STATUS_CLS = { 'New': 'r-blue', 'In Progress': 'r-amber', 'Pending': 'r-amber', 'Escalated': 'r-red', 'Resolved': 'r-green' };
  const PRIO_RANK = { P1: 0, P2: 1, P3: 2, P4: 3 };

  // ---- persistence ----
  function readAll() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
  function writeAll(map) { localStorage.setItem(KEY, JSON.stringify(map)); }

  function caseId(custId, type) { return `C-${custId}-${type}`; }

  // ---- deterministic derivation (stable across reloads, no Math.random) ----
  // Priority from exposure × default risk. Bigger loan + higher PD ⇒ hotter.
  function derivePriority(c, type) {
    const loan = +c.loanAmount || 0;
    const pd = +c.defaultProb || 0;
    if (type === 'fraud') {
      const fp = +c.fraudProb || 0;
      return fp >= 0.5 || c.syntheticId ? 'P1' : fp >= 0.35 ? 'P2' : 'P3';
    }
    if (type === 'collections') {
      const b = c.dpdBucket;
      if (b === '90+') return 'P1';
      if (b === '61-90') return 'P2';
      if (b === '31-60') return 'P3';
      return 'P4';
    }
    // underwriting: exposure-weighted risk score
    const score = (loan / 1e6) * (1 + pd * 4);
    return score >= 3 ? 'P1' : score >= 1.5 ? 'P2' : score >= 0.6 ? 'P3' : 'P4';
  }

  // Opened timestamp spread deterministically over the last 72h by customer id,
  // so a realistic slice of cases already shows as SLA-breached on first load.
  function deriveOpened(custId, type) {
    const ageH = (Number(custId) % 72) + (type === 'fraud' ? 0 : type === 'collections' ? 12 : 4);
    return Date.now() - ageH * HOUR;
  }

  function buildDerived(c, type) {
    const custId = c.id;
    const opened = deriveOpened(custId, type);
    return {
      id: caseId(custId, type),
      type,
      customerId: custId,
      customerName: c.name || ('#' + custId),
      status: 'New',
      priority: derivePriority(c, type),
      assignee: null,
      openedTs: opened,
      slaDueTs: opened + (SLA[type] || 24) * HOUR,
      updatedTs: opened,
      disposition: null,
      meta: {},
      activity: [],
      _derived: true, // not yet persisted with a real action
    };
  }

  // ---- public reads ----
  function get(id) { return readAll()[id] || null; }

  function all() { return Object.values(readAll()); }

  function byType(type) { return all().filter((k) => k.type === type); }

  function byCustomer(custId) { return all().filter((k) => String(k.customerId) === String(custId)); }

  // Return the persisted case for (customer,type) or a freshly derived default.
  // Pass the full customer row so a missing case can be synthesised on the fly.
  function ensureFor(customerRow, type) {
    const existing = get(caseId(customerRow.id, type));
    return existing || buildDerived(customerRow, type);
  }

  // ---- public writes ----
  // Persist a case object (used to "materialise" a derived case on first action).
  function upsert(caseObj) {
    const map = readAll();
    const prev = map[caseObj.id] || {};
    const merged = Object.assign({}, prev, caseObj);
    delete merged._derived;
    merged.updatedTs = Date.now();
    map[caseObj.id] = merged;
    writeAll(map);
    return merged;
  }

  // Patch a case (creating it from `seedRow` if it only existed as a derived view)
  // and append an activity entry. Returns the persisted case.
  function update(caseOrId, patch = {}, activityNote = null, seedRow = null) {
    let base;
    if (typeof caseOrId === 'string') {
      base = get(caseOrId) || (seedRow ? buildDerived(seedRow, caseOrId.split('-').pop()) : null);
      if (!base) base = { id: caseOrId, activity: [] };
    } else {
      base = get(caseOrId.id) || caseOrId;
    }
    const next = Object.assign({}, base, patch);
    next.activity = (base.activity || []).slice();
    if (activityNote) {
      next.activity.unshift({
        ts: Date.now(),
        role: Store.getRole(),
        action: patch.disposition || patch.status || 'Note',
        note: activityNote,
      });
    }
    return upsert(next);
  }

  // Assign one or more case ids to the current role.
  function assign(caseIds, seedRows = {}) {
    const role = Store.getRole();
    const ids = Array.isArray(caseIds) ? caseIds : [caseIds];
    ids.forEach((id) => {
      const cur = get(id);
      const base = cur || (seedRows[id] ? buildDerived(seedRows[id], id.split('-').pop()) : null);
      if (!base) return;
      update(base, { assignee: role, status: base.status === 'New' ? 'In Progress' : base.status }, `Assigned to ${Store.ROLES[role]?.label || role}`);
    });
    return ids.length;
  }

  // ---- SLA helpers ----
  function slaState(k) {
    if (k.status === 'Resolved') return { cls: 'ok', label: 'Met', breach: false };
    const left = k.slaDueTs - Date.now();
    if (left <= 0) return { cls: 'breach', label: 'Breached', breach: true, ms: left };
    if (left <= 2 * HOUR) return { cls: 'soon', label: 'Due soon', breach: false, ms: left };
    return { cls: 'ok', label: 'On track', breach: false, ms: left };
  }
  function slaText(k) {
    const left = k.slaDueTs - Date.now();
    const abs = Math.abs(left);
    const h = Math.floor(abs / HOUR), m = Math.round((abs % HOUR) / 60000);
    const span = h >= 1 ? `${h}h` : `${m}m`;
    return left <= 0 ? `${span} over` : `${span} left`;
  }
  function ageText(k) {
    const h = Math.floor((Date.now() - k.openedTs) / HOUR);
    return h >= 24 ? `${Math.floor(h / 24)}d` : `${h}h`;
  }

  // ---- metrics for Home tiles + shell badge ----
  // Headline counts come from aggregates (full population); "mine"/"resolved"
  // come from persisted cases. Cohort sizes mirror the queue cohort definitions.
  function metrics() {
    const a = (window.DATA && DATA.aggregates) || {};
    const k = a.kpis || {};
    const fb = a.fraudBuckets || {};
    const dpd = a.dpd || {};
    const cases = all();
    const role = Store.getRole();

    const pendingUnderwriting = k.underReview || 0;
    const fraudAlerts = (fb.High || 0) + (fb.Critical || 0);
    const collectionsDue = (dpd['1-30'] || 0) + (dpd['31-60'] || 0) + (dpd['61-90'] || 0) + (dpd['90+'] || 0);

    const open = cases.filter((c) => OPEN_STATUSES.includes(c.status));
    const mine = open.filter((c) => c.assignee === role);
    const breaches = open.filter((c) => slaState(c).breach).length;
    const resolvedToday = cases.filter((c) => c.status === 'Resolved' && c.updatedTs > Date.now() - 24 * HOUR).length;

    return {
      pendingUnderwriting, fraudAlerts, collectionsDue,
      myOpen: mine.length, openCases: open.length, slaBreaches: breaches, resolvedToday,
      // total "actionable" count for the shell nav badge
      navBadge: pendingUnderwriting + fraudAlerts,
    };
  }

  return {
    SLA, TYPES, TYPE_LABEL, STATUSES, OPEN_STATUSES, STATUS_CLS, PRIO_RANK,
    caseId, get, all, byType, byCustomer, ensureFor, upsert, update, assign,
    derivePriority, slaState, slaText, ageText, metrics,
  };
})();
