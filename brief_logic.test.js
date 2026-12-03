const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const L = require('./brief_logic.js');

const sample = () => JSON.parse(fs.readFileSync('./briefs/2026-12-02.json', 'utf8'));

test('표시 형식: 부호·방향·숫자·날짜', () => {
  assert.equal(L.signed(1.234), '+1.23%');
  assert.equal(L.signed(-13.1, 1, 'bp'), '-13.1bp');
  assert.equal(L.signed(0), '0.00%');
  assert.equal(L.signed(null), '—');
  assert.equal(L.direction(0.1), 'up');
  assert.equal(L.direction(-0.1), 'down');
  assert.equal(L.direction(undefined), 'flat');
  assert.equal(L.number(7404.2), '7,404.20');
  assert.equal(L.number(5.054, 3), '5.054');
  assert.equal(L.number(NaN), '—');
  assert.equal(L.dateLabel('2026-12-02'), '2026-12-02 (수)');
  assert.equal(L.dateLabel('2026-02-30'), '—');
  assert.equal(L.shortDate('2026-12-01'), '12/1');
  assert.equal(L.isDate('2026-12-01'), true);
  assert.equal(L.isDate('20261201'), false);
});

test('순매수 금액은 억 원 단위로 줄여 쓴다', () => {
  assert.equal(L.eok(7429897000), '+74억');
  assert.equal(L.eok(-593400000000), '-5,934억');
  assert.equal(L.eok(40000000), '+0.4억');
  assert.equal(L.eok(999000000), '+10억');
  assert.equal(L.eok(-590000000), '-5.9억');
  assert.equal(L.eok(0), '0.0억');
  assert.equal(L.eok(undefined), '—');
});

test('막대 길이는 가장 큰 절댓값을 100으로 본다', () => {
  assert.equal(L.maxAbs([2.28, -1.37, null]), 2.28);
  assert.equal(L.barWidth(-1.14, 2.28), 50);
  assert.equal(L.barWidth(5, 2.28), 100);
  assert.equal(L.barWidth(1, 0), 0);
  assert.equal(L.barWidth(null, 2), 0);
});

test('목록: 최근 날짜가 앞에 오고, 없는 날짜를 고르면 최근 것을 연다', () => {
  const items = [{id: '2026-12-01', date: '2026-12-01'}, {id: '2026-12-03', date: '2026-12-03'}, {id: 'x', date: 'bad'}, null, {id: '2026-12-02', date: '2026-12-02'}];
  assert.deepEqual(L.sortIndex(items).map(i => i.id), ['2026-12-03', '2026-12-02', '2026-12-01']);
  assert.equal(L.pick(items, '2026-12-02').id, '2026-12-02');
  assert.equal(L.pick(items, '2026-11-30').id, '2026-12-03');
  assert.equal(L.pick([], 'a'), null);
  assert.equal(L.pick(undefined), null);
});

test('링크는 https 주소만 통과한다', () => {
  assert.equal(L.httpLink('https://www.bls.gov/news.release/jolts.nr0.htm'), 'https://www.bls.gov/news.release/jolts.nr0.htm');
  assert.equal(L.httpLink('http://example.com'), '');
  assert.equal(L.httpLink('javascript:alert(1)'), '');
  assert.equal(L.httpLink('https://a.com/"onclick="x'), '');
  assert.equal(L.httpLink(null), '');
});

test('12/2 견본은 작성 규칙을 모두 지킨다', () => {
  const brief = sample();
  assert.deepEqual(L.validate(brief), []);
  assert.equal(brief.summary.length, 3);
  assert.equal(brief.sectors.rows.length, 11);
  assert.ok(brief.movers.up.length <= 8 && brief.movers.down.length <= 8);
  assert.ok(brief.korea.themes.every(t => t.stocks.length && t.check));
});

