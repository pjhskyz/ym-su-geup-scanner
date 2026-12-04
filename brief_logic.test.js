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
  assert.match(broken(b => { b.flows.inst.buy[0].inst_ratio = '1.2%'; }), /시가총액 대비 비율이 숫자가 아닙니다/);
  // 비율이 없는 예전 자료(금액만 있는 표)도 화면 규칙 위반은 아니다. 올리기 전 검사가 따로 막는다.
  assert.equal(broken(b => { ['frgn', 'inst', 'both'].forEach(k => ['buy', 'sell'].forEach(side => b.flows[k][side].forEach(r => { delete r.cap; delete r.frgn_ratio; delete r.inst_ratio; }))); }), '');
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
  // 종목별 수급: 순위는 시가총액 대비 순매수 비율(금액 ÷ 시가총액) 순
  assert.match(broken(b => { b.flows.frgn.buy.reverse(); }), /종목별 수급\(외국인\): 시가총액 대비 비율 순서가 아닙니다/);
  assert.match(broken(b => { b.flows.both.sell.reverse(); }), /종목별 수급\(동반\): 시가총액 대비 비율 순서가 아닙니다/);
  assert.match(broken(b => { b.flows.inst.sell[0].inst = 5e8; }), /종목별 수급\(기관\): 순매수·순매도 구분/);
  assert.match(broken(b => { b.flows.both.buy[0].inst = -1e8; }), /종목별 수급\(동반\)/);
  assert.match(broken(b => { const rows = b.flows.frgn.buy; rows.sort((x, y) => y.frgn - x.frgn); }), /시가총액 대비 비율 순서가 아닙니다/);   // 금액 순으로 놓으면 걸린다
  assert.match(broken(b => { b.flows.frgn.buy[0].frgn_ratio += 0.02; }), /종목별 수급\(외국인\) .*시가총액 대비 비율이 금액과 맞지 않습니다/);
  assert.match(broken(b => { delete b.flows.inst.buy[2].cap; }), /종목별 수급\(기관\): 시가총액이나 시가총액 대비 비율이 없습니다/);
  assert.match(broken(b => { delete b.flows.both.buy[0].inst_ratio; }), /종목별 수급\(동반\): 시가총액이나 시가총액 대비 비율이 없습니다/);
  assert.match(broken(b => { const r = b.flows.frgn.sell[b.flows.frgn.sell.length - 1]; r.frgn = -0.9e8; r.frgn_ratio = Math.round(r.frgn / r.cap * 10000) / 100; }), /종목별 수급\(외국인\) .*금액이 1억 원 미만입니다/);
  assert.match(broken(b => { const r = b.flows.both.buy[b.flows.both.buy.length - 1]; r.inst = 0.5e8; r.inst_ratio = Math.round(r.inst / r.cap * 10000) / 100; }), /종목별 수급\(동반\) .*금액이 1억 원 미만입니다/);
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

// ---- 한국장 브리핑: 지수 장중 흐름 그래프 ----
// 09:00부터 1분 간격으로 값을 주면 그래프 자료 한 줄을 만든다(시각을 주지 않은 고가·저가는 값만).
const flowRow = (values, prev, extra = {}) => {
  const known = values.filter(v => v !== null), last = known[known.length - 1], end = 9 * 60 + values.length - 1;
  return {id: 'kospi', name: '코스피', from: '09:00', to: `${String(Math.floor(end / 60)).padStart(2, '0')}:${String(end % 60).padStart(2, '0')}`, prev,
    value: last, pct: Math.round((last / prev - 1) * 10000) / 100, open: values[0], high: {value: Math.max(...known)}, low: {value: Math.min(...known)}, values, ...extra};
};
const ramp = (count, from, to) => Array.from({length: count}, (_, k) => Math.round((from + (to - from) * k / (count - 1)) * 100) / 100);
const coords = line => line.slice(1).split('L').map(p => p.split(' ').map(Number));

