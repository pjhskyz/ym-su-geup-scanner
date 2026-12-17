const test = require('node:test');
const assert = require('node:assert');
const L = require('./charchat_logic.js');

function sample() {
  const daily = {};
  for (let i = 0; i < 14; i++) {
    const d = L.addDays('2026-12-03', i);
    daily[d] = {a: {sum: i < 7 ? 100 : 120, n: 100, nulls: 0, top: [{title: 't', delta: 9}]}};
  }
  delete daily['2026-12-05'].a; // 빠진 날
  return {platforms: [{id: 'a', name: '에이'}, {id: 'b', name: '비'}], daily, weekly: {'2026-12-07': {a: 1000}, '2026-12-14': {b: 5}}};
}

test('man formats 만 units', () => {
  assert.strictEqual(L.man(1858291), '185.8만');
  assert.strictEqual(L.man(7259), '7,259');
  assert.strictEqual(L.man(null), '—');
});

test('pct signs', () => {
  assert.strictEqual(L.pct(0.152), '+15.2%');
  assert.strictEqual(L.pct(-0.066), '−6.6%');
});

test('daily series fills gaps with null', () => {
  const s = L.dailySeries(sample());
  assert.strictEqual(s.dates.length, 14);
  assert.strictEqual(s.values.a[2], null);
  assert.ok(s.values.b.every(v => v === null));
});

test('summary computes 7-day change and coverage', () => {
  const [a, b] = L.summary(sample());
  assert.strictEqual(a.last, 120);
  assert.strictEqual(a.lastDate, '2026-12-16');
  assert.ok(Math.abs(a.chg7 - 0.2) < 1e-9);
  // 12/07~12/13 = 100,120×6? 12/07,08,09 = 100 (i=4..6), 12/10~13 = 120 → 300+480 = 780 / 1000
  assert.ok(Math.abs(a.coverage - 0.78) < 1e-9);
  assert.strictEqual(b.last, null);
  assert.strictEqual(b.weekGain, 5);
  assert.strictEqual(b.coverage, null);
});

test('coverage needs all seven days', () => {
  const d = sample();
  delete d.daily['2026-12-08'].a;
  assert.strictEqual(L.summary(d)[0].coverage, null);
});

test('manTick trims decimals', () => {
  assert.strictEqual(L.manTick(1000000), '100만');
  assert.strictEqual(L.manTick(25000), '2.5만');
  assert.strictEqual(L.manTick(5000), '5,000');
});
