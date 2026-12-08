const test = require('node:test');
const assert = require('node:assert');
const L = require('./reports_logic.js');

const items = [
  {type: 'company', no: 1, name: '가나다', code: '000001', sector: 'IT', broker: '갑증권', title: '좋아진다', status: 'summarized'},
  {type: 'industry', no: 1, name: '전력', sector: '전력', broker: '을증권', title: '송전망이 모자라다', status: 'unread'},
  {type: 'industry', no: 2, name: '조선', sector: '조선', broker: '갑증권', title: 'LNG선', status: 'summarized'}];

test('filter by type and by search text', () => {
  assert.strictEqual(L.filter(items, {type: 'industry'}).length, 2);
  assert.deepStrictEqual(L.filter(items, {query: '갑증권'}).map(i => i.name), ['가나다', '조선']);
  assert.deepStrictEqual(L.filter(items, {type: 'industry', query: 'lng'}).map(i => i.name), ['조선']);
  assert.strictEqual(L.filter(items, {query: '000001'}).length, 1);
});

test('counts and labels', () => {
  assert.deepStrictEqual(L.counts(items), {all: 3, company: 1, industry: 2, detailed: 2, unread: 1});
  assert.strictEqual(L.label(items[2]), '산업 2번');
});

test('number formats', () => {
  assert.strictEqual(L.won(95000), '95,000원');
  assert.strictEqual(L.won(null), '—');
  assert.strictEqual(L.signed(53.7), '+53.7%');
  assert.strictEqual(L.direction(-1), 'down');
  assert.strictEqual(L.httpLink('javascript:alert(1)'), '');
});

test('index is newest first', () => {
  assert.deepStrictEqual(L.sortIndex([{date: '2026-12-07'}, {date: '2026-12-08'}]).map(i => i.date), ['2026-12-08', '2026-12-07']);
});