test('장중 흐름: 선은 왼쪽 끝(개장)에서 오른쪽 끝(기준 시각)까지, 높은 값이 위로 간다', () => {
  const c = L.flowChart(flowRow([...ramp(91, 101, 104), ...ramp(90, 103.9, 99)], 100));   // 09:00~12:00, 오르다가 전일 종가 아래로
  assert.equal(c.from, '09:00');
  assert.equal(c.to, '12:00');
  const xy = coords(c.line);
  assert.equal(xy.length, 181);
  assert.deepEqual([xy[0][0], xy[180][0]], [0, 1000]);
  assert.ok(xy.every(p => p[1] >= 160 - 0.1 && p[1] <= 840 + 0.1));           // 위아래에 글자 자리를 남긴다
  assert.equal(Math.min(...xy.map(p => p[1])), 160);                          // 가장 높은 값이 맨 위
  assert.equal(xy[180][1], 840);                                              // 가장 낮은 값(마지막)이 맨 아래
  assert.ok(c.baseY > xy[0][1] && c.baseY < xy[180][1]);                      // 전일 종가는 시가보다 아래, 마지막 값보다 위
  assert.equal(c.baseY, 704);                                                 // 160 + 680 × (104 − 100) ÷ 5
  assert.equal(c.area, `${c.line}L1000 704L0 704Z`);
  assert.deepEqual(c.end, {x: 1000, y: 840});
  assert.equal(c.dir, 'down');
  assert.equal(c.prevOut, '');
  assert.equal(L.flowChart(flowRow(ramp(60, 100, 101), 100)).dir, 'up');
});

test('장중 흐름: 전일 종가가 너무 멀면 기준선을 빼고 어느 쪽 밖인지 알려 준다', () => {
  const up = L.flowChart(flowRow(ramp(120, 110, 111), 100));                  // 10% 뛰어 시작해 1% 범위에서만 움직인 날
  assert.equal(up.baseY, null);
  assert.equal(up.baseLabel, null);
  assert.equal(up.area, '');
  assert.equal(up.prevOut, 'below');
  assert.equal(up.dir, 'up');
  assert.deepEqual(coords(up.line)[0], [0, 840]);                             // 기준선이 없으면 선이 높이를 다 쓴다
  assert.equal(L.flowChart(flowRow(ramp(120, 90, 89), 100)).prevOut, 'above');
  // 범위의 3배까지는 기준선을 그린다
  assert.notEqual(L.flowChart(flowRow(ramp(120, 102, 103), 100)).baseY, null);
  assert.equal(L.flowChart(flowRow(ramp(120, 102.1, 103.1), 100)).baseY, null);
});

test('장중 흐름: 시간 눈금은 정시마다, 글자는 양 끝과 겹치지 않는 것만', () => {
  const noon = L.flowChart(flowRow(ramp(162, 100, 101), 100));               // 09:00~11:41
  assert.equal(noon.to, '11:41');
  assert.deepEqual(noon.ticks, [{x: 372.7, label: '10:00', labeled: true}, {x: 745.3, label: '11:00', labeled: true}]);
  const day = L.flowChart(flowRow(ramp(391, 100, 101), 100));                // 09:00~15:30
  assert.equal(day.to, '15:30');
  assert.deepEqual(day.ticks.map(t => t.label), ['10:00', '11:00', '12:00', '13:00', '14:00', '15:00']);
  assert.deepEqual(day.ticks.filter(t => t.labeled).map(t => t.label), ['11:00', '13:00']);   // 길면 두 시간마다, 15:00 은 끝 글자와 겹쳐 뺀다
  const late = L.flowChart(flowRow(ramp(391, 100, 101), 100, {from: '10:00', to: '16:30'}));  // 한 시간 늦게 연 날
  assert.deepEqual([late.from, late.to], ['10:00', '16:30']);
  assert.deepEqual(late.ticks.filter(t => t.labeled).map(t => t.label), ['12:00', '14:00']);
  assert.deepEqual(L.flowChart(flowRow(ramp(50, 100, 101), 100)).ticks, []);                  // 09:49 에 끝나면 정시가 없다
});

test('장중 흐름: 고가·저가 점은 시각을 아는 것만, 가장자리에서는 글자를 안쪽으로 붙인다', () => {
  const values = [...ramp(91, 101, 104), ...ramp(90, 103.9, 99)];
  const c = L.flowChart(flowRow(values, 100, {high: {value: 104.2, time: '10:30'}, low: {value: 98.9, time: '11:59'}}));
  assert.deepEqual(c.high, {x: 502.8, y: 160, align: 'center'});              // 10:30 의 1분 가운데, 고가가 맨 위
  assert.deepEqual(c.low, {x: 997.2, y: 840, align: 'right'});
  const early = L.flowChart(flowRow(values, 100, {high: {value: 104.2, time: '09:03'}, low: {value: 98.9}}));
  assert.equal(early.high.align, 'left');
  assert.equal(early.low, null);                                              // 시각이 없으면 점을 찍지 않는다
  assert.equal(L.flowChart(flowRow(values, 100, {high: {value: 104.2, time: '13:00'}})).high, null);   // 그래프 범위 밖 시각
});

