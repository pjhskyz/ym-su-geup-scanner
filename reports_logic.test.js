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
  assert.deepStrictEqual(L.counts(items), {all: 3, company: 1, industry: 2, detailed: 2, unread: 1, up: 0, down: 0, keep: 0, new: 0});
  assert.strictEqual(L.label(items[2]), '산업 2번');
});

test('target price direction: filter, counts, label', () => {
  const list = [{type: 'company', name: '가', change: 'up', author: '홍길동'}, {type: 'company', name: '나', change: 'down'}, {type: 'company', name: '다', change: ''}, {type: 'industry', name: '라'}];
  assert.deepStrictEqual(L.filter(list, {change: 'up'}).map(i => i.name), ['가']);
  assert.deepStrictEqual(L.filter(list, {type: 'company', change: 'down'}).map(i => i.name), ['나']);
  assert.deepStrictEqual(L.filter(list, {query: '홍길동'}).map(i => i.name), ['가']);
  assert.strictEqual(L.counts(list).up + L.counts(list).down, 2);
  assert.deepStrictEqual([L.change(list[0]).mark, L.change(list[1]).text, L.change(list[2])], ['▲', '하향', null]);
});

test('later additions and link labels', () => {
  const brief = {editions: [{asof: '07:50'}, {asof: '18:10'}]};
  assert.strictEqual(L.addedLater({added: '18:10'}, brief), true);
  assert.strictEqual(L.addedLater({added: '07:50'}, brief), false);
  assert.strictEqual(L.addedLater({added: '07:50'}, {}), false);
  assert.strictEqual(L.linkLabel('https://www.fnguide.com/Research/PdfViewer?rptId=1'), 'FnGuide 원문(로그인 필요)');
  assert.strictEqual(L.linkLabel('https://m.stock.naver.com/research/company/1'), '네이버 증권에서 보기');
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
