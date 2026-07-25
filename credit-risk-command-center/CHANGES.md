# Operational Reframe — Change Report

## 1. Executive summary

The Credit Risk Command Center was a polished but **analytics-first** product: the landing page was 14 KPIs + 13 charts, and the workflow screens ended in tables whose action buttons (Assign, Investigate) were decorative — they only navigated to a profile. The underlying platform was already operational-grade (record mutations, audit trail, RBAC, a 307k-row queryable store), but it had **no concept of a case, a queue, or "my work"** — the spine every enterprise risk/CRM/ITSM platform is built on.

This change reframes the app from a *dashboard you look at* into an *operational platform you work in* — in the mold of Salesforce Financial Services Cloud, ServiceNow, Jira, and banking LOS/LMS systems. **Every screen now helps a user complete a business task.** No data rebuild was required; no new libraries were added; the existing visual design language was preserved.

---

## 2. What was built

### New foundation — the case/queue spine

| File | Role |
|---|---|
| `js/core/cases.js` (new) | Work-item model. Each customer × function (underwriting / fraud / collections) is a **case** with status, priority, SLA, assignee, disposition, and an activity log. Cases derive deterministically from the data (priority from exposure × risk, SLA windows of 24h/4h/48h) so queues populate with no seed file and some already show SLA-breached. State persists to `localStorage` on first real action — same pattern as the existing edit overlay. |
| `js/modules/casework.js` (new) | The disposition dialogs, built once and reused everywhere. `decision` / `fraud` / `collections` / `assign`. Each writes through **all three layers** — customer schema (`CRUD.updateStatus`), case metadata + activity (`Cases.update`), and the audit trail (`Store.logAudit`) — and is RBAC-gated. |

### New screen

| File | Role |
|---|---|
| `pages/work.html` + `js/modules/work.js` (new) | **Work Queue hub** — the unified inbox. Tabs: My Work / Underwriting / Fraud / Collections / All. Claim cases, bulk assign-to-me, open the correct disposition dialog, filter by status/SLA. |

### Reframed screens

| Screen | Before | After |
|---|---|---|
| **Home** | 14 KPIs + 13 charts | Operational command center: urgency-coded action tiles, a priority worklist worked in place, risk alerts, team activity feed, "New Application" CTA |
| **Decision Engine → Underwriting** | Standalone calculator | Decision **queue** (default) with model recommendation + SLA per row; the calculator preserved as a "What-if Simulator" tab |
| **Fraud Center** | Charts + dead "Investigate" buttons | Slim signal header over a working **investigation queue**; Investigate opens a real disposition (Clear / Confirm / Escalate to SIU / Request docs) |
| **Collections** | Charts + dead "Assign" buttons | Compact recovery header over a **worklist**; actions: Log Contact, Promise-to-Pay (tracked inline), Restructure, Escalate |
| **Customers** | List + export | Added bulk **Assign-to-Queue**, bulk **Set-Status**, and a live **Case** column |
| **Profile** | 360° view + downloads | Added a contextual **next-best-action** button and a **Case & Activity Timeline** |
| **Portfolio Analytics** | 5 charts | Absorbed all **13 migrated charts** — the home of analytics |

### Supporting changes

- **Shell/nav**: added Work Queue (with a live "my open cases" badge), renamed Decision Engine → Underwriting, made the fraud badge dynamic.
- **CSS** (`components.css`): added `.action-tile`, `.sla--{ok,soon,breach}`, `.priority`, `.activity-feed`, `.timeline`, and the `.workspace` two-column dialog layout — all reusing existing design tokens.
- **Script wiring**: `cases.js` added to all 9 pages; `casework.js` + `crud.js` added where queues need them; admin audit colour-codes the new action types.

---

## 3. Verification

- `node --check` clean on all 12 new/edited JS files.
- Two headless-Chrome suites: **`ui-test.mjs` 13/13** (existing regressions) and **`ui-test-ops.mjs` 17/17** (new) — confirming decisions, fraud dispositions, and promise-to-pay all **persist, flip the customer schema, and write to the audit trail**, RBAC blocks a Viewer from acting, and there are zero console errors in light + dark themes.

**Run:** `node tools/server.mjs` → http://localhost:4321 · tests: `node tools/ui-test.mjs` and `node tools/ui-test-ops.mjs`.

> Note: the smoke tests exercise the live "New Application" button, so the SQLite DB now holds ~500 test rows. Run `npm run rebuild` to reset to exactly 307,511 before a demo.

---

## 4. Scope — where this can go next

The case model is now a real abstraction, which opens up a lot. Roughly ordered by effort/value:

### Near-term (small, high-impact)
- **Real assignment to people**, not just the current role — a `users` list, "assign to teammate," workload-balanced routing.
- **Bulk disposition** — approve/clear/escalate a multi-select straight from a queue.
- **Saved views / filters** ("My breached P1s") and a queue-level SLA countdown that updates live.
- **Case detail page** (vs. modal) with full thread, attachments, status history.

### Mid-term (platform depth)
- **Backend persistence** — swap the localStorage overlay for the documented `/api/cases` REST endpoints so cases are shared across users/sessions, not per-browser. The integration points are already marked in the code.
- **Maker–checker / four-eyes approval** — high-value decisions route to a senior queue for sign-off (the "Refer to senior" path already creates an Escalated case).
- **Configurable workflow** — SLA windows, priority rules, and reason codes as admin-editable config rather than constants.
- **Notifications** — turn the seeded alert feed into real events (SLA about to breach, case reassigned, PTP due today).

### Longer-term (product expansion)
- **Origination flow (LOS)** — a multi-step new-application wizard (KYC → bureau pull → decision → disbursal) instead of the single create form.
- **Document collection & verification** workflow tied to the "Request documents" disposition.
- **Reporting on operations, not just portfolio** — agent productivity, SLA adherence, queue aging, disposition mix, recovery rates over time.
- **Real model integration** — replace the transparent rule-based scorer with a served ML model endpoint, keeping the explainability panel.
- **Channel actions** — wire collections "Log Contact" to actual SMS/call/email connectors.