test('장중 흐름: 전일 종가 이름표는 선과 고가·저가 글자를 피해 놓는다', () => {
  const above = L.flowChart(flowRow(ramp(181, 100.5, 103), 100));            // 하루 내내 전일 종가 위
  assert.deepEqual(above.baseLabel, {x: 0, anchor: 'left', below: true});    // 선이 없는 아래쪽, 왼쪽 끝
  const below = L.flowChart(flowRow(ramp(181, 99.5, 97), 100));              // 하루 내내 아래
  assert.equal(below.baseLabel.below, false);
  const fading = L.flowChart(flowRow([...ramp(120, 100.1, 103), ...ramp(61, 103, 101.5)], 100));   // 전일 종가 근처에서 출발해 위에서 끝남
  assert.equal(fading.baseLabel.below, true);
  const low = L.flowChart(flowRow(ramp(181, 100.02, 103), 100, {low: {value: 100.01, time: '09:00'}}));   // 저가 글자가 왼쪽 아래를 차지
  assert.ok(low.baseLabel.x >= 360 || low.baseLabel.anchor === 'right');
});

test('장중 흐름: 빈 분은 건너뛰어 잇고, 그릴 수 없는 자료는 그리지 않는다', () => {
  const values = ramp(61, 100, 103);
  values[10] = null; values[11] = null;
  const c = L.flowChart(flowRow(values, 100));
  assert.equal(coords(c.line).length, 59);
  assert.equal(c.to, '10:00');
  assert.equal(L.flowChart(null), null);
  assert.equal(L.flowChart({}), null);
  assert.equal(L.flowChart(flowRow([100], 100)), null);
  assert.equal(L.flowChart(flowRow(ramp(61, 100, 103), 0)), null);
  assert.equal(L.flowChart({...flowRow(ramp(61, 100, 103), 100), from: '9시'}), null);
  assert.equal(L.flowChart(flowRow([null, 100, 101], 100)), null);            // 시가가 없다
  const flat = L.flowChart(flowRow(ramp(61, 100, 100), 100));                 // 전혀 움직이지 않은 선도 그려진다
  assert.ok(coords(flat.line).every(p => Number.isFinite(p[0]) && Number.isFinite(p[1])));
});

test('장중 흐름: 견본 두 개의 그래프 자료는 시장 내부의 값과 맞는다', () => {
  [[noonSample(), '15:08', 369], [closeSample(), '15:30', 391]].forEach(([brief, to, count]) => {
    const rows = brief.intraday.rows;
    assert.deepEqual(rows.map(r => r.id), ['kospi', 'kosdaq']);
    rows.forEach((r, i) => {
      const m = brief.market.rows[i], c = L.flowChart(r);
      assert.deepEqual([r.from, r.to, r.values.length], ['09:00', to, count]);
      assert.deepEqual([r.values[0], r.values[count - 1], r.prev, r.high.value, r.low.value], [m.open, m.value, m.prev, m.high, m.low]);
      assert.ok(Math.max(...r.values) <= m.high && Math.min(...r.values) >= m.low);
      assert.deepEqual([c.from, c.to, c.dir, c.prevOut], ['09:00', to, 'up', '']);
      assert.ok(c.high && c.low && c.baseLabel);
    });
    assert.deepEqual(rows[0].high, {value: 5548.02, pct: 3.72, time: '13:56'});   // 12/3 코스피 고가는 13:56
  });
});

