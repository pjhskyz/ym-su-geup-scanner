// node --test teaz_logic.test.js — 티즈·탑툰챗 수익 모델과 숫자 표기(teaz_logic.js).
// 기대값은 HTS-Web [8000] 수익·가치 탭 화면(2026-12-20 15:30)에 나온 숫자와 맞춘다.
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('./teaz_logic.js');

const pricing = {
  teaz: {unit: '냥', won_per_unit: {v: 1, kind: '가정', src: 'x'}, units_per_charge: {v: 100, kind: '공개', src: 'x'}, charges_per_metric: {v: 0.05, kind: '가정', src: 'x'},
    paid_share: {v: 0.3, kind: '가정', src: 'x'}, opm: {v: 0.25, kind: '가정', src: 'x'}, per_user: {v: 200, kind: '가정', src: 'x'}},
  toptoon: {unit: '코인', won_per_unit: {v: 220, kind: '공개', src: 'x'}, opm: {v: 0.3, kind: '가정', src: 'x'}, per_user: {v: 300, kind: '가정', src: 'x'}},
};
const teaz = {growth: {d24: 6313, rate_all: 214, span_h: 1490}, lifetime: {per_day_launch: 5138, days_launch: 62.2}};
const kidari = {stake: 94.31, quote: {mcap_eok: 1544, per: 21.4}, baseline: {label: '2Q26', op_eok: 55}, cons: {none: true, n_analyst: 0},
  fin: {annual: [{year: '2025', op: 124e8, sales: 1500e8}]}};

test('숫자 표기', () => {
  assert.equal(T.K(319715), '32만');
  assert.equal(T.K(54818), '5.5만');
  assert.equal(T.K(1.5e8), '1.50억');
  assert.equal(T.K(null), '—');
  assert.equal(T.sig(-180), '−180');
  assert.equal(T.sig(122), '+122');
  assert.equal(T.won(54923100), '5,492만');
  assert.equal(T.won(1544e8), '1,544억');
  assert.equal(T.won(6.59e8), '6.6억');
  assert.equal(T.mdhm('2026-12-20T15:30:00+09:00'), '12/20 15:30');
  assert.equal(T.parseIn('58,000원'), 58000);
  assert.equal(T.parseIn(''), null);
  assert.equal(T.fmtIn(58000), '58,000');
  assert.equal(T.cls(-1), 'down');
  assert.equal(T.genre('romance_fantasy'), '로판');
});

test('기본 입력값은 pricing 가정에서, 비율은 % 로', () => {
  const d = T.defaults(pricing);
  assert.equal(d.teaz.arpu, 58000);
  assert.equal(d.teaz.arpu_on, true);
  assert.equal(d.teaz.paid_share, 30);
  assert.equal(d.teaz.opm, 25);
  assert.equal(d.toptoon.won_per_unit, 220);
  assert.equal(d.toptoon.paid_share, null);
});

test('저장된 입력값은 형식이 맞는 것만 얹는다', () => {
  const d = T.mergeInputs(pricing, {teaz: {arpu: '30000', basis: 'zzz', arpu_on: 'yes', users: null, opm: ''}, toptoon: 7});
  assert.equal(d.teaz.arpu, 30000);
  assert.equal(d.teaz.basis, 'auto');
  assert.equal(d.teaz.arpu_on, true);
  assert.equal(d.teaz.opm, 25);
  assert.equal(d.toptoon.arpu, 58000);
});

test('활동량 기준 — 자동은 24h 실측 먼저', () => {
  assert.equal(T.activity(teaz, 'auto').v, 6313);
  assert.equal(T.activity(teaz, 'rate').v, 214 * 24);
  assert.equal(T.activity(teaz, 'life').v, 5138);
  assert.equal(T.activity({growth: {}, lifetime: {per_day_launch: 10}}, 'auto').basis, 'life');
  assert.equal(T.activity({}, 'auto').basis, 'none');
});

test('티즈 ARPU 강제 모델 — HTS 화면 숫자와 같다', () => {
  const inp = T.defaults(pricing).teaz;
  const m = T.model(teaz, inp, kidari, 0.22);
  assert.equal(m.mode, 'arpu');
  assert.equal(Math.round(m.users), 947);                 // 대리값 947명 = 월 메시지 ÷ 200
  assert.equal(T.won(m.rev), '5,492만');
  assert.equal(T.won(m.revY), '6.6억');
  assert.equal(T.won(m.op), '1,373만');
  assert.equal(T.n(m.implied, 1), '1,273.9');            // 시총 1,544억 ÷ (연 OP × 94.31% × 78%)
  assert.equal(T.n(m.opShareBase, 1), '0.7');            // 2Q26 OP 55억 × 4 대비
  assert.equal(T.n(m.opShare, 1), '1.3');                // 2025 OP 124억 대비
  assert.ok(m.consNone);
  assert.equal(T.won(m.unitRev), '28만');                 // 단가 모델 월매출 28만 (지표 1건 5.0원 · 유료 30%)
  assert.equal(T.n(m.unitPrice, 1), '5.0');
  assert.equal(T.n(m.arppu, 0), '300');                  // 단가 모델이 함의하는 인당 월 결제 300원
});

