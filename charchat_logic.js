// 캐릭터채팅 대화수 화면(charchat.js)의 계산. 브라우저와 node --test 가 함께 쓴다.
(function (root) {
  'use strict';
  const isNum = v => typeof v === 'number' && Number.isFinite(v);

  // 1만 이상은 'N.N만', 그 아래는 쉼표 숫자.
  function man(v) {
    if (!isNum(v)) return '—';
    const a = Math.abs(v);
    if (a < 1e4) return Math.round(v).toLocaleString('ko-KR');
    return (v / 1e4).toLocaleString('ko-KR', {minimumFractionDigits: 1, maximumFractionDigits: 1}) + '만';
  }
  // 눈금용: 소수점 없는 값은 '100만', 있으면 '2.5만'.
  function manTick(v) {
    if (!isNum(v)) return '';
    if (Math.abs(v) < 1e4) return Math.round(v).toLocaleString('ko-KR');
    return (v / 1e4).toLocaleString('ko-KR', {maximumFractionDigits: 1}) + '만';
  }
  function pct(v, digits = 1) {
    if (!isNum(v)) return '—';
    const p = v * 100;
    return (p > 0 ? '+' : p < 0 ? '−' : '') + Math.abs(p).toFixed(digits) + '%';
  }
  function direction(v, eps = 0.005) { return !isNum(v) ? 'flat' : v > eps ? 'up' : v < -eps ? 'down' : 'flat'; }

  function addDays(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }

  // 날짜 축을 빈 날 없이 이어 붙이고, 플랫폼별 일간 합계 배열(빠진 날은 null)을 만든다.
  function dailySeries(data) {
    const days = Object.keys((data && data.daily) || {}).sort();
    if (!days.length) return {dates: [], values: {}};
    const dates = [];
    for (let d = days[0]; d <= days[days.length - 1]; d = addDays(d, 1)) dates.push(d);
    const values = {};
    for (const p of data.platforms || []) values[p.id] = dates.map(d => { const r = data.daily[d] && data.daily[d][p.id]; return r && isNum(r.sum) ? r.sum : null; });
    return {dates, values};
  }
  function weeklySeries(data) {
    const weeks = Object.keys((data && data.weekly) || {}).sort();
    const values = {};
    for (const p of (data && data.platforms) || []) values[p.id] = weeks.map(w => { const v = data.weekly[w][p.id]; return isNum(v) ? v : null; });
    return {weeks, values};
  }

  function mean(arr) { const v = arr.filter(isNum); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; }

  // 플랫폼별 요약: 최근 하루, 최근 7일 평균과 그 전 7일 대비, 최근 주간 전체, 그 주의 일간 합계 비중, 최근일 1위.
  function summary(data) {
    const {dates, values} = dailySeries(data);
    const weeks = Object.keys((data && data.weekly) || {}).sort();
    return ((data && data.platforms) || []).map(p => {
      const v = values[p.id] || [];
      let li = v.length - 1;
      while (li >= 0 && !isNum(v[li])) li--;
      const lastDate = li >= 0 ? dates[li] : null;
      const last7 = v.slice(Math.max(0, v.length - 7)), prev7 = v.slice(Math.max(0, v.length - 14), Math.max(0, v.length - 7));
      const avg7 = last7.filter(isNum).length >= 4 ? mean(last7) : null;
      const prevAvg = prev7.filter(isNum).length >= 4 ? mean(prev7) : null;
      // 가장 최근 주 중 값이 있는 주
      let week = null, weekGain = null;
      for (let i = weeks.length - 1; i >= 0; i--) { const g = data.weekly[weeks[i]][p.id]; if (isNum(g)) { week = weeks[i]; weekGain = g; break; } }
      let coverage = null;
      if (week && weekGain > 0) {
        const span = [0, 1, 2, 3, 4, 5, 6].map(k => { const d = addDays(week, k); const r = data.daily[d] && data.daily[d][p.id]; return r && isNum(r.sum) ? r.sum : null; });
        if (span.every(isNum)) coverage = span.reduce((a, b) => a + b, 0) / weekGain;
      }
      const lastRec = lastDate ? data.daily[lastDate][p.id] : null;
      return {
        id: p.id, name: p.name, lastDate,
        last: li >= 0 ? v[li] : null,
        avg7, chg7: isNum(avg7) && isNum(prevAvg) && prevAvg > 0 ? avg7 / prevAvg - 1 : null,
        week, weekGain, coverage,
        n: lastRec && isNum(lastRec.n) ? lastRec.n : null,
        nulls: lastRec && isNum(lastRec.nulls) ? lastRec.nulls : null,
        top: lastRec && Array.isArray(lastRec.top) ? lastRec.top : [],
      };
    });
  }

  const api = {isNum, man, manTick, pct, direction, addDays, dailySeries, weeklySeries, summary, mean};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CharchatLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
