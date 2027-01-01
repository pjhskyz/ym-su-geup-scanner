import {buildRamen, price, status, range, elapsed, days, periodText} from './series.mjs';
import {asSeries} from './release-format.mjs';
import {editorHTML,bindEditor} from './member-releases.mjs';
export {loadMemberWorld} from './member-releases.mjs';

const names=['중국','미국','일본','네덜란드','영국','기타'];
const flags=['🇨🇳','🇺🇸','🇯🇵','🇳🇱','🇬🇧','🌍'];
const colors=['#f6b849','#599dff','#31ceb5','#b18afe','#f173aa','#7f92ab'];
const [gold,blue,teal]=colors;
const ok=Number.isFinite;
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const n=(v,d=0)=>ok(v)?v.toLocaleString('ko-KR',{minimumFractionDigits:d,maximumFractionDigits:d}):'—';
const million=v=>ok(v)?'$'+n(v,1)+'M':'—';
const billion=v=>ok(v)?'$'+n(v/1000,2)+'B':'—';
const approx=r=>r.rounded?'약 ':'';
const usd=r=>approx(r)+'$'+n(Math.round(r.total*1e6));
const kg=v=>ok(v)?n(v,2)+' kg':'—';
const unit=r=>ok(price(r))?'$'+n(price(r),2)+'/kg':'—';
const signed=(v,suffix='%')=>ok(v)?(v>0?'+':'')+n(v,1)+suffix:'—';
const change=(v,suffix='%')=>`<span class="${v>0?'rm-pos':v<0?'rm-neg':''}">${signed(v,suffix)}</span>`;
const tag=(t,k='')=>`<span class="rm-tag ${k}">${t}</span>`;
const kpi=(label,value,note='')=>`<div class="rm-stat"><span>${label}</span><b>${value}</b><small>${note}</small></div>`;
const provisional=r=>r.status==='provisional';
const badge=r=>tag((r.period==='full'?'':periodText(r)+' ')+status(r),provisional(r)?'rm-pending':'');
const row=(cells,cls='')=>`<tr class="${cls}">${cells.map(x=>`<td>${x}</td>`).join('')}</tr>`;
const table=(title,cols,rows)=>`<div class="rm-scroll" role="region" aria-label="${title}" tabindex="0"><table aria-label="${title}"><thead><tr>${cols.map(x=>`<th scope="col">${x}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table></div>`;
const bar=(v,max)=>`<div class="rm-bar"><i style="width:${max>0?Math.min(100,v/max*100):0}%"></i></div>`;
const chart=(id,title,wide=false)=>`<div class="rm-chart"><h4>${title}</h4><div class="rm-plot${wide?' rm-wide':''}"><canvas id="${id}" role="img" aria-label="${title}"></canvas></div></div>`;
const head=(title,detail)=>`<div class="rm-title"><h3>${title}</h3>${tag(detail)}<button type="button" class="rm-top" data-jump="start">맨 위 ↑</button></div>`;
const closing=r=>range(r)+' '+status(r)+(r.releaseDate?' · 공표 '+r.releaseDate:'');
const totals=r=>usd(r)+' · '+kg(r.kg)+' · '+unit(r)+(ok(r.krw)?' · ₩'+n(r.krw):'');
const anchor='https://www.yminvestment.kr/k-ramen-dashboard/';

function hero(model,standalone,warning) {
  const {latest:r,confirmed:f,priorAnnual,annualGrowth,year,ytd,ytdFull,ytdComplete,releases}=model;
  const lastCountry=model.country.at(-1);
  const ytdText=ytdComplete ? (ytdFull?ytdFull+'개월':'')+(r.period!=='full'?(ytdFull?' + ':'')+Number(r.m.slice(5))+'월 '+periodText(r):' 누적') : '집계월 누락';
  const cuts=releases.map(x=>`<span>${periodText(x)} <b>${approx(x)}${million(x.total)}</b>${ok(x.delta)?` <small>${x.period==='1-20'?'11~20일':'21일~말일'} ${x.approxDelta?'약 ':''}${million(x.delta)}</small>`:''}</span>`);
  const heading=standalone?'h1':'h2';
  return `<header class="rm-head">
    <div><${heading}><em>K-라면</em> 수출 대시보드</${heading}><p>HS 1902.30.1010 · 전 세계 수출 · ${closing(r)} · ${esc(r.source||'TRASS')}</p></div>
    <div class="rm-actions">${standalone?'<button class="btn" data-rs-go="trade">수출입 분석</button><button class="btn" data-rs="reload">새로 확인</button>':'<button class="btn" data-rs-go="ramen">대시보드만 보기 ↗</button>'}
      <a href="${anchor}" rel="noopener noreferrer" target="_blank">기존 사이트 ↗</a></div>
    </header>
    ${warning?`<p class="rm-alert" role="status">${esc(warning)} · 확인된 자료까지만 표시합니다.</p>`:''}
    <div class="rm-stats">
      ${kpi(r.m+' · '+periodText(r)+' '+status(r),approx(r)+million(r.total),'동기 YoY '+change(r.yoy)+' · MoM '+change(r.mom))}
      ${kpi((year-1)+'년 연간 수출액',billion(priorAnnual),'YoY '+change(annualGrowth))}
      ${kpi(year+'년 누적 수출액',ytdComplete?billion(ytd):'—',ytdText)}
      ${kpi('평균 수출단가',unit(r),kg(r.kg))}
    </div>
    ${cuts.length>1?`<div class="rm-cuts"><strong>${r.m} 누계</strong>${cuts.join('')}</div>`:''}
    <div class="rm-stamp">${f?`<span>최근 확정치 · ${closing(f)} · ${totals(f)}</span>`:''}<span>국가별 · ${closing(lastCountry)}</span></div>
    <nav class="rm-nav" aria-label="라면 대시보드 구간">
      <button data-jump="month">월별 수출</button><button data-jump="quarter">분기별 성장</button>
      <button data-jump="compare">주요국 비교</button><button data-jump="country">국가별 추이</button>
    </nav>`;
}

function monthly(model) {
  const {monthly:months,latest:r}=model, recent=months.slice(-18).reverse();
  const max=Math.max(...recent.map(m=>m.total));
  const lines=recent.map(m=>{
    const pace=m.period==='full'?'':`<small>월말환산 ${million(m.total*days(m.m)/elapsed(m))}</small>`;
    return row([m.m+' '+badge(m),approx(m)+million(m.total),change(m.yoy),change(m.mom)+pace,unit(m),bar(m.total,max)],provisional(m)?'rm-is-prelim':'');
  });
  return `<section data-rm="month">
    ${head('월별 수출 추이',months[0].m+' – '+range(r))}
    ${chart('chartMonthly','월별 수출액 및 YoY 성장률',true)}
    ${table('라면 월별 수출 실적',['월·집계기간','수출액','YoY','MoM / 속도','단가','추이'],lines)}
    <div class="rm-note"><b>${closing(r)}</b> · ${totals(r)}${!ok(r.krw)?' · 원화 —':''}<br>
      일평균(${elapsed(r)}일) · ${approx(r)}$${n(r.total*1e6/elapsed(r))} · ${ok(r.kg)?n(r.kg/elapsed(r))+' kg':'중량 —'}<br>
      YoY와 MoM은 같은 마감일끼리 비교합니다. ‘—’는 자료가 없거나 비교할 수 없는 항목입니다. ‘약’은 반올림한 원자료입니다.</div>
  </section>`;
}

function quarterPanel(model) {
  const qs=model.quarters,q=qs.at(-1);
  const label=q=>q.estimate?tag('추정','rm-est'):provisional(q)?tag('잠정','rm-pending'):'';
  const lines=qs.slice().reverse().map(x=>row([x.label+' '+label(x),million(x.total),change(x.yoy),change(x.qoq),unit(x)],x.estimate?'rm-is-est':provisional(x)?'rm-is-prelim':''));
  return `<section data-rm="quarter">
    ${head('분기별 수출액 성장',qs[0].label+' – '+q.label+(q.estimate?' 추정':provisional(q)?' 잠정':''))}
    ${q.estimate?`<div class="rm-estimate"><h4>진행 중 분기 추정 · ${q.label}</h4><div class="rm-stats">
      ${kpi('추정 수출액',million(q.total),kg(q.kg))}
      ${kpi('관측 누적 · '+range(q.end)+'까지',million(q.observedTotal),kg(q.observedKg))}
      ${kpi('전년 동분기 대비',change(q.yoy),'YoY')}
      ${kpi('직전 분기 대비',change(q.qoq),'QoQ')}
      ${kpi('추정 평균단가',unit(q),'달러 / kg')}
      </div><p>${q.basis}</p><p>부분월 실적은 일평균에 그달의 일수를 곱해 월말 기준으로 환산합니다. 이를 반영한 월평균 × 3은 단순 환산이며 기업 가이던스나 공식 전망이 아닙니다.</p></div>`:''}
    <div class="rm-two">${chart('chartQuarterly','분기별 수출액 (백만 달러)') }${chart('chartQGrowth','분기별 YoY · QoQ 성장률')}</div>
    ${table('라면 분기별 수출 실적',['분기','수출액','YoY','QoQ','단가'],lines)}
  </section>`;
}

function countries(model) {
  const {compare:comp,country:rows}=model,latest=rows.at(-1);
  const max=Math.max(...comp.slice(0,5).map(c=>c.now));
  const cards=comp.slice(0,5).map((c,i)=>`<article><h4>${flags[i]} ${names[i]} <b>${million(c.now)}</b></h4>
    <div><span>2025 Q2 · ${million(c.prev)}</span><span>${n(c.sharePrev,1)}%</span></div>
    <div><span>2026 Q2 · ${million(c.now)}</span><span>${n(c.shareNow,1)}%</span></div>
    <div><span>YoY ${change(c.yoy)}</span><span>비중 ${change(c.delta,'%p')}</span></div>${bar(c.now,max)}</article>`);
  const lines=rows.slice(-18).reverse().map(r=>row([r.m+' '+badge(r),million(r.total),million(r.cn),change(r.cn_yoy),million(r.us),change(r.us_yoy),million(r.nl),million(r.jp),million(r.gb),million(r.others)],provisional(r)?'rm-is-prelim':''));
  return `<section data-rm="compare">
    ${head('주요 수출국 비교','2025 Q2 vs 2026 Q2')}
    <div class="rm-two">${chart('chartPie2025','2025 Q2 국가별 비중')}${chart('chartPie2026','2026 Q2 국가별 비중')}</div>
    ${chart('chartCountryCompare','국가별 수출액 · 2025 Q2 vs 2026 Q2',true)}
    ${chart('chartShareShift','국가별 비중 변화 · 2025 Q2 → 2026 Q2',true)}
    <div class="rm-cards">${cards.join('')}</div>
  </section>
  <section data-rm="country">
    ${head('국가별 월별 수출 추이',rows[0].m+' – '+range(latest))}
    <p class="rm-note"><b>국가별 최종 확인 · ${closing(latest)}</b><br>국가별 총계와 기타 금액, 비중은 해당 기간의 원표를 기준으로 합니다. 전체 수출액과 기준일이 다를 수 있습니다.</p>
    ${chart('chartCountryMonthly','주요국 월별 수출액 (백만 달러)',true)}
    <div class="rm-two">${chart('chartChinaMonthly','🇨🇳 중국 월별 수출액 및 YoY')}${chart('chartUSMonthly','🇺🇸 미국 월별 수출액 및 YoY')}</div>
    ${table('라면 국가별 월별 수출 실적',['월','총계','🇨🇳 중국','YoY','🇺🇸 미국','YoY','🇳🇱 네덜란드','🇯🇵 일본','🇬🇧 영국','기타'],lines)}
  </section>`;
}

// 원본과 같은 열 개 차트. 스캐너의 다른 차트 설정을 바꾸지 않도록 인스턴스별로 지정한다.
function drawCharts(host,model,charts) {
  const {monthly:months,quarters:qs,compare:comp,country:rows}=model;
  const grid='#273241', text='#aebaca', light='#dbe6f0';
  const axis=(format,other={})=>({grid:{color:grid},border:{display:false},ticks:{color:text,font:{size:10},callback:format},...other});
  const ticks=(max=12)=>({grid:{display:false},ticks:{color:text,maxTicksLimit:max,autoSkip:true,maxRotation:45,font:{size:10}}});
  const dollars=()=>axis(v=>'$'+v+'M',{beginAtZero:true});
  const pct=()=>axis(v=>v+'%');
  const sides=()=>({x:ticks(host.clientWidth<590?6:16),y:dollars(),y1:{...pct(),position:'right',grid:{drawOnChartArea:false}}});
  function draw(id,type,labels,datasets,scales,custom={},callbacks={}) {
    const canvas=host.querySelector('#'+id);
    const label=c=>c.dataset.label+' · '+(c.dataset.unit==='%'?signed(c.parsed.y):million(c.parsed.y));
    const options={responsive:true,maintainAspectRatio:false,animation:false,resizeDelay:60,
      interaction:{mode:'index',intersect:false},
      ...(scales?{scales}:{}),...custom,
      plugins:{legend:{display:datasets.length>1||type==='doughnut',position:'bottom',labels:{color:light,boxWidth:12,boxHeight:9,padding:13,font:{size:11}}},
        tooltip:{callbacks:{label,...callbacks}}}};
    charts.push(new window.Chart(canvas,{type,data:{labels,datasets},options}));
  }
  const line=(label,data,color,extra={})=>({type:'line',label,data,borderColor:color,backgroundColor:color,
    borderWidth:2,pointRadius:data.length>24?1.5:3,pointHoverRadius:4,tension:.28,spanGaps:false,order:1,...extra});
  const bars=(label,series,key)=>({label,data:series.map(r=>r[key]),order:2,borderRadius:3,barPercentage:.86,
    backgroundColor:series.map(r=>r.estimate?'#599dff33':provisional(r)?'#f6b84933':gold+(['50','78','a5','d0'][+(r.m?.slice(0,4)||r.year)-2022]||'f0')),
    borderColor:series.map(r=>r.estimate?blue:gold),borderWidth:series.map(r=>r.estimate||provisional(r)?2:0)});
  const mixed=(id,series,key,name,labels)=>{
    const amount=bars(name,series,key);
    draw(id,'bar',labels,[amount,line('YoY',series.map(r=>r[key==='total'?'yoy':key+'_yoy']),teal,{unit:'%',yAxisID:'y1'})],
      sides(),{},{title:items=>{
        const r=series[items[0].dataIndex];
        return r.m?closing(r):r.label+' '+status(r);
      }});
  };
  const monthLabel=r=>r.m.slice(2)+(r.period!=='full'?' · '+periodText(r):provisional(r)?' 잠정':'');
  const qLabels=qs.map(r=>r.label.slice(2)+(r.estimate?' 추정':provisional(r)?' 잠정':''));
  mixed('chartMonthly',months,'total','수출액',months.map(monthLabel));
  mixed('chartQuarterly',qs,'total','분기 수출액',qLabels);
  draw('chartQGrowth','line',qLabels,[line('YoY',qs.map(r=>r.yoy),gold,{unit:'%',fill:true,backgroundColor:'#f6b84918'}),
    line('QoQ',qs.map(r=>r.qoq),blue,{unit:'%',borderDash:[5,3]})],{x:ticks(10),y:pct()});
  for (const [year,key] of [[2025,'sharePrev'],[2026,'shareNow']]) {
    draw('chartPie'+year,'doughnut',names,[{data:comp.map(c=>c[key]),backgroundColor:colors,borderWidth:2,borderColor:'#121821'}],null,
      {cutout:'59%',interaction:{mode:'nearest',intersect:true}},{label:c=>c.label+' · '+n(c.parsed,1)+'%'});
  }
  draw('chartCountryCompare','bar',names,[{label:'2025 Q2',data:comp.map(c=>c.prev),backgroundColor:'#ad8843',borderRadius:4},
    {label:'2026 Q2',data:comp.map(c=>c.now),backgroundColor:gold,borderRadius:4}],{x:ticks(),y:dollars()});
  draw('chartShareShift','bar',names,[{label:'비중 변화',data:comp.map(c=>c.delta),backgroundColor:comp.map(c=>c.delta>=0?'#f16d74':blue),borderRadius:4}],
    {x:axis(v=>signed(v,'%p')),y:ticks()},{indexAxis:'y',interaction:{mode:'index',axis:'y',intersect:false}},{label:c=>signed(c.parsed.x,'%p')});
  const labels=rows.map(monthLabel);
  draw('chartCountryMonthly','line',labels,comp.slice(0,5).map((c,i)=>line(names[i],rows.map(r=>r[c.field]),colors[i])),
    {x:ticks(host.clientWidth<590?6:16),y:dollars()},{},{title:items=>closing(rows[items[0].dataIndex])});
  mixed('chartChinaMonthly',rows,'cn','중국',labels);
  mixed('chartUSMonthly',rows,'us','미국',labels);
}

export function mountRamen(host,trade,store,{standalone=false,warning='',memberState={records:[]},onSaved}={}) {
  const model=buildRamen(trade,store,{memberRows:memberState.records.map(asSeries)}), charts=[];
  host.innerHTML=hero(model,standalone,warning)+(standalone&&memberState.can_edit?editorHTML():'')+monthly(model)+quarterPanel(model)+countries(model)+
    `<footer>자료 · 한국무역통계진흥원 TRASS, 관세청, aT KATI 및 YM리서치 K-라면 대시보드 · HS 1902.30.1010<br>
    금액은 미 달러 기준이며 M은 백만, B는 십억입니다. 통관 실적은 국내 라면 전체 수출 기준으로 집계됩니다.</footer>`;
  const jump=e=>{
    const target=e.target.closest('[data-jump]')?.dataset.jump;
    if (!target) return;
    const el=target==='start'?host:host.querySelector('[data-rm="'+target+'"]');
    el?.scrollIntoView({block:'start'});
  };
  host.addEventListener('click',jump);
  if(standalone&&memberState.can_edit)bindEditor(host,memberState,onSaved);
  try {
    if (!window.Chart) throw new Error('Chart.js');
    drawCharts(host,model,charts);
  } catch (err) {
    host.querySelectorAll('.rm-chart').forEach(el=>el.hidden=true);
    host.insertAdjacentHTML('afterbegin','<p class="rm-alert">차트를 불러오지 못했습니다. 아래 표에서 실적을 확인할 수 있습니다.</p>');
    console.warn('K-라면 차트',err.message);
  }
  return ()=>{
    host.removeEventListener('click',jump);
    for (const c of charts) c.destroy();
    host.replaceChildren();
  };
}
