// =============================================================================
//  downloads.js — per-customer + portfolio exports (PDF/CSV/JSON/XLSX).
//  Uses jsPDF (+autotable) and SheetJS (XLSX) from CDN when present.
//  Global `Downloads`.
// =============================================================================
window.Downloads = (function () {
  function ts() { return new Date().toISOString().slice(0, 10); }
  function save(blob, name) {
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function jsonDL(obj, name) { save(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' }), name); }
  function csvDL(rows, name) {
    if (!rows.length) return;
    const cols = Object.keys(rows[0]);
    const esc = (v) => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
    const csv = [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
    save(new Blob([csv], { type: 'text/csv;charset=utf-8' }), name);
  }
  function xlsxDL(rows, name, sheet = 'Data') {
    if (!window.XLSX) { Store.toast('Excel engine loading…', 'Try again in a second', 'warn'); return; }
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, sheet);
    XLSX.writeFile(wb, name);
  }

  // ---------- jsPDF helpers ----------
  function newPdf() {
    const { jsPDF } = window.jspdf || {};
    if (!jsPDF) { Store.toast('PDF engine loading…', 'Try again in a second', 'warn'); return null; }
    return new jsPDF({ unit: 'pt', format: 'a4' });
  }
  function pdfHeader(doc, title, subtitle) {
    doc.setFillColor(15, 23, 42); doc.rect(0, 0, 595, 70, 'F');
    doc.setFillColor(99, 102, 241); doc.roundedRect(40, 22, 26, 26, 5, 5, 'F');
    doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(15); doc.text('C', 49, 40);
    doc.setFontSize(14); doc.text('Credit Risk Command Center', 78, 35);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9); doc.setTextColor(148, 163, 184);
    doc.text(title + (subtitle ? '  ·  ' + subtitle : ''), 78, 50);
    doc.setTextColor(148, 163, 184); doc.setFontSize(8);
    doc.text('Generated ' + new Date().toLocaleString('en-IN'), 555, 40, { align: 'right' });
    return 92;
  }
  function pdfFooter(doc) {
    const n = doc.internal.getNumberOfPages();
    for (let i = 1; i <= n; i++) {
      doc.setPage(i); doc.setFontSize(8); doc.setTextColor(148, 163, 184);
      doc.text('Confidential — internal lending platform · Source: Home Credit Default Risk (processed)', 40, 812);
      doc.text(`Page ${i} / ${n}`, 555, 812, { align: 'right' });
    }
  }
  const money = (n) => '₹' + new Intl.NumberFormat('en-IN').format(Math.round(n || 0));

  // ---------- Per-customer ----------
  function customerJSON(c) { jsonDL(c, `customer_${c.id}.json`); Store.logAudit('EXPORT', `JSON profile #${c.id}`, c.id); }
  function customerCSV(c) { csvDL([flat(c)], `customer_${c.id}.csv`); Store.logAudit('EXPORT', `CSV profile #${c.id}`, c.id); }
  function flat(c) {
    return { CustomerID: c.id, Name: c.name, Age: c.age, Gender: c.gender, City: c.city, CityTier: c.cityTier,
      PAN: c.pan, Phone: c.phone, Employment: c.employmentType, Income: c.income, LoanAmount: c.loanAmount,
      CIBIL: c.cibil, RiskBand: c.riskBand, RiskScore: c.riskScore, DefaultProb: c.defaultProb, FraudProb: c.fraudProb,
      DTI: c.dti, LTI: c.lti, CreditUtil: c.creditUtil, DPD: c.dpdBucket, ExpectedLoss: Math.round(c.expectedLoss),
      Status: c.status, Segment: c.segment, AppliedOn: c.appDate };
  }

  async function customerPDF(c, kind = 'profile') {
    const doc = newPdf(); if (!doc) return;
    const titleMap = { profile: 'Customer Profile', credit: 'Credit Report', risk: 'Risk Assessment Report', underwriting: 'Underwriting Summary' };
    let y = pdfHeader(doc, titleMap[kind] || 'Customer Profile', `#${c.id}`);
    const rl = F.riskLevel(c.defaultProb);

    doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.setFontSize(17); doc.text(c.name, 40, y + 14);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(10); doc.setTextColor(100);
    doc.text(`${c.age} yrs · ${c.gender === 'F' ? 'Female' : 'Male'} · ${c.city} (Tier ${c.cityTier}) · ${c.employmentType}`, 40, y + 30);
    // risk chip
    const cmap = { bad: [220,38,38], warn: [217,119,6], ok: [22,163,74] };
    const rc = cmap[rl.tone]; doc.setFillColor(rc[0], rc[1], rc[2]);
    doc.roundedRect(430, y, 125, 34, 6, 6, 'F'); doc.setTextColor(255); doc.setFont('helvetica', 'bold'); doc.setFontSize(11);
    doc.text(`${c.riskBand} · ${rl.label}`, 492, y + 16, { align: 'center' });
    doc.setFontSize(9); doc.setFont('helvetica', 'normal'); doc.text(`PD ${(c.defaultProb*100).toFixed(1)}%`, 492, y + 28, { align: 'center' });
    y += 52;

    const T = (head, rows) => { doc.autoTable({ startY: y, head: [head], body: rows, theme: 'striped',
      headStyles: { fillColor: [30, 41, 59], fontSize: 9 }, bodyStyles: { fontSize: 9 }, margin: { left: 40, right: 40 },
      didDrawPage: (d) => { y = d.cursor.y; } }); y = doc.lastAutoTable.finalY + 16; };

    if (kind === 'profile' || kind === 'credit') {
      T(['Personal & Employment', ''], [
        ['PAN', c.pan], ['Phone', c.phone], ['Email', c.email], ['Education', c.education],
        ['Family status', c.familyStatus], ['Dependents', c.children], ['Employment', c.employmentType],
        ['Tenure (yrs)', c.tenureYrs], ['Organization', c.organization]]);
    }
    T(['Financial & Credit Bureau', ''], [
      ['Annual income', money(c.income)], ['Loan amount', money(c.loanAmount)], ['Annuity', money(c.annuity)],
      ['CIBIL score', `${c.cibil} (${F.cibilBand(c.cibil).label})`], ['Bureau risk', c.bureauRisk + '/100'],
      ['DTI ratio', (c.dti*100).toFixed(1) + '%'], ['LTI ratio', c.lti + '×'], ['Credit utilization', (c.creditUtil*100).toFixed(0) + '%']]);

    if (kind === 'risk' || kind === 'profile' || kind === 'underwriting') {
      T(['Risk Metrics', ''], [
        ['Default probability', (c.defaultProb*100).toFixed(2) + '%'], ['Risk score', c.riskScore + '/100'],
        ['Risk band', `${c.riskBand} — ${F.BAND_LABEL[c.riskBand]}`], ['Fraud probability', (c.fraudProb*100).toFixed(2) + '%'],
        ['Expected loss', money(c.expectedLoss)], ['Late payments', c.latePayments], ['DPD bucket', c.dpdBucket],
        ['Digital trust score', c.digitalTrust + '/100']]);
    }

    // AI underwriter narrative
    if (kind === 'underwriting' || kind === 'profile') {
      const ai = await AI.explain(c);
      doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.setTextColor(15, 23, 42);
      doc.text('AI Underwriter Assessment', 40, y); y += 6;
      doc.autoTable({ startY: y, body: [
        ['Recommendation', ai.recommendation],
        ['Key risk factors', ai.negatives.join('\n') || '—'],
        ['Positive factors', ai.positives.join('\n') || '—'],
        ['Suggested rate', (c.intRate*100).toFixed(1) + '% p.a.'],
      ], theme: 'grid', columnStyles: { 0: { fontStyle: 'bold', cellWidth: 130, fillColor: [241,245,249] } },
        bodyStyles: { fontSize: 9 }, margin: { left: 40, right: 40 } });
    }

    pdfFooter(doc);
    doc.save(`${kind}_${c.id}.pdf`);
    Store.logAudit('EXPORT', `PDF ${kind} #${c.id}`, c.id);
    Store.toast('Download ready', `${titleMap[kind]} for ${c.name}`, 'ok');
  }

  // ---------- Portfolio ----------
  function executiveSummary(a) {
    const doc = newPdf(); if (!doc) return;
    const k = a.kpis;
    let y = pdfHeader(doc, 'Executive Summary', 'Portfolio');
    doc.setTextColor(15, 23, 42); doc.setFont('helvetica', 'bold'); doc.setFontSize(16);
    doc.text('Portfolio Executive Summary', 40, y + 14); y += 34;

    doc.autoTable({ startY: y, head: [['Key Metric', 'Value']], body: [
      ['Total customers', F.num(k.totalCustomers)], ['Approval rate', k.approvalRate + '%'],
      ['Portfolio default rate', k.defaultRate + '%'], ['Fraud rate', k.fraudRate + '%'],
      ['Avg CIBIL score', k.avgCreditScore], ['Total loan volume', money(k.totalLoanVolume)],
      ['Expected loss', money(k.expectedLoss)], ['Revenue forecast', money(k.revenueForecast)],
      ['Avg loan amount', money(k.avgLoanAmount)]],
      theme: 'striped', headStyles: { fillColor: [30,41,59] }, bodyStyles: { fontSize: 10 }, margin: { left: 40, right: 40 } });
    y = doc.lastAutoTable.finalY + 18;

    doc.autoTable({ startY: y, head: [['Risk Band', 'Customers', 'Default Rate', 'Expected Loss']], body:
      ['P1','P2','P3','P4','P5'].map((b) => [`${b} — ${F.BAND_LABEL[b]}`, F.num(a.riskBand[b]), a.defaultRateByBand[b] + '%', money(a.bandEL[b])]),
      theme: 'grid', headStyles: { fillColor: [79,70,229] }, bodyStyles: { fontSize: 9.5 }, margin: { left: 40, right: 40 } });

    pdfFooter(doc); doc.save(`executive_summary_${ts()}.pdf`);
    Store.logAudit('EXPORT', 'Executive summary'); Store.toast('Executive summary ready', 'PDF downloaded', 'ok');
  }

  function portfolioReport(a, type = 'portfolio') {
    // type: portfolio | risk | fraud
    const doc = newPdf(); if (!doc) return;
    const titles = { portfolio: 'Portfolio Report', risk: 'Portfolio Risk Report', fraud: 'Fraud Analytics Report' };
    let y = pdfHeader(doc, titles[type], '');
    doc.setTextColor(15,23,42); doc.setFont('helvetica','bold'); doc.setFontSize(16); doc.text(titles[type], 40, y+14); y += 34;
    if (type === 'fraud') {
      const fb = a.fraudBuckets;
      doc.autoTable({ startY: y, head:[['Fraud Bucket','Customers']], body: Object.entries(fb).map(([k,v])=>[k,F.num(v)]),
        theme:'striped', headStyles:{fillColor:[220,38,38]}, margin:{left:40,right:40} });
    } else {
      doc.autoTable({ startY: y, head:[['Segment','Customers']], body: Object.entries(a.segments).map(([k,v])=>[k,F.num(v)]),
        theme:'striped', headStyles:{fillColor:[30,41,59]}, margin:{left:40,right:40} });
      y = doc.lastAutoTable.finalY + 16;
      doc.autoTable({ startY: y, head:[['Risk Band','Customers','Default %','Expected Loss']],
        body:['P1','P2','P3','P4','P5'].map((b)=>[b,F.num(a.riskBand[b]),a.defaultRateByBand[b]+'%',money(a.bandEL[b])]),
        theme:'grid', headStyles:{fillColor:[79,70,229]}, margin:{left:40,right:40} });
    }
    pdfFooter(doc); doc.save(`${type}_report_${ts()}.pdf`);
    Store.logAudit('EXPORT', titles[type]); Store.toast(titles[type] + ' ready', 'PDF downloaded', 'ok');
  }

  return { customerJSON, customerCSV, customerPDF, executiveSummary, portfolioReport,
           csvDL, xlsxDL, jsonDL, flat, ts };
})();
