// =============================================================================
//  ai-underwriter.js — real AI integration with local fallback.
//  Queries the FastAPI backend for LightGBM predictions and SHAP values.
//  Exposes global `AI` with async explain(), score(), predict(), and memo().
// =============================================================================
window.AI = (function () {

  async function explain(c) {
    if (window.IDB && IDB.backend && (await IDB.backend()) === 'remote') {
      try {
        const r = await fetch(window.DATA ? DATA.ROOT + 'api/explain' : '../api/explain', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            income: c.income,
            loanAmount: c.loanAmount,
            cibil: c.cibil,
            creditUtil: c.creditUtil,
            latePayments: c.latePayments,
            existingLoans: c.existingLoans || (c.id % 4) + (c.cibil > 700 ? 1 : 0),
            employmentType: c.employmentType
          })
        });
        if (r.ok) {
          const res = await r.json();
          const p = await predict(c);
          return {
            level: p.band === 'P1' || p.band === 'P2' ? 'Low' : p.band === 'P3' ? 'Medium' : 'High',
            decision: p.decision,
            recommendation: p.guidance,
            defaultProb: p.pd,
            fraudProb: c.fraudProb,
            negatives: res.negatives,
            positives: res.positives,
            factors: res.factors
          };
        }
      } catch (err) {
        console.warn("[AI] explain API failed, falling back to local simulation:", err.message);
      }
    }
    return explainLocal(c);
  }

  async function score(input) {
    return predict(input);
  }

  async function predict(input) {
    if (window.IDB && IDB.backend && (await IDB.backend()) === 'remote') {
      try {
        const r = await fetch(window.DATA ? DATA.ROOT + 'api/predict' : '../api/predict', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            income: input.income,
            loanAmount: input.loanAmount,
            cibil: input.cibil,
            creditUtil: input.creditUtil,
            latePayments: input.latePayments,
            existingLoans: input.existingLoans || 0,
            employmentType: input.employmentType
          })
        });
        if (r.ok) {
          const res = await r.json();
          return {
            pd: res.defaultProb,
            band: res.riskBand,
            rate: res.intRate,
            expectedLoss: res.expectedLoss,
            dti: res.dti,
            lti: res.lti,
            decision: res.decision,
            guidance: res.guidance
          };
        }
      } catch (err) {
        console.warn("[AI] predict API failed, falling back to local simulation:", err.message);
      }
    }
    return scoreLocal(input);
  }

  async function memo(c) {
    if (window.IDB && IDB.backend && (await IDB.backend()) === 'remote') {
      try {
        const r = await fetch(window.DATA ? DATA.ROOT + 'api/memo' : '../api/memo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            income: c.income,
            loanAmount: c.loanAmount,
            cibil: c.cibil,
            creditUtil: c.creditUtil,
            latePayments: c.latePayments,
            existingLoans: c.existingLoans || (c.id % 4) + (c.cibil > 700 ? 1 : 0),
            employmentType: c.employmentType
          })
        });
        if (r.ok) {
          return await r.json();
        }
      } catch (err) {
        console.warn("[AI] memo API failed, falling back to local simulation:", err.message);
      }
    }
    return { memo: memoLocal(c), sourced_from: 'Client Local Fallback' };
  }

  // --- Local Fallback Simulated Heuristics (for pure static deployments) ---
  function scoreLocal({ income, loanAmount, cibil, creditUtil, latePayments, employmentType, existingLoans }) {
    income = +income || 0; loanAmount = +loanAmount || 0; cibil = +cibil || 600;
    creditUtil = +creditUtil || 0; latePayments = +latePayments || 0; existingLoans = +existingLoans || 0;
    const extBlend = (cibil - 300) / 600;
    const lti = income > 0 ? loanAmount / income : 50;
    const annuityEst = loanAmount * 0.18;
    const dti = income > 0 ? annuityEst / income : 1;
    let logit = 0.05 - 4.5 * extBlend;
    logit += creditUtil * 1.2 + latePayments * 0.18 + Math.min(lti, 10) * 0.08 + existingLoans * 0.12;
    if (employmentType === 'Self-Employed (Gig)') logit += 0.25;
    if (employmentType === 'Government Employee') logit -= 0.2;
    const pd = Math.max(0.005, Math.min(0.97, 1 / (1 + Math.exp(-logit))));
    const band = pd < 0.08 ? 'P1' : pd < 0.18 ? 'P2' : pd < 0.32 ? 'P3' : pd < 0.50 ? 'P4' : 'P5';
    const rate = { P1: 0.12, P2: 0.15, P3: 0.18, P4: 0.22, P5: 0.28 }[band];
    const expectedLoss = pd * 0.45 * loanAmount;
    let decision;
    if (pd >= 0.45 || dti > 0.6) decision = 'Reject';
    else if (pd >= 0.22 || dti > 0.45 || cibil < 600) decision = 'Review';
    else decision = 'Approve';
    return { pd, band, rate, expectedLoss, dti, lti, decision, guidance: guidanceLocal(decision, pd, loanAmount, rate) };
  }

  function guidanceLocal(decision, pd, loanAmount, rate) {
    if (decision === 'Approve') return `Approve — applicant clears automated policy. Recommended pricing ${(rate*100).toFixed(1)}% p.a. Eligible for straight-through processing.`;
    if (decision === 'Review') return `Approve with conditions — proceed subject to additional verification (income documents, banking activity) and a reduced sanction limit. Consider a risk-based interest rate of ${(rate*100).toFixed(1)}% p.a.`;
    return `Reject — modelled default probability and leverage exceed policy limits for this product.`;
  }

  function explainLocal(c) {
    const negatives = [], positives = [], factors = [];
    const add = (cond, arr, text, weight) => { if (cond) { arr.push(text); factors.push({ text, weight, dir: arr === negatives ? 'neg' : 'pos' }); } };

    add(c.creditUtil >= 0.7, negatives, 'Very high credit utilization (' + (c.creditUtil*100).toFixed(0) + '%)', 0.9);
    add(c.creditUtil >= 0.5 && c.creditUtil < 0.7, negatives, 'Elevated credit utilization (' + (c.creditUtil*100).toFixed(0) + '%)', 0.6);
    add(c.dti >= 0.45, negatives, 'High debt-to-income ratio (' + (c.dti*100).toFixed(0) + '%)', 0.85);
    add(c.cibil < 650, negatives, 'Sub-prime CIBIL score (' + c.cibil + ')', 0.8);
    add(c.lti >= 6, negatives, 'Loan amount large relative to income (' + c.lti + '× LTI)', 0.7);
    add(c.latePayments >= 3, negatives, c.latePayments + ' recent late payments', 0.75);
    add(c.dpdBucket !== 'Current', negatives, 'Currently delinquent (' + c.dpdBucket + ' DPD)', 0.95);
    add(c.fraudProb >= 0.35, negatives, 'Elevated fraud-anomaly signal (' + (c.fraudProb*100).toFixed(0) + '%)', 0.9);
    add(c.tenureYrs < 1 && c.employmentType !== 'Retired / Pensioner', negatives, 'Short employment tenure (< 1 yr)', 0.5);
    add(c.identityRisk > 60, negatives, 'Identity-verification risk flag', 0.6);

    add(c.cibil >= 720, positives, 'Strong CIBIL score (' + c.cibil + ')', 0.85);
    add(c.cibil >= 670 && c.cibil < 720, positives, 'Healthy CIBIL score (' + c.cibil + ')', 0.5);
    add(c.income >= 300000, positives, 'Strong income (' + (c.income/100000).toFixed(1) + 'L p.a.)', 0.7);
    add(c.tenureYrs >= 3, positives, 'Stable employment (' + c.tenureYrs + ' yrs tenure)', 0.6);
    add(c.employmentType === 'Government Employee', positives, 'Government employment — stable cash flow', 0.6);
    add(c.dti < 0.3, positives, 'Comfortable debt-to-income ratio (' + (c.dti*100).toFixed(0) + '%)', 0.6);
    add(c.creditUtil < 0.3, positives, 'Low credit utilization (' + (c.creditUtil*100).toFixed(0) + '%)', 0.5);
    add(c.dpdBucket === 'Current' && c.latePayments === 0, positives, 'Clean repayment history — no delinquencies', 0.7);
    add(c.ownRealty === 1, positives, 'Owns residential property', 0.4);
    add(c.digitalTrust >= 75, positives, 'High digital trust score (' + c.digitalTrust + '/100)', 0.45);

    if (!negatives.length) negatives.push('No material risk factors identified');
    if (!positives.length) positives.push('Limited positive credit signals');

    const pd = c.defaultProb;
    let level, recommendation, decision;
    if (c.fraudFlag || pd >= 0.45 || c.dti > 0.6) {
      level = 'High'; decision = 'Reject';
      recommendation = c.fraudFlag
        ? 'Reject — fraud-anomaly signals exceed tolerance. Route to Fraud team for manual investigation.'
        : 'Reject — modelled default probability and leverage exceed policy limits for this product.';
    } else if (pd >= 0.22 || c.cibil < 600 || c.dpdBucket !== 'Current') {
      level = 'Medium'; decision = 'Review';
      recommendation = 'Approve with conditions — proceed subject to manual review and verification of income documents.';
    } else {
      level = 'Low'; decision = 'Approve';
      recommendation = 'Approve — applicant clears automated credit policy. recommended pricing ' + (c.intRate*100).toFixed(1) + '% p.a.';
    }

    return {
      level, decision, recommendation,
      defaultProb: pd, fraudProb: c.fraudProb,
      negatives: negatives.slice(0, 5),
      positives: positives.slice(0, 5),
      factors: factors.sort((a, b) => b.weight - a.weight),
    };
  }

  function memoLocal(c) {
    const ai = explainLocal(c);
    return `UNDERWRITING MEMO (LOCAL FALLBACK)\n===================================\nVerdict: ${ai.decision.toUpperCase()} | Risk Band: ${c.riskBand}\n\nPositive Factors:\n` + 
           ai.positives.map(x => ` - ${x}`).join('\n') + `\n\nNegative Factors:\n` + 
           ai.negatives.map(x => ` - ${x}`).join('\n') + `\n\nGuidance: ${ai.recommendation}`;
  }

  return { explain, score, predict, memo };
})();
