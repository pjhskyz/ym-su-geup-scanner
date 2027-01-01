import {YEARLY, COUNTRY_MONTHS, TOTAL_RELEASES} from './history.mjs';
import {WORLD_RELEASES} from './world-releases.mjs';

export const HS = '1902301010';
export const FIELDS = ['cn', 'us', 'jp', 'nl', 'gb', 'others'];
export const PERIODS = {d10:'1-10', d20:'1-20', m:'full'};
const periodRank = {'1-10':1, '1-20':2, full:3};
const valid = x => Number.isFinite(x) && x >= 0;
const sum = (rows, key) => rows.length && rows.every(r => valid(r[key])) ? rows.reduce((s,r) => s + r[key], 0) : null;
const dot = m => m.slice(0,4) + '.' + m.slice(4);
const keyOf = r => r.m + '/' + r.period;
const rank = r => r.period==='full' && r.status==='final' ? 5 : r.period==='full' && r.status!=='provisional' ? 4 : periodRank[r.period];
const shift = (m,n) => {
  const d = new Date(Date.UTC(+m.slice(0,4), +m.slice(5) - 1 + n, 1));
  return d.getUTCFullYear() + '.' + String(d.getUTCMonth()+1).padStart(2,'0');
};
export const days = m => new Date(Date.UTC(+m.slice(0,4), +m.slice(5), 0)).getUTCDate();
export const elapsed = r => r.period === '1-10' ? 10 : r.period === '1-20' ? 20 : days(r.m);
export const price = r => valid(r?.total) && r.kg > 0 ? r.total * 1e6 / r.kg : null;
export const growth = (v,base) => valid(v) && base > 0 ? (v/base - 1)*100 : null;
export const periodText = r => r.period === '1-10' ? '1~10일' : r.period === '1-20' ? '1~20일' : '월 전체';
export const range = r => r.m + ' ' + periodText(r);
export const status = r => r.estimate ? '추정' : r.status === 'provisional' ? '잠정치' : r.status === 'final' ? '확정치' : '공표치';
const partial = r => r.period !== 'full';

// 같은 마감일끼리만 비교한다. 월 전체로 교체된 뒤에도 과거 10·20일 값은 비교용으로 보관한다.
function comparisons(row, byPeriod, fields) {
  const result = {...row};
  for (const [offset, prop, fallback] of [[-1,'mom','prevMonthSamePeriod'], [-12,'yoy','prevYearSamePeriod']]) {
    const m = shift(row.m,offset), other = row[fallback];
    const base = other?.m === m && other?.period === row.period ? other : byPeriod.get(m + '/' + row.period);
    for (const f of fields) result[f === 'total' ? prop : f + '_' + prop] = growth(row[f],base?.[f]);
  }
  return result;
}

function countries() {
  const rows = COUNTRY_MONTHS.map(r => ({
    period:'full',status:'published',...r,others:+(r.total-r.cn-r.us-r.jp-r.nl-r.gb).toFixed(6)
  }));
  const index = new Map(rows.map(r => [keyOf(r),r]));
  return rows.map(r => comparisons(r, index, ['total','cn','us']));
}

function world(trade, store, archive, verified, memberRows) {
  const byPeriod = new Map();
  const priority = new Map();
  const add = (r, level=0) => {
    const key = keyOf(r), old = byPeriod.get(key);
    // First choose the closing status; within a status keep a precise, verified observation.
    // A rounded public figure or an identical USD-only import must not erase KRW, dates or weight.
    const quality=(r.rounded?0:10)+level;
    const bothVerified=old && !old.rounded && !r.rounded && quality>=15 && priority.get(key)>=15;
    const newer=bothVerified && r.releaseDate && old.releaseDate && r.releaseDate!==old.releaseDate;
    if (!old || rank(r) > rank(old) || (rank(r) === rank(old) && (newer?r.releaseDate>old.releaseDate:quality>=priority.get(key)))) {
      const sameIssue=bothVerified && old.status===r.status && old.releaseDate===r.releaseDate && old.total===r.total;
      byPeriod.set(key,sameIssue?{...r,kg:r.kg??old.kg,krw:r.krw??old.krw}:r); priority.set(key,quality);
    }
  };
  archive.forEach(r=>add(r));
  TOTAL_RELEASES.forEach(r=>add(r,2));
  verified.forEach(r=>add(r,5));
  // 과거 원본의 비교용 10일/20일 합계는 같은 달의 공식 월 실적과 구분한다.
  for (const r of archive) {
    if (r.prevMonthSamePeriod && !byPeriod.has(keyOf(r.prevMonthSamePeriod))) {
      add({...r.prevMonthSamePeriod,status:'provisional'});
    }
  }
  const item = trade?.items?.find(x => x.hs === HS);
  const lastArchive = TOTAL_RELEASES.at(-1).m;
  item?.months?.forEach((month,i) => {
    if (!/^20\d{2}(0[1-9]|1[0-2])$/.test(month) || !valid(item.exp?.[i])) return;
    const m = dot(month);
    if (m < lastArchive || (trade.latest_month && month>trade.latest_month)) return;
    if (item.exp[i]===0 && !(item.exp_wgt?.[i]>0)) return; // 빈 월간 응답을 실적 0으로 승격하지 않는다.
    const old = byPeriod.get(m+'/full');
    if (old?.status === 'final' && Math.round(old.total*1e6) === item.exp[i] && old.kg === item.exp_wgt?.[i]) return;
    add({m,period:'full',status:'final',total:item.exp[i]/1e6,
      kg:valid(item.exp_wgt?.[i]) ? item.exp_wgt[i] : null, source:'관세청 수출입무역통계'},3);
  });
  // 금액·중량은 승인된 회원의 TradePrelim 메모리에서만 읽는다. HS 190230 묶음이나 수입은 사용하지 않는다.
  const values = store?.codes?.[HS]?.exp ?? {};
  for (const [month, spans] of Object.entries(values)) {
    if (!/^20\d{2}(0[1-9]|1[0-2])$/.test(month) || dot(month) < archive[0].m) continue;
    for (const [code,period] of Object.entries(PERIODS)) {
      const cell = spans?.[code];
      if (!Array.isArray(cell) || !valid(cell[0])) continue;
      const [usd, kg, source] = cell;
      add({m:dot(month),period,status:'provisional',total:usd/1e6,kg:valid(kg)?kg:null,
        source:source?.member ? 'TRASS' : source?.label || '공개 통계',rounded:!!source?.rounded},source?.member?4:1);
    }
  }
  // These rows are returned by the scanner's authenticated, member-only release store.
  for (const r of memberRows) add(r,6);
  const latestByMonth = new Map();
  const periods = [...byPeriod.values()].sort((a,b)=>a.m.localeCompare(b.m) || rank(a)-rank(b))
    .map(r => comparisons(r,byPeriod,['total']));
  for (const row of periods) latestByMonth.set(row.m,row);
  const monthly = [...latestByMonth.values()];
  const latest = monthly.at(-1), current = periods.filter(r=>r.m===latest.m);
  // 한 달 누계끼리 더하지 않는다. 직전 구간이 누락되면 차감 금액도 비운다.
  const releases = current.map(r => {
    const last = current.find(x=>periodRank[x.period] === periodRank[r.period]-1);
    const delta = last && r.total >= last.total ? r.total-last.total : null;
    return {...r,delta,approxDelta:!!(r.rounded || last?.rounded)};
  });
  return {monthly,latest,releases};
}

