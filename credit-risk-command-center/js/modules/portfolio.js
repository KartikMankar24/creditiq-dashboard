// =============================================================================
//  portfolio.js — Portfolio Analytics.
//  Customer/risk/loan segmentation, revenue & expected-loss analysis,
//  profitability, concentration risk, and interactive stress testing.
// =============================================================================
window.PortfolioPage = (function () {
  function init(root) {
    const a = DATA.aggregates, k = a.kpis;
    const profit = k.revenueForecast - k.expectedLoss;
    const margin = k.totalLoanVolume ? (profit / k.totalLoanVolume * 100) : 0;

    root.innerHTML = `<div class="page">
      <div class="page__head"><div>
        <div class="page__title">Portfolio Analytics</div>
        <div class="page__sub">Segmentation · profitability · concentration · stress testing</div></div>
        <button class="btn btn--ghost btn--sm" id="pf-report"><svg viewBox="0 0 24 24" width="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M12 3v12m0 0 4-4m-4 4-4-4M5 21h14"/></svg>Portfolio Report</button>
      </div>

      <div class="kpi-grid">
        ${kpi('Total Exposure', F.inrCompact(k.totalLoanVolume), 'var(--brand)', 'var(--brand-glow)')}
        ${kpi('Revenue Forecast', F.inrCompact(k.revenueForecast), 'var(--risk-green)', 'var(--risk-green-bg)')}
        ${kpi('Expected Loss', F.inrCompact(k.expectedLoss), 'var(--risk-red)', 'var(--risk-red-bg)')}
        ${kpi('Net Profit (est.)', F.inrCompact(profit), '#06b6d4', 'rgba(6,182,212,.12)')}
        ${kpi('Portfolio Margin', margin.toFixed(1)+'%', 'var(--risk-green)', 'var(--risk-green-bg)')}
      </div>

      <div class="grid-3 mt-4">
        <div class="card chart-box"><div class="card__head"><div class="card__title">Customer Segmentation</div></div><div class="card__body"><div style="height:260px"><canvas id="pf-seg"></canvas></div></div></div>
        <div class="card chart-box"><div class="card__head"><div class="card__title">Risk Segmentation</div></div><div class="card__body"><div style="height:260px"><canvas id="pf-risk"></canvas></div></div></div>
        <div class="card chart-box"><div class="card__head"><div class="card__title">Loan Purpose</div></div><div class="card__body"><div style="height:260px"><canvas id="pf-loan"></canvas></div></div></div>
      </div>

      <div class="grid-2 mt-3">
        <div class="card chart-box"><div class="card__head"><div class="card__title">Revenue vs Expected Loss by Band</div></div><div class="card__body"><div style="height:280px"><canvas id="pf-rev"></canvas></div></div></div>
        <div class="card"><div class="card__head"><div class="card__title">Concentration Risk</div><div class="card__sub">Herfindahl-style exposure spread</div></div><div class="card__body" id="pf-conc"></div></div>
      </div>

      <div class="card mt-3"><div class="card__head"><div><div class="card__title">Stress Testing</div><div class="card__sub">Apply a macro shock to PD and observe loss impact</div></div></div>
        <div class="card__body">
          <div class="flex gap-3 wrap items-center mb-3">
            <div class="grow" style="min-width:240px"><label class="lbl">PD Shock Multiplier: <b id="ss-val">1.5×</b></label>
              <input type="range" id="ss-shock" min="100" max="400" step="10" value="150" style="width:100%"/></div>
            <div class="seg" id="ss-scenario">
              <button data-s="1.2" class="">Mild</button><button data-s="1.5" class="active">Moderate</button><button data-s="2.5" class="">Severe</button><button data-s="3.5" class="">Tail</button>
            </div>
          </div>
          <div class="grid-4" id="ss-out"></div>
        </div>
      </div>

      <div class="sec-title mt-4">Origination & Approvals</div>
      <div class="grid-3">
        ${cc('Approval Funnel','Application → disbursal conversion','pf-funnel')}
        ${cc('Default Rate by Band','Validates rank-ordering of risk','pf-defband')}
        ${cc('Employment Mix','Default rate by occupation class','pf-emp')}
      </div>
      <div class="grid-2 mt-3">
        ${cc('Monthly Origination Trend','Applications · approvals · volume (24 mo)','pf-monthly','span-2',300)}
      </div>

      <div class="sec-title mt-4">Distributions</div>
      <div class="grid-3">
        ${cc('Credit Score Distribution','CIBIL 300–900','pf-cibil')}
        ${cc('Income Distribution','Annual income bands','pf-income')}
        ${cc('Loan Amount Distribution','Sanctioned ticket size','pf-loanamt')}
      </div>

      <div class="sec-title mt-4">Concentration & Delinquency</div>
      <div class="grid-3">
        ${cc('City Tier Analysis','Default rate by city tier','pf-citytier')}
        ${cc('Collections — DPD Buckets','Delinquency staging','pf-dpd')}
        ${cc('Customer Vintage','Relationship tenure','pf-vintage')}
      </div>
    </div>`;

    requestAnimationFrame(() => renderCharts(a));
    renderConc(a);
    wireStress(a);
    document.getElementById('pf-report').onclick = () => Downloads.portfolioReport(a, 'portfolio');
  }

  function kpi(label, val, accent, bg) {
    return `<div class="kpi" style="--accent:${accent};--accent-bg:${bg}"><div class="kpi__top"><div class="kpi__icon"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 16V8a2 2 0 0 0-1-1.7l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.7l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/></svg></div></div>
      <div class="kpi__value">${val}</div><div class="kpi__label">${label}</div></div>`;
  }

  // chart card (no toolbar) — matches the existing portfolio card style
  function cc(title, sub, id, cls = '', h = 240) {
    return `<div class="card chart-box ${cls}"><div class="card__head"><div><div class="card__title">${title}</div>${sub ? `<div class="card__sub">${sub}</div>` : ''}</div></div>
      <div class="card__body"><div style="height:${h}px"><canvas id="${id}"></canvas></div></div></div>`;
  }
  function histBar(id, h, color, P) {
    Charts.make(id, { type:'bar', data:{ labels:h.labels, datasets:[{ data:h.counts, backgroundColor:color, borderRadius:3, barPercentage:.96, categoryPercentage:.98 }] },
      options:Charts.withZoom(Object.assign(Charts.baseOpts(),{ plugins:{legend:{display:false},tooltip:{callbacks:{label:(c)=>` ${F.num(c.raw)} customers`}}},
        scales:{ x:{grid:{display:false},ticks:{color:P.text,maxRotation:50,minRotation:30,font:{size:9}}}, y:{grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v},beginAtZero:true} } })) });
  }

  function renderCharts(a) {
    const P = Charts.palette();
    const sg = a.segments; const sgL = Object.keys(sg);
    Charts.doughnut('pf-seg', sgL, sgL.map((s)=>sg[s]), ['#15803d','#16a34a','#65a30d','#d97706','#dc2626'], { legend:'bottom' });
    Charts.doughnut('pf-risk', ['P1','P2','P3','P4','P5'], ['P1','P2','P3','P4','P5'].map((b)=>a.riskBand[b]), ['P1','P2','P3','P4','P5'].map((b)=>F.BAND_COLOR[b]), { legend:'bottom' });
    const pu = a.purpose; const puL = Object.keys(pu);
    Charts.doughnut('pf-loan', puL, puL.map((x)=>pu[x]), Charts.SERIES, { legend:'bottom' });

    const bands = ['P1','P2','P3','P4','P5'];
    Charts.make('pf-rev', { type:'bar', data:{ labels:bands, datasets:[
      { label:'Expected Loss', data:bands.map((b)=>a.bandEL[b]), backgroundColor:'#dc2626', borderRadius:5 },
      { label:'Est. Revenue', data:bands.map((b)=>Math.round(a.bandEL[b]*2.2)), backgroundColor:'#16a34a', borderRadius:5 } ] },
      options:Object.assign(Charts.baseOpts(),{ scales:{ x:{grid:{display:false},ticks:{color:P.text}}, y:{grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>F.inrCompact(v)},beginAtZero:true} }, plugins:{legend:{labels:{color:P.text}},tooltip:{callbacks:{label:(c)=>` ${c.dataset.label}: ${F.inrCompact(c.raw)}`}}} }) });

    // ---- migrated from the former Command Center dashboard ----
    const bandColors = ['P1','P2','P3','P4','P5'].map((b) => F.BAND_COLOR[b]);

    // Approval funnel
    const fn = a.funnel;
    Charts.make('pf-funnel', { type:'bar', data:{ labels:['Applied','Screened','Eligible','Approved','Disbursed'],
      datasets:[{ data:[fn.applied,fn.screened,fn.eligible,fn.approved,fn.disbursed], backgroundColor:['#6366f1','#0ea5e9','#06b6d4','#16a34a','#15803d'], borderRadius:6, barThickness:26 }] },
      options:Object.assign(Charts.baseOpts(),{ indexAxis:'y', plugins:{legend:{display:false},tooltip:{callbacks:{label:(c)=>` ${F.num(c.raw)} (${((c.raw/fn.applied)*100).toFixed(1)}%)`}}},
        scales:{ x:{grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v}}, y:{grid:{display:false},ticks:{color:P.text}} } }) });

    // Default rate by band
    Charts.make('pf-defband', { type:'bar', data:{ labels:['P1','P2','P3','P4','P5'],
      datasets:[{ data:['P1','P2','P3','P4','P5'].map((b)=>a.defaultRateByBand[b]), backgroundColor:bandColors, borderRadius:6 }] },
      options:Object.assign(Charts.baseOpts(),{ plugins:{legend:{display:false},tooltip:{callbacks:{label:(c)=>` ${c.raw}% default rate`}}},
        scales:{ x:{grid:{display:false},ticks:{color:P.text}}, y:{grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v+'%'},beginAtZero:true} } }) });

    // Employment type — default rate + customers
    const emp = a.employment; const empL = Object.keys(emp).sort((x,y)=>emp[y].n-emp[x].n);
    Charts.make('pf-emp', { type:'bar', data:{ labels:empL.map((e)=>e.replace(/ \(.*\)/,'')),
      datasets:[{ label:'Default %', data:empL.map((e)=>emp[e].defaultRate), backgroundColor:'#6366f1', borderRadius:5, yAxisID:'y' },
                 { label:'Customers', data:empL.map((e)=>emp[e].n), type:'line', borderColor:'#d97706', backgroundColor:'#d97706', yAxisID:'y1', tension:.3, pointRadius:3 }] },
      options:Object.assign(Charts.baseOpts(),{ scales:{ x:{grid:{display:false},ticks:{color:P.text,maxRotation:30,minRotation:0,font:{size:9.5}}},
        y:{position:'left',grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v+'%'},beginAtZero:true},
        y1:{position:'right',grid:{display:false},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v}} } }) });

    // Monthly origination trend
    const m = a.monthly;
    Charts.make('pf-monthly', { type:'bar', data:{ labels:m.labels,
      datasets:[
        { type:'bar', label:'Applications', data:m.apps, backgroundColor:'rgba(99,102,241,.55)', borderRadius:4, yAxisID:'y' },
        { type:'bar', label:'Approved', data:m.approved, backgroundColor:'#16a34a', borderRadius:4, yAxisID:'y' },
        { type:'line', label:'Volume (₹)', data:m.volume, borderColor:'#d97706', backgroundColor:'rgba(217,119,6,.1)', fill:true, tension:.35, pointRadius:0, borderWidth:2, yAxisID:'y1' } ] },
      options:Charts.withZoom(Object.assign(Charts.baseOpts(),{ scales:{ x:{grid:{display:false},ticks:{color:P.text,font:{size:10}}},
        y:{position:'left',grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v},beginAtZero:true},
        y1:{position:'right',grid:{display:false},ticks:{color:P.text,callback:(v)=>F.inrCompact(v)}} } })) });

    // Distributions
    histBar('pf-cibil', a.creditScore, '#8b5cf6', P);
    histBar('pf-income', a.income, '#06b6d4', P);
    histBar('pf-loanamt', a.loanAmount, '#16a34a', P);

    // City tier
    const ct = a.cityTier;
    Charts.make('pf-citytier', { type:'bar', data:{ labels:ct.labels,
      datasets:[{ label:'Default %', data:ct.defaultRate, backgroundColor:['#16a34a','#d97706','#dc2626'], borderRadius:6, yAxisID:'y' },
                 { label:'Customers', data:ct.counts, type:'line', borderColor:'#6366f1', backgroundColor:'#6366f1', tension:.3, yAxisID:'y1', pointRadius:4 }] },
      options:Object.assign(Charts.baseOpts(),{ scales:{ x:{grid:{display:false},ticks:{color:P.text}},
        y:{position:'left',grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v+'%'},beginAtZero:true},
        y1:{position:'right',grid:{display:false},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v}} } }) });

    // DPD buckets
    const dpd = a.dpd; const dpdL = ['Current','1-30','31-60','61-90','90+'];
    Charts.make('pf-dpd', { type:'bar', data:{ labels:dpdL, datasets:[{ data:dpdL.map((d)=>dpd[d]), backgroundColor:['#16a34a','#84cc16','#d97706','#ea580c','#dc2626'], borderRadius:6 }] },
      options:Object.assign(Charts.baseOpts(),{ plugins:{legend:{display:false}}, scales:{ x:{grid:{display:false},ticks:{color:P.text}}, y:{grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v},beginAtZero:true} } }) });

    // Vintage
    const vt = a.vintage; const vtL = ['<1 yr','1-3 yr','3-5 yr','5-10 yr','10+ yr'].filter((v)=>vt[v]);
    Charts.make('pf-vintage', { type:'bar', data:{ labels:vtL, datasets:[{ data:vtL.map((v)=>vt[v]), backgroundColor:'#0ea5e9', borderRadius:6 }] },
      options:Object.assign(Charts.baseOpts(),{ plugins:{legend:{display:false}}, scales:{ x:{grid:{display:false},ticks:{color:P.text}}, y:{grid:{color:P.grid},ticks:{color:P.text,callback:(v)=>v>=1000?(v/1000)+'k':v},beginAtZero:true} } }) });
  }

  function renderConc(a) {
    const sg = a.segments; const total = Object.values(sg).reduce((s,v)=>s+v,0);
    const shares = Object.entries(sg).map(([k,v])=>({k,pct:v/total*100}));
    const hhi = shares.reduce((s,x)=>s+Math.pow(x.pct,2),0);
    const tier = a.cityTier; const tierTotal = tier.counts.reduce((s,v)=>s+v,0);
    document.getElementById('pf-conc').innerHTML = `
      ${shares.sort((a,b)=>b.pct-a.pct).map((x)=>{ const col = x.pct>40?'var(--risk-red)':x.pct>25?'var(--risk-amber)':'var(--risk-green)';
        return `<div class="mbar"><div class="mbar__top"><span>${x.k}</span><span>${x.pct.toFixed(1)}%</span></div><div class="mbar__track"><div class="mbar__fill" style="width:${x.pct}%;background:${col}"></div></div></div>`; }).join('')}
      <div class="flex justify-between mt-3 text-sm" style="padding-top:12px;border-top:1px solid var(--border)">
        <span class="muted">HHI Concentration Index</span><b style="color:${hhi>2500?'var(--risk-red)':hhi>1500?'var(--risk-amber)':'var(--risk-green)'}">${Math.round(hhi)}</b></div>
      <p class="text-xs muted mt-2">HHI &lt;1500 = diversified, 1500–2500 = moderate, &gt;2500 = concentrated. City-tier split: T1 ${(tier.counts[0]/tierTotal*100).toFixed(0)}% · T2 ${(tier.counts[1]/tierTotal*100).toFixed(0)}% · T3 ${(tier.counts[2]/tierTotal*100).toFixed(0)}%.</p>`;
  }

  function wireStress(a) {
    const bands = ['P1','P2','P3','P4','P5'];
    const baseEL = bands.reduce((s,b)=>s+a.bandEL[b],0);
    const baseRev = a.kpis.revenueForecast;
    const run = (mult) => {
      document.getElementById('ss-val').textContent = mult.toFixed(1)+'×';
      const stressedEL = Math.round(baseEL * mult);
      const newProfit = baseRev - stressedEL;
      const lossInc = stressedEL - baseEL;
      const capImpact = stressedEL / a.kpis.totalLoanVolume * 100;
      const stat = (l,v,c)=>`<div class="dstat"><span>${l}</span><b style="${c?`color:${c}`:''}">${v}</b></div>`;
      document.getElementById('ss-out').innerHTML =
        stat('Stressed Expected Loss', F.inrCompact(stressedEL), 'var(--risk-red)') +
        stat('Incremental Loss', '+'+F.inrCompact(lossInc), 'var(--risk-amber)') +
        stat('Stressed Net Profit', F.inrCompact(newProfit), newProfit<0?'var(--risk-red)':'var(--risk-green)') +
        stat('Capital Impact', capImpact.toFixed(2)+'%', 'var(--brand)');
    };
    const shock = document.getElementById('ss-shock');
    shock.addEventListener('input', () => { const m = +shock.value/100; setActive(m); run(m); });
    document.querySelectorAll('#ss-scenario button').forEach((b)=>b.onclick=()=>{ const m=+b.dataset.s; shock.value=m*100; setActive(m); run(m); });
    function setActive(m){ document.querySelectorAll('#ss-scenario button').forEach((b)=>b.classList.toggle('active', +b.dataset.s===m)); }
    run(1.5);
  }

  return { key:'portfolio', init, needsRows:false };
})();
