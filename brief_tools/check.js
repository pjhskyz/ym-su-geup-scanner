#!/usr/bin/env node
/* 브리핑 한 건을 올리기 전에 검사한다: 작성 규칙(brief_logic의 validate·validateNoon) + 숫자가 서로 맞는지.
   모닝 브리핑과 한국장 브리핑(오전장 kr-noon · 마감 kr-close)을 자료의 kind 로 구분한다.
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

// 한국장 브리핑(오전장·마감): 숫자가 서로 맞는지
function noonNumbers(brief, themes) {
  const problems = [], add = text => problems.push(text);
  const near = (a, b, tolerance) => Math.abs(a - b) <= tolerance;
  const ordered = (values, direction) => values.every((v, i) => i === 0 || (direction > 0 ? values[i - 1] >= v : values[i - 1] <= v));
  (brief.figures || []).forEach(f => {
    if (!L.isNumber(f.value) || !L.isNumber(f.change) || !L.isNumber(f.pct)) return;
    const previous = f.value - f.change;
    if (previous <= 0 || !near(f.change / previous * 100, f.pct, 0.03)) add(`핵심 수치 ${f.name}: 값·전일 대비·등락률이 서로 맞지 않습니다.`);
  });
  ((brief.market || {}).rows || []).forEach(m => {
    if ([m.open, m.high, m.low].every(L.isNumber) && !(m.low <= m.value + 0.005 && m.value <= m.high + 0.005 && m.low <= m.open && m.open <= m.high)) add(`시장 내부 ${m.name}: 시가·고가·저가·현재 값의 크기가 맞지 않습니다.`);
    if (L.isNumber(m.prev) && !near((m.value / m.prev - 1) * 100, m.pct, 0.03)) add(`시장 내부 ${m.name}: 전일 종가와 등락률이 맞지 않습니다.`);
  });
  if (!ordered(((brief.sectors || {}).rows || []).map(r => r.d1), 1)) add('업종이 등락률 순서가 아닙니다.');
  if (!ordered(((brief.movers || {}).up || []).map(m => m.pct), 1)) add('특징주(상승)가 등락률 순서가 아닙니다.');
  if (!ordered(((brief.movers || {}).down || []).map(m => m.pct), -1)) add('특징주(하락)가 등락률 순서가 아닙니다.');
  if (!ordered(((brief.flow || {}).rows || []).map(r => r.value), 1)) add('거래대금 상위가 거래대금 순서가 아닙니다.');
  ['industry', 'theme'].forEach(kind => {
    const g = (brief.groups || {})[kind] || {};
    if ((g.up || []).some(r => !(r.d1 > 0)) || (g.down || []).some(r => !(r.d1 < 0))) add('업종·테마 상하위: 상승·하락 구분과 등락률 부호가 다릅니다.');
    if (!ordered((g.up || []).map(r => r.d1), 1) || !ordered((g.down || []).map(r => r.d1), -1)) add(`${kind === 'industry' ? '세부 업종' : '테마'} 상하위가 등락률 순서가 아닙니다.`);
    if (g.all) {
      const names = new Set(g.all.map(r => r.name));
      if (!ordered(g.all.map(r => r.d1), 1)) add('세부 업종 전체 목록이 등락률 순서가 아닙니다.');
      if ([...(g.up || []), ...(g.down || [])].some(r => !names.has(r.name))) add('세부 업종 상하위에 전체 목록에 없는 업종이 있습니다.');
      const top = g.all.filter(r => r.d1 > 0).slice(0, (g.up || []).length).map(r => r.name).join('|');
      if (top !== (g.up || []).map(r => r.name).join('|')) add('세부 업종 상위가 전체 목록의 앞쪽과 다릅니다.');
    }
  });
  // 장중 흐름 그래프: 괄호에 적는 등락률이 전일 종가로 계산한 값과 맞아야 한다.
  ((brief.intraday || {}).rows || []).forEach(r => {
    const pct = value => (value / r.prev - 1) * 100;
    if (!(r.prev > 0)) return;
    if (!near(r.pct, pct(r.value), 0.011) || !near(r.change, r.value - r.prev, 0.006)) add(`장중 흐름 ${r.name}: 등락이 전일 종가와 맞지 않습니다.`);
    if (!near(r.open_pct, pct(r.open), 0.006)) add(`장중 흐름 ${r.name}: 시가 등락률이 맞지 않습니다.`);
    [['high', '고가'], ['low', '저가']].forEach(([key, label]) => { if (r[key] && !near(r[key].pct, pct(r[key].value), 0.006)) add(`장중 흐름 ${r.name}: ${label} 등락률이 맞지 않습니다.`); });
  });
  const known = Object.fromEntries((themes.themes || []).map(t => [t.id, new Set(t.stocks.map(s => s.code))]));
  ((brief.themes || {}).rows || []).forEach(t => {
    const stocks = t.stocks || [];
    if (!known[t.id]) return add(`관심 테마 ${t.name}: 테마 목록 파일에 없는 테마입니다.`);
    stocks.forEach(s => { if (!known[t.id].has(s.code)) add(`관심 테마 ${t.name}: 테마 목록 파일에 없는 종목입니다(${s.name}).`); });
    if (stocks.length && !near(stocks.reduce((sum, s) => sum + s.pct, 0) / stocks.length, t.d1, 0.006)) add(`관심 테마 ${t.name}: 등락률이 종목 평균과 다릅니다.`);
  });
  if (L.isDate(brief.report_date)) {
    const weekday = new Date(brief.report_date + 'T00:00:00Z').getUTCDay();
    if (weekday === 0 || weekday === 6) add('보고서 날짜가 주말입니다.');
  }
  if (brief.id !== brief.report_date) add('id와 보고서 날짜가 다릅니다.');

  // 마감에만 있는 자료
  const days = brief.days;
  if (days) {
    if (days.length < 2 || days[days.length - 1] !== brief.report_date || !ordered(days.map(d => -Date.parse(d)), 1)) add('최근 거래일 목록이 날짜 순서가 아니거나 오늘로 끝나지 않습니다.');
    ((brief.market || {}).rows || []).forEach(m => {
      if (!m.days) return;
      if (m.days.length !== days.length || !near(m.days[m.days.length - 1], m.pct, 0.011)) add(`시장 내부 ${m.name}: 최근 거래일 등락의 마지막 값이 오늘 등락률과 다릅니다.`);
      if (L.isNumber(m.streak) && m.streak * m.pct < 0) add(`시장 내부 ${m.name}: 연속 상승·하락 일수의 부호가 오늘 등락과 다릅니다.`);
    });
    ((brief.themes || {}).rows || []).forEach(t => {
      if (t.days && (t.days.length !== days.length || !near(t.days[t.days.length - 1], t.d1, 0.02))) add(`관심 테마 ${t.name}: 최근 거래일 등락의 마지막 값이 오늘 등락률과 다릅니다.`);
    });
  }
  // 종목별 수급: 순위는 시가총액 대비 순매수 비율(금액 ÷ 시가총액) 순이다. 금액과 시가총액으로 다시 계산해 순서와 적힌 비율을 본다.
  const flows = brief.flows || {};
  const FLOW_MIN_WON = 1e8;      // 이보다 작은 금액은 순위에 넣지 않는다(화면 단위가 억 원)
  [['frgn', ['frgn'], '외국인'], ['inst', ['inst'], '기관'], ['both', ['frgn', 'inst'], '동반']].forEach(([key, cols, label]) => {
    const rows = side => (flows[key] || {})[side] || [];
    const all = [...rows('buy'), ...rows('sell')];
    if (all.some(r => !(r.cap > 0) || !L.isNumber(r.frgn_ratio) || !L.isNumber(r.inst_ratio))) return add(`종목별 수급(${label}): 시가총액이나 시가총액 대비 비율이 없습니다.`);
    const share = r => cols.reduce((sum, k) => sum + r[k], 0) / r.cap * 100;
    const buy = rows('buy').map(share), sell = rows('sell').map(share);
    if (buy.some(v => !(v > 0)) || sell.some(v => !(v < 0))) add(`종목별 수급(${label}): 순매수·순매도 구분과 금액 부호가 다릅니다.`);
    if (!ordered(buy, 1) || !ordered(sell, -1)) add(`종목별 수급(${label}): 시가총액 대비 비율 순서가 아닙니다.`);
    all.forEach(r => {
      if (cols.some(k => Math.abs(r[k]) < FLOW_MIN_WON)) add(`종목별 수급(${label}) ${r.name}: 금액이 1억 원 미만입니다.`);
      if (!near(r.frgn_ratio, r.frgn / r.cap * 100, 0.0051) || !near(r.inst_ratio, r.inst / r.cap * 100, 0.0051)) add(`종목별 수급(${label}) ${r.name}: 시가총액 대비 비율이 금액과 맞지 않습니다.`);
    });
  });
  ['buy', 'sell'].forEach(side => ((flows.both || {})[side] || []).forEach(r => { if (r.frgn * r.inst <= 0) add(`종목별 수급(동반) ${r.name}: 외국인과 기관의 방향이 다릅니다.`); }));
  const marketById = Object.fromEntries(((brief.market || {}).rows || []).map(m => [m.name, m]));
  ((brief.versus || {}).index || []).forEach(r => {
    const m = marketById[r.name];
    if (!m || !near(m.value, r.close, 0.005) || !near(m.pct, r.close_pct, 0.005)) add(`오전장 대비 ${r.name}: 마감 값이 시장 내부의 값과 다릅니다.`);
  });
  return [...problems, ...leftovers(brief)];
}

function leftovers(brief) {
  const hidden = [];
  (function walk(value, where) {
    if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${where}[${i}]`));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => { if (k.startsWith('_')) hidden.push(`${where}.${k}`); else walk(v, `${where}.${k}`); });
  })(brief, 'brief');
  return hidden.length ? [`초안용 칸이 남아 있습니다: ${hidden.slice(0, 3).join(', ')}`] : [];
}

// 미국 증시 맵: 자료에 적힌 그림 파일이 실제로 있고 WebP 그림인지 본다.
function mapFile(brief, root = path.join(__dirname, '..')) {
  const image = brief && brief.map && brief.map.image;
  if (!image) return [];
  if (!/^briefs\/maps\/[\w-]+\.webp$/.test(image)) return [];   // 경로 형식은 작성 규칙 검사가 잡는다
  const file = path.join(root, image);
  if (!fs.existsSync(file)) return ['미국 증시 맵: 그림 파일이 없습니다(' + image + ').'];
  const raw = fs.readFileSync(file);
  if (raw.length < 30000 || raw.length > 1500000) return ['미국 증시 맵: 그림 파일 크기가 맞지 않습니다.'];
  if (raw.subarray(0, 4).toString('latin1') !== 'RIFF' || raw.subarray(8, 12).toString('latin1') !== 'WEBP') return ['미국 증시 맵: WebP 그림이 아닙니다.'];
  return [];
}

function check(brief, themes) {
  if (brief && brief.kind === 'kr-noon') return [...L.validateNoon(brief), ...noonNumbers(brief, themes)];
  if (brief && brief.kind === 'kr-close') return [...L.validateClose(brief), ...noonNumbers(brief, themes)];
  return [...L.validate(brief), ...numbers(brief, themes), ...mapFile(brief)];
}

if (require.main === module) {
  const file = process.argv[2];
  if (!file) { console.error('사용: node brief_tools/check.js <브리핑 파일>'); process.exit(2); }
  const brief = JSON.parse(fs.readFileSync(file, 'utf8'));
  const themes = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'brief_themes.json'), 'utf8'));
  const problems = check(brief, themes);
  if (problems.length) { console.log(`문제 ${problems.length}건`); problems.forEach(p => console.log(' - ' + p)); process.exit(1); }
  console.log('검사 통과');
}
module.exports = {check, numbers, noonNumbers, mapFile};