test('견본의 숫자가 서로 맞는다', () => {
  const brief = sample();
  const fig = id => brief.figures.find(f => f.id === id);
  // 등락률은 종가와 전일 대비 변화에서 다시 계산한 값과 같아야 한다.
  ['spx', 'ixic', 'dji', 'rut', 'sox', 'vix', 'dxy', 'wti'].forEach(id => {
    const f = fig(id), previous = f.value - f.change;
    assert.ok(Math.abs(f.change / previous * 100 - f.pct) < 0.02, id);
  });
  assert.ok(Math.abs((5.054 - 4.923) * 100 - fig('tnx').change) < 0.05);
  // 테마 묶음 등락률은 종목 등락률의 단순 평균이다.
  brief.themes.rows.forEach(r => {
    const mean = r.members.reduce((sum, m) => sum + m[1], 0) / r.members.length;
    assert.ok(Math.abs(mean - r.d1) < 0.006, r.name);
  });
  // 업종은 등락률 순, 특징주는 등락 폭 순으로 놓는다.
  const d1 = brief.sectors.rows.map(r => r.d1);
  assert.deepEqual(d1, d1.slice().sort((a, b) => b - a));
  assert.deepEqual(brief.movers.up.map(m => m.pct), brief.movers.up.map(m => m.pct).sort((a, b) => b - a));
  assert.deepEqual(brief.movers.down.map(m => m.pct), brief.movers.down.map(m => m.pct).sort((a, b) => a - b));
});

test('견본의 한국 종목은 테마 목록 파일에 있는 종목이다', () => {
  const brief = sample();
  const themes = JSON.parse(fs.readFileSync('./brief_themes.json', 'utf8')).themes;
  const byId = Object.fromEntries(themes.map(t => [t.id, t]));
  brief.korea.themes.forEach(t => {
    assert.ok(byId[t.id], t.id);
    assert.deepEqual(t.stocks.map(s => s.code), byId[t.id].stocks.map(s => s.code));
    assert.equal(t.name, byId[t.id].name);
  });
  themes.forEach(t => t.stocks.forEach(s => { assert.match(s.code, /^[0-9A-Z]{6}$/); assert.ok(L.BASES[s.basis]); }));
});

test('목록 파일은 본문 파일과 맞는다', () => {
  const index = JSON.parse(fs.readFileSync('./briefs/index.json', 'utf8'));
  L.sortIndex(index.items).forEach(item => {
    const brief = JSON.parse(fs.readFileSync(`./briefs/${item.id}.json`, 'utf8'));
    assert.equal(brief.id, item.id);
    assert.equal(brief.report_date, item.date);
    assert.equal(brief.title, item.title);
  });
});

test('규칙 위반을 잡아낸다', () => {
  const has = (brief, word) => assert.ok(L.validate(brief).some(p => p.includes(word)), word + ' / ' + L.validate(brief).join(' | '));
  let b = sample(); b.summary.pop(); has(b, '30초 요약은 3줄');
  b = sample(); delete b.summary[0].kind; has(b, '사실/언론 해석/추론 표시');
  b = sample(); b.sectors.rows.pop(); has(b, '11개');
  b = sample(); b.movers.up.push({...b.movers.up[0]}); has(b, '최대 8개');
  b = sample(); b.movers.down[0].pct = 1.2; has(b, '부호가 다릅니다');
  b = sample(); b.movers.up[0].why = ''; has(b, '촉매 미확인');
  b = sample(); b.korea.themes[0].check = ''; has(b, '확인 조건');
  b = sample(); b.korea.themes[0].stocks[0].basis = 'direct'; has(b, '근거 링크');
  b = sample(); b.korea.themes[0].stocks[0].code = '12'; has(b, '종목코드');
  b = sample(); b.figures[0].value = null; has(b, '값이 없습니다');
  b = sample(); b.figures[9].value = null; has(b, '카드를 빼고');
  b = sample(); b.korea.themes[1].us = ''; has(b, '미국 변화 설명');
  b = sample(); b.korea.themes[1].read = ''; has(b, '한국 쪽 해설');
  b = sample(); b.unverified = []; has(b, '"미확인" 목록이 비어');
  b = sample(); b.news.topics[0].link = 'http://insecure.example'; has(b, '링크 주소');
  b = sample(); b.us_trade_date = '2026-12-02'; has(b, '앞서야');
  b = sample(); b.summary[0].text = '전력기기 비중 확대 의견을 유지합니다.'; has(b, '매수·매도 의견');
  b = sample(); b.news.market[0].body = 'HD현대일렉트릭 목표가 상향.'; has(b, '매수·매도 의견');
  b = sample(); b.summary[1].text = '07:14:33에 작성을 마쳤습니다.'; has(b, '작업 과정의 흔적');
  b = sample(); b.etf.lines[0].text = 'monitor.py 실행 결과 기준입니다.'; has(b, '작업 과정의 흔적');
  assert.deepEqual(L.validate(null), ['브리핑 자료가 비어 있습니다.']);
});

