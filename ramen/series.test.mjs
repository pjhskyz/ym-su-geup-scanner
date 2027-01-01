import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {HS,buildRamen as currentModel,elapsed,price,days} from './series.mjs';
import {WORLD_RELEASES} from './world-releases.mjs';
import {mountRamen} from './dashboard.mjs';
import P from '../trade_prelim_logic.js';

const near = (a,b) => assert.ok(Math.abs(a-b)<1e-7, a+' vs '+b);
// Fixed legacy scenario for exercising early-month and closing transitions independently of later releases.
const buildRamen=(trade,store)=>currentModel(trade,store,{verified:[]});
const now = Date.UTC(2027,0,10);
const select = (exp,other={}) => ({codes:{[HS]:{exp,...other}}});
const final = (month,usd,kg) => ({items:[{hs:HS,months:[month],exp:[usd],exp_wgt:[kg]}]});
const fixture = select({'202612':{d10:[40e6,8e6], d20:[100e6,20e6,{label:'TRASS',member:true}]}});
const base = buildRamen();

test('스캐너 이관: 12월 월 잠정·Q4 합계·원화·공표일이 운영 피드와 함께 유지된다',()=>{
  const verified=WORLD_RELEASES.filter(r=>r.m<='2026.12'&&(!r.releaseDate||r.releaseDate<='2027-01-01'));
  const dec=verified.find(r=>r.m==='2026.12'&&r.status==='provisional');
  assert.ok(dec);
  const current=currentModel(final('202611',166415268,39491186),select({'202612':{m:[162184746,null]}}),{verified});
  assert.equal(current.latest.asOf,'2026-12-31');
  assert.equal(current.latest.releaseDate,'2027-01-01');
  assert.equal(current.latest.krw,216016160089);
  assert.equal(current.latest.kg,37369510.02);
  near(current.latest.total,162.184746);
  near(current.confirmed.kg,39491185.90);
  near(current.quarters.at(-1).total,501.533);
  assert.equal(current.quarters.at(-1).status,'provisional');
  assert.equal(current.quarters.at(-1).estimate,false);
  assert.deepEqual(current.country,base.country);
  assert.deepEqual(current.compare,base.compare);
  const closed=currentModel(null,null,{verified,memberRows:[{...dec,status:'final',releaseDate:'2027-01-15',total:162}]});
  assert.equal(closed.latest.total,162);
  assert.equal(closed.quarters.at(-1).status,'final');
});

