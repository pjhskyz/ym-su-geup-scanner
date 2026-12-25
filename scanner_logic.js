/* Raw source values stay intact; display conversion and membership are separate. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.ScannerLogic = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';
  const isNumber = value => typeof value === 'number' && Number.isFinite(value);
  const clean = (value, digits = 2) => {
    if (!isNumber(value)) return null;
    const rounded = Number(value.toFixed(digits));
    return Object.is(rounded, -0) ? 0 : rounded;
  };
  function number(value, digits = 2, signed = false) {
    const n = clean(value, digits);
    return n === null ? '—' : (signed && n > 0 ? '+' : '') + n.toLocaleString('ko-KR', { minimumFractionDigits: digits, maximumFractionDigits: digits });
  }
  const amount = value => isNumber(value) ? value / 100 : null;
  function metric(row, investor, mode) {
    const field = investor === 'inst' ? 'i' : 'f';
    const raw = mode === 'ratio' ? row._raw?.ratio_pct?.[investor] : row._raw?.net_won?.[investor];
    if (isNumber(raw)) return raw;
    const net = row['net' + field];
    // Legacy snapshots store net in million KRW and cap in hundred-million
    // KRW. net/cap is already a percent number, using that snapshot's cap.
    if (mode === 'ratio') return isNumber(net) && isNumber(row.mcap) && row.mcap > 0 ? net / row.mcap : row[field + '1'];
    return isNumber(net) ? net * 1e6 : null;
  }
  function rankSeries(row, investor) {
    const raw = row._raw?.[investor];
    // An explicit null exact rank means unranked; it is never legacy bucket 250.
    if (raw && typeof raw === 'object') return [raw.two_days_ago ?? null, raw.previous ?? null, raw.today ?? null];
    return investor === 'inst' ? [row.id2, row.id1, row.it] : [row.fd2, row.fd1, row.ft];
  }
  function strongBoth(row) {
    return metric(row, 'inst', 'ratio') >= 0.3 && metric(row, 'frgn', 'ratio') >= 0.3;
  }
  function top(rows, investor, mode, limit = 30) {
    return rows.filter(row => row.code && isNumber(metric(row, investor, mode)) && metric(row, investor, mode) > 0)
      .slice().sort((a, b) => metric(b, investor, mode) - metric(a, investor, mode) || String(a.code).localeCompare(String(b.code)))
      .slice(0, limit).map((row, index) => ({ row, rank: index + 1 }));
  }
  function compare(current, previous, investor, mode, available) {
    const now = top(current, investor, mode);
    const before = available ? top(previous, investor, mode) : [];
    const nowRanks = new Map(now.map(item => [item.row.code, item.rank]));
    const beforeRanks = new Map(before.map(item => [item.row.code, item.rank]));
    return {
      current: now.map(item => ({ ...item, previousRank: beforeRanks.get(item.row.code) ?? null, status: !available ? 'pending' : beforeRanks.has(item.row.code) ? 'retained' : 'new' })),
      exited: before.filter(item => !nowRanks.has(item.row.code)).map(item => ({ ...item, previousRank: item.rank, rank: null, status: 'exited' }))
    };
  }
  // collection_window.py의 krx_holiday와 같은 규칙. day는 YYYYMMDD, holidays는 alert_data.json의 {YYYY-MM-DD: 이름}.
  const FIXED_HOLIDAYS = { '0101': '신정', '0301': '삼일절', '0501': '노동절', '0505': '어린이날', '0717': '제헌절', '0815': '광복절', '1003': '개천절', '1009': '한글날', '1225': '성탄절' };
  function krxHoliday(day, holidays) {
    if (!/^\d{8}$/.test(day || '')) return null;
    const iso = `${day.slice(0, 4)}-${day.slice(4, 6)}-${day.slice(6)}`, weekday = date => date.getUTCDay() % 6 !== 0;
    if (!weekday(new Date(iso + 'T00:00:00Z'))) return null;
    const yearEnd = new Date(`${day.slice(0, 4)}-12-31T00:00:00Z`);
    while (!weekday(yearEnd)) yearEnd.setUTCDate(yearEnd.getUTCDate() - 1);
    if (yearEnd.toISOString().slice(0, 10) === iso) return '연말 휴장';
    return FIXED_HOLIDAYS[day.slice(4)] || holidays?.[iso] || null;
  }
  return { isNumber, clean, number, amount, metric, rankSeries, strongBoth, top, compare, krxHoliday };
});