test('순매수·순매도 같은 일반 서술은 의견으로 보지 않는다', () => {
  const b = sample();
  b.summary[0].text = '외국인은 삼성전자를 순매수했고 기관은 순매도했습니다. 발표 시각은 22:15입니다.';
  assert.deepEqual(L.validate(b), []);
});

// ---- 오전장 브리핑 ----
const { check: checkBrief, noonNumbers } = require('./brief_tools/check.js');
const themesFile = () => JSON.parse(fs.readFileSync('./brief_themes.json', 'utf8'));
const noonSample = () => JSON.parse(fs.readFileSync('./briefs/noon/2026-12-03.json', 'utf8'));

test('거래대금은 조·억 단위로 줄여 쓴다', () => {
  assert.equal(L.amount(16227576000000), '16.2조');
  assert.equal(L.amount(1056200000000), '1.1조');
  assert.equal(L.amount(375800000000), '3,758억');
  assert.equal(L.amount(40000000), '0.4억');
  assert.equal(L.amount(-375800000000), '3,758억');
  assert.equal(L.amount(null), '—');
});

test('오전장 견본은 작성 규칙을 지키고 숫자가 서로 맞는다', () => {
  const brief = noonSample();
  assert.deepEqual(L.validateNoon(brief), []);
  assert.deepEqual(checkBrief(brief, themesFile()), []);
  assert.equal(brief.kind, 'kr-noon');
  assert.equal(brief.summary.length, 3);
  assert.ok(brief.movers.up.length <= L.MAX_MOVERS && brief.movers.down.length <= L.MAX_MOVERS);
  // 모닝 브리핑 검사로 보면 다른 종류의 자료이므로 통과하지 못한다(두 검사가 섞이지 않는다).
  assert.ok(L.validate(brief).length > 0);
});

test('오전장 목록 파일은 본문 파일과 맞는다', () => {
  const index = JSON.parse(fs.readFileSync('./briefs/noon/index.json', 'utf8'));
  assert.equal(index.schema_version, 1);
  index.items.forEach(item => {
    const brief = JSON.parse(fs.readFileSync(`./briefs/noon/${item.id}.json`, 'utf8'));
    assert.equal(brief.id, item.id);
    assert.equal(brief.report_date, item.date);
    assert.equal(brief.title, item.title);
    assert.equal(brief.asof, item.asof);
    assert.equal(Boolean(brief.sample), Boolean(item.sample));
  });
});

test('오전장 규칙 위반을 잡아낸다', () => {
  const broken = change => { const b = noonSample(); change(b); return L.validateNoon(b).join('\n'); };
  assert.match(broken(b => { b.kind = 'us-market-morning'; }), /오전장 브리핑 자료가 아닙니다/);
  assert.match(broken(b => { b.asof = '11시 40분'; }), /기준 시각/);
  assert.match(broken(b => { delete b.asof; }), /기준 시각/);
  assert.match(broken(b => { b.summary.pop(); }), /요약은 3줄/);
  assert.match(broken(b => { b.summary[0].kind = ''; }), /사실\/언론 해석\/추론 표시/);
  assert.match(broken(b => { b.figures[0].value = null; }), /값이 없습니다/);
  assert.match(broken(b => { b.market.rows = []; }), /시장 내부/);
  assert.match(broken(b => { b.news.market = []; }), /핵심 재료가 없습니다/);
  assert.match(broken(b => { b.news.market[0].link = 'http://example.com'; }), /링크 주소/);
  assert.match(broken(b => { b.movers.up[0].pct = -1; }), /부호가 다릅니다/);
  assert.match(broken(b => { b.movers.down[0].why = ' '; }), /이유가 비어 있습니다/);
  assert.match(broken(b => { b.movers.up[0].code = '12345'; }), /종목코드/);
  assert.match(broken(b => { b.themes.rows[0].stocks[0].code = 'x'; }), /관심 테마/);
  assert.match(broken(b => { b.themes.rows[0].read_kind = ''; }), /사실\/추론 표시/);
  assert.match(broken(b => { b.afternoon = b.afternoon.slice(0, 1); }), /오후장 관전 포인트는 2~5줄/);
  assert.match(broken(b => { b.afternoon[0].text = ''; }), /오후장 관전 포인트 1: 문장이 비어/);
  assert.match(broken(b => { b.unverified = []; }), /미확인/);
  assert.match(broken(b => { b.summary[2].text = '지금이 매수 추천 구간입니다.'; }), /매수·매도 의견/);
  assert.match(broken(b => { b.afternoon[1].text = '목표가를 올려 잡을 만합니다.'; }), /매수·매도 의견/);
  assert.match(broken(b => { b.news.market[0].body = '수집 파일 noon_quotes.json 기준입니다.'; }), /작업 과정의 흔적/);
  assert.match(broken(b => { b.reports.company[0].link = 'ftp://x'; }), /증권사 리포트/);
});

