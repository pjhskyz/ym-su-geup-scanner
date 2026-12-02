#!/usr/bin/env node
/* 브리핑 한 건을 올리기 전에 검사한다: 작성 규칙(brief_logic.validate) + 숫자가 서로 맞는지.
   사용: node brief_tools/check.js briefs/2026-12-03.json   (문제가 있으면 목록을 찍고 1로 끝난다) */
const fs = require('node:fs');
const path = require('node:path');
const L = require('../brief_logic.js');

function numbers(brief, themes) {
  const problems = [], add = text => problems.push(text);
  const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
  (brief.figures || []).forEach(f => {
    if (!L.isNumber(f.value) || !L.isNumber(f.change) || !L.isNumber(f.pct)) return;
    const previous = f.value - f.change;
    if (previous <= 0 || !near(f.change / previous * 100, f.pct, 0.03)) add(`핵심 수치 ${f.name}: 값·전일 대비·등락률이 서로 맞지 않습니다.`);
  });
  ((brief.themes || {}).rows || []).forEach(r => {
    const members = r.members || [];
    if (!members.length || !near(members.reduce((sum, m) => sum + m[1], 0) / members.length, r.d1, 0.006)) add(`테마 묶음 ${r.name}: 등락률이 종목 평균과 다릅니다.`);
  });
  const ordered = (values, direction) => values.every((v, i) => i === 0 || (direction > 0 ? values[i - 1] >= v : values[i - 1] <= v));
  if (!ordered(((brief.sectors || {}).rows || []).map(r => r.d1), 1)) add('미국 업종이 등락률 순서가 아닙니다.');
  if (!ordered(((brief.movers || {}).up || []).map(m => m.pct), 1)) add('특징주(상승)가 등락률 순서가 아닙니다.');
  if (!ordered(((brief.movers || {}).down || []).map(m => m.pct), -1)) add('특징주(하락)가 등락률 순서가 아닙니다.');
  if (L.isDate(brief.us_trade_date)) {
    const weekday = new Date(brief.us_trade_date + 'T00:00:00Z').getUTCDay();
    if (weekday === 0 || weekday === 6) add('미국 거래일이 주말입니다.');
  }
  const known = Object.fromEntries((themes.themes || []).map(t => [t.id, new Set(t.stocks.map(s => s.code))]));
  ((brief.korea || {}).themes || []).forEach(t => {
    if (!known[t.id]) return add(`한국 연결 ${t.name}: 테마 목록 파일에 없는 테마입니다.`);
    (t.stocks || []).forEach(s => { if (!known[t.id].has(s.code)) add(`한국 연결 ${t.name}: 테마 목록 파일에 없는 종목입니다(${s.name}).`); });
  });
  const hidden = [];
  (function walk(value, where) {
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${where}[${i}]`));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => { if (k.startsWith('_')) hidden.push(`${where}.${k}`); else walk(v, `${where}.${k}`); });
  })(brief, 'brief');
  if (hidden.length) add(`초안용 칸이 남아 있습니다: ${hidden.slice(0, 3).join(', ')}`);
  return problems;
}

function check(brief, themes) { return [...L.validate(brief), ...numbers(brief, themes)]; }

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('사용: node brief_tools/check.js <브리핑 파일>'); process.exit(2); }
  const brief = JSON.parse(fs.readFileSync(file, 'utf8'));
  const themes = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'brief_themes.json'), 'utf8'));
  const problems = check(brief, themes);
  if (problems.length) { console.log(`문제 ${problems.length}건`); problems.forEach(p => console.log(' - ' + p)); process.exit(1); }
  console.log('검사 통과');
}
module.exports = {check, numbers};
