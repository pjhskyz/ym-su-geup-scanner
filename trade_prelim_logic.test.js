'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const L = require('./trade_prelim_logic.js');

const NOW = Date.UTC(2026, 11, 26, 1, 0);   // 2026-12-26 10:00 KST
const CODES = ['190230', '3304', '854232'];
const opts = extra => ({month: '202612', span: 'd20', flow: 'exp', unit: 'auto', codes: CODES, now: NOW, ...extra});
const near = (a, b, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${a} ≠ ${b}`);

test('조업일수: 관세청·산업통상부 발표치와 같다(토요일 0.5일)', () => {
  const published = [['202612', 'd20', 15.5], ['202512', 'd20', 16.5], ['202610', 'd20', 13], ['202510', 'd20', 10.5], ['202609', 'd10', 8.5], ['202509', 'd10', 8.5], ['202606', 'd20', 15], ['202609', 'm', 21.5], ['202610', 'm', 22], ['202510', 'm', 20], ['202605', 'm', 20.5], ['202607', 'm', 24]];
  for (const [month, span, days] of published) assert.equal(L.workdays(month, span), days, month + span);
  assert.equal(L.workdays('203001', 'm'), null, '공휴일 표가 없는 해는 계산하지 않는다');
});

test('공표일: 11일·21일·다음 달 1일 기준(한국시간), 아직 안 나온 구간은 막는다', () => {
  const at = (m, d, h = 1) => Date.UTC(2026, m - 1, d, h);
  assert.deepEqual(L.latestDue(at(12, 26)), {month: '202612', span: 'd20'});
  assert.deepEqual(L.latestDue(at(12, 11)), {month: '202612', span: 'd10'});
  assert.deepEqual(L.latestDue(at(12, 10)), {month: '202611', span: 'm'});
  assert.deepEqual(L.latestDue(at(12, 10, 15)), {month: '202612', span: 'd10'}, 'UTC 15시는 한국 다음 날');
  assert.deepEqual(L.latestDue(Date.UTC(2027, 0, 1, 1)), {month: '202612', span: 'm'});
  assert.equal(L.isPublished('202612', 'm', NOW), false);
  assert.equal(L.isPublished('202612', 'd20', NOW), true);
  assert.equal(L.isPublished('202511', 'm', NOW), true);
});

test('칸 해석: 품목코드·기간·구간', () => {
  assert.equal(L.toHs('1902.30-1010'), '1902301010');
  assert.equal(L.toHs(190230), '190230');
  assert.equal(L.toHs('303540000'), '0303540000', '엑셀이 지운 앞자리 0');
  assert.equal(L.toHs('라면'), null);
  for (const v of ['2026.12', '2026-12', '2026년 12월', '202612', 202612, '2026/12']) assert.equal(L.toMonth(v), '202612', String(v));
  assert.equal(L.toMonth('2026년'), null);
  assert.equal(L.toMonth('9월', 2026), '202609');
  for (const v of ['1일~20일', '2026년 12월 1~20일', '1 ~ 20', '2026.12.01~2026.12.20', '12.1~12.20']) assert.equal(L.toSpan(v), 'd20', v);
  assert.equal(L.toSpan('1~10일'), 'd10');
  assert.equal(L.toSpan('1일~31일'), 'm');
  assert.equal(L.toSpan('2026.12'), null);
});

test('표 읽기: 품목코드 한 줄에 금액·중량, 총계 줄은 빼고 천 달러·톤을 환산한다', () => {
  const rows = [['수출입통계 잠정치조회'], ['(단위 : 천달러, 톤)'], ['품목코드', '품목명', '수출금액', '수출중량', '전년동기 증감률(%)'], ['총계', '', '900,000', '1', ''], ['190230', '라면', '115,213.8', '27,326.2', '4.7'], ['3304', '화장품', '600,000', '30,000', '1'], ['0901', '커피', '10', '1', '2']];
  const r = L.readTable(rows, opts());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.entries.map(e => [e.hs, e.name, e.flow, e.month, e.span]), [['190230', '라면', 'exp', '202612', 'd20'], ['3304', '화장품', 'exp', '202612', 'd20']]);
  near(r.entries[0].amount, 115213800); near(r.entries[0].weight, 27326200);
  assert.equal(r.dropped, 1);
});

test('표 읽기: 기간 열이 있으면 지난달까지는 월 전체, 기준월만 고른 구간으로 담는다', () => {
  const rows = [['품목코드', '품목명', '기간', '수출 금액($)', '수출 중량(kg)', '수입 금액($)', '수입 중량(kg)'],
    ['1902301010', '라면', '2026년', '999', '9', '9', '9'], ['', '', '2026.10', '172936846', '41274230.11', '100', '10'], ['', '', '2026.11', '166415268', '39491186', '200', '20'], ['', '', '2026.12', '118000000', '28000000', '300', '30']];
  const r = L.readTable(rows, opts());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.entries.filter(e => e.flow === 'exp').map(e => [e.month, e.span, e.amount]), [['202612', 'd20', 118000000], ['202611', 'm', 166415268], ['202610', 'm', 172936846]]);
  assert.deepEqual(r.entries.filter(e => e.flow === 'imp').map(e => [e.month, e.amount, e.weight]), [['202612', 300, 30], ['202611', 200, 20], ['202610', 100, 10]]);
});

test('표 읽기: 달이 열로 늘어선 두 줄 머리글(병합 칸은 왼쪽 글자를 이어 쓴다)', () => {
  const rows = [['품목코드', '품목명', '2026년 11월', '', '2026년 12월(1~20일)', ''], ['', '', '금액(천불)', '중량(톤)', '금액(천불)', '중량(톤)'], ['190230', '라면', '175,795', '41,000', '121,000', '29,000']];
  const r = L.readTable(rows, opts());
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.entries.map(e => [e.month, e.span, e.amount, e.weight]), [['202612', 'd20', 121000000, 29000000], ['202611', 'm', 175795000, 41000000]]);
  const single = L.readTable([['품목코드', '품목명', '2026.11', '2026.12'], ['190230', '라면', 175795219, 121000000]], opts({unit: 1}));
  assert.deepEqual(single.entries.map(e => [e.month, e.span, e.amount]), [['202612', 'd20', 121000000], ['202611', 'm', 175795219]]);
});

test('표 읽기: 품목 하나의 시계열은 제목이나 고른 품목에서 코드를 가져온다', () => {
  const body = [['기간', '금액(달러)', '중량(kg)'], ['2026.11', '166,415,268', '39,491,186'], ['2026.12', '118,000,000', '28,000,000']];
  assert.match(L.readTable(body, opts()).errors[0], /품목코드 열이 없습니다/);
  assert.deepEqual([...new Set(L.readTable(body, opts({hs: '190230'})).entries.map(e => e.hs))], ['190230']);
  assert.deepEqual([...new Set(L.readTable([['품목 : 1902301010 라면'], ...body], opts()).entries.map(e => e.hs))], ['1902301010']);
});

test('표 읽기: 국가 총계만 인정하고 일부 국가 합산이나 소계는 거부한다', () => {
  const head = ['품목코드', '국가', '금액(달러)', '중량(kg)'];
  const sum = L.readTable([head, ['190230', '중국', 70, 7], ['190230', '미국', 30, 3]], opts());
  assert.equal(sum.entries.length,0);
  assert.ok(sum.errors.length);
  assert.equal(L.readTable([head, ['190230','소계',10,1]],opts()).entries.length,0);
  const total = L.readTable([head, ['190230', '총계', 150, 15], ['190230', '중국', 70, 7], ['190230', '미국', 30, 3]], opts());
  assert.deepEqual(total.entries.map(e => [e.amount, e.weight]), [[150, 15]]);
});

test('표 읽기: 모르는 것은 추측하지 않고 이유를 돌려준다', () => {
  const head = ['품목코드', '품목명', '금액'], row = ['190230', '라면', 100];
  assert.match(L.readTable([head, row], opts()).errors[0], /금액 단위/);
  assert.equal(L.readTable([head, row], opts({unit: 1000})).entries[0].amount, 100000);
  assert.match(L.readTable([head, row, ['190230', '라면', 120]], opts({unit: 1})).errors[0], /여러 줄/);
  assert.match(L.readTable([['가', '나']], opts()).errors[0], /자료 줄을 찾지 못했습니다/);
  assert.match(L.readTable([head, ['0901', '커피', 5]], opts({unit: 1})).errors[0], /추적 품목/);
  const future = L.readTable([['품목코드', '기간', '금액(달러)'], ['190230', '2026.12', 5], ['190230', '2027.01', 7]], opts());
  assert.deepEqual(future.entries.map(e => e.month), ['202612']);
});

test('붙여넣기: 탭과 따옴표가 든 쉼표 구분', () => {
  assert.deepEqual(L.splitText('a\tb\r\n1,000\t2\n'), [['a', 'b'], ['1,000', '2']]);
  assert.deepEqual(L.splitText('\ufeffHS,금액\n190230,"1,234"'), [['HS', '금액'], ['190230', '1,234']]);
});

test('저장 검사와 합치기: 이상한 값은 거절하고, 원래 자료는 바꾸지 않는다', () => {
  const ok = {hs: '190230', name: '라면', flow: 'exp', month: '202612', span: 'd20', amount: 100, weight: 10};
  assert.equal(L.refuse([ok], NOW), null);
  assert.match(L.refuse([], NOW), /없습니다/);
  assert.match(L.refuse([{...ok, span: 'm'}], NOW), /공표되지 않은/);
  assert.match(L.refuse([{...ok, amount: -1}], NOW), /금액이 이상/);
  assert.match(L.refuse([{...ok, hs: '19x'}], NOW), /형식/);
  assert.match(L.refuse([{...ok, weight: 'x'}], NOW), /중량/);
  const a = L.merge(L.emptyStore(), [{...ok, span: 'd10', amount: 50}], 'T1'), b = L.merge(a, [ok], 'T2');
  assert.deepEqual(a.codes['190230'].exp['202612'], {d10: [50, 10]});
  assert.deepEqual(b.codes['190230'].exp['202612'], {d10: [50, 10], d20: [100, 10]});
  assert.equal(b.log.length, 2);
  assert.equal(b.log[0].latest, '2026년 12월 1~20일');
});

const months = Array.from({length: 14}, (_, i) => L.monthAdd('202510', i));   // 2025-10 ~ 2026-11
const item = {hs: '190230', months, exp: months.map((m, i) => 100e6 + i * 1e6), imp: months.map(() => null)};
const put = (...list) => L.merge(L.emptyStore(), list.map(([hs, month, span, amount, weight = null]) => ({hs, name: '', flow: 'exp', month, span, amount, weight})), 'T');

test('같은 HS와 같은 구간만 비교하며 전월 1~20일 누계를 월 전체와 비교하지 않는다', () => {
  const a = put(['190230', '202612', 'd10', 50e6], ['190230', '202612', 'd20', 93e6, 21e6], ['190230','202512','d20',66e6]);
  const p = L.timeline(item, a, 'exp');
  assert.equal(p.month + p.span, '202612d20');
  assert.equal(p.increment, 43e6);
  near(p.unit, 93/21);
  near(p.yoy, 93/66*100-100);
  assert.equal(p.mom, null);
  assert.equal(p.cards[0].yoy, null);
  assert.equal(p.cards[2].amount, null);
  assert.equal(L.timeline(item,a,'exp','d10').amount,50e6);
  assert.equal(L.timeline(item,a,'imp'),null);
  assert.equal(L.timeline(item,a,'exp','m'),null);
});

test('세부 코드나 다른 방향의 실적은 상위 품목 합계에 포함하지 않는다', () => {
  const a = put(['1902301010','202612','d20',1e8]);
  assert.equal(L.timeline(item,a,'exp'),null);
  assert.equal(L.timeline({hs:'1902301010'},a,'exp').amount,1e8);
  assert.equal(L.timeline({hs:'1902301010'},a,'imp'),null);
});

test('확정된 달은 잠정 이력으로 표시하고 자료가 낮아진 경우 음수 순증을 만들지 않는다', () => {
  const a = put(['190230','202611','d10',10],['190230','202611','d20',9],['190230','202611','m',110e6]);
  const p = L.timeline(item,a,'exp');
  assert.equal(p.confirmed,true);
  assert.equal(p.cards[1].increment,null);
  near(p.yoy,110/101*100-100);
});

test('공개 자료와 관리자가 올린 값의 우선순위, 출처, 미래 구간 및 중복 검사', () => {
  const row = {hs:'190230',flow:'exp',month:'202612',span:'d20',amount:100,source:'a'};
  const pub = {sources:{a:{label:'출처',url:'https://example.org/source'},b:{label:'잘못된 링크',url:'javascript:alert(1)'}},
    entries:[row,{...row,span:'d10',amount:30},{...row,span:'m'},{...row,flow:'imp',source:'b'}]};
  const a = L.combined(pub,put(['190230','202612','d20',95]),NOW);
  const p = L.timeline(item,a,'exp');
  assert.equal(p.amount,95);
  assert.equal(p.source.label,'TRASS');
  assert.equal(p.cards[0].source.label,'출처');
  assert.equal(p.cards[2].amount,null);
  assert.equal(L.timeline(item,a,'imp'),null);
  assert.equal(row.amount,100);
  assert.match(L.refuse([row,row],NOW),/중복/);
});

test('관세청 발표로 빈 합계만 채우고 API 수치와 빠진 달을 보전한다', () => {
  const totals = {codes:{TOTAL:{imp:{'202512':{d20:[50]},'202612':{d20:[150]}}}}};
  const base = {months:['202512'],item:[{name:'전체',d20:[55]},{name:'원유',d20:[30]}]};
  const p = L.withTotals(base,totals,'imp');
  assert.equal(p.months.length,13);
  assert.equal(p.item[0].d20[0],55);
  assert.equal(p.item[0].d20[11],null);
  assert.equal(p.item[0].d20[12],150);
  assert.equal(p.item[1].d20[12],null);
  assert.deepEqual(p.latest,{month:'202612',span:'d20'});
  assert.deepEqual(base.months,['202512']);
  assert.equal(L.withTotals(null,totals,'exp'),null);
});

test('국가 통계만 들어와도 새로운 구간을 놓치지 않는다', () => {
  const R = require('./research_logic.js');
  const data = {months:['202611','202612'], latest:{month:'202612',span:'d20'},item:[{d20:[120,null]}],country:[{d20:[120,100]}]};
  assert.equal(R.prelimPick(data,null).month,'202612');
  assert.equal(R.prelimPick(data,'d20').month,'202612');
});

test('올리기 전 대조: 월 전체 값만 확정치와 비교한다', () => {
  const rows = L.compare([{hs: '190230', flow: 'exp', month: '202611', span: 'm', amount: 113e6}, {hs: '190230', flow: 'exp', month: '202611', span: 'm', amount: 113e3}, {hs: '190230', flow: 'exp', month: '202612', span: 'd20', amount: 1}], [item]);
  assert.deepEqual(rows.map(r => r.ok), [true, false, null]);
});

test('추적 품목 목록과 함께 동작한다', () => {
  const data = JSON.parse(fs.readFileSync(__dirname + '/trade_data.json', 'utf8'));
  assert.ok(data.items.length > 0);
  for (const i of data.items) assert.equal(L.toHs(i.hs), i.hs, i.label);
});
