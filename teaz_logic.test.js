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
  assert.equal(s.est7, 0);
  assert.equal(T.regStat(daily.map((r, i) => (i === 12 || i === 13 ? Object.assign({est: 5}, r) : r))).est7, 2);   // 일부 추정한 날도 하루로 치고 며칠인지 알린다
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

// ---- 자료 고르기: 자체 수집이 기본, HTS 는 보조·비상용
const NOW = Date.parse('2026-12-27T10:10:00+09:00');
const svcOf = (count, n, extra) => Object.assign({latest: {count, n_chars: n}, chars: [], top5: [], ranking: []}, extra);
function pair() {
  const chars = [{id: '1', count: 1000, mom: null, d24: null}, {id: '2', count: 500, mom: null, d24: 7}, {id: '3', count: 10, mom: null, d24: 1}];
  const self = {asof: '2026-12-27T10:00:00+09:00', data: {img_direct: true, services: {teaz: svcOf(367075, 34), toptoon: svcOf(2477374, 187, {chars, top5: chars.slice(0, 2)})},
    regions: {toptoon_jp: svcOf(679378, 130), toptoon_na: svcOf(42291, 143), toptoon_tw: svcOf(207720, 134)}, compare: {caveat: 'c', rows: {teaz: {count: 367075}, toptoon: {count: 2477374}}}}};
  const hts = {asof: '2026-12-27T10:01:00+09:00', data: {services: {teaz: svcOf(367080, 34), toptoon: svcOf(539883, 55, {ranking: [{character_id: '1'}], ranking_ts: 't',
    chars: [{id: '1', count: 999, mom: 120, d24: 30}, {id: '2', count: 499, mom: null, d24: 9}, {id: '3', count: 300, mom: 5, d24: 5}]})},
    regions: {toptoon_jp: svcOf(680073, 131), toptoon_na: svcOf(42573, 145), toptoon_tw: svcOf(207719, 134)}, compare: {rows: {teaz: {count: 367080}, toptoon: {count: 539883}}}}};
  return {self, hts};
}

test('자동은 자체 수집이 기본이고 랭킹·캐릭터별 증가만 HTS 로 채운다', () => {
  const {self, hts} = pair();
  const r = T.pickSource(hts, self, 'auto', NOW);
  assert.equal(r.used, 'self');
  assert.deepEqual(r.swapped, []);                                            // 일본·북미의 1% 안쪽 차이는 바꾸지 않는다
  assert.equal(r.data.services.toptoon.latest.count, 2477374);
  assert.equal(r.data.services.teaz.latest.count, 367075);
  assert.equal(r.data.regions.toptoon_jp.latest.count, 679378);
  assert.deepEqual(r.data.services.toptoon.ranking, [{character_id: '1'}]);
  assert.deepEqual(r.data.services.toptoon.chars.map(c => [c.mom, c.d24]), [[120, 30], [null, 7], [null, 1]]);   // 있는 값은 두고, 누적이 다른 캐릭터(3)는 채우지 않는다
  assert.equal(r.data.services.toptoon.top5[0].mom, 120);
  assert.equal(self.data.services.toptoon.chars[0].mom, null);                // 원본은 건드리지 않는다
});

test('HTS 가 없거나 틀려도 자체 수집 화면은 그대로다', () => {
  const {self, hts} = pair();
  assert.equal(T.pickSource(null, self, 'auto', NOW).data.services.toptoon.latest.count, 2477374);
  hts.data.services.teaz.latest.count = 5;
  assert.equal(T.pickSource(hts, self, 'auto', NOW).data.services.teaz.latest.count, 367075);
  hts.asof = '2026-12-26T10:00:00+09:00';                                      // 오래된 HTS 의 랭킹은 쓰지 않는다
  assert.deepEqual(T.pickSource(hts, self, 'auto', NOW).data.services.toptoon.ranking, []);
});

test('자체 수집이 6시간 넘게 멈추면 HTS, 캐릭터가 빠진 서비스는 자체 수집의 마지막 값', () => {
  const {self, hts} = pair();
  self.asof = '2026-12-27T04:30:00+09:00';
  assert.equal(T.pickSource(hts, self, 'auto', NOW).used, 'self');             // 5시간 40분은 아직 자체 수집
  self.asof = '2026-12-27T03:00:00+09:00';
  const r = T.pickSource(hts, self, 'auto', NOW);
  assert.equal(r.used, 'hts');
  assert.deepEqual(r.swapped, [{svc: 'toptoon', missing: 132}]);
  assert.equal(r.data.services.toptoon.latest.count, 2477374);
  assert.equal(r.data.services.toptoon.img_direct, true);
  assert.equal(r.data.services.teaz.latest.count, 367080);
  assert.equal(r.data.services.teaz.img_direct, false);
  assert.equal(r.data.compare.rows.toptoon.count, 2477374);
  assert.equal(r.data.compare.rows.teaz.count, 367080);
  assert.equal(hts.data.services.toptoon.latest.count, 539883);
  hts.asof = '2026-12-26T20:00:00+09:00';                                      // HTS 가 더 오래됐으면 자체 수집
  assert.equal(T.pickSource(hts, self, 'auto', NOW).used, 'self');
});

test('자체 수집에 캐릭터가 빠지면 그 서비스만 HTS', () => {
  const {self, hts} = pair();
  self.data.services.teaz = svcOf(300000, 30);
  self.data.regions.toptoon_jp = svcOf(700000, 130, {incomplete: true});
  const r = T.pickSource(hts, self, 'auto', NOW);
  assert.equal(r.used, 'self');
  assert.deepEqual(r.swapped, [{svc: 'teaz', missing: 4}, {svc: 'toptoon_jp', missing: 1}]);
  assert.equal(r.data.services.teaz.latest.count, 367080);
  assert.equal(r.data.regions.toptoon_jp.latest.count, 680073);
});

test('직접 고르면 그 자료를 그대로 보여 주고 빠진 것을 알린다', () => {
  const {self, hts} = pair();
  const r = T.pickSource(hts, self, 'hts', NOW);
  assert.deepEqual([r.used, r.data.services.toptoon.latest.count, r.short], ['hts', 539883, [{svc: 'toptoon', missing: 132}]]);
  assert.deepEqual([T.pickSource(hts, self, 'self', NOW).used, T.pickSource(hts, self, 'self', NOW).data], ['self', self.data]);
  assert.equal(T.pickSource(null, self, 'hts', NOW).used, 'self');              // 고른 쪽이 없으면 있는 쪽
  assert.equal(T.pickSource(null, null, 'auto', NOW), null);
});

test('일간 요약의 날짜 이름', () => {
  const now = Date.parse('2026-12-27T00:10:00+09:00');
  assert.equal(T.dayName('2026-12-26', now), '어제');
  assert.equal(T.dayName('2026-12-23', now), '12/23');
});
