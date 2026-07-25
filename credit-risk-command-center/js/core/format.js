// =============================================================================
//  format.js — number/currency/date formatting + risk colour logic
//  Loaded on every page (global `F`). No modules/build step — plain <script>.
// =============================================================================
window.F = (function () {
  const inrFmt = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
  const numFmt = new Intl.NumberFormat('en-IN');

  // Compact INR: ₹1.2Cr / ₹4.5L / ₹12,000
  function inrCompact(n) {
    if (n == null || isNaN(n)) return '—';
    const a = Math.abs(n);
    if (a >= 1e7) return '₹' + (n / 1e7).toFixed(2).replace(/\.?0+$/, '') + ' Cr';
    if (a >= 1e5) return '₹' + (n / 1e5).toFixed(2).replace(/\.?0+$/, '') + ' L';
    if (a >= 1e3) return '₹' + (n / 1e3).toFixed(1).replace(/\.0$/, '') + 'K';
    return '₹' + Math.round(n);
  }
  const inr = (n) => (n == null || isNaN(n)) ? '—' : inrFmt.format(n);
  const num = (n) => (n == null || isNaN(n)) ? '—' : numFmt.format(n);
  const pct = (n, d = 1) => (n == null || isNaN(n)) ? '—' : (n * 100).toFixed(d) + '%';
  const pctRaw = (n, d = 1) => (n == null || isNaN(n)) ? '—' : n.toFixed(d) + '%';

  function date(s) {
    if (!s) return '—';
    const d = new Date(s);
    return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
  }
  function initials(name) {
    if (!name) return '?';
    const p = name.trim().split(/\s+/);
    return ((p[0]?.[0] || '') + (p[1]?.[0] || '')).toUpperCase();
  }

  // ---- Risk colour logic (ported from credit_risk_prototype.jsx) ----
  // Works on default probability 0..1
  function riskLevel(p) {
    if (p >= 0.32) return { label: 'HIGH RISK', cls: 'r-red', color: 'var(--risk-red)', tone: 'bad' };
    if (p >= 0.15) return { label: 'MODERATE', cls: 'r-amber', color: 'var(--risk-amber)', tone: 'warn' };
    return { label: 'LOW RISK', cls: 'r-green', color: 'var(--risk-green)', tone: 'ok' };
  }
  // Band → colour
  const BAND_COLOR = { P1: '#16a34a', P2: '#65a30d', P3: '#d97706', P4: '#ea580c', P5: '#dc2626' };
  const BAND_CLS   = { P1: 'r-green', P2: 'r-green', P3: 'r-amber', P4: 'r-red', P5: 'r-red' };
  const BAND_LABEL = { P1: 'Very Low', P2: 'Low', P3: 'Medium', P4: 'High', P5: 'Very High' };

  function cibilBand(c) {
    if (c >= 750) return { label: 'Excellent', cls: 'r-green' };
    if (c >= 700) return { label: 'Good', cls: 'r-green' };
    if (c >= 650) return { label: 'Fair', cls: 'r-amber' };
    if (c >= 600) return { label: 'Poor', cls: 'r-amber' };
    return { label: 'Very Poor', cls: 'r-red' };
  }
  // Generic threshold → tone (green/amber/red). hi=true means higher is worse.
  function tone(value, amber, red, hiWorse = true) {
    if (hiWorse) return value >= red ? 'bad' : value >= amber ? 'warn' : 'ok';
    return value <= red ? 'bad' : value <= amber ? 'warn' : 'ok';
  }
  const toneCls = { ok: 'r-green', warn: 'r-amber', bad: 'r-red' };

  function statusPill(s) {
    if (s === 'Approved') return 'r-green';
    if (s === 'Rejected') return 'r-red';
    return 'r-amber';
  }

  return { inr, inrCompact, num, pct, pctRaw, date, initials, riskLevel,
           BAND_COLOR, BAND_CLS, BAND_LABEL, cibilBand, tone, toneCls, statusPill };
})();
