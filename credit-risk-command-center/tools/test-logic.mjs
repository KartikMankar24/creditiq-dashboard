// Logic verification harness (no browser). Run: node tools/test-logic.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

global.window = global;
// Dynamic import() needs a file:// URL, not a bare Windows path (C:\...).
await import(pathToFileURL(path.join(ROOT, 'js/core/format.js')).href);
await import(pathToFileURL(path.join(ROOT, 'js/modules/ai-underwriter.js')).href);

const pv = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/preview.json')));
let pass = 0, fail = 0;
const ok = (cond, msg) => { if (cond) { pass++; } else { fail++; console.log('  ✗ FAIL:', msg); } };

// --- AI explanation for a real customer ---
const c = pv.find((x) => x.id === 100100) || pv[0];
const ai = AI.explain(c);
console.log(`Customer ${c.name} | CIBIL ${c.cibil} | ${c.riskBand} | PD ${(c.defaultProb*100).toFixed(1)}% | ${c.status}`);
console.log(`AI: ${ai.decision} / ${ai.level} | -${ai.negatives.length} +${ai.positives.length}`);
ok(['Approve','Review','Reject'].includes(ai.decision), 'AI decision valid');
ok(ai.negatives.length >= 1 && ai.positives.length >= 1, 'AI has factors');
ok(typeof ai.recommendation === 'string' && ai.recommendation.length > 20, 'AI recommendation present');

// --- decision-engine scorer monotonicity ---
const lowRisk = AI.score({ income: 1500000, loanAmount: 800000, cibil: 800, creditUtil: 0.1, latePayments: 0, employmentType: 'Government Employee', existingLoans: 0 });
const highRisk = AI.score({ income: 200000, loanAmount: 2000000, cibil: 480, creditUtil: 0.95, latePayments: 6, employmentType: 'Self-Employed (Gig)', existingLoans: 4 });
console.log(`Scorer low-risk: ${lowRisk.band} PD ${(lowRisk.pd*100).toFixed(1)}% ${lowRisk.decision}`);
console.log(`Scorer high-risk: ${highRisk.band} PD ${(highRisk.pd*100).toFixed(1)}% ${highRisk.decision}`);
ok(lowRisk.pd < highRisk.pd, 'scorer: low-risk PD < high-risk PD');
ok(lowRisk.decision === 'Approve', 'scorer: strong applicant approved');
ok(highRisk.decision === 'Reject', 'scorer: weak applicant rejected');

// --- format helpers ---
ok(F.inrCompact(12500000) === '₹1.25 Cr', 'inrCompact crore');
ok(F.inrCompact(450000) === '₹4.5 L', 'inrCompact lakh');
ok(F.BAND_CLS.P1 === 'r-green' && F.BAND_CLS.P5 === 'r-red', 'band colour map');
ok(F.riskLevel(0.05).tone === 'ok' && F.riskLevel(0.5).tone === 'bad', 'risk tone thresholds');

// --- aggregates integrity ---
const a = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/aggregates.json')));
ok(a.kpis.totalCustomers === 307511, 'aggregate total = 307511');
ok(a.defaultRateByBand.P1 < a.defaultRateByBand.P5, 'default rate monotonic P1<P5');
const bandSum = ['P1','P2','P3','P4','P5'].reduce((s,b)=>s+a.riskBand[b],0);
ok(bandSum === 307511, 'risk band counts sum to total');

console.log(`\n${fail === 0 ? '✓ ALL PASS' : '✗ FAILURES'} — ${pass} passed, ${fail} failed`);
process.exit(fail === 0 ? 0 : 1);
