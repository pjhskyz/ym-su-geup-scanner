// 시장경보 달력(alert.js)의 계산. 브라우저와 node --test 가 함께 쓴다.
(function (root) {
  'use strict';
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const won = v => isNum(v) ? Math.round(v).toLocaleString('ko-KR') : '—';
  const md = iso => iso ? Number(iso.slice(5, 7)) + '/' + Number(iso.slice(8, 10)) : '—';
  const pct = (v, d = 1) => isNum(v) ? (v > 0 ? '+' : v < 0 ? '−' : '') + Math.abs(v).toFixed(d) + '%' : '—';
  const DOW = ['일', '월', '화', '수', '목', '금', '토'];

  function addDays(iso, n) { return new Date(Date.parse(iso + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10); }
  function dow(iso) { return new Date(Date.parse(iso + 'T00:00:00Z')).getUTCDay(); }
  function monthKey(iso) { return iso.slice(0, 7); }
  function shiftMonth(key, n) {
    const y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7)) - 1 + n;
    const d = new Date(Date.UTC(y, m, 1));
    return d.toISOString().slice(0, 7);
  }

  // 그 달을 덮는 월~금 주 단위 칸. 각 칸: {d, inMonth}
  function monthWeeks(key) {
    const first = key + '-01';
    const last = addDays(shiftMonth(key, 1) + '-01', -1);
    const weeks = [];
    for (let d = addDays(first, -((dow(first) + 6) % 7)); d <= last; d = addDays(d, 7)) {   // 그 주 월요일부터
      const w = [];
      for (let i = 0; i < 5; i++) { const x = addDays(d, i); w.push({d: x, inMonth: monthKey(x) === key}); }
      if (w.some(c => c.inMonth)) weeks.push(w);                                            // 평일이 모두 다른 달이면 뺀다
    }
    return weeks;
  }

  function marketOk(m, filter) { return !filter || filter === 'all' || m === filter; }
  const isNotice = a => (a.t || []).some(t => /지정예고/.test(t));

  // 날짜별 묶음: {judge:[], designate:[], release:[], notice:[], attention:[]}
  function bucket(data, filter) {
    const B = {};
    const at = d => (B[d] = B[d] || {judge: [], judged: [], designate: [], release: [], notice: [], attention: []});
    (data.alerts || []).forEach(a => {
      if (!marketOk(a.m, filter)) return;
      at(a.d).designate.push(a);
      if (a.rel) { if (!a.up) at(a.rel).release.push(a); if (a.judged) at(a.judged).judged.push(a); }   // up: 투자위험 격상으로 끝난 경고
      else if (a.judge) at(a.judge).judge.push(a);
    });
    (data.attention || []).forEach(a => {
      if (!marketOk(a.m, filter)) return;
      if (isNotice(a)) at(a.d).notice.push(a);
      at(a.d).attention.push(a);
    });
    Object.values(B).forEach(b => {
      const order = {drop: 0, tie: 1, ok: 2};
      b.judge.sort((x, y) => (order[st(x)] ?? 3) - (order[st(y)] ?? 3) || (x.n < y.n ? -1 : 1));
    });
    return B;
  }

  function st(a) { return a.calc ? a.calc.status : (a.lv === '위험' ? 'risk' : 'none'); }

  // 카드 아래 한 줄: 무엇이 해제 상한을 정했는지.
  function basis(c, rule) {
    if (!c) return '';
    const up5 = rule && rule.up5 || 1.6, up15 = rule && rule.up15 || 2;
    if (c.binding === 'high') return `15일 최고가 ${won(c.high.c)}(${md(c.high.d)})`;
    const b = c.binding === 't5' ? c.t5 : c.t15;
    return `${md(b.d)} 종가 ${won(b.c)} × ${c.binding === 't5' ? up5 : up15}${b.assumed ? ' (가정)' : ''}`;
  }

  // 현재가 대비 문장.
  function verdict(a) {
    const c = a.calc;
    if (!c) return a.lv === '위험' ? '투자위험 — 첫 판단일만 표시' : '가격 자료 없음';
    if (c.status === 'ok') return `현 수준 그대로 해제 가능 · ${Math.abs(c.margin).toFixed(1)}% 여유`;
    const tick = c.last - c.allowed;
    if (c.status === 'tie') return `1호가(${(tick / c.last * 100).toFixed(1)}%) 하락하면 확실 · 보합은 해석 갈림`;
    return `${Math.abs(c.margin).toFixed(1)}% 이상 하락 필요 (${won(c.allowed)} 이하)`;
  }

  function counts(data, filter) {
    const act = (data.alerts || []).filter(a => !a.rel && !a.sup && marketOk(a.m, filter));   // sup: 재지정으로 대체된 예전 줄
    const n = s => act.filter(a => st(a) === s).length;
    return {active: act.length, warn: act.filter(a => a.lv === '경고').length, risk: act.filter(a => a.lv === '위험').length,
      ok: n('ok'), tie: n('tie'), drop: n('drop')};
  }

  // 홈 화면 요약: 가장 가까운 판단일의 종목들, 그다음 판단일, 가장 최근(오늘 이후 포함) 지정·해제·예고.
  function homeSummary(data, today) {
    const act = (data.alerts || []).filter(a => !a.rel && !a.sup && a.judge);
    const days = [...new Set(act.map(a => a.judge))].sort();
    const next = days[0] || null, after = days[1] || null;
    const order = {drop: 0, tie: 1, ok: 2};
    const list = act.filter(a => a.judge === next)
      .sort((x, y) => (order[st(x)] ?? 3) - (order[st(y)] ?? 3) || (x.n < y.n ? -1 : 1));
    // 지정·해제·예고가 있었던 날 가운데 가장 최근 날(저녁 공시면 내일 날짜일 수 있다).
    const ev = {};
    const add = (d, k, a) => { (ev[d] = ev[d] || {warn: [], risk: [], rel: [], notice: []})[k].push(a); };
    (data.alerts || []).forEach(a => { add(a.d, a.lv === '위험' ? 'risk' : 'warn', a); if (a.rel && !a.up) add(a.rel, 'rel', a); });
    (data.attention || []).forEach(a => { if (isNotice(a)) add(a.d, 'notice', a); });
    const evDay = Object.keys(ev).sort().pop() || null;
    return {next, after, afterCount: after ? act.filter(a => a.judge === after).length : 0,
      exp_rel: list.length ? list[0].exp_rel : null, list, counts: counts(data, 'all'),
      evDay, events: evDay ? ev[evDay] : null, isToday: !!(today && evDay === today)};
  }

  const api = {homeSummary, isNum, won, md, pct, DOW, addDays, dow, monthKey, shiftMonth, monthWeeks, bucket, basis, verdict, counts, st, isNotice, marketOk};
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.AlertLogic = api;
})(typeof window !== 'undefined' ? window : globalThis);
