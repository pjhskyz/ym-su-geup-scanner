/* 모닝 브리핑·오전장 브리핑: 화면과 자동 작성이 함께 쓰는 순수 함수.
   표시 형식, 목록 정렬, 그리고 "작성 규칙을 지켰는지" 검사(validate)를 담는다. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.BriefLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const isNumber = value => typeof value === 'number' && Number.isFinite(value);
  const isText = value => typeof value === 'string' && value.trim().length > 0;

  // 문장의 성격: 확인된 사실 / 언론·애널리스트 해석 / 작성자 추론
  const KINDS = {fact: '사실', press: '언론 해석', infer: '추론'};
  // 수치·뉴스의 확인 상태: 이번 작성에서 직접 확인 / 다른 자료를 옮겨 적음(재확인 대기)
  const STATUSES = {verified: '확인', quoted: '재확인 대기'};
  // 한국 종목을 테마에 넣은 근거
  const BASES = {direct: '직접 관계 확인', business: '사업 연관 기준'};
  const MAX_MOVERS = 8, SUMMARY_LINES = 3;
  const WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];
  const CODE = /^[0-9A-Z]{6}$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

  // ---- 표시 형식 ----
  function signed(value, digits = 2, suffix = '%') {
    if (!isNumber(value)) return '—';
    return (value > 0 ? '+' : '') + value.toFixed(digits) + suffix;
  }
  function direction(value) { return !isNumber(value) || value === 0 ? 'flat' : value > 0 ? 'up' : 'down'; }
  function number(value, digits = 2) {
    return isNumber(value) ? value.toLocaleString('ko-KR', {minimumFractionDigits: digits, maximumFractionDigits: digits}) : '—';
  }
  // 순매수 금액(원) → "+74억"처럼 억 원 단위. 1억 미만은 "+0.4억".
  function eok(won) {
    if (!isNumber(won)) return '—';
    const value = won / 1e8, abs = Math.abs(value);
    const text = abs >= 9.95 ? Math.round(abs).toLocaleString('ko-KR') : abs.toFixed(1);
    return (value > 0 ? '+' : value < 0 ? '-' : '') + text + '억';
  }
  // 거래대금(원) → "15.6조" · "3,731억" · "0.4억". 부호를 붙이지 않는다.
  function amount(won) {
    if (!isNumber(won)) return '—';
    const value = Math.abs(won) / 1e8;
    if (value >= 9999.5) return (value / 1e4).toFixed(1) + '조';
    return (value >= 9.95 ? Math.round(value).toLocaleString('ko-KR') : value.toFixed(1)) + '억';
  }
  function isDate(value) {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const d = new Date(value + 'T00:00:00Z');
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
  }
  function dateLabel(value) {
    if (!isDate(value)) return '—';
    return `${value} (${WEEKDAYS[new Date(value + 'T00:00:00Z').getUTCDay()]})`;
  }
  function shortDate(value) { return isDate(value) ? `${Number(value.slice(5, 7))}/${Number(value.slice(8, 10))}` : '—'; }
  const kindLabel = kind => KINDS[kind] || '';
  const statusLabel = status => STATUSES[status] || '';
  const basisLabel = basis => BASES[basis] || '';
  // 막대 길이(%): 가장 큰 절댓값을 100으로 본다.
  function barWidth(value, max) {
    if (!isNumber(value) || !isNumber(max) || max <= 0) return 0;
    return Math.max(0, Math.min(100, Math.abs(value) / max * 100));
  }
  function maxAbs(values) { return values.reduce((m, v) => isNumber(v) ? Math.max(m, Math.abs(v)) : m, 0); }

  // ---- 목록 ----
  function sortIndex(items) {
    return (Array.isArray(items) ? items : []).filter(item => item && isDate(item.date) && isText(item.id))
      .slice().sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : 0);
  }
  // 고른 날짜가 목록에 없으면 가장 최근 것을 연다.
  function pick(items, id) {
    const sorted = sortIndex(items);
    return sorted.find(item => item.id === id) || sorted[0] || null;
  }
  function httpLink(url) { return typeof url === 'string' && /^https:\/\/[^\s"'<>]+$/.test(url) ? url : ''; }

  // ---- 작성 규칙 검사 ----
  // 본문에 들어가면 안 되는 것: 매수·매도 의견, 작업 과정의 흔적(초 단위 시각, 프로그램·파일 이름, 버전 표기)
  const OPINION = /(매수|매도)\s*(추천|의견|권유|하세요|하십시오)|목표\s*주가|목표가|비중\s*(확대|축소)\s*(의견|권고|추천)|사야\s*(한다|합니다)|팔아야\s*(한다|합니다)/;
  const TRACE = /\b\d{1,2}:\d{2}:\d{2}\b|\.(py|mjs|js|zip|json)\b|libfile_|sha-?256|content_hash|\bv\d+(\.\d+)+\b|nodeRepl|stdin|workspace\//i;
  function texts(value, out = [], skip = new Set(['link', 'url', 'id', 'code', 'ticker'])) {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) value.forEach(v => texts(v, out, skip));
    else if (value && typeof value === 'object') Object.entries(value).forEach(([k, v]) => { if (!skip.has(k)) texts(v, out, skip); });
    return out;
  }
  // ---- 장중 흐름 그래프(한국장 브리핑): 자료 → 그릴 좌표. 가로·세로 모두 0~1000 이고 세로는 위가 0 이다. ----
  // 전일 종가를 넣으면 선이 그림 높이의 1/3 보다 납작해지는 날은 기준선(전일 종가)을 빼고 선만 그린다.
  // label·labelHeight: 기준선 이름표가 차지하는 자리(좁은 화면 기준으로 넉넉하게 잡은 값)
  const FLOW = {pad: 0.16, zoom: 3, tickMargin: 0.2, wide: 240, label: 360, labelHeight: 100};
  const minuteOf = clock => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  const clockOf = minutes => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
  const round1 = value => Math.round(value * 10) / 10;
  function flowChart(row) {
    const series = row && Array.isArray(row.values) ? row.values : [];
    if (series.length < 2 || !TIME.test(String(row.from || '')) || !isNumber(row.prev) || row.prev <= 0 || !isNumber(series[0]) || !isNumber(series[series.length - 1])) return null;
    // values[k] 는 from + k분의 값. 값이 없는 분(null)은 건너뛰고 앞뒤를 잇는다.
    const t0 = minuteOf(row.from), t1 = t0 + series.length - 1;
    const points = series.map((value, k) => [t0 + k, value]).filter(p => isNumber(p[1])), last = points[points.length - 1];
    const markValue = m => m && isNumber(m.value) ? [m.value] : [];
    const values = points.map(p => p[1]);
    const high = Math.max(...values, ...markValue(row.high)), low = Math.min(...values, ...markValue(row.low));
    const span = Math.max(high - low, high * 0.0005);
    const based = Math.max(high, row.prev) - Math.min(low, row.prev) <= span * FLOW.zoom;
    const top = based ? Math.max(high, row.prev) : high, range = Math.max(top - (based ? Math.min(low, row.prev) : low), span);
    const x = minutes => round1(Math.min(1, Math.max(0, (minutes - t0) / (t1 - t0))) * 1000);
    const y = value => round1((FLOW.pad + (1 - 2 * FLOW.pad) * (top - value) / range) * 1000);
    const xy = points.map(p => [x(p[0]), y(p[1])]);
    const line = xy.map((p, i) => `${i ? 'L' : 'M'}${p[0]} ${p[1]}`).join('');
    const baseY = based ? y(row.prev) : null;
    // 고가·저가 표시: 시각을 아는 것만. 그 1분의 가운데에 찍는다.
    const mark = m => m && isNumber(m.value) && TIME.test(String(m.time || '')) && minuteOf(m.time) >= t0 && minuteOf(m.time) <= t1
      ? (px => ({x: px, y: y(m.value), align: px < 130 ? 'left' : px > 870 ? 'right' : 'center'}))(x(minuteOf(m.time) + 0.5)) : null;
    // 시간 눈금: 정시마다 세로선. 글자는 양 끝 글자와 겹치지 않는 것만, 하루 전체처럼 길면 두 시간마다.
    const ticks = [];
    for (let t = Math.ceil((t0 + 1) / 60) * 60; t < t1; t += 60) {
      const at = (t - t0) / (t1 - t0);
      const sparse = t1 - t0 > FLOW.wide && (t - Math.ceil(t0 / 60) * 60) % 120 !== 0;
      ticks.push({x: x(t), label: clockOf(t), labeled: at >= FLOW.tickMargin && at <= 1 - FLOW.tickMargin && !sparse});
    }
    const marks = {high: mark(row.high), low: mark(row.low)};
    // 기준선 이름표("전일 종가 …"): 기준선 바로 위나 아래에서, 선과 고가·저가 글자를 가장 덜 가리는 자리에 둔다(비슷하면 양 끝이 먼저).
    let baseLabel = null;
    if (based) {
      const W = FLOW.label, H = FLOW.labelHeight, hit = (a, b) => a.x0 < b.x1 && b.x0 < a.x1 && a.y0 < b.y1 && b.y0 < a.y1;
      const tags = [[marks.high, -1], [marks.low, 1]].filter(([m]) => m).map(([m, side]) => {
        const x0 = m.align === 'left' ? m.x : m.align === 'right' ? m.x - W : m.x - W / 2;
        return {x0, x1: x0 + W, y0: side < 0 ? m.y - H - 60 : m.y + 40, y1: side < 0 ? m.y - 40 : m.y + H + 60};
      });
      const spots = [];
      for (let x0 = 0; x0 <= 1000 - W; x0 += 40) [true, false].forEach(below => {
        const box = {x0, x1: x0 + W, y0: below ? baseY : baseY - H, y1: below ? baseY + H : baseY};
        if (box.y0 < 0 || box.y1 > 1000) return;
        const covered = xy.filter(p => p[0] >= box.x0 && p[0] <= box.x1 && p[1] >= box.y0 - 15 && p[1] <= box.y1 + 15).length;
        spots.push({x: x0, below, cost: covered + (tags.some(tag => hit(tag, box)) ? 10000 : 0), edge: Math.min(x0, 1000 - W - x0)});
      });
      const best = spots.sort((a, b) => a.cost - b.cost || a.edge - b.edge || a.x - b.x)[0];
      // 오른쪽 끝에 붙는 자리는 오른쪽 맞춤으로 둔다(글자가 그림 밖으로 나가지 않게).
      baseLabel = best ? {x: best.x + W >= 1000 ? 1000 : best.x, anchor: best.x + W >= 1000 ? 'right' : 'left', below: best.below} : null;
    }
    return {from: row.from, to: clockOf(t1), line, area: based ? `${line}L1000 ${baseY}L0 ${baseY}Z` : '', baseY, baseLabel,
      prevOut: based ? '' : row.prev < low ? 'below' : 'above', end: {x: 1000, y: xy[xy.length - 1][1]}, dir: direction(last[1] - row.prev),
      high: marks.high, low: marks.low, ticks};
  }

  // ---- 두 브리핑이 함께 쓰는 검사 조각 ----
  function checkKinded(item, where, add) {
    if (!item || !isText(item.text)) add(`${where}: 문장이 비어 있습니다.`);
    else if (!KINDS[item.kind]) add(`${where}: 사실/언론 해석/추론 표시가 없습니다.`);
  }
  function checkFigures(figures, add) {
    if (!figures.length) add('핵심 수치가 없습니다.');
    figures.forEach(f => {
      if (!isText(f.name)) add('핵심 수치: 이름이 없습니다.');
      if (!STATUSES[f.status]) add(`핵심 수치 ${f.name || ''}: 확인 상태가 없습니다.`);
      if (!isText(f.source)) add(`핵심 수치 ${f.name || ''}: 출처가 없습니다.`);
      if (!isNumber(f.value)) add(`핵심 수치 ${f.name || ''}: 값이 없습니다(얻지 못했으면 카드를 빼고 "확인하지 못한 것"에 적습니다).`);
      if (f.status === 'quoted' && isText(f.source) === false) add(`핵심 수치 ${f.name || ''}: 옮겨 적은 값은 어디서 옮겼는지 적습니다.`);
    });
  }
  function checkNews(rows, add) {
    rows.forEach(n => {
      if (!isText(n.title)) add('뉴스: 제목이 없습니다.');
      if (!KINDS[n.kind]) add(`뉴스 ${n.title || ''}: 사실/언론 해석/추론 표시가 없습니다.`);
      if (!STATUSES[n.status]) add(`뉴스 ${n.title || ''}: 확인 상태가 없습니다.`);
      if (n.link && !httpLink(n.link)) add(`뉴스 ${n.title || ''}: 링크 주소가 맞지 않습니다.`);
    });
  }
  function checkSources(brief, quoted, add) {
    (Array.isArray(brief.sources) ? brief.sources : []).forEach(s => { if (s.url && !httpLink(s.url)) add(`출처 ${s.name || ''}: 링크 주소가 맞지 않습니다.`); });
    // 재확인 대기로 표시한 것이 있으면 맨 아래 "미확인" 목록에도 적혀 있어야 한다.
    if (quoted && !(Array.isArray(brief.unverified) && brief.unverified.length)) add('재확인 대기 항목이 있는데 "미확인" 목록이 비어 있습니다.');
  }
  function checkWording(value, add) {
    texts(value).forEach(text => {
      if (OPINION.test(text)) add(`매수·매도 의견으로 읽히는 문장이 있습니다: "${text.slice(0, 40)}"`);
      if (TRACE.test(text)) add(`작업 과정의 흔적이 본문에 있습니다: "${text.slice(0, 40)}"`);
    });
  }
  const rowsOf = (object, key) => object && Array.isArray(object[key]) ? object[key] : [];
  // 미국 증시 맵(모닝 브리핑): 브라우저로 캡처한 날에만 들어 있다. 있으면 그림 경로·거래일·원본 링크가 맞아야 한다.
  const MAP_IMAGE = /^briefs\/maps\/(\d{4}-\d{2}-\d{2})\.webp$/;
  function checkMap(brief, add) {
    const map = brief.map;
    if (map == null) return;
    if (typeof map !== 'object' || Array.isArray(map)) return add('미국 증시 맵: 자료 형식이 맞지 않습니다.');
    const image = MAP_IMAGE.exec(String(map.image || ''));
    if (!image) add('미국 증시 맵: 그림 경로가 맞지 않습니다.');
    else if (image[1] !== brief.report_date) add('미국 증시 맵: 그림이 이 보고서 날짜의 것이 아닙니다.');
    if (!isText(map.name) || !isText(map.source)) add('미국 증시 맵: 지도 이름이나 출처가 없습니다.');
    if (!httpLink(map.link)) add('미국 증시 맵: 원본 링크 주소가 맞지 않습니다.');
    if (map.trade_date !== brief.us_trade_date) add('미국 증시 맵: 지도의 거래일이 미국 거래일과 다릅니다.');
    if (!(isNumber(map.width) && isNumber(map.height) && map.width >= 600 && map.height >= 300)) add('미국 증시 맵: 그림 크기가 없습니다.');
  }

  // 장중 흐름 그래프(한국장 브리핑): 1분 단위 지수 값을 얻은 날에만 들어 있다. 있으면 시각 순서와 값이 시장 내부의 지수 값과 맞아야 한다.
  function checkIntraday(brief, market, add, noon) {
    const block = brief.intraday;
    if (block == null) return;
    const rows = rowsOf(block, 'rows');
    if (typeof block !== 'object' || !rows.length) return add('장중 흐름: 자료 형식이 맞지 않습니다.');
    rows.forEach(r => {
      const where = `장중 흐름 ${r && r.name || ''}`, m = market.find(x => r && x.id === r.id);
      if (!m) return add(`${where}: 시장 내부에 없는 지수입니다.`);
      if (![r.prev, r.open, r.value, r.pct].every(isNumber) || r.prev <= 0) return add(`${where}: 전일 종가·시가·지수 값이 없습니다.`);
      if (r.value !== m.value || r.pct !== m.pct || r.prev !== m.prev || r.open !== m.open) add(`${where}: 값이 시장 내부의 지수 값과 다릅니다.`);
      const series = Array.isArray(r.values) ? r.values : [], values = series.filter(v => v !== null);
      if (!TIME.test(String(r.from || '')) || !TIME.test(String(r.to || ''))) return add(`${where}: 시작·끝 시각이 없습니다.`);
      if (!values.every(v => isNumber(v) && v > 0)) return add(`${where}: 숫자가 아닌 값이 있습니다.`);
      if (values.length < 10 || values.length < series.length * 0.9) return add(`${where}: 1분 단위 값이 너무 적거나 빈 곳이 많습니다.`);
      if (minuteOf(r.from) + series.length - 1 !== minuteOf(r.to)) add(`${where}: 값의 개수가 시작·끝 시각과 맞지 않습니다.`);
      if (series[0] !== r.open) add(`${where}: 첫 값이 시가와 다릅니다.`);
      if (series[series.length - 1] !== r.value) add(`${where}: 마지막 값이 지수 값과 다릅니다.`);
      if (noon && r.to !== brief.asof) add(`${where}: 끝 시각이 기준 시각과 다릅니다.`);
      [['high', '고가'], ['low', '저가']].forEach(([key, label]) => {
        const mark = r[key];
        if (!mark || !isNumber(mark.value) || mark.value !== m[key]) add(`${where}: ${label}가 시장 내부의 값과 다릅니다.`);
        else if (mark.time != null && !(TIME.test(String(mark.time)) && mark.time >= r.from && mark.time <= r.to)) add(`${where}: ${label} 시각이 그래프 범위 밖입니다.`);
      });
      if (r.high && r.low && (Math.max(...values) > r.high.value + 0.011 || Math.min(...values) < r.low.value - 0.011)) add(`${where}: 선이 고가·저가 범위를 벗어납니다.`);
    });
  }

  // ---- 모닝 브리핑 ----
  function validate(brief) {
    const problems = [], add = text => problems.push(text);
    if (!brief || typeof brief !== 'object') return ['브리핑 자료가 비어 있습니다.'];
    if (brief.schema_version !== 1) add('schema_version이 1이 아닙니다.');
    ['report_date', 'us_trade_date', 'kr_trade_date'].forEach(key => { if (!isDate(brief[key])) add(`${key} 날짜 형식이 맞지 않습니다.`); });
    if (isDate(brief.report_date) && isDate(brief.us_trade_date) && brief.us_trade_date >= brief.report_date) add('미국 거래일이 보고서 날짜보다 앞서야 합니다.');
    if (!isText(brief.title)) add('제목이 없습니다.');

    const summary = Array.isArray(brief.summary) ? brief.summary : [];
    if (summary.length !== SUMMARY_LINES) add(`30초 요약은 ${SUMMARY_LINES}줄이어야 합니다(현재 ${summary.length}줄).`);
    summary.forEach((item, i) => checkKinded(item, `요약 ${i + 1}`, add));

    const figures = Array.isArray(brief.figures) ? brief.figures : [];
    checkFigures(figures, add);
    checkMap(brief, add);

    const sectorRows = rowsOf(brief.sectors, 'rows');
    if (sectorRows.length !== 11) add(`미국 업종은 11개여야 합니다(현재 ${sectorRows.length}개).`);

    const themes = rowsOf(brief.korea, 'themes');
    if (!themes.length) add('한국 연결 테마가 없습니다.');
    themes.forEach(t => {
      if (!isText(t.name)) add('한국 연결: 테마 이름이 없습니다.');
      if (!isText(t.check)) add(`한국 연결 ${t.name || ''}: 확인 조건이 없습니다.`);
      if (!isText(t.us)) add(`한국 연결 ${t.name || ''}: 미국 변화 설명이 없습니다.`);
      if (!isText(t.read) || !KINDS[t.read_kind]) add(`한국 연결 ${t.name || ''}: 한국 쪽 해설이나 사실/추론 표시가 없습니다.`);
      const stocks = Array.isArray(t.stocks) ? t.stocks : [];
      if (!stocks.length) add(`한국 연결 ${t.name || ''}: 종목이 없습니다.`);
      stocks.forEach(s => {
        if (!CODE.test(String(s.code || ''))) add(`한국 연결 ${t.name || ''}: 종목코드가 맞지 않습니다(${s.name || '이름 없음'}).`);
        if (!isText(s.name)) add(`한국 연결 ${t.name || ''}: 종목 이름이 없습니다.`);
        if (!BASES[s.basis]) add(`한국 연결 ${s.name || ''}: 직접 관계/사업 연관 표시가 없습니다.`);
        if (s.basis === 'direct' && !httpLink(s.basis_link)) add(`한국 연결 ${s.name || ''}: 직접 관계로 표시하려면 근거 링크가 있어야 합니다.`);
      });
    });

    ['up', 'down'].forEach(side => {
      const rows = rowsOf(brief.movers, side);
      if (rows.length > MAX_MOVERS) add(`특징주(${side === 'up' ? '상승' : '하락'})는 최대 ${MAX_MOVERS}개입니다.`);
      rows.forEach(m => {
        if (!isText(m.ticker) || !isNumber(m.pct)) add('특징주: 티커나 등락률이 없습니다.');
        else if ((side === 'up') !== (m.pct > 0)) add(`특징주 ${m.ticker}: 상승·하락 구분과 등락률 부호가 다릅니다.`);
        if (!isText(m.why)) add(`특징주 ${m.ticker || ''}: 이유가 비어 있습니다(없으면 "촉매 미확인"이라고 적습니다).`);
      });
    });

    ['market', 'topics'].forEach(group => checkNews(rowsOf(brief.news, group), add));

    const etfLines = rowsOf(brief.etf, 'lines');
    if (etfLines.length > 3) add('ETF 점검 요약은 3줄까지입니다.');
    etfLines.forEach((item, i) => checkKinded(item, `ETF 점검 ${i + 1}`, add));

    const quoted = figures.filter(f => f.status === 'quoted').length
      + ['market', 'topics'].reduce((n, g) => n + rowsOf(brief.news, g).filter(x => x.status === 'quoted').length, 0);
    checkSources(brief, quoted, add);
    checkWording(brief, add);
    return problems;
  }

  // ---- 한국장 브리핑: 오전장(kr-noon)과 마감(kr-close)은 틀이 같고 마지막 구역과 몇 가지 자료만 다르다 ----
  const KOREA = {
    noon: {kind: 'kr-noon', label: '오전장', lines: 'afternoon', linesLabel: '오후장 관전 포인트'},
    close: {kind: 'kr-close', label: '마감', lines: 'next', linesLabel: '다음 거래일 관전 포인트'},
  };
  const validateNoon = brief => validateKorea(brief, KOREA.noon);
  const validateClose = brief => validateKorea(brief, KOREA.close);
  function validateKorea(brief, spec) {
    const problems = [], add = text => problems.push(text);
    if (!brief || typeof brief !== 'object') return ['브리핑 자료가 비어 있습니다.'];
    if (brief.schema_version !== 1) add('schema_version이 1이 아닙니다.');
    if (brief.kind !== spec.kind) add(`${spec.label} 브리핑 자료가 아닙니다(kind).`);
    if (!isDate(brief.report_date)) add('report_date 날짜 형식이 맞지 않습니다.');
    if (!TIME.test(String(brief.asof || ''))) add('기준 시각(asof)이 없거나 형식이 맞지 않습니다.');
    if (!isText(brief.title)) add('제목이 없습니다.');

    const summary = Array.isArray(brief.summary) ? brief.summary : [];
    if (summary.length !== SUMMARY_LINES) add(`${spec.label} 요약은 ${SUMMARY_LINES}줄이어야 합니다(현재 ${summary.length}줄).`);
    summary.forEach((item, i) => checkKinded(item, `요약 ${i + 1}`, add));

    const figures = Array.isArray(brief.figures) ? brief.figures : [];
    checkFigures(figures, add);
    const market = rowsOf(brief.market, 'rows');
    if (!market.length) add('시장 내부(지수별 등락·수급) 자료가 없습니다.');
    market.forEach(m => { if (!isText(m.name) || !isNumber(m.value) || !isNumber(m.pct)) add(`시장 내부 ${m.name || ''}: 지수 값이나 등락률이 없습니다.`); });
    checkIntraday(brief, market, add, spec === KOREA.noon);

    const news = rowsOf(brief.news, 'market');
    if (!news.length) add('핵심 재료가 없습니다(확인한 것이 없으면 그렇게 적은 항목을 하나 둡니다).');
    checkNews(news, add);

    if (rowsOf(brief.sectors, 'rows').length < 5) add('업종 등락 자료가 부족합니다.');
    rowsOf(brief.themes, 'rows').forEach(t => {
      if (!isText(t.name) || !isNumber(t.d1)) add('관심 테마: 이름이나 등락률이 없습니다.');
      if (isText(t.read) && !KINDS[t.read_kind]) add(`관심 테마 ${t.name || ''}: 해설에 사실/추론 표시가 없습니다.`);
      const stocks = Array.isArray(t.stocks) ? t.stocks : [];
      if (!stocks.length) add(`관심 테마 ${t.name || ''}: 종목이 없습니다.`);
      stocks.forEach(s => { if (!CODE.test(String(s.code || '')) || !isText(s.name) || !isNumber(s.pct)) add(`관심 테마 ${t.name || ''}: 종목코드·이름·등락률을 확인하세요(${s.name || '이름 없음'}).`); });
    });

    ['up', 'down'].forEach(side => {
      const rows = rowsOf(brief.movers, side);
      if (rows.length > MAX_MOVERS) add(`특징주(${side === 'up' ? '상승' : '하락'})는 최대 ${MAX_MOVERS}개입니다.`);
      rows.forEach(m => {
        if (!CODE.test(String(m.code || '')) || !isText(m.name) || !isNumber(m.pct)) add('특징주: 종목코드·이름·등락률을 확인하세요.');
        else if ((side === 'up') !== (m.pct > 0)) add(`특징주 ${m.name}: 상승·하락 구분과 등락률 부호가 다릅니다.`);
        if (!isText(m.why)) add(`특징주 ${m.name || ''}: 이유가 비어 있습니다(없으면 "촉매 미확인"이라고 적습니다).`);
        if (m.link && !httpLink(m.link)) add(`특징주 ${m.name || ''}: 링크 주소가 맞지 않습니다.`);
      });
    });

    const points = Array.isArray(brief[spec.lines]) ? brief[spec.lines] : [];
    if (points.length < 2 || points.length > 5) add(`${spec.linesLabel}는 2~5줄입니다(현재 ${points.length}줄).`);
    points.forEach((item, i) => checkKinded(item, `${spec.linesLabel} ${i + 1}`, add));

    const reports = brief.reports || {};
    [...rowsOf(reports, 'company'), ...rowsOf(reports, 'strategy')].forEach(r => {
      if (!isText(r.title) || !isText(r.broker)) add('증권사 리포트: 증권사나 제목이 없습니다.');
      if (r.link && !httpLink(r.link)) add(`증권사 리포트 ${r.title || ''}: 링크 주소가 맞지 않습니다.`);
    });

    const quoted = figures.filter(f => f.status === 'quoted').length + news.filter(x => x.status === 'quoted').length
      + ['up', 'down'].reduce((n, side) => n + rowsOf(brief.movers, side).filter(x => x.status === 'quoted').length, 0);
    checkSources(brief, quoted, add);
    // 마감에만 있는 자료: 종목별 수급, 공시 제목
    ['frgn', 'inst', 'both'].forEach(key => ['buy', 'sell'].forEach(side => rowsOf((brief.flows || {})[key], side).forEach(r => {
      if (!CODE.test(String(r.code || '')) || !isText(r.name)) add('종목별 수급: 종목코드·이름을 확인하세요.');
      else if (!isNumber(r.frgn) || !isNumber(r.inst)) add(`종목별 수급 ${r.name}: 순매수 금액이 없습니다.`);
      else if ([r.frgn_ratio, r.inst_ratio].some(v => v != null && !isNumber(v))) add(`종목별 수급 ${r.name}: 시가총액 대비 비율이 숫자가 아닙니다.`);
    })));
    rowsOf(brief.disclosures, 'rows').forEach(r => { if (!isText(r.title) || !isText(r.name)) add('공시: 종목 이름이나 제목이 없습니다.'); });

    // 증권사 리포트·공시 제목은 남의 글을 그대로 옮긴 것이라 문장 검사에서 뺀다.
    checkWording({...brief, reports: null, disclosures: null}, add);
    return problems;
  }

  return {
    KINDS, STATUSES, BASES, MAX_MOVERS, SUMMARY_LINES,
    isNumber, isDate, signed, direction, number, eok, amount, dateLabel, shortDate,
    kindLabel, statusLabel, basisLabel, barWidth, maxAbs, sortIndex, pick, httpLink, flowChart, validate, validateNoon, validateClose,
  };
});
