/* 모닝 브리핑: 화면과 자동 작성이 함께 쓰는 순수 함수.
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
  function validate(brief) {
    const problems = [], add = text => problems.push(text);
    if (!brief || typeof brief !== 'object') return ['브리핑 자료가 비어 있습니다.'];
    if (brief.schema_version !== 1) add('schema_version이 1이 아닙니다.');
    ['report_date', 'us_trade_date', 'kr_trade_date'].forEach(key => { if (!isDate(brief[key])) add(`${key} 날짜 형식이 맞지 않습니다.`); });
    if (isDate(brief.report_date) && isDate(brief.us_trade_date) && brief.us_trade_date >= brief.report_date) add('미국 거래일이 보고서 날짜보다 앞서야 합니다.');
    if (!isText(brief.title)) add('제목이 없습니다.');

    const kinded = (item, where) => { if (!item || !isText(item.text)) add(`${where}: 문장이 비어 있습니다.`); else if (!KINDS[item.kind]) add(`${where}: 사실/언론 해석/추론 표시가 없습니다.`); };
    const summary = Array.isArray(brief.summary) ? brief.summary : [];
    if (summary.length !== SUMMARY_LINES) add(`30초 요약은 ${SUMMARY_LINES}줄이어야 합니다(현재 ${summary.length}줄).`);
    summary.forEach((item, i) => kinded(item, `요약 ${i + 1}`));

    const figures = Array.isArray(brief.figures) ? brief.figures : [];
    if (!figures.length) add('핵심 수치가 없습니다.');
    figures.forEach(f => {
      if (!isText(f.name)) add('핵심 수치: 이름이 없습니다.');
      if (!STATUSES[f.status]) add(`핵심 수치 ${f.name || ''}: 확인 상태가 없습니다.`);
      if (!isText(f.source)) add(`핵심 수치 ${f.name || ''}: 출처가 없습니다.`);
      if (!isNumber(f.value)) add(`핵심 수치 ${f.name || ''}: 값이 없습니다(얻지 못했으면 카드를 빼고 "확인하지 못한 것"에 적습니다).`);
      if (f.status === 'quoted' && isText(f.source) === false) add(`핵심 수치 ${f.name || ''}: 옮겨 적은 값은 어디서 옮겼는지 적습니다.`);
    });

    const sectorRows = brief.sectors && Array.isArray(brief.sectors.rows) ? brief.sectors.rows : [];
    if (sectorRows.length !== 11) add(`미국 업종은 11개여야 합니다(현재 ${sectorRows.length}개).`);

    const themes = brief.korea && Array.isArray(brief.korea.themes) ? brief.korea.themes : [];
    if (!themes.length) add('한국 연결 테마가 없습니다.');
    themes.forEach(t => {
      if (!isText(t.name)) add('한국 연결: 테마 이름이 없습니다.');
      if (!isText(t.check)) add(`한국 연결 ${t.name || ''}: 확인 조건이 없습니다.`);
      if (!isText(t.us)) add(`한국 연결 ${t.name || ''}: 미국 변화 설명이 없습니다.`);
      if (!isText(t.read) || !KINDS[t.read_kind]) add(`한국 연결 ${t.name || ''}: 한국 쪽 해설이나 사실/추론 표시가 없습니다.`);
      const stocks = Array.isArray(t.stocks) ? t.stocks : [];
      if (!stocks.length) add(`한국 연결 ${t.name || ''}: 종목이 없습니다.`);
      stocks.forEach(s => {
        if (!/^[0-9A-Z]{6}$/.test(String(s.code || ''))) add(`한국 연결 ${t.name || ''}: 종목코드가 맞지 않습니다(${s.name || '이름 없음'}).`);
        if (!isText(s.name)) add(`한국 연결 ${t.name || ''}: 종목 이름이 없습니다.`);
        if (!BASES[s.basis]) add(`한국 연결 ${s.name || ''}: 직접 관계/사업 연관 표시가 없습니다.`);
        if (s.basis === 'direct' && !httpLink(s.basis_link)) add(`한국 연결 ${s.name || ''}: 직접 관계로 표시하려면 근거 링크가 있어야 합니다.`);
      });
    });

    ['up', 'down'].forEach(side => {
      const rows = brief.movers && Array.isArray(brief.movers[side]) ? brief.movers[side] : [];
      if (rows.length > MAX_MOVERS) add(`특징주(${side === 'up' ? '상승' : '하락'})는 최대 ${MAX_MOVERS}개입니다.`);
      rows.forEach(m => {
        if (!isText(m.ticker) || !isNumber(m.pct)) add('특징주: 티커나 등락률이 없습니다.');
        else if ((side === 'up') !== (m.pct > 0)) add(`특징주 ${m.ticker}: 상승·하락 구분과 등락률 부호가 다릅니다.`);
        if (!isText(m.why)) add(`특징주 ${m.ticker || ''}: 이유가 비어 있습니다(없으면 "촉매 미확인"이라고 적습니다).`);
      });
    });

    ['market', 'topics'].forEach(group => {
      const rows = brief.news && Array.isArray(brief.news[group]) ? brief.news[group] : [];
      rows.forEach(n => {
        if (!isText(n.title)) add('뉴스: 제목이 없습니다.');
        if (!KINDS[n.kind]) add(`뉴스 ${n.title || ''}: 사실/언론 해석/추론 표시가 없습니다.`);
        if (!STATUSES[n.status]) add(`뉴스 ${n.title || ''}: 확인 상태가 없습니다.`);
        if (n.link && !httpLink(n.link)) add(`뉴스 ${n.title || ''}: 링크 주소가 맞지 않습니다.`);
      });
    });

    const etfLines = brief.etf && Array.isArray(brief.etf.lines) ? brief.etf.lines : [];
    if (etfLines.length > 3) add('ETF 점검 요약은 3줄까지입니다.');
    etfLines.forEach((item, i) => kinded(item, `ETF 점검 ${i + 1}`));
    (Array.isArray(brief.sources) ? brief.sources : []).forEach(s => { if (s.url && !httpLink(s.url)) add(`출처 ${s.name || ''}: 링크 주소가 맞지 않습니다.`); });

    // 재확인 대기로 표시한 것이 있으면 맨 아래 "미확인" 목록에도 적혀 있어야 한다.
    const quoted = figures.filter(f => f.status === 'quoted').length
      + ['market', 'topics'].reduce((n, g) => n + ((brief.news && brief.news[g]) || []).filter(x => x.status === 'quoted').length, 0);
    if (quoted && !(Array.isArray(brief.unverified) && brief.unverified.length)) add('재확인 대기 항목이 있는데 "미확인" 목록이 비어 있습니다.');

    const body = texts(brief);
    body.forEach(text => {
      if (OPINION.test(text)) add(`매수·매도 의견으로 읽히는 문장이 있습니다: "${text.slice(0, 40)}"`);
      if (TRACE.test(text)) add(`작업 과정의 흔적이 본문에 있습니다: "${text.slice(0, 40)}"`);
    });
    return problems;
  }

  return {
    KINDS, STATUSES, BASES, MAX_MOVERS, SUMMARY_LINES,
    isNumber, isDate, signed, direction, number, eok, dateLabel, shortDate,
    kindLabel, statusLabel, basisLabel, barWidth, maxAbs, sortIndex, pick, httpLink, validate,
  };
});