test('오전장: 해설이 없는 테마와 증권사 리포트 제목은 문제로 보지 않는다', () => {
  const b = noonSample();
  b.themes.rows.forEach(t => { t.read = ''; t.read_kind = 'infer'; });
  b.reports.company[0].title = '목표주가 상향, 지금은 매수 의견 유지';   // 남의 글 제목을 옮긴 것
  b.reports.strategy = [];
  assert.deepEqual(L.validateNoon(b), []);
});

test('오전장: 숫자가 어긋나면 올리기 전 검사에 걸린다', () => {
  const broken = change => { const b = noonSample(); change(b); return noonNumbers(b, themesFile()).join('\n'); };
  assert.equal(broken(() => {}), '');
  assert.match(broken(b => { b.figures[0].pct += 0.5; }), /값·전일 대비·등락률/);
  assert.match(broken(b => { b.market.rows[0].high = b.market.rows[0].value - 10; }), /크기가 맞지 않습니다/);
  assert.match(broken(b => { b.market.rows[0].prev += 30; }), /전일 종가와 등락률/);
  assert.match(broken(b => { b.sectors.rows.reverse(); }), /업종이 등락률 순서가 아닙니다/);
  assert.match(broken(b => { b.movers.up.reverse(); }), /특징주\(상승\)/);
  assert.match(broken(b => { b.flow.rows.reverse(); }), /거래대금 순서/);
  assert.match(broken(b => { b.themes.rows[0].d1 += 1; }), /종목 평균과 다릅니다/);
  assert.match(broken(b => { b.themes.rows[0].stocks[0].code = '000001'; }), /테마 목록 파일에 없는 종목/);
  assert.match(broken(b => { b.groups.industry.down[0].d1 = 0.3; }), /부호가 다릅니다/);
  assert.match(broken(b => { b.groups.industry.up.reverse(); }), /세부 업종 상하위가 등락률 순서가 아닙니다/);
  assert.match(broken(b => { b.groups.theme.up.reverse(); }), /테마 상하위가 등락률 순서가 아닙니다/);
  assert.match(broken(b => { b.id = b.report_date = '2026-12-05'; }), /주말/);
  assert.match(broken(b => { b._hints = {}; }), /초안용 칸이 남아 있습니다/);
});

// ---- 마감 브리핑 ----
const closeSample = () => JSON.parse(fs.readFileSync('./briefs/close/2026-12-03.json', 'utf8'));

