/* 품목별 10일 단위 잠정치(TRASS) — 표 해석·검사·지표 계산.
   화면(trade_prelim.js, research.js)과 서버 함수(netlify/functions/trade-prelim.mjs)가 같은 규칙을 쓴다.
   자료 모양: codes[HS][exp|imp][YYYYMM][d10|d20|m] = [금액(달러), 중량(kg) 또는 null]. 값은 모두 그 달 1일부터의 누계다. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TradePrelimLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SPANS = ['d10', 'd20', 'm'];
  const FLOWS = ['exp', 'imp'];
  const MAX_ENTRIES = 5000;
  const isNumber = v => typeof v === 'number' && Number.isFinite(v);
  const text = v => String(v == null ? '' : v).replace(/[\s\u00a0]+/g, ' ').trim();

  // ---- 날짜 ----
  // 일요일이 아닌 공휴일(대체공휴일·선거일·임시공휴일 포함)과 노동절. 관세청 조업일수는 이 날과 일요일을 빼고 토요일을 0.5일로 센다.
  const HOLIDAYS = {
    2021: '0101 0211 0212 0213 0301 0501 0505 0519 0816 0920 0921 0922 1004 1009 1011 1225',
    2022: '0101 0131 0201 0202 0301 0309 0505 0601 0606 0815 0909 0910 0912 1003 1010',
    2023: '0121 0123 0124 0301 0501 0505 0527 0529 0606 0815 0928 0929 0930 1002 1003 1009 1225',
    2024: '0101 0209 0210 0212 0301 0410 0501 0506 0515 0606 0815 0916 0917 0918 1001 1003 1009 1225',
    2025: '0101 0127 0128 0129 0130 0301 0303 0501 0505 0506 0603 0606 0815 1003 1006 1007 1008 1009 1225',
    2026: '0101 0216 0217 0218 0302 0501 0505 0525 0603 0606 0717 0815 0817 0924 0925 0926 1003 1005 1009 1225',
    2027: '0101 0206 0208 0209 0301 0501 0503 0505 0513 0717 0719 0816 0914 0915 0916 1004 1009 1011 1225 1227',
  };
  function monthAdd(month, delta) {
    const index = Number(month.slice(0, 4)) * 12 + Number(month.slice(4)) - 1 + delta;
    return String(Math.floor(index / 12)).padStart(4, '0') + String(index % 12 + 1).padStart(2, '0');
  }
  const isMonth = v => /^20\d{2}(0[1-9]|1[0-2])$/.test(String(v || ''));
  function lastDay(month) { return new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(4)), 0)).getUTCDate(); }
  // 공휴일 표가 없는 해는 null 을 돌려주고, 일평균도 계산하지 않는다.
  function workdays(month, span) {
    if (!isMonth(month) || !SPANS.includes(span)) return null;
    const year = Number(month.slice(0, 4)), table = HOLIDAYS[year];
    if (!table) return null;
    const off = new Set(table.split(' ')), end = span === 'd10' ? 10 : span === 'd20' ? 20 : lastDay(month);
    let days = 0;
    for (let day = 1; day <= end; day++) {
      const week = new Date(Date.UTC(year, Number(month.slice(4)) - 1, day)).getUTCDay();
      if (week === 0 || off.has(month.slice(4) + String(day).padStart(2, '0'))) continue;
      days += week === 6 ? 0.5 : 1;
    }
    return days;
  }
  function kst(now) {
    const d = new Date((now instanceof Date ? now.getTime() : Number(now)) + 9 * 3600 * 1000);
    return {month: String(d.getUTCFullYear()) + String(d.getUTCMonth() + 1).padStart(2, '0'), day: d.getUTCDate()};
  }
  // 공표일(11일 · 21일 · 다음 달 1일)이 지난 구간 가운데 가장 최근 것
  function latestDue(now) {
    const {month, day} = kst(now);
    return day >= 21 ? {month, span: 'd20'} : day >= 11 ? {month, span: 'd10'} : {month: monthAdd(month, -1), span: 'm'};
  }
  const order = (month, span) => month + SPANS.indexOf(span);
  function isPublished(month, span, now) {
    const due = latestDue(now);
    return order(month, span) <= order(due.month, due.span);
  }
  function spanLabel(month, span, withYear) {
    if (!isMonth(month)) return '—';
    const m = Number(month.slice(4)) + '월', head = withYear ? month.slice(0, 4) + '년 ' + m : m;
    return head + (span === 'd10' ? ' 1~10일' : span === 'd20' ? ' 1~20일' : ' 전체');
  }

  // ---- 표 해석 ----
  function toNumber(v) {
    if (isNumber(v)) return v;
    const s = text(v).replace(/[,\s$]/g, '');
    return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
  }
  // '1902.30-1010', '190230', 190230 → '1902301010', '190230'. 홀수 자리는 엑셀이 앞의 0을 지운 것으로 본다.
  function toHs(v) {
    const s = text(v);
    if (!/^\d[\d.\-]*$/.test(s) || /^\d+\.\d$/.test(s)) return null;
    const digits = s.replace(/\D/g, '');
    if (digits.length < 2 || digits.length > 10) return null;
    return digits.length % 2 ? '0' + digits : digits;
  }
  function toMonth(v, year) {
    const s = text(v);
    let m = s.match(/(20\d{2})\s*[.\-/년]\s*(\d{1,2})(?!\d)/) || s.match(/^(20\d{2})(0[1-9]|1[0-2])$/);
    if (m && Number(m[2]) >= 1 && Number(m[2]) <= 12) return m[1] + m[2].padStart(2, '0');
    m = year && s.match(/(?:^|[^\d])(\d{1,2})\s*월/);
    return m && Number(m[1]) >= 1 && Number(m[1]) <= 12 ? String(year) + m[1].padStart(2, '0') : null;
  }
  function toSpan(v) {
    const s = text(v), tilde = '[~\\-–∼〜～]', end = '(10|20|28|29|30|31|말)(?!\\d)';
    const m = s.match(new RegExp('(?:^|[^\\d])0?1\\s*일?\\s*' + tilde + '\\s*' + end)) || s.match(new RegExp('[.\\-/]\\s*0?1\\s*' + tilde + '\\s*(?:20\\d{2}\\s*[.\\-/]\\s*)?\\d{1,2}\\s*[.\\-/]\\s*' + end));
    return !m ? null : m[1] === '10' ? 'd10' : m[1] === '20' ? 'd20' : 'm';
  }
  function moneyUnit(s) {
    if (/백만\s*(달러|불|\$|US)|US\$\s*mil|million/i.test(s)) return 1e6;
    if (/천\s*(달러|불|\$|US)|1,?000\s*(US)?\s*(\$|달러|불)|USD?\s*1,?000/i.test(s)) return 1000;
    return /달러|\$|USD|[(:]\s*불|단위\s*불/i.test(s) ? 1 : null;
  }
  const weightUnit = s => (/kg|킬로/i.test(s) ? 1 : /톤|\bton/i.test(s) ? 1000 : null);
  // 여러 HS 코드를 더한 품목은 코드를 +로 잇는다: '3304991000+3304999000'
  const hsParts = hs => String(hs || '').split('+').filter(Boolean);
  const TOTAL = /^(총\s*계|합\s*계|소\s*계|계|전\s*체|total)$/i;

  // 머리글 여러 줄을 열마다 한 줄로 합친다. 합쳐진 칸(병합)의 빈자리는 왼쪽 글자로 채우되, 아래 줄에 글자가 있을 때만 채운다.
  function composeHeader(rows, width) {
    const filled = rows.map((row, r) => {
      const out = [];
      for (let c = 0; c < width; c++) {
        const own = text(row[c]);
        out.push(own || (c > 0 && rows.slice(r + 1).some(below => text(below[c])) ? out[c - 1] : ''));
      }
      return out;
    });
    return Array.from({length: width}, (_, c) => [...new Set(filled.map(row => row[c]).filter(Boolean))].join(' '));
  }
  function classify(head, o) {
    const ratio = /증감|증가|비중|구성비|점유|%|전년|전월\s*대비|순위|단가|무역수지|수지|건수/.test(head);
    const flow = /수출/.test(head) && !/수입/.test(head) ? 'exp' : /수입/.test(head) && !/수출/.test(head) ? 'imp' : null;
    const month = toMonth(head, o.year), span = toSpan(head);
    if (/(품목|HS|세번|HSK)\s*(코드|번호|부호|CODE|10|6|4)|^HSK?$|^H\.?S/i.test(head) && !/명/.test(head)) return {kind: 'hs'};
    if (/품목명|품명|품목\s*이름/.test(head)) return {kind: 'name'};
    if (/국가|목적국|원산국|상대국/.test(head)) return {kind: 'country'};
    if (!ratio && /금액|수출액|수입액|달러|\$|USD|value|amount/i.test(head)) return {kind: 'amount', flow, month, span, unit: moneyUnit(head)};
    if (!ratio && /중량|톤|kg|weight/i.test(head)) return {kind: 'weight', flow, month, span, unit: weightUnit(head)};
    if (/기간|연월|년월|년도|연도|조회\s*월|통계\s*월|^월$|^일자$|period|month/i.test(head)) return {kind: 'period'};
    if (/^품목$/.test(head)) return {kind: 'name'};
    if (!ratio && month) return {kind: 'amount', flow, month, span, unit: moneyUnit(head)};
    return {kind: null};
  }

  // TRASS 잠정치의 ‘국가 전체’ 표. 전체 검색 건수를 별도로 대조한 경우에만 국가별 행을 더한다.
  function readWorldTable(grid, o) {
    const fail = message => ({entries: [], errors: [message], notes: [], dropped: 0});
    const header = '순번|품목코드|품목명|국가명|금액(달러)|금액(원화)|중량(kg)';
    const start = grid.findIndex(row => row.map(x => text(x).replace(/\s/g, '').toLowerCase()).join('|').replace(/\|+$/, '') === header);
    if (start < 0) return fail('TRASS 국가 전체 표의 순번·품목코드·품목명·국가명·달러·원화·kg 열을 확인해 주세요.');
    const title = grid.slice(0, start).map(row => row.map(text).join(' ')).join(' ');
    const month = toMonth(title), span = toSpan(title), direction = title.replace(/수출입/g, '');
    const stated = title.match(/검색\s*결과\s*[:：]?\s*([\d,]+)\s*건/);
    if ((month && month !== o.month) || (span && span !== o.span)) return fail('원표와 선택한 기준 구간이 다릅니다.');
    if (!FLOWS.includes(o.flow) || (/수출/.test(direction) !== /수입/.test(direction) && /수출/.test(direction) !== (o.flow === 'exp'))) return fail('원표와 선택한 수출입 구분을 확인해 주세요.');
    if (o.unit !== 'auto' && o.unit !== 1) return fail('TRASS 원표는 금액 단위를 달러로 설정해 주세요.');
    if (!isPublished(o.month, o.span, o.now ?? Date.now())) return fail('아직 공표되지 않은 구간입니다.');
    if (/국가(?:명)?\s*[:：]\s*(?!전체|전세계|전\s+세계|world)\S/i.test(title)) return fail('전체 국가로 조회한 표만 합산할 수 있습니다.');
    const rows = grid.slice(start + 1).filter(row => row.some(v => text(v)));
    const count = Number(o.worldCount);
    if (!Number.isSafeInteger(count) || count < 1 || count !== rows.length || (stated && toNumber(stated[1]) !== count)) return fail('국가 전체 검색결과 건수와 표의 행 수가 다릅니다. 모든 페이지를 한 표로 넣어 주세요.');
    const totals = new Map(), seen = new Set();
    const parse = (v, weight = false) => {
      const s = text(v);
      if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(s)) return null;
      const n = toNumber(v);
      return weight ? Math.round(n * 100) : n;
    };
    for (let i = 0; i < count; i++) {
      const row = rows[i], seq = toNumber(row[0]), hs = text(row[1]), country = text(row[3]);
      if (seq !== i + 1 || row.slice(7).some(v => text(v))) return fail('순번이 연속되지 않거나 열 수가 다릅니다. 첫 행부터 확인해 주세요.');
      if (!/^(?:\d\d){1,5}$/.test(hs) || !(o.codes || []).includes(hs)) return fail('추적 목록과 정확히 일치하는 HS 코드만 합산할 수 있습니다.');
      if (!country || TOTAL.test(country) || /^(전\s*세계|world|계|소계|합계|총계|subtotal|grand total)$/i.test(country)) return fail('국가명이 비어 있거나 합계 행이 포함되어 있습니다.');
      const key = hs + '|' + country.replace(/\s/g, '').toLowerCase();
      if (seen.has(key)) return fail('같은 HS 코드와 국가가 두 번 나왔습니다.');
      seen.add(key);
      const usd = parse(row[4]), grams10 = parse(row[6], true);
      if (!Number.isSafeInteger(usd) || !Number.isSafeInteger(grams10)) return fail('달러 또는 kg 값이 비어 있거나 형식이 맞지 않습니다.');
      const t = totals.get(hs) || {hs, name: text(row[2]), flow: o.flow, month: o.month, span: o.span, amount: 0, units: 0};
      t.amount += usd; t.units += grams10;
      if (!Number.isSafeInteger(t.amount) || !Number.isSafeInteger(t.units)) return fail('금액 또는 중량 합계가 너무 큽니다.');
      totals.set(hs, t);
    }
    if (totals.size > 3 || new Set([...totals.keys()].map(hs => hs.length)).size !== 1) return fail('같은 자리수의 HS 코드 최대 3개를 한 표로 넣어 주세요.');
    const entries = [...totals.values()].map(({units, ...row}) => ({...row, weight: units / 100}));
    const reason = refuse(entries, o.now ?? Date.now());
    return reason ? fail(reason) : {entries, notes: ['국가 전체 ' + count + '행 검산 완료 · 품목별 달러 및 kg 합계만 저장합니다.'], errors: [], dropped: 0};
  }

  // 미국향은 같은 HS의 세계 수출과 별도 키로 보관한다. 다른 국가는 이 전용 입력을 받지 않는다.
  const US_COLOR = ['3304101000','3304992000','3304109000','3304209000'];
  const itemKey = item => item?.destination
    ? hsParts(item.hs).map(h => item.destination + ':' + h).join('+') : item?.hs;
  const usHeader = '품목코드\t목적국\t수출금액(달러)\t수출중량(kg)';
  function readUS(grid, o, fail) {
    if (o.flow !== 'exp' || o.worldCount || !['auto', 1].includes(o.unit) || grid[0].join('\t') !== usHeader || grid.length < 2)
      return fail('미국향 색조화장품은 수출 · 달러 · 목적국 US 전용 표를 사용하세요.');
    const entries = [];
    for (const row of grid.slice(1)) {
      const [hs, country, amount, weight] = row;
      if (row.length !== 4 || !US_COLOR.includes(hs) || country !== 'US' || !/^\d+$/.test(amount) || !/^\d+(?:\.\d{1,2})?$/.test(weight))
        return fail('미국향 색조화장품의 10자리 코드, US, 달러, kg를 확인하세요.');
      entries.push({hs: 'US:' + hs, name:'색조화장품(미국)', month:o.month, span:o.span, flow:'exp', amount:Number(amount), weight:Number(weight)});
    }
    const error = refuse(entries, o.now);
    return error ? fail(error) : {entries, notes:['미국향 전용 · 세계 합계와 별도 저장'], errors:[], dropped:0};
  }

  // rows: 표의 칸(2차원 배열). o: {month, span, flow, unit('auto'|1|1000|1e6), hs(표에 품목코드가 없을 때), codes(추적 품목의 HS 목록), now}
  // 돌려주는 값: {entries, notes, errors, dropped}
  function readTable(rows, o) {
    const errors = [], notes = [];
    const fail = message => ({entries: [], notes, errors: [...errors, message], dropped: 0});
    const grid = (rows || []).map(row => (Array.isArray(row) ? row : [row]));
    const width = grid.reduce((max, row) => Math.max(max, row.length), 0);
    if (!grid.length || !width) return fail('표가 비어 있습니다.');
    if (!isMonth(o.month) || !SPANS.includes(o.span)) return fail('기준 구간을 골라 주세요.');
    if (grid[0].join('\t') === usHeader || grid.some(row => row[1] === 'US' && US_COLOR.includes(row[0]))) return readUS(grid, o, fail);
    if (o.worldCount) return readWorldTable(grid, o);
    const year = o.month.slice(0, 4);
    if (grid.some(row => text(row[0]) === '순번' && text(row[3]) === '국가명' && text(row[5]).includes('원화'))) {
      return fail('국가 전체로 조회한 원표는 검색결과 건수를 먼저 입력해 주세요.');
    }

    // 첫 자료 줄: 품목코드나 기간으로 읽히는 칸과 숫자가 함께 있는 첫 줄. 그 위 최대 3줄을 머리글로 본다.
    const isMonthLike = v => Boolean(toMonth(v)) && !/[가-힣]{2,}/.test(text(v).replace(/년|월|일|잠정|확정/g, ''));
    const isCode = v => { const hs = toHs(v); return Boolean(hs) && hs.length >= 4 && !isMonthLike(v); };
    const numbers = row => row.filter(v => toNumber(v) !== null && !isMonthLike(v)).length;
    let first = -1;
    for (let r = 1; r < grid.length && first < 0; r++) {
      const row = grid[r], code = row.findIndex(isCode), rest = row.filter((_, c) => c !== code);
      if ((code >= 0 || row.some(isMonthLike)) && numbers(rest) >= 1) first = r;
    }
    if (first < 0) return fail('품목코드나 기간이 있는 자료 줄을 찾지 못했습니다. 머리글(품목코드·금액)까지 함께 넣어 주세요.');
    let top = first;
    while (top > 0 && first - top < 3) {
      const above = grid[top - 1], cells = above.filter(v => text(v));
      if (new Set(cells.map(text)).size < 2 || TOTAL.test(text(cells[0])) || above.some(v => isNumber(v) && !isMonthLike(v))) break;
      top--;
    }
    if (top === first) {
      // 머리글과 자료 사이에 총계 줄이 끼어 있는 경우
      let end = first - 1;
      while (end >= 0 && (!grid[end].some(v => text(v)) || TOTAL.test(text(grid[end].find(v => text(v)))) || numbers(grid[end]) > 1)) end--;
      if (end < 0) return fail('머리글 줄을 찾지 못했습니다. 품목코드·금액이 적힌 줄부터 넣어 주세요.');
      top = end;
      while (top > 0 && end - top < 2 && new Set(grid[top - 1].map(text).filter(Boolean)).size >= 2) top--;
      return readRows(grid.slice(top, end + 1), grid.slice(first), grid.slice(0, top));
    }
    return readRows(grid.slice(top, first), grid.slice(first), grid.slice(0, top));

    function readRows(headRows, body, before) {
      const heads = composeHeader(headRows, width), cols = heads.map(h => classify(h, {year}));
      const caption = before.map(row => row.map(text).filter(Boolean).join(' ')).join(' ');
      const find = kind => cols.findIndex(c => c.kind === kind);
      let hsCol = find('hs'), periodCol = find('period');
      const nameCol = find('name'), countryCol = find('country');
      if (hsCol < 0) hsCol = Array.from({length: width}, (_, c) => c).find(c => cols[c].kind !== 'amount' && cols[c].kind !== 'weight' && body.filter(row => text(row[c])).length && body.every(row => !text(row[c]) || TOTAL.test(text(row[c])) || isCode(row[c]))) ?? -1;
      if (periodCol < 0) periodCol = Array.from({length: width}, (_, c) => c).find(c => c !== hsCol && cols[c].kind !== 'amount' && cols[c].kind !== 'weight' && body.filter(row => isMonthLike(row[c])).length > body.length / 2) ?? -1;
      const amounts = cols.map((c, i) => ({...c, i})).filter(c => c.kind === 'amount' && c.i !== hsCol && c.i !== periodCol);
      const weights = cols.map((c, i) => ({...c, i})).filter(c => c.kind === 'weight');
      if (!amounts.length) return fail('금액 열을 찾지 못했습니다. 머리글에 "금액"이 있는지 확인해 주세요.');

      const captionHs = (caption.match(/(?:^|[^\d])(\d{4}(?:[.\-]?\d{2}){0,3})(?=[^\d]|$)/g) || []).map(s => toHs(s.replace(/^[^\d]+/, ''))).filter(hs => hs && !isMonth(hs) && (o.codes || []).some(code => hs.startsWith(code)));
      const fixedHs = hsCol < 0 ? (captionHs[0] || o.hs || null) : null;
      if (hsCol < 0 && !fixedHs) return fail('이 표에 품목코드 열이 없습니다. 어느 품목의 표인지 골라 주세요.');
      const tableSpan = toSpan(caption);
      const unitOf = c => (isNumber(o.unit) ? o.unit : c.unit || moneyUnit(caption));
      if (amounts.some(c => !unitOf(c))) return fail('금액 단위를 알 수 없습니다. 달러인지 천 달러인지 골라 주세요.');

      const table = new Map(), codes = o.codes || [];
      let dropped = 0, late = 0, early = 0, lastHs = '', lastName = '', lastMonth = '';
      const inferred = new Set();
      for (const row of body) {
        if (!row.some(v => text(v))) continue;
        const keyCells = [hsCol, nameCol, periodCol].filter(c => c >= 0).map(c => text(row[c]));
        if (keyCells.some(v => TOTAL.test(v)) || (hsCol >= 0 && TOTAL.test(text(row[0])))) continue;
        // 병합된 칸은 첫 줄에만 값이 있으므로 위 값을 이어 쓴다.
        const hs = fixedHs || toHs(row[hsCol]) || (text(row[hsCol]) ? null : lastHs);
        if (!hs) continue;
        if (hsCol >= 0 && toHs(row[hsCol])) { lastHs = hs; lastName = nameCol >= 0 ? text(row[nameCol]) : ''; lastMonth = ''; }
        if (codes.length && !codes.some(code => hs.startsWith(code))) { dropped++; continue; }
        const period = periodCol >= 0 ? text(row[periodCol]) : '';
        if (periodCol >= 0 && period && !toMonth(row[periodCol], year)) continue;   // '2026년'처럼 월이 없는 연간 합계
        if (period) lastMonth = toMonth(row[periodCol], year);
        const country = countryCol >= 0 ? text(row[countryCol]) : '';
        for (const c of amounts) {
          const amount = toNumber(row[c.i]);
          if (amount === null) continue;
          const month = c.month || (periodCol >= 0 ? lastMonth : o.month);
          if (!month) continue;
          const flow = c.flow || o.flow;
          const said = toSpan(period) || c.span;
          const span = month === o.month ? (said || tableSpan || o.span) : month < o.month ? (said || 'm') : null;
          if (!span) { late++; continue; }
          if (month === o.month && (said || tableSpan) && (said || tableSpan) !== o.span) inferred.add(spanLabel(month, said || tableSpan));
          if (!isPublished(month, span, o.now)) { early++; continue; }
          const w = weights.find(x => x.i > c.i && (!x.month || x.month === month) && (!x.flow || x.flow === flow)) || weights.find(x => (!x.month || x.month === month) && (!x.flow || x.flow === flow));
          const raw = w ? toNumber(row[w.i]) : null, wUnit = w ? (w.unit || weightUnit(caption) || 1) : 1;
          const key = [hs, flow, month, span].join('|'), slot = table.get(key) || {hs, name: lastName, flow, month, span, total: null, sum: 0, wTotal: null, wSum: null, rows: 0};
          const value = amount * unitOf(c), weight = raw === null ? null : raw * wUnit;
          if (countryCol >= 0 && !/^(총\s*계|합\s*계|전\s*체|전\s*세계|world|total)$/i.test(country)) continue;
          if (countryCol >= 0) {
            if (slot.total !== null) { errors.push('같은 품목·기간의 국가 총계가 두 줄 이상입니다.'); continue; } slot.total = value; slot.wTotal = weight; }
          else { slot.sum += value; if (weight !== null) slot.wSum = (slot.wSum || 0) + weight; slot.rows++; }
          table.set(key, slot);
        }
      }
      const entries = [], clash = new Set();
      for (const s of table.values()) {
        if (s.rows > 1 && countryCol < 0) { clash.add(s.hs); continue; }
        entries.push({hs: s.hs, name: s.name, flow: s.flow, month: s.month, span: s.span,
          amount: Math.round((s.total ?? s.sum) * 100) / 100, weight: s.total !== null ? s.wTotal : s.wSum});
      }
      if (clash.size) errors.push(`같은 품목·기간이 여러 줄이라 어느 값을 쓸지 정하지 못했습니다: ${[...clash].slice(0, 5).join(', ')}`);
      if (inferred.size) notes.push(`표에 적힌 구간(${[...inferred].join(', ')})을 따랐습니다.`);
      if (countryCol >= 0) notes.push('국가별 표에서는 전체 금액으로 명시된 총계 행만 사용합니다.');
      if (dropped) notes.push(`추적 품목이 아닌 ${dropped.toLocaleString('ko-KR')}줄은 뺐습니다.`);
      if (late) notes.push(`기준 구간보다 뒤의 달 ${late}칸은 뺐습니다.`);
      if (early) notes.push(`아직 공표되지 않은 구간 ${early}칸은 뺐습니다.`);
      if (!entries.length && !errors.length) errors.push('추적 품목에 맞는 값을 찾지 못했습니다. HS 코드와 기준 구간을 확인해 주세요.');
      entries.sort((a, b) => a.hs.localeCompare(b.hs) || order(b.month, b.span).localeCompare(order(a.month, a.span)));
      return {entries, notes, errors, dropped};
    }
  }

  // 붙여넣은 글자(탭·쉼표 구분) → 칸
  function splitText(source) {
    const lines = String(source || '').replace(/^\ufeff/, '').split(/\r?\n/).filter(line => line.trim());
    const tab = lines.some(line => line.includes('\t'));
    return lines.map(line => {
      if (tab) return line.split('\t').map(v => v.trim().replace(/^"(.*)"$/, '$1'));
      const out = []; let cell = '', quoted = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') { if (quoted && line[i + 1] === '"') { cell += '"'; i++; } else quoted = !quoted; }
        else if (ch === ',' && !quoted) { out.push(cell.trim()); cell = ''; }
        else cell += ch;
      }
      out.push(cell.trim());
      return out;
    });
  }

  // ---- 저장 ----
  const emptyStore = () => ({schema: 1, updated_at: null, codes: {}, log: []});
  // 서버가 저장하기 전에 한 번 더 확인한다. 문제가 있으면 이유, 없으면 null.
  function refuse(entries, now) {
    if (!Array.isArray(entries) || !entries.length) return '저장할 값이 없습니다.';
    if (entries.length > MAX_ENTRIES) return `한 번에 ${MAX_ENTRIES.toLocaleString('ko-KR')}칸까지만 저장할 수 있습니다.`;
    const seen = new Set();
    for (const e of entries) {
      const us = e?.flow === 'exp' && US_COLOR.some(h => e.hs === 'US:' + h);
      if (!e || typeof e.hs !== 'string' || typeof e.month !== 'string' || (!us && !/^\d{2,10}$/.test(e.hs)) || !FLOWS.includes(e.flow) || !isMonth(e.month) || !SPANS.includes(e.span)) return '품목코드·구간 형식이 맞지 않는 값이 있습니다.';
      const key = [e.hs, e.month, e.span, e.flow].join('|');
      if (seen.has(key)) return '중복된 품목과 구간이 있습니다.';
      seen.add(key);
      if (!isNumber(e.amount) || e.amount < 0 || e.amount > 1e13) return `금액이 이상한 값이 있습니다: HS ${e.hs} ${spanLabel(e.month, e.span)}`;
      if (e.weight != null && (!isNumber(e.weight) || e.weight < 0)) return `중량이 이상한 값이 있습니다: HS ${e.hs} ${spanLabel(e.month, e.span)}`;
      if (!isPublished(e.month, e.span, now)) return `아직 공표되지 않은 구간입니다: ${spanLabel(e.month, e.span)}`;
    }
    return null;
  }
  function merge(store, entries, stamp) {
    const base = store && store.codes ? store : emptyStore(), codes = JSON.parse(JSON.stringify(base.codes));
    for (const e of entries) {
      const code = codes[e.hs] = codes[e.hs] || {name: ''}, flow = code[e.flow] = code[e.flow] || {}, month = flow[e.month] = flow[e.month] || {};
      if (e.name) code.name = String(e.name).slice(0, 80);
      month[e.span] = [e.amount, e.weight == null ? null : e.weight];
    }
    const spans = [...new Set(entries.map(e => order(e.month, e.span)))].sort(), last = spans[spans.length - 1];
    const line = {at: stamp, values: entries.length, codes: new Set(entries.map(e => e.hs)).size, latest: spanLabel(last.slice(0, 6), SPANS[Number(last.slice(6))], true)};
    return {schema: 1, updated_at: stamp, codes, log: [line, ...(base.log || [])].slice(0, 30)};
  }

  // ---- 지표 ----
  const pct = (now, base) => (isNumber(now) && isNumber(base) && base !== 0 ? (now - base) / Math.abs(base) * 100 : null);
  // 공개 근거가 있는 관측치에 별도 보관한 관리자 자료를 같은 칸 단위로만 겹친다.
  function combined(releases, uploaded, now = Date.now()) {
    const codes = {};
    function put(hs, name, flow, month, span, amount, weight, source) {
      const node = codes[hs] ||= {name: String(name || hs).slice(0, 80)};
      const periods = node[flow] ||= {};
      (periods[month] ||= {})[span] = [amount, weight ?? null, source];
    }
    for (const e of Array.isArray(releases?.entries) ? releases.entries : []) {
      const src = releases.sources?.[e?.source];
      if (!src?.label || !/^https:\/\/[a-z0-9.-]+\/[^\s"<>]*$/i.test(src.url) || typeof e.hs !== 'string') continue;
      // 합산 총액만 공개된 통계는 품목의 코드 묶음을 그대로 hs 에 적는다.
      const parts = hsParts(e.hs);
      if (e.hs.includes(':') || e.destination) continue;
      if (refuse((parts.length > 1 ? parts : [e.hs === 'TOTAL' ? '00' : e.hs]).map(hs => ({...e, hs})), now)) continue;
      put(e.hs, e.name, e.flow, e.month, e.span, e.amount, e.weight, {label: src.label, url: src.url, rounded: !!e.rounded});
    }
    for (const [hs, node] of Object.entries(uploaded?.codes || {})) {
      for (const flow of FLOWS) for (const [month, row] of Object.entries(node?.[flow] || {})) {
        for (const span of SPANS) {
          const v = row?.[span];
          if (!Array.isArray(v) || refuse([{hs, flow, month, span, amount: v[0], weight: v[1]}], now)) continue;
          put(hs, node.name, flow, month, span, v[0], v[1], {label: 'TRASS', member: true});
        }
      }
    }
    return {codes};
  }

  // 한 품목의 잠정치 이력. 여러 코드를 더한 품목은 같은 구간에 모든 코드의 값이 있을 때만 더하고,
  // 코드별 값이 없는 구간에는 묶음 총액으로 공개된 값이 있으면 그것을 쓴다. 일부 코드만으로 더하지 않는다.
  function series(store, hs, flow) {
    const codes = store?.codes || {}, parts = hsParts(hs), own = codes[hs]?.[flow];
    if (parts.length < 2) return own || null;
    const out = {}, rows = parts.map(part => codes[part]?.[flow] || {});
    for (const month of new Set([...Object.keys(own || {}), ...Object.keys(rows[0])])) {
      for (const span of SPANS) {
        const cells = rows.map(row => row[month]?.[span]), whole = own?.[month]?.[span];
        if (cells.every(cell => isNumber(cell?.[0]))) {
          const add = i => cells.reduce((sum, cell) => sum + cell[i], 0);
          (out[month] ||= {})[span] = [add(0), cells.every(cell => isNumber(cell[1])) ? add(1) : null, {
            label: `HS ${parts.length}개 합산`, rounded: cells.some(cell => cell[2]?.rounded), member: cells.every(cell => cell[2]?.member === true),
            parts: cells.map((cell, i) => ({hs: parts[i], label: cell[2]?.label, url: cell[2]?.url}))}];
        } else if (whole) (out[month] ||= {})[span] = whole;
      }
    }
    return Object.keys(out).length ? out : null;
  }
  // 합산 품목에서 아직 값이 없는 구성 코드. 단일 코드 품목이나 묶음 총액이 이미 있으면 빈 목록.
  function missingParts(store, hs, flow, month, span) {
    const parts = hsParts(hs);
    if (parts.length < 2 || isNumber(series(store, hs, flow)?.[month]?.[span]?.[0])) return [];
    return parts.filter(part => !isNumber(store?.codes?.[part]?.[flow]?.[month]?.[span]?.[0]));
  }
  // 조회할 HS 코드 목록. 합산 품목은 구성 코드로 풀고, 같은 코드는 한 번만 센다.
  function trackedCodes(items) {
    items = (items || []).filter(item => !item.destination);
    const out = new Map();
    for (const {hs, label} of items || []) if (hsParts(hs).length < 2) out.set(hs, {hs, label});
    for (const {hs, label} of items || []) for (const part of hsParts(hs)) if (!out.has(part)) out.set(part, {hs: part, label: label + ' 구성'});
    return [...out.values()];
  }

  // 공개 통계는 회원 원표의 수집 완료로 세지 않는다. 다중조회는 같은 자리수로 최대 3개까지 가능하다.
  function coverage(items, store, flow, month, span) {
    const groups = [], status = trackedCodes(items).map(({hs, label}) => {
      const cell = store?.codes?.[hs]?.[flow]?.[month]?.[span];
      const available = isNumber(cell?.[0]), done = available && cell[2]?.member === true;
      return {hs, label, done, publicOnly: available && !done};
    });
    const missing = status.filter(r => !r.done).map(r => r.hs);
    const lengths = [...new Set(missing.map(hs => hs.length))].sort((a,b) => b - a);
    for (const size of lengths) {
      const codes = missing.filter(hs => hs.length === size);
      for (let i = 0; i < codes.length; i += 3) groups.push(codes.slice(i, i + 3));
    }
    return {status, groups, done: status.length - missing.length, publicOnly: status.filter(r => r.publicOnly).length};
  }

  // 기간 비교는 같은 HS·방향·구간에서만 한다. 월 전체에만 확정치를 비교 기준으로 허용한다.
  function timeline(item, store, flow, wanted = 'auto') {
    const data = series(store, itemKey(item), flow);
    if (!data) return null;
    const get = (m, s) => data[m]?.[s];
    const known = m => item[flow]?.[(item.months || []).indexOf(m)];
    const months = Object.keys(data).filter(isMonth).sort().reverse();
    const valid = s => wanted === 'auto' || s === wanted;
    const month = months.find(m => SPANS.some(s => valid(s) && isNumber(get(m,s)?.[0])));
    if (!month) return null;
    const latest = SPANS.slice().reverse().find(s => valid(s) && get(month,s));
    const cards = SPANS.map((span,i) => {
      const cell = get(month,span);
      if (!cell) return {month, span, amount: null};
      const [amount, weight, source] = cell;
      const base = m => span === 'm' && isNumber(known(m)) ? known(m) : get(m,span)?.[0];
      const prev = i && get(month,SPANS[i-1]);
      const increment = prev && amount >= prev[0] ? amount - prev[0] : null;
      return {month, span, amount, weight, source, unit: weight > 0 ? amount / weight : null,
        yoy: pct(amount, base(monthAdd(month,-12))), mom: pct(amount, base(monthAdd(month,-1))),
        increment, approxIncrement: source?.rounded || prev?.[2]?.rounded};
    });
    const confirmed = isNumber(known(month));
    return {...cards[SPANS.indexOf(latest)], cards, confirmed};
  }

  // API에 없는 구간의 전국 합계만 관세청 발표로 보충한다. 중간에 빈 달도 유지해야 -1, -12 비교가 맞다.
  function withTotals(api, store, flow) {
    const totals = store?.codes?.TOTAL?.[flow];
    if (!totals || !Object.keys(totals).length) return api;
    const known = api?.months || [], keys = [...Object.keys(totals), ...known].filter(isMonth).sort();
    if (!keys.length) return api;
    const months = [];
    for (let m = keys[0]; m <= keys[keys.length-1]; m = monthAdd(m,1)) months.push(m);
    const original = months.map(m => known.indexOf(m));
    const result = {...api, months, latest: null, sources: {}};
    for (const kind of ['item','country']) {
      const rows = api?.[kind] || [];
      result[kind] = (rows.length ? rows : [{name: '전체'}]).map((row, i) => {
        const next = {...row};
        for (const s of SPANS) next[s] = months.map((m,j) => {
          const own = row[s]?.[original[j]];
          if (isNumber(own)) return own;
          if (i) return null;
          const alt = api?.[kind === 'item' ? 'country' : 'item']?.[0]?.[s]?.[original[j]];
          if (isNumber(alt)) return alt;
          const cell = totals[m]?.[s];
          if (cell) result.sources[m+s] = cell[2];
          return cell?.[0] ?? null;
        });
        return next;
      });
    }
    months.forEach((month,i) => { for (const span of SPANS) if (isNumber(result.item[0][span][i])) result.latest = {month,span}; });
    return result;
  }

  // 올리기 전 대조: 지난달까지의 월 전체 값을 관세청 확정치와 비교한다. ok 는 ±1% 이내.
  function compare(entries, items) {
    return entries.map(e => {
      const item = (items || []).find(i => itemKey(i) === e.hs), i = item && e.span === 'm' ? item.months.indexOf(e.month) : -1, base = i >= 0 ? (item[e.flow] || [])[i] : null;
      const diff = pct(e.amount, base);
      return {...e, confirmed: isNumber(base) ? base : null, diff, ok: diff === null ? null : Math.abs(diff) <= 1};
    });
  }

  return {SPANS, FLOWS, workdays, monthAdd, isMonth, latestDue, isPublished, spanLabel, toHs, toMonth, toSpan, toNumber, readTable, splitText, emptyStore, refuse, merge, combined, hsParts, series, missingParts, trackedCodes, coverage, timeline, withTotals, compare, itemKey, US_COLOR, usHeader};
});