test('ARPU 끄면 단가 모델, 이용자 직접 입력이 대리값보다 먼저', () => {
  const inp = Object.assign(T.defaults(pricing).teaz, {arpu_on: false});
  assert.equal(T.model(teaz, inp, kidari).mode, 'unit');
  const inp2 = Object.assign(T.defaults(pricing).teaz, {users: 2000});
  const m2 = T.model(teaz, inp2, kidari);
  assert.equal(m2.users, 2000);
  assert.equal(m2.usersProxied, false);
  assert.equal(m2.rev, 2000 * 58000);
});

test('컨센이 있으면 연도별 비교', () => {
  const co = Object.assign({}, kidari, {cons: {none: false, n_analyst: 3, est: {'2026E': {sales: 2000, op: 200}, '2027E': {op: null}}}});
  const m = T.model(teaz, T.defaults(pricing).teaz, co);
  assert.equal(m.consNone, false);
  assert.equal(m.cons.length, 1);
  assert.equal(m.cons[0].y, '2026E');
});

test('탑툰챗은 KR 에 JP·NA·TW 활동량을 더한다(KR 값이 있을 때만)', () => {
  const kr = {growth: {d24: 1000, rate_all: 40, span_h: 100}, lifetime: {per_day_launch: 900}};
  const d = {regions: {toptoon_jp: {growth: {d24: 200}, lifetime: {per_day_launch: 150}}, toptoon_na: {growth: {}, lifetime: {per_day_launch: 50}}}};
  const s = T.svcAll('toptoon', kr, d);
  assert.equal(s.growth.d24, 1200);
  assert.equal(s.growth.rate_all, 40);                    // JP·NA 에 시간당이 없어 합산하지 않음
  assert.equal(s.lifetime.per_day_launch, 1100);
  assert.match(s._scope.d24, /2개 지역 합산/);
  assert.equal(kr.growth.d24, 1000);                      // 원본은 그대로
  assert.equal(T.svcAll('teaz', kr, d), kr);
  assert.match(T.activity(s, 'auto').label, /지역 합산/);
});

test('지역 일간 요약 — 하루가 다 찬 날만', () => {
  const daily = [{d: 5, partial: true}].concat(Array.from({length: 14}, (_, i) => ({d: i < 7 ? 10 : 20}))).concat([{d: 3, partial: true}]);
  const s = T.regStat(daily);
  assert.equal(s.days, 14);
  assert.equal(s.avg7, 20);
  assert.equal(s.chg, 100);
  assert.equal(s.last.d, 20);
  assert.equal(T.regStat([{d: 1, partial: true}]), null);
});

test('오래된 스냅샷 표시', () => {
  const now = Date.parse('2026-12-20T15:00:00+09:00');
  assert.equal(T.staleHours('2026-12-20T14:30:00+09:00', now), null);
  assert.equal(Math.round(T.staleHours('2026-12-20T10:00:00+09:00', now)), 5);
  assert.equal(T.staleHours('', now), null);
});

test('눈금', () => {
  assert.deepEqual(T.ticks(0, 100, 4), [0, 25, 50, 75, 100]);
});

test('HTS 탑툰챗에 캐릭터가 빠져 있으면 자체 수집 탑툰챗으로 바꿔 끼운다', () => {
  const now = Date.parse('2026-12-27T10:10:00+09:00');
  const svc = (count, n, extra) => Object.assign({asof: '2026-12-27T10:00:00+09:00', latest: {count, n_chars: n}, ranking: []}, extra);
  const hts = {services: {teaz: svc(366787, 34), toptoon: svc(539809, 55, {ranking: [{rank: 1}], ranking_ts: 't'})}, compare: {caveat: 'c', rows: {teaz: {count: 1}, toptoon: {count: 539809}}}};
  const self = {services: {teaz: svc(366000, 34), toptoon: svc(2401799, 168)}, compare: {rows: {toptoon: {count: 2401799}}}};
  const r = T.fillToptoon(hts, self, now);
  assert.equal(r.missing, 113);
  assert.equal(r.data.services.toptoon.latest.count, 2401799);
  assert.equal(r.data.services.toptoon.img_direct, true);
  assert.deepEqual(r.data.services.toptoon.ranking, [{rank: 1}]);          // 실시간 랭킹은 HTS 것 그대로
  assert.equal(r.data.services.teaz.latest.count, 366787);                 // 티즈는 HTS 그대로
  assert.equal(r.data.compare.rows.toptoon.count, 2401799);
  assert.equal(r.data.compare.rows.teaz.count, 1);
  assert.equal(hts.services.toptoon.latest.count, 539809);                 // 원본은 건드리지 않는다
  // HTS 가 고쳐지면 돌아간다 · 자체 수집이 빠졌거나 오래됐으면 바꾸지 않는다
  const fixed = Object.assign({}, hts, {services: Object.assign({}, hts.services, {toptoon: svc(2395000, 167)})});
  assert.equal(T.fillToptoon(fixed, self, now), null);
  assert.equal(T.fillToptoon(hts, {services: {toptoon: svc(285, 15)}}, now), null);
  assert.equal(T.fillToptoon(hts, {services: {toptoon: svc(2401799, 168, {incomplete: true})}}, now), null);
  assert.equal(T.fillToptoon(hts, self, now + 3 * 3600e3), null);
  assert.equal(T.fillToptoon(hts, null, now), null);
});

test('일간 요약의 날짜 이름', () => {
  const now = Date.parse('2026-12-27T00:10:00+09:00');
  assert.equal(T.dayName('2026-12-26', now), '어제');
  assert.equal(T.dayName('2026-12-23', now), '12/23');
});