test('장중 흐름: 없어도 되고, 있으면 시각과 값이 서로 맞아야 한다', () => {
  const without = noonSample();
  delete without.intraday;
  assert.deepEqual(L.validateNoon(without), []);
  assert.deepEqual(checkBrief(without, themesFile()), []);
  const broken = (change, make = noonSample, validate = L.validateNoon) => { const b = make(); change(b.intraday.rows[0], b); return validate(b).join('\n'); };
  assert.match(broken((r, b) => { b.intraday = {rows: []}; }), /장중 흐름: 자료 형식/);
  assert.match(broken(r => { r.id = 'nikkei'; }), /시장 내부에 없는 지수/);
  assert.match(broken(r => { r.prev = 0; }), /전일 종가·시가·지수 값이 없습니다/);
  assert.match(broken(r => { r.value += 1; }), /시장 내부의 지수 값과 다릅니다/);
  assert.match(broken(r => { r.values = r.values.slice(0, 5); }), /너무 적거나 빈 곳이 많습니다/);
  assert.match(broken(r => { r.values.fill(null, 10, 80); }), /너무 적거나 빈 곳이 많습니다/);
  assert.match(broken(r => { r.values[7] = '5400'; }), /숫자가 아닌 값/);
  assert.match(broken(r => { r.values[7] = -1; }), /숫자가 아닌 값/);
  assert.match(broken(r => { r.from = '9시'; }), /시작·끝 시각이 없습니다/);
  assert.match(broken(r => { r.values.pop(); }), /값의 개수가 시작·끝 시각과 맞지 않습니다/);
  assert.match(broken(r => { r.values[0] += 1; }), /첫 값이 시가와 다릅니다/);
  assert.match(broken(r => { r.values[r.values.length - 1] -= 1; }), /마지막 값이 지수 값과 다릅니다/);
  assert.match(broken((r, b) => { b.asof = '15:09'; }), /끝 시각이 기준 시각과 다릅니다/);
  assert.match(broken(r => { r.high.value += 1; }), /고가가 시장 내부의 값과 다릅니다/);
  assert.match(broken(r => { delete r.low; }), /저가가 시장 내부의 값과 다릅니다/);
  assert.match(broken(r => { r.high.time = '15:20'; }), /고가 시각이 그래프 범위 밖/);
  assert.match(broken(r => { r.values[100] = r.high.value + 1; }), /선이 고가·저가 범위를 벗어납니다/);
  // 마감은 정규장 마감 시각까지라 기준 시각과 견주지 않는다. 그 밖의 검사는 같다.
  assert.deepEqual(L.validateClose(closeSample()), []);
  assert.match(broken(r => { r.values[0] += 1; }, closeSample, L.validateClose), /첫 값이 시가와 다릅니다/);
  // 시각 없이 값만 있는 고가·저가는 괜찮다(그 값이 찍힌 1분을 찾지 못한 날).
  assert.equal(broken(r => { delete r.high.time; delete r.low.time; }), '');
});

test('장중 흐름: 괄호에 적는 등락률이 전일 종가와 어긋나면 올리기 전 검사에 걸린다', () => {
  const broken = change => { const b = noonSample(); change(b.intraday.rows[0]); return checkBrief(b, themesFile()).join('\n'); };
  assert.equal(broken(() => {}), '');
  assert.match(broken(r => { r.high.pct += 0.1; }), /장중 흐름 코스피: 고가 등락률이 맞지 않습니다/);
  assert.match(broken(r => { r.low.pct = -r.low.pct; }), /저가 등락률/);
  assert.match(broken(r => { r.open_pct += 0.05; }), /시가 등락률/);
  assert.match(broken(r => { r.change += 0.5; }), /등락이 전일 종가와 맞지 않습니다/);
});

test('종목별 수급: 견본과 오늘 마감 브리핑의 표는 시가총액 대비 비율 순이다', () => {
  ['2026-12-03', '2026-12-04'].forEach(day => {
    const brief = JSON.parse(fs.readFileSync(`${__dirname}/briefs/close/${day}.json`, 'utf8'));
    const f = brief.flows;
    assert.match(f.basis, /시가총액 대비 순매수 비율\(순매수 금액 ÷ 시가총액\)이 큰 순서/);
    [['frgn', r => r.frgn], ['inst', r => r.inst], ['both', r => r.frgn + r.inst]].forEach(([key, value]) => {
      const share = r => value(r) / r.cap;
      assert.ok(f[key].buy.length > 0 && f[key].buy.length <= 8 && f[key].sell.length <= 5, `${day} ${key}`);
      assert.ok(f[key].buy.every((r, i, rows) => share(r) > 0 && (!i || share(rows[i - 1]) >= share(r))), `${day} ${key} 순매수 순서`);
      assert.ok(f[key].sell.every((r, i, rows) => share(r) < 0 && (!i || share(rows[i - 1]) <= share(r))), `${day} ${key} 순매도 순서`);
    });
    assert.ok([...f.both.buy, ...f.both.sell].every(r => Math.abs(r.frgn) >= 1e8 && Math.abs(r.inst) >= 1e8 && r.frgn * r.inst > 0), `${day} 동반`);
    assert.deepEqual(noonNumbers(brief, themesFile()).filter(line => /종목별 수급/.test(line)), []);
  });
});
