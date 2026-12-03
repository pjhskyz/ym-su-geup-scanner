/* 브리핑 화면 두 개를 그린다.
   모닝 브리핑(#brief):   briefs/index.json · briefs/<날짜>.json
   오전장 브리핑(#noon):  briefs/noon/index.json · briefs/noon/<날짜>.json */
(function () {
  'use strict';
  const L = window.BriefLogic;

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const pct = (v, d = 2, suffix = '%') => `<span class="rs-${L.direction(v)}">${L.signed(v, d, suffix)}</span>`;
  const tag = kind => L.kindLabel(kind) ? `<span class="mb-tag mb-${esc(kind)}">${L.kindLabel(kind)}</span>` : '';
  const wait = status => status === 'quoted' ? `<span class="mb-wait" title="다른 자료에 적힌 내용을 옮긴 것으로, 이번 작성에서 원문을 다시 확인하지 못했습니다.">${L.statusLabel(status)}</span>` : '';
  const link = (url, label) => L.httpLink(url) ? `<a class="mb-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : '';
  const panel = (no, title, sub, body, cls = '') => `<section class="rs-panel mb-panel ${cls}"><div class="rs-panel-head"><div><h2><span class="mb-no">${no}</span>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div></div>${body}</section>`;
  const stock = (code, name) => `<button class="mb-stock" data-code="${esc(code)}" title="개별종목 화면에서 열기">${esc(name)}</button>`;
  const empty = text => `<div class="rs-empty">${esc(text)}</div>`;
  const MARKETS = {KOSPI: '코스피', KOSDAQ: '코스닥'};

  async function getJson(path) {
    const response = await fetch(path, {cache: 'no-store'});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  // ---- 두 화면이 함께 쓰는 조각 ----
  function legend() {
    return `<div class="mb-legend">${Object.keys(L.KINDS).map(k => tag(k)).join('')}<span class="mb-wait">재확인 대기</span><small>문장 앞의 표시는 확인된 사실, 언론·애널리스트의 해석, 작성자의 추론을 구분합니다. 확인하지 못한 것은 맨 아래에 모았습니다.</small></div>`;
  }
  function lines(rows, cls = '') {
    return `<ol class="mb-summary ${cls}">${(rows || []).map(s => `<li>${tag(s.kind)}<span>${esc(s.text)}</span></li>`).join('')}</ol>`;
  }
  function figureCards(list) {
    return `<div class="mb-figs">${(list || []).map(f => {
      const dir = L.direction(L.isNumber(f.pct) ? f.pct : f.change);
      const change = [L.isNumber(f.change) ? L.signed(f.change, f.change_unit === 'bp' ? 1 : 2, f.change_unit || '') : '', L.isNumber(f.pct) ? L.signed(f.pct) : ''].filter(Boolean).join(' · ');
      return `<div class="rs-card mb-fig" title="출처: ${esc(f.source)}"><div class="mb-fig-k">${esc(f.name)}${wait(f.status)}</div>
        <div class="mb-fig-v">${L.number(f.value, L.isNumber(f.digits) ? f.digits : 2)}${f.unit === '%' ? '%' : ''}</div>
        <div class="mb-fig-c rs-${dir}">${esc(change || '—')}</div><div class="mb-fig-n">${esc(f.note || '')}</div></div>`;
    }).join('')}</div>`;
  }
  function bar(value, max) {
    return `<div class="mb-bar"><div class="mb-bar-half mb-neg">${value < 0 ? `<i style="width:${L.barWidth(value, max).toFixed(1)}%"></i>` : ''}</div><div class="mb-bar-half mb-pos">${value > 0 ? `<i style="width:${L.barWidth(value, max).toFixed(1)}%"></i>` : ''}</div></div>`;
  }
  function newsList(rows, none) {
    return (rows || []).length ? rows.map(r => `<article class="mb-news"><h3>${esc(r.title)}</h3>
      <div class="mb-news-meta">${tag(r.kind)}${wait(r.status)}<span>${esc(L.shortDate(r.date))}</span><span>${esc(r.source || '')}</span>${link(r.link, '원문')}</div>
      <p>${esc(r.body || '')}</p>${r.react ? `<p class="mb-news-react"><em>가격 반응</em>${esc(r.react)}</p>` : ''}${r.note ? `<p class="mb-news-react"><em>의미</em>${esc(r.note)}</p>` : ''}</article>`).join('') : empty(none);
  }
  function calendarPanel(no, title, b) {
    const rows = (b.calendar || []).map(c => `<li><b>${esc(c.when)}</b><span>${esc(c.what)}</span><small>${esc(c.basis || '')}</small></li>`).join('');
    return panel(no, title, '시각은 한국시간입니다.', rows ? `<ul class="mb-cal">${rows}</ul>` : empty('확인된 일정이 없습니다.'), no === '' ? 'mb-nono' : '');
  }
  function basisPanel(no, b, foot) {
    const unverified = (b.unverified || []).map(t => `<li>${esc(t)}</li>`).join('');
    const list = b.sources || [];
    const sources = list.map(s => `<li><b>${link(s.url, s.name) || esc(s.name)}</b><span>${esc(s.what || '')}</span></li>`).join('');
    // 출처 목록은 접어 두고, 누르면 펼친다. 확인하지 못한 것은 항상 보인다.
    const fold = sources ? `<details class="mb-fold"><summary>출처 ${list.length}곳<small>눌러서 보기</small></summary><ul class="mb-list mb-src">${sources}</ul></details>` : '';
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">${no}</span>기준과 출처</h2></div></div>
      <div class="mb-sub">확인하지 못한 것</div>${unverified ? `<ul class="mb-list mb-unv">${unverified}</ul>` : empty('없습니다.')}
      ${fold}
      <p class="rs-foot">${esc(foot)}</p></section>`;
  }

  // ---- 모닝 브리핑 ----
  function hero(b) {
    return `<section class="mb-hero">
      <div class="mb-hero-top">${b.sample ? '<span class="mb-sample">견본</span>' : ''}<span>${esc(L.dateLabel(b.report_date))} 아침</span><span>미국 ${esc(L.shortDate(b.us_trade_date))} 마감</span><span>한국 ${esc(L.shortDate(b.kr_trade_date))} 마감</span></div>
      <h2>${esc(b.title)}</h2>${legend()}</section>`;
  }
  function sectors(b) {
    const s = b.sectors || {}, rows = s.rows || [], max = L.maxAbs(rows.map(r => r.d1));
    const line = (r, cls = '') => `<div class="mb-bar-row ${cls}"><div class="mb-bar-name">${esc(r.name)}${r.ticker && !cls ? `<small>${esc(r.ticker)}</small>` : ''}</div>
      ${bar(r.d1, max)}<div class="mb-bar-v">${pct(r.d1)}</div><div class="mb-bar-s">${pct(r.d5, 1)}</div><div class="mb-bar-s">${pct(r.d20, 1)}</div></div>`;
    const head = '<div class="mb-bar-row mb-bar-head"><div></div><div></div><div>1일</div><div>5일</div><div>20일</div></div>';
    const market = s.market ? line(s.market, 'mb-bar-market') : '';
    const etfs = b.themes && (b.themes.etfs || []).length ? `<div class="mb-sub mb-etf-title">테마 ETF 1일 등락</div><div class="mb-chips mb-etfs">${b.themes.etfs.map(e => `<span>${esc(e.name)} <small>${esc(e.ticker)}</small> ${pct(e.d1)}</span>`).join('')}</div>` : '';
    return panel(3, '미국 업종 등락', s.basis, `<div class="mb-bars">${head}${rows.map(r => line(r)).join('')}${market}</div>${etfs}`);
  }
  function themes(b) {
    const t = b.themes || {};
    const rows = (t.rows || []).map(r => `<div class="mb-theme"><div class="mb-theme-top"><b>${esc(r.name)}</b>${pct(r.d1)}</div>
      <div class="mb-chips">${(r.members || []).map(m => `<span>${esc(m[0])} ${pct(m[1])}</span>`).join('')}</div></div>`).join('');
    return panel('', '미국 테마 묶음', t.basis, `<div class="mb-themes">${rows}</div>`, 'mb-nono');
  }
  function korea(b) {
    const k = b.korea || {};
    const cards = (k.themes || []).map(t => {
      const stocks = (t.stocks || []).map(s => `<tr><td>${stock(s.code, s.name)}${s.basis === 'direct' ? (link(s.basis_link, '직접') || '<small class="mb-direct">직접</small>') : ''}</td>
        <td class="n">${pct(s.d1, 1)}</td><td class="n">${pct(s.d5, 1)}</td><td class="n"><span class="rs-${L.direction(s.inst)}">${L.eok(s.inst)}</span></td><td class="n"><span class="rs-${L.direction(s.frgn)}">${L.eok(s.frgn)}</span></td></tr>`).join('');
      const allBusiness = (t.stocks || []).every(s => s.basis !== 'direct');
      return `<div class="rs-card mb-kr"><h3>${esc(t.name)}</h3>
        <p class="mb-kr-us"><em>미국</em>${tag(t.us_kind)}${esc(t.us)}</p>
        <div class="mb-kr-table"><table class="rs-table"><thead><tr><th>한국 관련 종목</th><th class="n">전일</th><th class="n">5일</th><th class="n">기관</th><th class="n">외국인</th></tr></thead><tbody>${stocks}</tbody></table></div>
        <p class="mb-kr-read">${tag(t.read_kind)}${esc(t.read)}</p>
        <p class="mb-kr-check"><em>확인할 점</em>${esc(t.check)}</p>
        <p class="mb-kr-basis">${allBusiness ? '종목 근거: 사업 연관 기준(공급·수주 관계를 확인한 것은 아님)' : '“직접” 표시는 공시·발표로 관계를 확인한 종목, 나머지는 사업 연관 기준'}</p></div>`;
    }).join('');
    return panel(4, '한국 연결', k.basis, `<div class="mb-kr-grid">${cards}</div>`);
  }
  function movers(b) {
    const m = b.movers || {};
    const list = rows => (rows || []).length ? rows.map(r => `<div class="mb-mover"><div class="mb-mover-top"><div class="mb-mover-name"><b>${esc(r.name)}</b><small>${esc(r.ticker)} · ${esc(r.sector || '')}</small></div>
      <div class="mb-mover-num"><span>${L.number(r.close)}달러</span>${pct(r.pct)}<small>거래량 ${L.isNumber(r.volx) ? r.volx.toFixed(1) + '배' : '—'}</small></div></div>
      <p>${tag(r.why_kind)}${wait(r.status)}${esc(r.why)} ${link(r.link, '원문')}</p></div>`).join('') : empty('해당 종목이 없습니다.');
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">5</span>특징주</h2><p>${esc(m.basis || '')}</p></div></div>
      <div class="rs-grid rs-g2"><div><div class="mb-sub rs-up">상승</div>${list(m.up)}</div><div><div class="mb-sub rs-down">하락</div>${list(m.down)}</div></div></section>`;
  }
  function news(b) {
    const n = b.news || {};
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">6</span>뉴스</h2><p>시장 전체를 움직인 뉴스와 관심 주제(에너지·풍력, AI·데이터센터·전력) 뉴스를 나눴습니다.</p></div></div>
      <div class="rs-grid rs-g2"><div><div class="mb-sub">시장을 움직인 뉴스</div>${newsList(n.market, '해당 뉴스가 없습니다.')}</div><div><div class="mb-sub">관심 주제 뉴스</div>${newsList(n.topics, '해당 뉴스가 없습니다.')}</div></div></section>`;
  }
  function etf(b) {
    const e = b.etf || {};
    const go = e.link && e.link.tab ? `<button class="btn" data-mb-tab="${esc(e.link.tab)}">${esc(e.link.label || '화면 열기')}</button>` : '';
    return panel(8, 'ETF 점검', e.basis, `${lines(e.lines, 'mb-etf')}${go}`);
  }
  function morningBody(b) {
    return `${hero(b)}${panel(1, '30초 요약', '', lines(b.summary))}${panel(2, '핵심 수치', '출처는 맨 아래 9번에서 눌러 볼 수 있습니다.', figureCards(b.figures))}
      <div class="rs-grid rs-g2">${sectors(b)}${themes(b)}</div>${korea(b)}${movers(b)}${news(b)}
      <div class="rs-grid rs-g2">${calendarPanel(7, '오늘·이번 주 일정', b)}${etf(b)}</div>
      ${basisPanel(9, b, '이 브리핑은 투자 판단을 돕기 위한 정리이며 특정 종목을 사거나 팔라는 의견이 아닙니다. 가격은 정규장 종가 기준이며 시간외 거래는 넣지 않았습니다.')}`;
  }

  // ---- 오전장 브리핑 ----
  function noonHero(b) {
    const o = b.overnight;
    const over = o && o.text ? `<p class="mb-over"><em>간밤 미국장</em><span>${esc(o.text)}</span>${o.link && o.link.tab ? `<button class="mb-go" data-mb-tab="${esc(o.link.tab)}">${esc(o.link.label || '모닝 브리핑 열기')}</button>` : ''}</p>` : '';
    const note = b.note ? `<p class="mb-over mb-note"><em>알림</em><span>${esc(b.note)}</span></p>` : '';
    return `<section class="mb-hero">
      <div class="mb-hero-top">${b.sample ? '<span class="mb-sample">견본</span>' : ''}<span>${esc(L.dateLabel(b.report_date))} 오전장</span><span>${esc(b.asof)} 기준 장중 값</span></div>
      <h2>${esc(b.title)}</h2>${note}${over}${legend()}</section>`;
  }
  function noonMarket(b) {
    const m = b.market || {};
    const net = v => L.isNumber(v) ? `<span class="rs-${L.direction(v)}">${L.eok(v * 1e8)}</span>` : '—';
    const cnt = (v, limit) => L.isNumber(v) ? `${v.toLocaleString('ko-KR')}${L.isNumber(limit) && limit > 0 ? `<small>(${limit})</small>` : ''}` : '—';
    const cell = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    const cards = (m.rows || []).map(r => `<div class="rs-card mb-mkt"><h3>${esc(r.name)}<b>${L.number(r.value)}</b>${pct(r.pct)}</h3>
      <dl class="mb-kv">${cell('시가', L.number(r.open))}${cell('장중 고가', L.number(r.high))}${cell('장중 저가', L.number(r.low))}${cell('전일 종가', L.number(r.prev))}
        ${cell('거래대금', L.amount(r.turnover))}${cell('상승 종목', `<span class="rs-up">${cnt(r.up, r.limit_up)}</span>`)}${cell('하락 종목', `<span class="rs-down">${cnt(r.down, r.limit_down)}</span>`)}${cell('보합', cnt(r.flat))}
        ${cell('개인', net(r.indiv))}${cell('외국인', net(r.frgn))}${cell('기관', net(r.inst))}${cell('프로그램', net(r.program))}</dl></div>`).join('');
    return panel(3, '시장 내부', m.basis, `<div class="rs-grid rs-g2">${cards}</div>`);
  }
  function noonNews(b) {
    return panel(4, '오전 시장의 핵심 재료', '오전장을 움직인 것으로 확인된 재료입니다. 사실과 해석을 표시로 구분했습니다.', newsList((b.news || {}).market, '확인된 재료가 없습니다.'));
  }
  function noonSectors(b) {
    const s = b.sectors || {}, rows = s.rows || [], max = L.maxAbs(rows.map(r => r.d1));
    const head = '<div class="mb-bar-row mb-bar-head"><div></div><div></div><div>등락률</div><div>상승</div><div>하락</div></div>';
    const body = rows.map(r => `<div class="mb-bar-row"><div class="mb-bar-name">${esc(r.name)}</div>${bar(r.d1, max)}<div class="mb-bar-v">${pct(r.d1)}</div>
      <div class="mb-bar-s rs-up">${L.isNumber(r.up) ? r.up : '—'}</div><div class="mb-bar-s rs-down">${L.isNumber(r.down) ? r.down : '—'}</div></div>`).join('');
    return panel(5, '업종 등락', s.basis, `<div class="mb-bars">${head}${body}</div>`);
  }
  function noonGroups(b) {
    const g = b.groups || {};
    const list = rows => (rows || []).length ? rows.map(r => `<div class="mb-theme"><div class="mb-theme-top"><b>${esc(r.name)}</b>${pct(r.d1)}</div>
      <div class="mb-chips mb-etfs">${(r.leaders || []).map(l => `<span>${stock(l[0], l[1])} ${pct(l[2], 1)}</span>`).join('')}</div></div>`).join('') : empty('해당 없음');
    const block = (title, kind) => `<div><div class="mb-sub">${title}</div><div class="mb-updown"><div><div class="mb-sub rs-up">상승</div><div class="mb-themes">${list((g[kind] || {}).up)}</div></div>
      <div><div class="mb-sub rs-down">하락</div><div class="mb-themes">${list((g[kind] || {}).down)}</div></div></div></div>`;
    return panel(7, '업종·테마 상하위', g.basis, `<div class="mb-groups">${block('업종', 'industry')}${block('테마', 'theme')}</div>`);
  }
  function noonThemes(b) {
    const t = b.themes || {};
    const cards = (t.rows || []).map(r => `<div class="rs-card mb-kr mb-nt"><h3>${esc(r.name)}<span>${pct(r.d1)}</span></h3>
      <div class="mb-chips mb-etfs">${(r.stocks || []).map(s => `<span>${stock(s.code, s.name)} ${pct(s.pct, 1)}</span>`).join('')}</div>
      ${r.morning ? `<p class="mb-kr-check"><em>아침에 적은 확인할 점</em>${esc(r.morning)}</p>` : ''}
      ${r.read ? `<p class="mb-kr-read">${tag(r.read_kind)}${esc(r.read)}</p>` : ''}</div>`).join('');
    return panel(8, '관심 테마 점검', t.basis, cards ? `<div class="mb-kr-grid">${cards}</div>` : empty('자료가 없습니다.'));
  }
  function noonMovers(b) {
    const m = b.movers || {};
    const list = rows => (rows || []).length ? rows.map(r => `<div class="mb-mover"><div class="mb-mover-top"><div class="mb-mover-name"><b>${stock(r.code, r.name)}</b><small>${esc(MARKETS[r.market] || r.market || '')}${r.sector ? ' · ' + esc(r.sector) : ''}</small></div>
      <div class="mb-mover-num"><span>${L.number(r.price, 0)}원</span>${pct(r.pct)}<small>거래대금 ${L.amount(r.value)}</small></div></div>
      <p>${tag(r.why_kind)}${wait(r.status)}${esc(r.why)} ${link(r.link, '기사')}</p></div>`).join('') : empty('해당 종목이 없습니다.');
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">9</span>오전장 특징주</h2><p>${esc(m.basis || '')}</p></div></div>
      <div class="rs-grid rs-g2"><div><div class="mb-sub rs-up">상승</div>${list(m.up)}</div><div><div class="mb-sub rs-down">하락</div>${list(m.down)}</div></div></section>`;
  }
  function noonFlow(b) {
    const f = b.flow || {};
    const rows = (f.rows || []).map((r, i) => `<tr><td class="n">${i + 1}</td><td>${stock(r.code, r.name)}</td><td class="n">${L.number(r.price, 0)}</td><td class="n">${pct(r.pct)}</td><td class="n">${L.amount(r.value)}</td></tr>`).join('');
    return panel(6, '거래대금 상위', f.basis, rows ? `<div class="mb-tbl"><table class="rs-table"><thead><tr><th class="n">순위</th><th>종목</th><th class="n">현재가</th><th class="n">등락률</th><th class="n">거래대금</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('자료가 없습니다.'));
  }
  function noonReports(b) {
    const r = b.reports || {};
    const company = (r.company || []).map(x => `<li><b>${stock(x.code, x.name)}<small>${esc(x.broker)}</small></b><span>${link(x.link, x.title) || esc(x.title)}</span></li>`).join('');
    const strategy = (r.strategy || []).map(x => `<li><b><small>${esc(x.broker)}</small></b><span>${link(x.link, x.title) || esc(x.title)}</span></li>`).join('');
    return panel(10, '오늘 나온 증권사 리포트', r.basis, `<div class="mb-rep-cols"><div><div class="mb-sub">종목</div>${company ? `<ul class="mb-list mb-rep">${company}</ul>` : empty('오늘 날짜 리포트가 없습니다.')}</div>
      <div><div class="mb-sub">전략·시황</div>${strategy ? `<ul class="mb-list mb-rep">${strategy}</ul>` : empty('오늘 날짜 리포트가 없습니다.')}</div></div>`);
  }
  function noonBody(b) {
    return `${noonHero(b)}${panel(1, '오전장 3줄 요약', '', lines(b.summary))}${panel(2, '핵심 수치', '수집 시각의 장중 값입니다. 출처는 맨 아래 12번에서 눌러 볼 수 있습니다.', figureCards(b.figures))}
      ${noonMarket(b)}${noonNews(b)}<div class="rs-grid rs-g2">${noonSectors(b)}${noonFlow(b)}</div>${noonGroups(b)}${noonThemes(b)}${noonMovers(b)}${noonReports(b)}
      <div class="rs-grid rs-g2">${panel(11, '오후장 관전 포인트', '오전 값에서 정한 기준선과 오후에 확인할 것입니다.', lines(b.afternoon))}${calendarPanel('', '오후·오늘 밤 일정', b)}</div>
      ${basisPanel(12, b, '이 브리핑은 투자 판단을 돕기 위한 정리이며 특정 종목을 사거나 팔라는 의견이 아닙니다. 모든 값은 수집 시각의 장중 값이어서 마감 값과 다르고, 투자자별·프로그램 순매수는 잠정치입니다.')}`;
  }

  // ---- 화면 틀: 날짜 고르기, 불러오기, 누르기 ----
  function screen(config) {
    const state = {id: null}, cache = {index: null, briefs: {}};
    let root = null, token = 0;

    function controls(items, current, note) {
      const options = items.map(i => `<option value="${esc(i.id)}"${i.id === current ? ' selected' : ''}>${esc(L.dateLabel(i.date))}${i.sample ? ' · 견본' : ''}</option>`).join('');
      return `<div class="controls"><div class="title-block"><h1>${config.title}</h1></div>
        ${items.length ? `<select class="mb-date" id="${config.select}" aria-label="브리핑 날짜">${options}</select>` : ''}${note || ''}
        <span class="spacer"></span><button class="btn" data-mb="reload">새로 확인</button></div>`;
    }
    function paint(items, brief, note) {
      const problems = config.validate(brief);
      const warn = problems.length ? `<span class="basis mb-problem" title="${esc(problems.join('\n'))}">작성 규칙 점검 ${problems.length}건</span>` : '';
      root.innerHTML = controls(items, brief.id, (note || '') + warn) + `<div class="rs-wrap mb">${config.body(brief)}</div>`;
    }
    function fail(items, message) {
      root.innerHTML = controls(items, state.id, '') + `<div class="rs-wrap">${empty(message)}</div>`;
    }
    async function render(force) {
      if (!root) return;
      if (!L) { root.innerHTML = '<div class="rs-empty">brief_logic.js를 불러오지 못했습니다.</div>'; return; }
      const mine = ++token;
      if (!root.innerHTML) root.innerHTML = controls([], null, '') + '<div class="rs-wrap"><div class="rs-empty">불러오는 중…</div></div>';
      let items = cache.index || [], indexError = '';
      if (force || !cache.index) {
        try { items = cache.index = L.sortIndex((await getJson(`${config.dir}/index.json`)).items); }
        catch (error) { indexError = error.message; }
      }
      if (mine !== token) return;
      const chosen = L.pick(items, state.id);
      if (!chosen) return fail(items, indexError ? `브리핑 목록을 불러오지 못했습니다(${indexError}).` : config.none);
      state.id = chosen.id;
      let brief = cache.briefs[chosen.id], briefError = '';
      if (force || !brief) {
        try {
          if (!L.isDate(chosen.id)) throw new Error('날짜 형식 오류');
          brief = cache.briefs[chosen.id] = await getJson(`${config.dir}/${chosen.id}.json`);
        } catch (error) { briefError = error.message; }
      }
      if (mine !== token) return;
      if (!brief) return fail(items, `${L.dateLabel(chosen.date)} 브리핑을 불러오지 못했습니다(${briefError}).`);
      const failed = indexError || briefError;
      paint(items, brief, failed ? `<span class="basis mb-problem">새로 불러오지 못해 직전에 본 내용을 표시합니다(${esc(failed)})</span>` : '');
    }
    function onClick(event) {
      const t = event.target.closest('button');
      if (!t || !root.contains(t)) return;
      if (t.dataset.mb === 'reload') return render(true);
      if (t.dataset.mbTab) { const nav = document.querySelector(`#nav button[data-tab="${t.dataset.mbTab}"]`); if (nav) nav.click(); return; }
      if (t.dataset.code && typeof window.openStockByCode === 'function') window.openStockByCode(t.dataset.code);
    }
    function onChange(event) {
      if (event.target.id !== config.select) return;
      state.id = event.target.value;
      render(false);
    }
    return {
      mount() {
        if (!root) {
          root = document.getElementById(config.view);
          if (!root) return;
          root.addEventListener('click', onClick);
          root.addEventListener('change', onChange);
        }
        return render(false);
      },
      reload() { return render(true); },
    };
  }

  window.MorningBrief = screen({view: 'view-brief', title: '모닝 브리핑', dir: 'briefs', select: 'mbDate', body: morningBody,
    validate: b => L.validate(b), none: '아직 올라온 브리핑이 없습니다.'});
  window.NoonBrief = screen({view: 'view-noon', title: '오전장 브리핑', dir: 'briefs/noon', select: 'nbDate', body: noonBody,
    validate: b => L.validateNoon(b), none: '아직 올라온 오전장 브리핑이 없습니다. 평일 낮 12시 무렵에 올라옵니다.'});
})();
