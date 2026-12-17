const test = require('node:test');
const assert = require('node:assert');
const L = require('./alert_logic.js');

test('month weeks are Mon-Fri rows covering the month', () => {
  const w = L.monthWeeks('2026-12');
  assert.strictEqual(w[0][0].d, '2026-11-30');
  assert.strictEqual(w[0][1].d, '2026-12-01');
  assert.strictEqual(w[w.length - 1][3].d, '2026-12-31');
  assert.ok(w.every(r => r.length === 5));
  // 2027-05: 1일이 토요일 → 첫 줄은 5/3 월요일 주
  assert.strictEqual(L.monthWeeks('2027-05')[0][0].d, '2027-05-03');
});

test('shiftMonth crosses years', () => {
  assert.strictEqual(L.shiftMonth('2026-12', 1), '2027-01');
  assert.strictEqual(L.shiftMonth('2026-01', -1), '2025-12');
});

const data = {
  rule: {up5: 1.6, up15: 2},
  alerts: [
    {lv: '경고', n: '안랩', c: '053800', m: 'KOSDAQ', d: '2026-12-02', rel: '2026-12-17', judged: '2026-12-16'},
    {lv: '경고', n: '가', c: '1', m: 'KOSDAQ', d: '2026-12-04', rel: null, judge: '2026-12-17', exp_rel: '2026-12-18', calc: {status: 'ok', last: 100, allowed: 110, margin: 10, binding: 'high', high: {c: 111, d: '2026-12-10'}}},
    {lv: '경고', n: '나', c: '2', m: 'KOSPI', d: '2026-12-04', rel: null, judge: '2026-12-17', exp_rel: '2026-12-18', calc: {status: 'drop', last: 28900, allowed: 28500, margin: -1.38, binding: 't15', t15: {c: 14270, d: '2026-11-27'}}},
    {lv: '위험', n: '다', c: '3', m: 'KOSDAQ', d: '2026-12-03', rel: null, judge: '2026-12-17'},
  ],
  attention: [
    {d: '2026-12-17', n: '버넥트', m: 'KOSDAQ', t: ['투자경고 지정예고']},
    {d: '2026-12-17', n: 'NEW', m: 'KOSPI', t: ['소수지점/계좌', '매매관여과다종목']},
  ],
};

test('bucket groups events by date and sorts drop first', () => {
  const B = L.bucket(data, 'all');
  assert.deepStrictEqual(B['2026-12-17'].judge.map(a => a.n), ['나', '가', '다']);
  assert.deepStrictEqual(B['2026-12-17'].release.map(a => a.n), ['안랩']);
  assert.deepStrictEqual(B['2026-12-16'].judged.map(a => a.n), ['안랩']);
  assert.strictEqual(B['2026-12-17'].notice.length, 1);
  assert.strictEqual(B['2026-12-17'].attention.length, 2);
  const K = L.bucket(data, 'KOSPI');
  assert.deepStrictEqual(K['2026-12-17'].judge.map(a => a.n), ['나']);
});

test('basis and verdict text', () => {
  assert.strictEqual(L.basis(data.alerts[2].calc, data.rule), '11/27 종가 14,270 × 2');
  assert.strictEqual(L.basis(data.alerts[1].calc, data.rule), '15일 최고가 111(12/10)');
  assert.strictEqual(L.verdict(data.alerts[1]), '현 수준 그대로 해제 가능 · 10.0% 여유');
  assert.strictEqual(L.verdict(data.alerts[2]), '1.4% 이상 하락 필요 (28,500 이하)');
  assert.strictEqual(L.verdict({lv: '경고', calc: {status: 'tie', last: 215000, allowed: 214500}}), '1호가(0.2%) 하락하면 확실 · 보합은 해석 갈림');
});

test('counts active alerts', () => {
  assert.deepStrictEqual(L.counts(data, 'all'), {active: 3, warn: 2, risk: 1, ok: 1, tie: 0, drop: 1});
});

test('home summary picks nearest judgment day and latest event day', () => {
  const d = JSON.parse(JSON.stringify(data));
  d.alerts.push({lv: '경고', n: '라', c: '4', m: 'KOSDAQ', d: '2026-12-17', rel: null, judge: '2026-12-30', exp_rel: '2027-01-04'});
  const h = L.homeSummary(d, '2026-12-17');
  assert.strictEqual(h.next, '2026-12-17');
  assert.deepStrictEqual(h.list.map(a => a.n), ['나', '가', '다']);
  assert.strictEqual(h.exp_rel, '2026-12-18');
  assert.strictEqual(h.after, '2026-12-30');
  assert.strictEqual(h.afterCount, 1);
  assert.strictEqual(h.evDay, '2026-12-17');
  assert.deepStrictEqual(h.events.warn.map(a => a.n), ['라']);
  assert.deepStrictEqual(h.events.rel.map(a => a.n), ['안랩']);
  assert.strictEqual(h.events.notice.length, 1);
  assert.ok(h.isToday);
});