test('원본의 월별·분기별 실적과 수출국 원표의 기준일을 유지한다',()=>{
  assert.equal(base.monthly[0].m,'2022.01');
  assert.equal(base.monthly.length,59);
  assert.equal(base.quarters.length,20);
  assert.equal(base.confirmed.m,'2026.11');
  near(base.latest.total,166.415268);
  near(base.quarters.at(-1).total,509.028171);
  assert.equal(base.country.at(-1).asOf,'2026-11-20');
  assert.equal(base.country.at(-1).total,115.213833);
  near(base.compare.reduce((a,x)=>a+x.sharePrev,0),100);
  near(base.compare.reduce((a,x)=>a+x.shareNow,0),100);
});
test('누계는 한 번만 포함하고 달력일수로 진행 중인 분기만 추정한다',()=>{
  const model=buildRamen(null,fixture);
  assert.equal(model.monthly.length,60);
  assert.equal(model.latest.total,100);
  assert.equal(price(model.latest),5);
  near(model.ytd,base.ytd+100);
  near(model.releases.at(-1).delta,60);
  near(model.latest.mom,(100/115.213833-1)*100);
  assert.equal(model.latest.yoy,null);
  assert.equal(model.quarters.at(-1).estimate,true);
  near(model.quarters.at(-1).observedTotal,339.352114+100);
  near(model.quarters.at(-1).total,339.352114+100*31/20);
  assert.deepEqual(model.country,base.country);
  assert.deepEqual(model.compare,base.compare);
});
test('상위 파스타 코드와 라면 수입은 세계 수출 집계에서 제외한다',()=>{
  const other=select({}, {imp:{'202612':{d20:[1,2]}}});
  other.codes['190230']={exp:{'202612':{d20:[3,4]}}};
  assert.deepEqual(buildRamen({items:[{hs:'190230',months:['202612'],exp:[5]}]},other),base);
});
test('월 잠정과 확정, 동일 기간 우선순위와 월말 전환',()=>{
  const store=select({'202612':{...fixture.codes[HS].exp['202612'],m:[154e6,24e6]}});
  const pending=buildRamen(null,store);
  assert.equal(pending.quarters.at(-1).estimate,false);
  assert.equal(pending.quarters.at(-1).status,'provisional');
  const closed=buildRamen(final('202612',150e6,25e6),store);
  assert.equal(closed.latest.status,'final');
  assert.equal(closed.latest.total,150);
  assert.equal(closed.quarters.at(-1).status,'final');
  assert.equal(closed.releases.length,3);
  near(closed.quarters.at(-1).total,489.352114);
  assert.equal(closed.confirmed.m,'2026.12');
  assert.deepEqual(closed.country,base.country);
});
test('공개 반올림 자료와 중량 결측을 구분하며 회원 자료를 우선한다',()=>{
  const pub={sources:{a:{label:'공개',url:'https://example.org/info'}},
    entries:[{source:'a',flow:'exp',hs:HS,span:'d20',month:'202612',amount:99e6,rounded:true}]};
  const open=buildRamen(null,P.combined(pub,null,now));
  assert.equal(open.latest.rounded,true);
  assert.equal(price(open.latest),null);
  assert.equal(open.quarters.at(-1).kg,null);
  const merged=buildRamen(null,P.combined(pub,fixture,now));
  assert.equal(merged.latest.total,100);
  assert.equal(merged.latest.source,'TRASS');
  assert.equal(merged.latest.rounded,false);
});
test('연도 변경, 동일 마감 비교, 윤년과 누락된 달',()=>{
  const year=buildRamen(final('202612',155e6,25e6),select({'202612':{d10:[10e6]},'202701':{d10:[11e6,2e6]}}));
  assert.equal(year.year,2027);
  near(year.priorAnnual,base.ytd+155);
  near(year.latest.mom,10);
  assert.equal(year.latest.yoy,null);
  near(year.quarters.at(-1).total,11*31/10*3);
  assert.equal(days('2028.02'),29);
  assert.equal(elapsed(year.latest),10);
  const missing=buildRamen(null,select({'202702':{d10:[1e6]}}));
  assert.equal(missing.ytdComplete,false);
  assert.ok(!missing.quarters.some(r=>r.label==='2027 Q1'));
});
test('원본의 열 개 차트와 세 개 표가 같은 모듈에서 렌더링되고 탭 변경 시 해제된다',()=>{
  let started=0, stopped=0;
  const prev=globalThis.window;
  globalThis.window={Chart:class { constructor(el,options){assert.ok(el);assert.ok(options.data.labels.length);started++;}destroy(){stopped++;} }};
  const host={innerHTML:'',querySelector(id){return this.innerHTML.includes('id="'+id.slice(1)+'"')?{}:null;},
    addEventListener(){},removeEventListener(){},replaceChildren(){this.innerHTML='';}};
  try{
    const drop=mountRamen(host,null,fixture);
    assert.equal(started,10);
    assert.equal((host.innerHTML.match(/<table /g)||[]).length,3);
    assert.match(host.innerHTML,/2026.12/);
    assert.match(host.innerHTML,/2026.11 1~20일 잠정치/);
    assert.doesNotMatch(host.innerHTML,/Infinity|NaN|undefined/);
    drop();
    assert.equal(stopped,10);
    assert.equal(host.innerHTML,'');
  }finally{globalThis.window=prev;}
});
test('수출입 분석 바로 아래의 메뉴와 독립 경로가 모두 유지된다',()=>{
  const html=readFileSync(new URL('../index.html',import.meta.url),'utf8');
  assert.match(html,/data-tab="r-trade"[^>]*>수출입 분석<\/button>\s*<button data-tab="r-ramen"/);
  assert.match(html,/"r-trade":"#trade","r-ramen":"#ramen"/);
});