const quarterKey = m => m.slice(0,4)+' Q'+Math.ceil(Number(m.slice(5))/3);
function quarterly(rows) {
  const groups = new Map(), current = quarterKey(rows.at(-1).m);
  for (const r of rows) {
    const key = quarterKey(r.m);
    if (!groups.has(key)) groups.set(key,[]);
    groups.get(key).push(r);
  }
  const result = [], index = new Map();
  for (const [label, list] of groups) {
    const year=Number(label.slice(0,4)), q=Number(label.at(-1));
    const estimate = list.length !== 3 || list.some(partial);
    // 누락된 월을 실적에 넣지 않는다. 진행 중인 마지막 달만 달력일로 환산한다.
    if (estimate && (label !== current || list.slice(0,-1).some(partial) ||
        list.some((r,i) => Number(r.m.slice(5)) !== (q-1)*3+i+1))) continue;
    const proxies = list.map(r => {
      const factor = days(r.m)/elapsed(r);
      return {total:r.total*factor, kg:valid(r.kg) ? r.kg*factor : null};
    });
    const total=sum(proxies,'total')*3/list.length, kg=sum(proxies,'kg');
    const prior=index.get(q===1 ? (year-1)+' Q4' : year+' Q'+(q-1));
    const basis=list.map(r => Number(r.m.slice(5))+'월 '+periodText(r)+(partial(r)?' ÷ '+elapsed(r)+'일 × '+days(r.m)+'일':'')).join(' + ');
    const row={label,year,estimate,total,kg:kg===null ? null : kg*3/list.length,
      status:list.some(r=>r.status==='provisional')?'provisional':'final',
      observedTotal:sum(list,'total'),observedKg:sum(list,'kg'),end:list.at(-1),
      basis:list.length===3 ? basis : list.length===2 ? '('+basis+') ÷ 2 × 3' : basis+' × 3',
      yoy:growth(total,index.get((year-1)+' Q'+q)?.total),qoq:growth(total,prior?.total)};
    result.push(row);
    index.set(label,row);
  }
  return result;
}

// 2025·2026년 2분기 국가 비교는 세계 합계와 무관하게 해당 원표의 총액만 분모로 사용한다.
function compareCountries(rows) {
  const quarter = y => {
    const subset=rows.filter(r=>quarterKey(r.m)===y+' Q2' && !partial(r));
    return Object.fromEntries(['total', ...FIELDS].map(f=>[f,sum(subset,f)]));
  };
  const a=quarter(2025), b=quarter(2026);
  return FIELDS.map(field => {
    const prev=a[field],now=b[field],sharePrev=100*prev/a.total,shareNow=100*now/b.total;
    return {field,prev,now,sharePrev,shareNow,delta:shareNow-sharePrev,yoy:growth(now,prev)};
  });
}

export function buildRamen(trade, store, {verified=WORLD_RELEASES,memberRows=[]}={}) {
  const country = countries();
  const {monthly,latest,releases}=world(trade,store,country,verified,memberRows);
  const quarters=quarterly(monthly);
  const year=Number(latest.m.slice(0,4));
  const ytd=monthly.filter(r=>Number(r.m.slice(0,4))===year);
  const annual = y => {
    const fixed=YEARLY.find(r=>r.y===y);
    if (fixed) return fixed.total;
    const full=monthly.filter(r=>Number(r.m.slice(0,4))===y && !partial(r));
    return full.length === 12 ? sum(full,'total') : null;
  };
  return {monthly,latest,releases,quarters,country,compare:compareCountries(country),
    confirmed:monthly.filter(r=>r.status==='final' && !partial(r)).at(-1),
    year,ytd:sum(ytd,'total'),ytdFull:ytd.filter(r=>!partial(r)).length,
    ytdComplete:ytd.length===Number(latest.m.slice(5)) && !ytd.slice(0,-1).some(partial),
    priorAnnual:annual(year-1),annualGrowth:growth(annual(year-1),annual(year-2))};
}