test('마감 견본은 작성 규칙을 지키고 숫자가 서로 맞는다', () => {
  const brief = closeSample();
  assert.deepEqual(L.validateClose(brief), []);
  assert.deepEqual(checkBrief(brief, themesFile()), []);
  assert.equal(brief.kind, 'kr-close');
  assert.equal(brief.asof, '15:30');
  assert.equal(brief.days.length, 5);
  assert.equal(brief.groups.industry.up.length, 10);            // 세부 업종은 상하위 10개씩
  assert.ok(brief.groups.industry.all.length > 50);              // "전체 보기"에 쓰는 모든 업종
  assert.deepEqual(brief.groups.industry.all.slice(0, 10).map(r => r.name), brief.groups.industry.up.map(r => r.name));
  assert.ok(brief.groups.industry.down.length <= 10 && brief.groups.theme.up.length <= 5);
  assert.ok(brief.groups.theme_basis && brief.sectors.rows.length === 10);
  assert.ok(brief.flows.frgn.buy.length > 0 && brief.movers.up.every(m => Number.isFinite(m.frgn) && Number.isFinite(m.inst)));
  // 오전장 검사와 모닝 브리핑 검사로는 통과하지 못한다(세 검사가 섞이지 않는다).
  assert.match(L.validateNoon(brief).join('\n'), /오전장 브리핑 자료가 아닙니다/);
  assert.ok(L.validate(brief).length > 0);
  assert.match(L.validateClose(noonSample()).join('\n'), /마감 브리핑 자료가 아닙니다/);
});

test('마감 목록 파일은 본문 파일과 맞는다', () => {
  const index = JSON.parse(fs.readFileSync('./briefs/close/index.json', 'utf8'));
  index.items.forEach(item => {
    const brief = JSON.parse(fs.readFileSync(`./briefs/close/${item.id}.json`, 'utf8'));
    assert.deepEqual([brief.id, brief.report_date, brief.title, brief.asof, Boolean(brief.sample)], [item.id, item.date, item.title, item.asof, Boolean(item.sample)]);
  });
});

test('마감 규칙 위반을 잡아낸다', () => {
  const broken = change => { const b = closeSample(); change(b); return L.validateClose(b).join('\n'); };
  assert.match(broken(b => { b.next = b.next.slice(0, 1); }), /다음 거래일 관전 포인트는 2~5줄/);
  assert.match(broken(b => { delete b.next; b.afternoon = closeSample().next; }), /다음 거래일 관전 포인트는 2~5줄/);
  assert.match(broken(b => { b.next[1].kind = ''; }), /다음 거래일 관전 포인트 2: 사실\/언론 해석\/추론 표시/);
  assert.match(broken(b => { b.summary.push({kind: 'fact', text: '넷째 줄'}); }), /마감 요약은 3줄/);
  assert.match(broken(b => { b.flows.frgn.buy[0].code = 'x'; }), /종목별 수급: 종목코드/);
  assert.match(broken(b => { b.flows.both.sell[0].inst = null; }), /순매수 금액이 없습니다/);
  assert.match(broken(b => { b.disclosures.rows[0].title = ''; }), /공시: 종목 이름이나 제목/);
  assert.match(broken(b => { b.next[2].text = '비중 확대 의견을 유지할 만합니다.'; }), /매수·매도 의견/);
  // 공시·리포트 제목은 남의 글이라 문장 검사에서 빠진다.
  assert.equal(broken(b => { b.disclosures.rows[0].title = '투자판단 관련 주요경영사항(매수 추천 아님) v2.1'; }), '');
  // 자료가 없는 날: 종목별 수급·오전장 대비·최근 거래일이 빠져도 규칙 위반은 아니다.
  assert.equal(broken(b => { delete b.flows; delete b.versus; delete b.days; b.themes.rows.forEach(t => delete t.days); b.market.rows.forEach(m => { delete m.days; delete m.streak; }); }), '');
});

