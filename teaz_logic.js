// 캐릭터채팅 대화수 > 티즈·탑툰챗·비교·수익가치 화면(teaz.js)의 계산과 숫자 표기. 브라우저와 node --test 가 함께 쓴다.
// 자료는 HTS-Web [8000] 캐릭터챗 트래커가 30분마다 쌓는 /api/teaz 를 Netlify 가 /hts/teaz 로 중계한 것이다.
// 계산식은 HTS-Web screens/teaz.js 와 같다(수익 모델·활동량 기준·지역 합산).
(function (root) {
  'use strict';
  const ARPU = 58000;                 // 사용자 지정 ARPU(원/월)
  const SVC = ['teaz', 'toptoon'];
  const GENRE = {bl: 'BL', romance: '로맨스', campus: '캠퍼스', romance_fantasy: '로판', drama: '드라마', fantasy: '판타지', action: '액션',
    comedy: '코미디', thriller: '스릴러', daily: '일상', simulation: '시뮬레이션', horror: '호러', sf: 'SF', school: '학원', '미분류': '미분류'};

  const N = v => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  // 쉼표 숫자, 소수 d 자리 고정
  const n = (v, d = 0) => { const x = N(v); return x == null ? '—' : x.toLocaleString('ko-KR', {minimumFractionDigits: d, maximumFractionDigits: d}); };
  const num = (v, d = 0) => n(v, d);
  const cls = v => { const x = N(v); return x == null || x === 0 ? 'flat' : x > 0 ? 'up' : 'down'; };
  const arw = v => { const x = N(v); return x == null || x === 0 ? '' : x > 0 ? '▲' : '▼'; };
  // 1,234 / 1.2만 / 3.4억 — 대화 지표 축약
  function K(v) {
    const x = N(v);
    if (x == null) return '—';
    const a = Math.abs(x);
    if (a >= 1e8) return n(x / 1e8, 2) + '억';
    if (a >= 1e4) return n(x / 1e4, a >= 1e5 ? 0 : 1) + '만';
    return n(x, 0);
  }
  const sig = (v, d = 0) => { const x = N(v); return x == null ? '—' : (x > 0 ? '+' : x < 0 ? '−' : '') + n(Math.abs(x), d); };
  // 원 → 조·억·만
  function won(v) {
    const x = N(v);
    if (x == null) return '—';
    const a = Math.abs(x), s = x < 0 ? '−' : '';
    if (a >= 1e12) return s + n(a / 1e12, 2) + '조';
    if (a >= 1e8) return s + n(a / 1e8, a >= 1e10 ? 0 : 1) + '억';
    if (a >= 1e4) return s + n(a / 1e4, 0) + '만';
    return s + n(a, 0);
  }
  const hm = t => (t ? String(t).slice(11, 16) : '');
  const md = t => (t ? String(t).slice(5, 7) + '/' + String(t).slice(8, 10) : '');
  const mdhm = t => (t ? md(t) + ' ' + hm(t) : '—');
  const date = t => (t ? String(t).slice(0, 10) : '—');
  const genre = g => GENRE[g] || g || '미분류';
  const evLabel = kind => (kind === 'new' ? '신규 감지' : kind === 'hidden' ? '목록 숨김' : '사라짐');

  function ticks(lo, hi, k) {
    const span = hi - lo || 1, raw = span / k, mag = Math.pow(10, Math.floor(Math.log10(raw)));
    const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) || raw;
    const out = [];
    for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) out.push(v);
    return out;
  }

  // 「58,000」「1.5」 → 숫자. 빈 칸은 null
  function parseIn(s) {
    const t = String(s == null ? '' : s).replace(/[,\s원%]/g, '');
    if (t === '') return null;
    const x = Number(t);
    return Number.isFinite(x) ? x : null;
  }
  const fmtIn = (v, d = 2) => (v == null ? '' : Number(v).toLocaleString('ko-KR', {maximumFractionDigits: d}));

  // 수익·가치 입력 기본값 — pricing 의 출처 있는 가정값, 비율은 % 로 바꿔 둔다.
  function defaults(P) {
    const out = {};
    SVC.forEach(k => {
      const p = (P && P[k]) || {};
      const v = key => N(p[key] && p[key].v);
      out[k] = {
        arpu_on: true, arpu: ARPU, users: null, basis: 'auto',
        won_per_unit: v('won_per_unit'), units_per_charge: v('units_per_charge'), charges_per_metric: v('charges_per_metric'),
        paid_share: v('paid_share') == null ? null : v('paid_share') * 100, opm: v('opm') == null ? null : v('opm') * 100,
        per_user: v('per_user'),
      };
    });
    return out;
  }
  // 저장된 입력값을 기본값 위에 얹는다. 형식이 맞지 않는 값은 버린다.
  function mergeInputs(P, saved) {
    const d = defaults(P);
    const sv = saved && typeof saved === 'object' ? saved : {};
    SVC.forEach(k => {
      const s = sv[k];
      if (!s || typeof s !== 'object') return;
      Object.keys(d[k]).forEach(f => {
        const x = s[f];
        if (f === 'arpu_on') { if (typeof x === 'boolean') d[k][f] = x; return; }
        if (f === 'basis') { if (['auto', 'd24', 'rate', 'life'].includes(x)) d[k][f] = x; return; }
        if (x === null && f === 'users') { d[k][f] = null; return; }
        if (x !== null && x !== '' && Number.isFinite(Number(x))) d[k][f] = Number(x);
      });
    });
    return d;
  }

  // 활동량(대화 지표/일) — 측정 24h → 측정 시간당 평균 × 24 → 출시 후 누적 일평균
  function activity(s, basis) {
    const g = (s && s.growth) || {}, lt = (s && s.lifetime) || {};
    const opts = {
      d24: N(g.d24) != null ? {v: g.d24, label: '최근 24시간 실측'} : null,
      rate: N(g.rate_all) != null && (g.span_h || 0) >= 2
        ? {v: g.rate_all * 24, label: `측정 시간당 평균 ${n(g.rate_all, 0)} × 24${(g.span_h || 0) < 24 ? ' (하루 미만 · 출시일이면 과대 가능)' : ''}`} : null,
      life: N(lt.per_day_launch) != null ? {v: lt.per_day_launch, label: `출시 후 누적 일평균 (${n(lt.days_launch, 1)}일)`} : null,
    };
    const scoped = (o, b) => Object.assign({}, o, {basis: b, label: s && s._scope && s._scope[b] ? `${o.label} · ${s._scope[b]}` : o.label});
    if (basis && basis !== 'auto' && opts[basis]) return scoped(opts[basis], basis);
    for (const k of ['d24', 'rate', 'life']) if (opts[k]) return scoped(opts[k], k);
    return {v: 0, label: '데이터 없음', basis: 'none'};
  }

  // 수익 모델용 서비스 — 탑툰챗은 회사 매출이 지역을 가리지 않으니 KR 에 JP·NA·TW 활동량을 더한다(값이 있는 지역만).
  // 티즈는 그대로. 원본은 건드리지 않고 growth·lifetime 만 바꾼 사본. _scope = 기준별 지역 내역 문구
  function svcAll(k, s, d) {
    const R = (d && d.regions) || {};
    const parts = [['KR', s], ['JP', R.toptoon_jp], ['NA', R.toptoon_na], ['TW', R.toptoon_tw]].filter(r => r[1]);
    if (k !== 'toptoon' || !s || parts.length < 2) return s;
    const pick = {d24: x => (x.growth || {}).d24, rate: x => (x.growth || {}).rate_all, life: x => (x.lifetime || {}).per_day_launch};
    const sum = {}, scope = {};
    for (const b of Object.keys(pick)) {
      const have = parts.map(([rg, x]) => [rg, N(pick[b](x))]).filter(r => r[1] != null);
      if (N(pick[b](s)) == null || have.length < 2) continue; // KR 값이 없으면 합산하지 않는다
      sum[b] = have.reduce((a, r) => a + r[1], 0);
      scope[b] = `${have.length}개 지역 합산 (${have.map(([rg, v]) => `${rg} ${n(b === 'rate' ? v * 24 : v, 0)}`).join(' · ')})`;
    }
    const growth = Object.assign({}, s.growth, sum.d24 != null ? {d24: sum.d24} : {}, sum.rate != null ? {rate_all: sum.rate} : {});
    const lifetime = Object.assign({}, s.lifetime, sum.life != null ? {per_day_launch: sum.life} : {});
    return Object.assign({}, s, {_scope: scope, growth, lifetime});
  }

  // 월매출 = 이용자 × ARPU(ARPU 강제) 또는 활동량 × 30 × 과금 응답 × 단위 × 원 × 유료 비중(단가 모델).
  function model(s, inp, co, tax) {
    const act = activity(s, inp.basis);
    const month = act.v * 30;
    const wpu = N(inp.won_per_unit) || 0, upc = N(inp.units_per_charge) || 0, cpm = N(inp.charges_per_metric) || 0;
    const paid = (N(inp.paid_share) || 0) / 100, opm = (N(inp.opm) || 0) / 100;
    const unitPrice = cpm * upc * wpu; // 대화 지표 1건당 원(무료 포함 전)
    const unitRev = month * unitPrice * paid;
    const usersProxy = inp.per_user > 0 ? month / inp.per_user : null;
    const users = N(inp.users) != null && inp.users > 0 ? inp.users : usersProxy;
    const arpu = N(inp.arpu);
    const mode = inp.arpu_on && arpu > 0 && users > 0 ? 'arpu' : 'unit';
    const rev = mode === 'arpu' ? users * arpu : unitRev;
    const op = rev * opm;
    const opY = op * 12, revY = rev * 12;
    const out = {act, month, unitPrice, unitRev, usersProxy, users, usersProxied: !(N(inp.users) > 0), arpu, mode, rev, revY, op, opY,
      arppu: users > 0 ? unitRev / users : null, paid, opm};
    const q = co && co.quote, fin = co && co.fin;
    const mcap = q && N(q.mcap_eok) != null ? q.mcap_eok * 1e8 : null;
    out.mcap = mcap;
    // 지배지분 귀속 — 티즈는 키다리스튜디오가 레진 지분 보유
    out.stake = co && N(co.stake) != null ? co.stake / 100 : 1;
    out.opAttr = opY * out.stake;
    out.tax = tax == null ? 0.22 : tax;
    out.implied = mcap && out.opAttr > 0 ? mcap / (out.opAttr * (1 - out.tax)) : null;
    const ann = fin && fin.annual && fin.annual.length ? fin.annual[fin.annual.length - 1] : null;
    out.coYear = ann ? ann.year : null;
    out.coOp = ann ? N(ann.op) : null;
    out.coSales = ann ? N(ann.sales) : null;
    out.opShare = out.coOp > 0 ? out.opAttr / out.coOp * 100 : null;
    // 컨센이 없을 때 기준 = 최근 분기 OP 연환산(×4)
    const bl = co && co.baseline;
    out.baseLabel = bl ? `${bl.label} OP ${n(bl.op_eok, 0)}억 × 4` : null;
    out.baseOp = bl && N(bl.op_eok) != null ? bl.op_eok * 4 * 1e8 : null;
    out.opShareBase = out.baseOp > 0 ? out.opAttr / out.baseOp * 100 : null;
    // 점검 — 챗 모델 연매출이 공시 플랫폼 매출 연환산을 넘으면 가정 과대
    const pf = co && co.platform;
    out.platformAnn = pf && N(pf.ann_eok) != null ? pf.ann_eok * 1e8 : null;
    out.platformLabel = pf ? pf.label : null;
    out.overPlatform = out.platformAnn ? revY > out.platformAnn : false;
    out.salesShare = out.coSales > 0 ? revY / out.coSales * 100 : null;
    const qq = fin && fin.quarter;
    out.coOpRun = qq && N(qq.op) != null && qq.months ? qq.op * 12 / qq.months : null;
    out.coRunLabel = qq ? qq.label : null;
    out.opShareRun = out.coOpRun > 0 ? out.opAttr / out.coOpRun * 100 : null;
    // 컨센서스 대비 — 추정기관이 없으면 숫자 대신 「컨센 없음」
    const cons = co && co.cons;
    out.cons = [];
    if (cons && !cons.none && cons.est) {
      ['2026E', '2027E'].forEach(y => {
        const e = cons.est[y];
        if (!e || N(e.op) == null) return;
        const opE = e.op * 1e8;
        out.cons.push({y, sales: e.sales, op: e.op, pct: opE ? opY / opE * 100 : null, up: opY / 1e8});
      });
    }
    out.consNone = !cons || cons.none || !out.cons.length;
    return out;
  }

  // 지역별 일간 요약 — 하루가 다 찬 날만(첫날·오늘 제외). 어제 · 최근 7일 평균 · 직전 7일 대비(%) · 눈금 상한(중앙값 × 2.5)
  // 집계가 빠져 일부를 추정한 날(est)도 하루로 치고, 최근 7일에 며칠 들었는지 est7 로 알린다
  function regStat(daily) {
    const full = (daily || []).filter(r => r.d != null && !r.partial);
    if (!full.length) return null;
    const avg = a => a.reduce((x, r) => x + r.d, 0) / a.length;
    const l7 = full.slice(-7), p7 = full.slice(-14, -7);
    const a7 = avg(l7), b7 = p7.length === 7 && l7.length === 7 ? avg(p7) : null;
    const sorted = full.map(r => r.d).sort((x, y) => x - y), med = sorted[Math.floor(sorted.length / 2)];
    return {last: full[full.length - 1], days: full.length, avg7: a7, n7: l7.length, est7: l7.filter(r => r.est).length, chg: b7 ? (a7 / b7 - 1) * 100 : null, cap: med > 0 ? med * 2.5 : null};
  }

  // 자료 시각이 오래됐는지(HTS 수집이 멈췄는지). 기본 2시간.
  function staleHours(asof, now, limitH = 2) {
    const t = Date.parse(asof || '');
    if (!Number.isFinite(t)) return null;
    const h = ((now == null ? Date.now() : now) - t) / 3600e3;
    return h > limitH ? h : null;
  }

  // ------------------------------------------------------------ 자료 고르기
  // 자동 = 자체 수집이 기본. HTS 는 (1) 자체 수집이 6시간 넘게 멈췄을 때의 비상용, (2) HTS 에만 있는 실시간 랭킹·캐릭터별 30일 증가를 채우는 데만 쓴다.
  // 누적값은 줄지 않으므로 어느 쪽을 쓰든 다른 쪽 합계가 1% 넘게 크면 이쪽에 캐릭터가 빠진 것이다 — 그 서비스만 온전한 쪽으로 바꾼다.
  const SELF_MAX_H = 6, FULL = 1.01;
  const REGIONS = ['toptoon_jp', 'toptoon_na', 'toptoon_tw'];
  const countOf = s => N(((s || {}).latest || {}).count);
  const charsOf = s => N(((s || {}).latest || {}).n_chars) || 0;
  const lacks = (a, b) => !!b && !b.incomplete && countOf(b) != null && (!a || a.incomplete || countOf(a) == null || countOf(b) > countOf(a) * FULL);

  // HTS 에만 있는 값을 자체 수집 서비스에 채운다: 실시간 랭킹, 비어 있는 캐릭터별 24시간·30일 증가(같은 캐릭터의 누적이 1% 안에서 같을 때만)
  function addHts(s, h) {
    if (!s || !h) return s;
    const by = {};
    (h.chars || []).forEach(c => { by[c.id] = c; });
    const fill = c => {
      const x = by[c.id];
      if (!x || !(Math.abs(x.count - c.count) <= c.count * 0.01)) return c;
      return Object.assign({}, c, c.mom == null && x.mom != null ? {mom: x.mom} : {}, c.d24 == null && x.d24 != null ? {d24: x.d24} : {});
    };
    return Object.assign({}, s, {ranking: h.ranking || [], ranking_ts: h.ranking_ts, chars: (s.chars || []).map(fill), top5: (s.top5 || []).map(fill)});
  }

  // hts · self: {asof, data} 또는 null. 반환 {used, data, swapped:[{svc, missing}], short:[{svc, missing}]} — 자료가 하나도 없으면 null.
  function pickSource(hts, self, src, now) {
    const age = x => ((now == null ? Date.now() : now) - Date.parse(x.asof)) / 3600e3;
    const fresh = x => !!x && age(x) <= SELF_MAX_H;
    if (!hts && !self) return null;
    let used = src === 'hts' && hts ? 'hts' : src === 'self' && self ? 'self' : null;
    const forced = !!used;
    if (!used) used = self && (!hts || fresh(self) || age(self) <= age(hts)) ? 'self' : 'hts';
    const base = (used === 'self' ? self : hts).data, other = ((used === 'self' ? hts : self) || {}).data || null;
    const list = other ? SVC.map(k => ['services', k]).concat(REGIONS.map(k => ['regions', k])).filter(([g, k]) => lacks((base[g] || {})[k], (other[g] || {})[k])) : [];
    const miss = list.map(([g, k]) => ({svc: k, missing: Math.max(0, charsOf(other[g][k]) - charsOf((base[g] || {})[k]))}));
    const mark = (s, own) => (s ? Object.assign({}, s, {img_direct: own}) : s);
    if (forced) return {used, data: base, swapped: [], short: miss};
    const data = Object.assign({}, base, {services: Object.assign({}, base.services), regions: Object.assign({}, base.regions)});
    Object.keys(data.services).forEach(k => { data.services[k] = mark(data.services[k], used === 'self'); });
    const cmp = base.compare || {}, rows = Object.assign({}, cmp.rows);
    list.forEach(([g, k]) => {
      data[g][k] = mark(other[g][k], used !== 'self');
      const r = (((other.compare || {}).rows) || {})[k];
      if (g === 'services' && r) rows[k] = r;
    });
    data.compare = Object.assign({}, cmp, {rows});
    if (hts && fresh(hts)) SVC.forEach(k => { if ((data.services[k] || {}).img_direct) data.services[k] = addHts(data.services[k], (hts.data.services || {})[k]); });
    return {used, data, swapped: miss, short: []};
  }

  // 일간 요약의 마지막 날 이름 — 정말 어제일 때만 '어제', 아니면 날짜(집계가 빠진 날이 있으면 며칠 전일 수 있다)
  function dayName(day, now) {
    const y = new Date((now == null ? Date.now() : now) + 9 * 3600e3 - 864e5).toISOString().slice(0, 10);
    return day === y ? '어제' : md(day);
  }

  const api = {ARPU, SVC, GENRE, N, n, num, cls, arw, K, sig, won, hm, md, mdhm, date, genre, evLabel, ticks, parseIn, fmtIn,
    defaults, mergeInputs, activity, svcAll, model, regStat, staleHours, pickSource, dayName};
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.TeazLogic = api;
})(typeof window !== 'undefined' ? window : this);