test('마감: 숫자가 어긋나면 올리기 전 검사에 걸린다', () => {
  const broken = change => { const b = closeSample(); change(b); return noonNumbers(b, themesFile()).join('\n'); };
  assert.equal(broken(() => {}), '');
  assert.match(broken(b => { b.days.reverse(); }), /최근 거래일 목록/);
  assert.match(broken(b => { b.days[4] = '2026-12-02'; }), /최근 거래일 목록/);
  assert.match(broken(b => { b.market.rows[0].days[4] += 1; }), /시장 내부 코스피: 최근 거래일 등락의 마지막 값/);
  assert.match(broken(b => { b.market.rows[0].streak = -3; }), /연속 상승·하락 일수의 부호/);
  assert.match(broken(b => { b.themes.rows[0].days[4] += 1; }), /관심 테마 .*최근 거래일 등락의 마지막 값/);
  assert.match(broken(b => { b.themes.rows[0].days.pop(); }), /관심 테마 .*최근 거래일 등락의 마지막 값/);
  assert.match(broken(b => { b.groups.industry.all.reverse(); }), /세부 업종 전체 목록이 등락률 순서가 아닙니다/);
  assert.match(broken(b => { b.groups.industry.up[0].name = '없는업종'; }), /전체 목록에 없는 업종/);
  assert.match(broken(b => { b.groups.industry.up.shift(); }), /세부 업종 상위가 전체 목록의 앞쪽과 다릅니다/);
  assert.match(broken(b => { b.flows.frgn.buy.reverse(); }), /종목별 수급\(외국인\): 금액 순서/);
  assert.match(broken(b => { b.flows.inst.sell[0].inst = 5; }), /종목별 수급\(기관\): 순매수·순매도 구분/);
  assert.match(broken(b => { b.flows.both.buy[0].inst = -1; }), /종목별 수급\(동반\)/);
  assert.match(broken(b => { b.versus = {index: [{name: '코스피', noon: 5400, noon_pct: 1, close: 5500, close_pct: 3.17}]}; }), /오전장 대비 코스피: 마감 값/);
  assert.equal(broken(b => { const k = b.market.rows[0]; b.versus = {index: [{name: '코스피', noon: 5400, noon_pct: 1, close: k.value, close_pct: k.pct}]}; }), '');
});

// ---- 모닝 브리핑: 미국 증시 맵 ----
const withMap = () => Object.assign(sample(), {map: {image: 'briefs/maps/2026-12-02.webp', width: 1600, height: 744, name: 'S&P 500', source: 'FINVIZ',
  link: 'https://finviz.com/map.ashx?t=sec', trade_date: '2026-12-01', captured: '2026-12-02 06:58'}});

test('미국 증시 맵: 없어도 되고, 있으면 그림 경로·거래일·원본 링크가 맞아야 한다', () => {
  assert.equal(sample().map, undefined);
  assert.deepEqual(L.validate(withMap()), []);
  const bad = (change, word) => { const b = withMap(); change(b.map, b); assert.ok(L.validate(b).some(p => p.includes(word)), word + ' / ' + L.validate(b).join(' | ')); };
  bad(m => { m.image = 'briefs/maps/2026-12-01.webp'; }, '보고서 날짜');
  bad(m => { m.image = 'https://finviz.com/published/map.png'; }, '그림 경로');
  bad(m => { m.image = 'briefs/maps/../2026-12-02.webp'; }, '그림 경로');
  bad(m => { m.trade_date = '2026-11-30'; }, '거래일');
  bad(m => { m.link = 'http://finviz.com/map.ashx?t=sec'; }, '원본 링크');
  bad(m => { delete m.width; }, '그림 크기');
  bad(m => { m.source = ''; }, '출처');
  bad((m, b) => { b.map = 'briefs/maps/2026-12-02.webp'; }, '자료 형식');
});

test('미국 증시 맵: 올리기 전 검사는 그림 파일이 실제로 있고 WebP인지 본다', () => {
  const { mapFile } = require('./brief_tools/check.js');
  const os = require('node:os'), path = require('node:path');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'brief-map-'));
  const file = path.join(root, 'briefs', 'maps', '2026-12-02.webp');
  const webp = size => Buffer.concat([Buffer.from('RIFF'), Buffer.alloc(4), Buffer.from('WEBPVP8X'), Buffer.alloc(size - 16)]);
  assert.deepEqual(mapFile(sample(), root), []);                                   // 지도가 없는 브리핑은 볼 것이 없다
  assert.match(mapFile(withMap(), root)[0], /그림 파일이 없습니다/);
  fs.mkdirSync(path.dirname(file), {recursive: true});
  fs.writeFileSync(file, webp(2000));
  assert.match(mapFile(withMap(), root)[0], /파일 크기/);
  fs.writeFileSync(file, Buffer.alloc(60000, 1));
  assert.match(mapFile(withMap(), root)[0], /WebP 그림이 아닙니다/);
  fs.writeFileSync(file, webp(60000));
  assert.deepEqual(mapFile(withMap(), root), []);
  fs.rmSync(root, {recursive: true});
});
