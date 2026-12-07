/* 브리핑 화면 두 개를 그린다.
   모닝 브리핑(#brief):  briefs/index.json · briefs/<날짜>.json
   한국장 브리핑: 한 탭 안에서 오전장과 마감을 바꿔 본다.
     오전장(#noon):  briefs/noon/index.json · briefs/noon/<날짜>.json
     마감(#close):   briefs/close/index.json · briefs/close/<날짜>.json */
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
  const netEok = v => L.isNumber(v) ? `<span class="rs-${L.direction(v)}">${L.eok(v * 1e8)}</span>` : '—';   // 억 원 단위 값
  const netWon = v => L.isNumber(v) ? `<span class="rs-${L.direction(v)}">${L.eok(v)}</span>` : '—';         // 원 단위 값

  async function getJson(path) {
    const response = await fetch(path, {cache: 'no-store'});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  // ---- 두 화면이 함께 쓰는 조각 ----
  function legend() {
    return `<div class="mb-legend">${Object.keys(L.KINDS).map(k => tag(k)).join('')}<span class="mb-wait">재확인 대기</span><small>문장 앞의 표시는 확인된 사실, 언론·애널리스트의 해석, 작성자의 추론을 구분합니다. 확인하지 못한 것은 맨 아래 "기준과 출처"에 모았습니다(누르면 펼쳐집니다).</small></div>`;
  }
  function lines(rows, cls = '') {
    return `<ol class="mb-summary ${cls}">${(rows || []).map(s => `<li>${tag(s.kind)}<span>${esc(s.text)}</span></li>`).join('')}</ol>`;
  }
  function figureCards(list, cls = '') {
    return `<div class="mb-figs ${cls}">${(list || []).map(f => {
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
  // 맨 아래 "기준과 출처"는 접어 두고, 누르면 펼친다. 접힌 줄에 확인하지 못한 것과 출처의 개수를 적어 둔다.
  function basisPanel(no, b, foot) {
    const notes = b.unverified || [], list = b.sources || [];
    const unverified = notes.map(t => `<li>${esc(t)}</li>`).join('');
    const sources = list.map(s => `<li><b>${link(s.url, s.name) || esc(s.name)}</b><span>${esc(s.what || '')}</span></li>`).join('');
    return `<section class="rs-panel mb-panel mb-basis"><details class="mb-fold">
      <summary><h2><span class="mb-no">${no}</span>기준과 출처</h2><small>확인하지 못한 것 ${notes.length}건 · 출처 ${list.length}곳 · 눌러서 보기</small></summary>
      <div class="mb-fold-body"><div class="mb-sub">확인하지 못한 것</div>${unverified ? `<ul class="mb-list mb-unv">${unverified}</ul>` : empty('없습니다.')}
      <div class="mb-sub mb-gap">출처</div>${sources ? `<ul class="mb-list mb-src">${sources}</ul>` : empty('없습니다.')}
      <p class="rs-foot">${esc(foot)}</p></div></details></section>`;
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
  // 핵심 수치 아래의 미국 증시 맵. 브라우저로 캡처한 날에만 자료에 들어 있고, 없으면 구역을 그리지 않는다.
  function marketMap(b) {
    const m = b.map;
    if (!m || !m.image) return '';
    const taken = m.captured ? ` · 캡처 ${L.shortDate(String(m.captured).slice(0, 10))} ${String(m.captured).slice(11)}` : '';
    const basis = `${m.source} · ${m.name} · ${L.shortDate(m.trade_date)} 종가 기준${taken}`;
    return panel('', '미국 증시 맵', `${m.source}의 ${m.name} 지도입니다. 칸의 크기는 시가총액, 색은 하루 등락률입니다. 그림을 누르면 크게 봅니다.`,
      `<figure class="mb-map"><a href="${esc(m.image)}" target="_blank" rel="noopener noreferrer" title="크게 보기"><img src="${esc(m.image)}" width="${Number(m.width) || 1600}" height="${Number(m.height) || 744}" alt="${esc(`${m.source} ${m.name} 지도, ${L.shortDate(m.trade_date)} 종가 기준`)}" loading="lazy"></a>
        <figcaption><span>${esc(basis)}</span>${link(m.link, `${m.source} 원본 지도 열기`)}</figcaption></figure>`, 'mb-nono');
  }
  function morningBody(b) {
    return `${hero(b)}${panel(1, '30초 요약', '', lines(b.summary))}${panel(2, '핵심 수치', '출처는 맨 아래 9번을 누르면 나옵니다.', figureCards(b.figures))}${marketMap(b)}
      <div class="rs-grid rs-g2">${sectors(b)}${themes(b)}</div>${korea(b)}${movers(b)}${news(b)}
      <div class="rs-grid rs-g2">${calendarPanel(7, '오늘·이번 주 일정', b)}${etf(b)}</div>
      ${basisPanel(9, b, '이 브리핑은 투자 판단을 돕기 위한 정리이며 특정 종목을 사거나 팔라는 의견이 아닙니다. 가격은 정규장 종가 기준이며 시간외 거래는 넣지 않았습니다.')}`;
  }

  // ---- 한국장 브리핑(오전장·마감)이 함께 쓰는 구역 ----
  // 최근 거래일 등락을 작은 칸으로 보여 준다. 맨 오른쪽이 오늘이다.
  function dayStrip(values, days) {
    if (!Array.isArray(values) || !values.length) return '';
    return `<div class="mb-days" style="grid-template-columns:repeat(${values.length},minmax(0,1fr))">${values.map((v, i) =>
      `<i class="rs-${L.direction(v)}"><small>${esc(days && days[i] ? L.shortDate(days[i]) : '')}</small>${L.isNumber(v) ? L.signed(v, 1, '') : '—'}</i>`).join('')}</div>`;
  }
  // 장중 흐름: 개장부터 기준 시각까지 지수의 1분 단위 선. 선은 SVG(가로·세로를 따로 늘림), 글자와 점은 그 위에 %로 얹는다.
  let flowSeq = 0;
  function flowCard(r, close) {
    const c = L.flowChart(r);
    if (!c) return '';
    const id = `mbFlow${++flowSeq}`, at = v => (v / 10).toFixed(2) + '%', dir = c.dir === 'down' ? 'down' : 'up';
    const paint = c.baseY == null ? '' : `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="1000"><stop class="mb-flow-su" offset="${(c.baseY / 1000).toFixed(4)}"/><stop class="mb-flow-sd" offset="${(c.baseY / 1000).toFixed(4)}"/></linearGradient></defs>`;
    const svg = `<svg class="mb-flow-svg${c.baseY == null ? ' rs-' + dir : ''}" viewBox="0 0 1000 1000" preserveAspectRatio="none" aria-hidden="true">${paint}
      ${c.area ? `<path class="mb-flow-area" d="${c.area}" fill="url(#${id})"/>` : ''}<path class="mb-flow-line" d="${c.line}"${c.baseY == null ? '' : ` style="stroke:url(#${id})"`}/></svg>`;
    const grid = c.ticks.map(t => `<i class="mb-flow-grid" style="left:${at(t.x)}"></i>`).join('');
    const base = c.baseY == null ? '' : `<i class="mb-flow-base" style="top:${at(c.baseY)}"></i>${c.baseLabel ? `<span class="mb-flow-basek${c.baseLabel.below ? ' mb-below' : ''}" style="top:${at(c.baseY)};${c.baseLabel.anchor === 'right' ? 'right:0' : 'left:' + at(c.baseLabel.x)}">전일 종가 ${L.number(r.prev)}</span>` : ''}`;
    // 고가·저가가 맨 끝(기준 시각) 바로 옆이면 끝점과 겹치므로 작은 점은 빼고 글자만 둔다.
    const mark = (m, point, label, cls) => point ? `${point.x > 965 ? '' : `<i class="mb-flow-dot rs-${L.direction(m.pct)}" style="left:${at(point.x)};top:${at(point.y)}"></i>`}<span class="mb-flow-tag mb-${cls} mb-${point.align}" style="left:${at(point.x)};top:${at(point.y)}">${label} ${L.number(m.value)}</span>` : '';
    const axis = `<span class="mb-left">${esc(c.from)}</span>${c.ticks.filter(t => t.labeled).map(t => `<span style="left:${at(t.x)}">${esc(t.label)}</span>`).join('')}<span class="mb-right">${esc(c.to)}</span>`;
    const when = m => m && m.time ? ` · ${esc(m.time)}` : '';
    const foot = [`시가 ${pct(r.open_pct)}`, `고가 ${pct((r.high || {}).pct)}<small>${when(r.high)}</small>`, `저가 ${pct((r.low || {}).pct)}<small>${when(r.low)}</small>`,
      c.prevOut ? `전일 종가 ${L.number(r.prev)}<small> · 그래프 ${c.prevOut === 'below' ? '아래' : '위'}쪽 밖</small>` : ''].filter(Boolean).map(t => `<span>${t}</span>`).join('');
    const said = `${r.name} ${close ? '하루' : '장중'} 흐름. 전일 종가 ${L.number(r.prev)}, 시가 ${L.number(r.open)}, 고가 ${L.number((r.high || {}).value)}${r.high && r.high.time ? `(${r.high.time})` : ''}, 저가 ${L.number((r.low || {}).value)}${r.low && r.low.time ? `(${r.low.time})` : ''}, ${c.to} ${L.number(r.value)}(${L.signed(r.pct)}).`;
    return `<div class="rs-card mb-flow"><h3>${esc(r.name)}<b>${L.number(r.value)}</b><span class="rs-${L.direction(r.pct)}">${L.isNumber(r.change) ? L.signed(r.change, 2, '') + ' · ' : ''}${L.signed(r.pct)}</span></h3>
      <div class="mb-flow-plot" role="img" aria-label="${esc(said)}">${grid}${base}${svg}${mark(r.high, c.high, '고가', 'hi')}${mark(r.low, c.low, '저가', 'lo')}<i class="mb-flow-dot mb-flow-end rs-${dir}" style="left:100%;top:${at(c.end.y)}"></i></div>
      <div class="mb-flow-axis">${axis}</div><div class="mb-flow-foot">${foot}</div></div>`;
  }
  // 핵심 수치: 장중 흐름 그래프가 있는 지수는 그래프 카드가 값·등락을 보여 주므로 작은 카드에서는 뺀다.
  function krFigures(b, close) {
    const flow = b.intraday || {}, cards = (flow.rows || []).map(r => ({id: r.id, html: flowCard(r, close)})).filter(c => c.html);
    if (!cards.length) return figureCards(b.figures);
    const shown = new Set(cards.map(c => c.id));
    return `<div class="rs-grid rs-g2 mb-flows-row">${cards.map(c => c.html).join('')}</div>${flow.basis ? `<p class="mb-flow-note">${esc(flow.basis)}</p>` : ''}
      ${figureCards((b.figures || []).filter(f => !shown.has(f.id)), 'mb-figs-fit')}`;
  }
  function krHero(b, close) {
    const o = b.overnight;
    const over = o && o.text ? `<p class="mb-over"><em>간밤 미국장</em><span>${esc(o.text)}</span>${o.link && o.link.tab ? `<button class="mb-go" data-mb-tab="${esc(o.link.tab)}">${esc(o.link.label || '모닝 브리핑 열기')}</button>` : ''}</p>` : '';
    const note = b.note ? `<p class="mb-over mb-note"><em>알림</em><span>${esc(b.note)}</span></p>` : '';
    return `<section class="mb-hero">
      <div class="mb-hero-top">${b.sample ? '<span class="mb-sample">견본</span>' : ''}<span>${esc(L.dateLabel(b.report_date))} ${close ? '마감' : '오전장'}</span><span>${close ? '정규장 종가 기준' : esc(b.asof) + ' 기준 장중 값'}</span></div>
      <h2>${esc(b.title)}</h2>${note}${over}${legend()}</section>`;
  }
  function krMarket(b, no, close) {
    const m = b.market || {};
    const cnt = (v, limit) => L.isNumber(v) ? `${v.toLocaleString('ko-KR')}${L.isNumber(limit) && limit > 0 ? `<small>(${limit})</small>` : ''}` : '—';
    const cell = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
    const streak = r => !L.isNumber(r.streak) || Math.abs(r.streak) < 2 ? '' : `<b class="rs-${L.direction(r.streak)}">${Math.abs(r.streak)}거래일 연속 ${r.streak > 0 ? '상승' : '하락'}</b>`;
    const cards = (m.rows || []).map(r => `<div class="rs-card mb-mkt"><h3>${esc(r.name)}<b>${L.number(r.value)}</b>${pct(r.pct)}</h3>
      <dl class="mb-kv">${cell('시가', L.number(r.open))}${cell(close ? '고가' : '장중 고가', L.number(r.high))}${cell(close ? '저가' : '장중 저가', L.number(r.low))}${cell('전일 종가', L.number(r.prev))}
        ${cell('거래대금', L.amount(r.turnover))}${cell('상승 종목', `<span class="rs-up">${cnt(r.up, r.limit_up)}</span>`)}${cell('하락 종목', `<span class="rs-down">${cnt(r.down, r.limit_down)}</span>`)}${cell('보합', cnt(r.flat))}
        ${cell('개인', netEok(r.indiv))}${cell('외국인', netEok(r.frgn))}${cell('기관', netEok(r.inst))}${cell('프로그램', netEok(r.program))}</dl>
      ${Array.isArray(r.days) ? `<div class="mb-recent"><span>최근 ${r.days.length}거래일 등락률${streak(r) ? ' · ' + streak(r) : ''}</span>${dayStrip(r.days, b.days)}</div>` : ''}</div>`).join('');
    return panel(no, '시장 내부', m.basis, `<div class="rs-grid rs-g2">${cards}</div>`);
  }
  function krNews(b, no, title, sub) {
    return panel(no, title, sub, newsList((b.news || {}).market, '확인된 재료가 없습니다.'));
  }
  // 업종 등락: 맨 위에 대분류 10개를 한 줄로, 그 아래에 세부 업종의 상승·하락 상위를 막대로 보여 준다.
  function krSectors(b, no) {
    const s = b.sectors || {}, groups = b.groups || {}, g = groups.industry || {};
    const chips = (s.rows || []).map(r => `<span>${esc(r.name)} ${pct(r.d1)}</span>`).join('');
    const max = L.maxAbs([...(g.up || []), ...(g.down || [])].map(r => r.d1));
    const head = '<div class="mb-bar-row mb-bar-head"><div></div><div></div><div>등락률</div><div>상승</div><div>하락</div></div>';
    const row = r => `<div class="mb-ind"><div class="mb-bar-row"><div class="mb-bar-name">${esc(r.name)}</div>
        <div class="mb-bar-one mb-${L.direction(r.d1)}"><i style="width:${L.barWidth(r.d1, max).toFixed(1)}%"></i></div><div class="mb-bar-v">${pct(r.d1)}</div>
        <div class="mb-bar-s rs-up">${L.isNumber(r.up) ? r.up : '—'}</div><div class="mb-bar-s rs-down">${L.isNumber(r.down) ? r.down : '—'}</div></div>
      ${(r.leaders || []).length ? `<div class="mb-chips mb-etfs">${r.leaders.map(l => `<span>${stock(l[0], l[1])} ${pct(l[2], 1)}</span>`).join('')}</div>` : ''}</div>`;
    const column = (title, cls, rows, none) => `<div><div class="mb-sub ${cls}">${title}</div>${(rows || []).length ? `<div class="mb-bars">${head}${rows.map(row).join('')}</div>` : empty(none)}</div>`;
    // 전체 보기: 접어 두고, 누르면 모든 세부 업종을 등락률 순으로 보여 준다(가운데 선을 기준으로 오른쪽이 상승, 왼쪽이 하락).
    const all = g.all || [], allMax = L.maxAbs(all.map(r => r.d1));
    const ranked = (r, i) => `<div class="mb-ind"><div class="mb-bar-row"><div class="mb-bar-name"><small class="mb-rank">${i + 1}</small>${esc(r.name)}</div>
        ${bar(r.d1, allMax)}<div class="mb-bar-v">${pct(r.d1)}</div>
        <div class="mb-bar-s rs-up">${L.isNumber(r.up) ? r.up : '—'}</div><div class="mb-bar-s rs-down">${L.isNumber(r.down) ? r.down : '—'}</div></div>
      ${(r.leaders || []).length ? `<div class="mb-chips mb-etfs">${r.leaders.map(l => `<span>${stock(l[0], l[1])} ${pct(l[2], 1)}</span>`).join('')}</div>` : ''}</div>`;
    const more = all.length ? `<details class="mb-more"><summary><b>전체 ${all.length}개 업종 보기</b><small>등락률 순 · 눌러서 펼치기</small></summary>
      <div class="mb-all">${all.map(ranked).join('')}</div></details>` : '';
    return panel(no, '업종 등락', [s.basis, groups.basis].filter(Boolean).join(' '),
      `${chips ? `<div class="mb-sub">대분류</div><div class="mb-chips mb-etfs mb-sector-chips">${chips}</div>` : ''}
      <div class="mb-updown mb-inds">${column('세부 업종 · 많이 오른 순', 'rs-up', g.up, '오른 업종이 없습니다.')}${column('세부 업종 · 많이 내린 순', 'rs-down', g.down, '내린 업종이 없습니다.')}</div>${more}`);
  }
  function krThemeGroups(b, no) {
    const groups = b.groups || {}, t = groups.theme || {};
    const list = rows => (rows || []).length ? rows.map(r => `<div class="mb-theme"><div class="mb-theme-top"><b>${esc(r.name)}</b>${pct(r.d1)}</div>
      <div class="mb-chips mb-etfs">${(r.leaders || []).map(l => `<span>${stock(l[0], l[1])} ${pct(l[2], 1)}</span>`).join('')}</div></div>`).join('') : empty('해당 없음');
    return panel(no, '테마 상하위', groups.theme_basis || groups.basis, `<div class="mb-updown"><div><div class="mb-sub rs-up">상승</div><div class="mb-themes">${list(t.up)}</div></div>
      <div><div class="mb-sub rs-down">하락</div><div class="mb-themes">${list(t.down)}</div></div></div>`);
  }
  function krThemes(b, no) {
    const t = b.themes || {};
    const cards = (t.rows || []).map(r => `<div class="rs-card mb-kr mb-nt"><h3>${esc(r.name)}<span>${pct(r.d1)}</span></h3>
      <div class="mb-chips mb-etfs">${(r.stocks || []).map(s => `<span>${stock(s.code, s.name)} ${pct(s.pct, 1)}</span>`).join('')}</div>
      ${Array.isArray(r.days) ? dayStrip(r.days, b.days) : ''}
      ${r.morning ? `<p class="mb-kr-check"><em>아침에 적은 확인할 점</em>${esc(r.morning)}</p>` : ''}
      ${r.read ? `<p class="mb-kr-read">${tag(r.read_kind)}${esc(r.read)}</p>` : ''}</div>`).join('');
    return panel(no, '관심 테마 점검', t.basis, cards ? `<div class="mb-kr-grid">${cards}</div>` : empty('자료가 없습니다.'));
  }
  function krMovers(b, no, title) {
    const m = b.movers || {};
    const list = rows => (rows || []).length ? rows.map(r => `<div class="mb-mover"><div class="mb-mover-top"><div class="mb-mover-name"><b>${stock(r.code, r.name)}</b><small>${esc(MARKETS[r.market] || r.market || '')}${r.sector ? ' · ' + esc(r.sector) : ''}</small></div>
      <div class="mb-mover-num"><span>${L.number(r.price, 0)}원</span>${pct(r.pct)}<small>거래대금 ${L.amount(r.value)}</small></div></div>
      ${L.isNumber(r.frgn) && L.isNumber(r.inst) ? `<div class="mb-mover-net">외국인 ${netWon(r.frgn)} · 기관 ${netWon(r.inst)}</div>` : ''}
      <p>${tag(r.why_kind)}${wait(r.status)}${esc(r.why)} ${link(r.link, '기사')}</p></div>`).join('') : empty('해당 종목이 없습니다.');
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">${no}</span>${title}</h2><p>${esc(m.basis || '')}</p></div></div>
      <div class="rs-grid rs-g2"><div><div class="mb-sub rs-up">상승</div>${list(m.up)}</div><div><div class="mb-sub rs-down">하락</div>${list(m.down)}</div></div></section>`;
  }
  function krFlow(b, no) {
    const f = b.flow || {};
    const rows = (f.rows || []).map((r, i) => `<tr><td class="n">${i + 1}</td><td>${stock(r.code, r.name)}</td><td class="n">${L.number(r.price, 0)}</td><td class="n">${pct(r.pct)}</td><td class="n">${L.amount(r.value)}</td></tr>`).join('');
    return panel(no, '거래대금 상위', f.basis, rows ? `<div class="mb-tbl"><table class="rs-table"><thead><tr><th class="n">순위</th><th>종목</th><th class="n">${b.kind === 'kr-close' ? '종가' : '현재가'}</th><th class="n">등락률</th><th class="n">거래대금</th></tr></thead><tbody>${rows}</tbody></table></div>` : empty('자료가 없습니다.'));
  }
  function krReports(b, no) {
    const r = b.reports || {};
    const company = (r.company || []).map(x => `<li><b>${stock(x.code, x.name)}<small>${esc(x.broker)}</small></b><span>${link(x.link, x.title) || esc(x.title)}</span></li>`).join('');
    const strategy = (r.strategy || []).map(x => `<li><b><small>${esc(x.broker)}</small></b><span>${link(x.link, x.title) || esc(x.title)}</span></li>`).join('');
    return panel(no, '오늘 나온 증권사 리포트', r.basis, `<div class="mb-rep-cols"><div><div class="mb-sub">종목</div>${company ? `<ul class="mb-list mb-rep">${company}</ul>` : empty('오늘 날짜 리포트가 없습니다.')}</div>
      <div><div class="mb-sub">전략·시황</div>${strategy ? `<ul class="mb-list mb-rep">${strategy}</ul>` : empty('오늘 날짜 리포트가 없습니다.')}</div></div>`);
  }

  // ---- 마감에만 있는 구역 ----
  function krVersus(b, no) {
    const v = b.versus;
    if (!v) return '';
    const delta = (a, c) => L.isNumber(a) && L.isNumber(c) ? pct(c - a, 2, '%p') : '—';
    const head = first => `<thead><tr><th>${first}</th><th class="n">오전장 ${esc(v.asof || '')}</th><th class="n">마감</th><th class="n">변화</th></tr></thead>`;
    const index = (v.index || []).map(r => `<tr><td>${esc(r.name)}</td><td class="n">${L.number(r.noon)} <small>${pct(r.noon_pct)}</small></td><td class="n">${L.number(r.close)} <small>${pct(r.close_pct)}</small></td><td class="n">${delta(r.noon_pct, r.close_pct)}</td></tr>`).join('');
    const investors = (v.investors || []).map(r => `<tr><td>${esc(r.name)}</td><td class="n">${netEok(r.noon)}</td><td class="n">${netEok(r.close)}</td><td class="n">${netEok(r.close - r.noon)}</td></tr>`).join('');
    const themes = (v.themes || []).map(r => `<tr><td>${esc(r.name)}</td><td class="n">${pct(r.noon_pct)}</td><td class="n">${pct(r.close_pct)}</td><td class="n">${delta(r.noon_pct, r.close_pct)}</td></tr>`).join('');
    const points = (v.points || []).length ? `<div class="mb-sub mb-gap">오전장 브리핑에 적은 관전 포인트</div>${lines(v.points)}` : '';
    return panel(no, '오전장 대비 변화', v.basis, `<div class="rs-grid rs-g2"><div class="mb-tbl"><table class="rs-table">${head('지수·수급')}<tbody>${index}${investors}</tbody></table></div>
      <div class="mb-tbl"><table class="rs-table">${head('관심 테마')}<tbody>${themes}</tbody></table></div></div>${points}`);
  }
  function krFlows(b, no) {
    const f = b.flows;
    if (!f) return '';
    const label = {frgn: '외국인', inst: '기관'};
    // 같은 방향이 이틀 넘게 이어지면 "3일째"처럼 덧붙인다.
    const run = (days, value) => L.isNumber(days) && Math.abs(days) >= 2 && days * value > 0 ? `<small class="mb-run">${Math.abs(days)}일째</small>` : '';
    // 순위 기준인 시가총액 대비 비율을 크게, 금액과 연속 일수를 그 아래 작게 적는다. 비율이 없는 예전 자료는 금액만 적는다.
    const ranked = ['frgn', 'inst', 'both'].some(key => ['buy', 'sell'].some(side => (((f[key] || {})[side]) || []).some(r => L.isNumber(r.frgn_ratio) || L.isNumber(r.inst_ratio))));
    const cell = (r, k) => L.isNumber(r[k + '_ratio'])
      ? `<td class="n mb-net">${pct(r[k + '_ratio'])}<small>${L.isNumber(r[k]) ? L.eok(r[k]) : ''}${run(r[k + '_days'], r[k])}</small></td>`
      : `<td class="n">${netWon(r[k])}${run(r[k + '_days'], r[k])}</td>`;
    const table = (title, cls, rows, cols) => `<div class="mb-sub ${cls}">${title}</div>` + ((rows || []).length
      ? `<div class="mb-tbl"><table class="rs-table"><thead><tr><th>종목</th><th class="n">등락률</th>${cols.map(k => `<th class="n">${label[k]}${ranked ? '<small class="mb-net-k">시총 대비 · 금액</small>' : ''}</th>`).join('')}</tr></thead><tbody>${rows.map(r =>
        `<tr><td>${stock(r.code, r.name)}</td><td class="n">${pct(r.pct, 1)}</td>${cols.map(k => cell(r, k)).join('')}</tr>`).join('')}</tbody></table></div>`
      : empty('해당 종목이 없습니다.'));
    const column = (name, key, cols) => `<div>${table(name + ' 순매수 상위', 'rs-up', (f[key] || {}).buy, cols)}${table(name + ' 순매도 상위', 'rs-down mb-gap', (f[key] || {}).sell, cols)}</div>`;
    return panel(no, '종목별 수급', f.basis, `<div class="mb-flows">${column('외국인·기관 동반', 'both', ['frgn', 'inst'])}${column('외국인', 'frgn', ['frgn'])}${column('기관', 'inst', ['inst'])}</div>`);
  }
  function krDisclosures(b, no) {
    const d = b.disclosures || {};
    const rows = (d.rows || []).map(x => `<li><b>${stock(x.code, x.name)}<small>${esc(x.time || '')}</small></b><span>${esc(x.title)}</span></li>`).join('');
    return panel(no, '오늘의 공시', d.basis, rows ? `<ul class="mb-list mb-rep mb-cols2">${rows}</ul>` : empty('해당 종목이 오늘 낸 공시가 없습니다.'));
  }

  function noonBody(b) {
    return `${krHero(b, false)}${panel(1, '오전장 3줄 요약', '', lines(b.summary))}${panel(2, '핵심 수치', '수집 시각의 장중 값입니다. 출처는 맨 아래 12번을 누르면 나옵니다.', krFigures(b, false))}
      ${krMarket(b, 3, false)}${krNews(b, 4, '오전 시장의 핵심 재료', '오전장을 움직인 것으로 확인된 재료입니다. 사실과 해석을 표시로 구분했습니다.')}
      ${krSectors(b, 5)}<div class="rs-grid rs-g2">${krThemeGroups(b, 6)}${krFlow(b, 7)}</div>${krThemes(b, 8)}${krMovers(b, 9, '오전장 특징주')}${krReports(b, 10)}
      <div class="rs-grid rs-g2">${panel(11, '오후장 관전 포인트', '오전 값에서 정한 기준선과 오후에 확인할 것입니다.', lines(b.afternoon))}${calendarPanel('', '오후·오늘 밤 일정', b)}</div>
      ${basisPanel(12, b, '이 브리핑은 투자 판단을 돕기 위한 정리이며 특정 종목을 사거나 팔라는 의견이 아닙니다. 모든 값은 수집 시각의 장중 값이어서 마감 값과 다르고, 투자자별·프로그램 순매수는 잠정치입니다.')}`;
  }
  // 마감: 오전장 대비 변화와 종목별 수급은 자료가 있을 때만 나오므로 번호를 차례로 매긴다.
  function closeBody(b) {
    let n = 0;
    const no = () => ++n;
    return [
      krHero(b, true), panel(no(), '마감 3줄 요약', '', lines(b.summary)),
      panel(no(), '핵심 수치', '정규장 종가 기준입니다. 출처는 맨 아래 "기준과 출처"를 누르면 나옵니다.', krFigures(b, true)),
      krMarket(b, no(), true), b.versus ? krVersus(b, no()) : '',
      krNews(b, no(), '오늘 시장의 핵심 재료', '오늘 장을 움직인 것으로 확인된 재료입니다. 사실과 해석을 표시로 구분했습니다.'),
      krSectors(b, no()), `<div class="rs-grid rs-g2">${krThemeGroups(b, no())}${krFlow(b, no())}</div>`, krThemes(b, no()), krMovers(b, no(), '특징주'),
      b.flows ? krFlows(b, no()) : '', krDisclosures(b, no()), krReports(b, no()),
      `<div class="rs-grid rs-g2">${panel(no(), '다음 거래일 관전 포인트', '오늘 종가에서 정한 기준선과 다음 거래일에 확인할 것입니다.', lines(b.next))}${calendarPanel('', '오늘 밤·이번 주 일정', b)}</div>`,
      basisPanel(no(), b, '이 브리핑은 투자 판단을 돕기 위한 정리이며 특정 종목을 사거나 팔라는 의견이 아닙니다. 가격은 정규장 종가 기준이고, 수급은 장 마감 직후 집계라 최종 확정 값과 다를 수 있습니다.'),
    ].join('');
  }

  // ---- 화면 틀: 판(오전장·마감) 고르기, 날짜 고르기, 불러오기, 누르기 ----
  // config.editions 가 둘 이상이면 제목 옆에 판을 바꾸는 단추가 나온다. 판마다 주소(#noon, #close)가 있다.
  function screen(config) {
    const editions = config.editions;
    const state = {edition: null, ids: {}}, cache = {};
    editions.forEach(e => { cache[e.key] = {index: null, briefs: {}}; });
    let root = null, token = 0;
    const byHash = () => editions.find(e => e.hash && e.hash === location.hash);
    if (byHash()) state.edition = byHash().key;   // 주소로 바로 연 경우

    function controls(edition, items, current, note) {
      const tabs = editions.length > 1 ? `<div class="mb-editions">${editions.map(e =>
        `<button data-mb-edition="${e.key}" class="${edition && e.key === edition.key ? 'on' : ''}" aria-pressed="${Boolean(edition && e.key === edition.key)}">${e.label}<small>${e.when}</small></button>`).join('')}</div>` : '';
      const options = items.map(i => `<option value="${esc(i.id)}"${i.id === current ? ' selected' : ''}>${esc(L.dateLabel(i.date))}${i.sample ? ' · 견본' : ''}</option>`).join('');
      return `<div class="controls mb-controls"><div class="title-block"><h1>${config.title}</h1></div>${tabs}
        ${items.length ? `<select class="mb-date" id="${config.select}" aria-label="브리핑 날짜">${options}</select>` : ''}${note || ''}
        <span class="spacer"></span><button class="btn" data-mb="reload">새로 확인</button></div>`;
    }
    // 넓은 화면에서는 왼쪽에 날짜별 목록을 둔다(좁은 화면에서는 위의 날짜 선택 상자를 쓴다).
    function dateList(items, current) {
      if (!items.length) return '';
      return `<aside class="mb-datelist" aria-label="날짜별 브리핑"><div class="mb-datelist-h">날짜별 · ${items.length}건</div>${items.map(i =>
        `<button type="button" data-mb-id="${esc(i.id)}" class="${i.id === current ? 'on' : ''}" aria-pressed="${i.id === current}"><small>${esc(L.dateLabel(i.date))}${i.asof ? ' · ' + esc(i.asof) : ''}${i.sample ? ' · 견본' : ''}</small><b>${esc(i.title || '')}</b></button>`).join('')}</aside>`;
    }
    function syncHash(edition) {
      if (!edition.hash || root.style.display === 'none' || location.hash === edition.hash) return;
      history.replaceState(null, '', location.pathname + location.search + edition.hash);
    }
    function paint(edition, items, brief, note) {
      const problems = edition.validate(brief);
      const warn = problems.length ? `<span class="basis mb-problem" title="${esc(problems.join('\n'))}">작성 규칙 점검 ${problems.length}건</span>` : '';
      const keep = root.querySelector('.mb-datelist'), top = keep ? keep.scrollTop : 0;
      root.innerHTML = controls(edition, items, brief.id, (note || '') + warn) + `<div class="mb-split">${dateList(items, brief.id)}<div class="rs-wrap mb">${edition.body(brief)}</div></div>`;
      const list = root.querySelector('.mb-datelist'); if (list) list.scrollTop = top;
      syncHash(edition);
    }
    function fail(edition, items, message) {
      root.innerHTML = controls(edition, items, state.ids[edition.key], '') + `<div class="rs-wrap mb">${empty(message)}</div>`;
      syncHash(edition);
    }
    async function loadIndex(edition, force) {
      const c = cache[edition.key];
      if (c.index && !force) return '';
      try { c.index = L.sortIndex((await getJson(`${edition.dir}/index.json`)).items); return ''; }
      catch (error) { return error.message; }
    }
    async function render(force) {
      if (!root) return;
      if (!L) { root.innerHTML = '<div class="rs-empty">brief_logic.js를 불러오지 못했습니다.</div>'; return; }
      const mine = ++token;
      if (!root.innerHTML) root.innerHTML = controls(null, [], null, '') + '<div class="rs-wrap mb"><div class="rs-empty">불러오는 중…</div></div>';
      const errors = await Promise.all(editions.map(e => loadIndex(e, force)));
      if (mine !== token) return;
      if (!state.edition) {
        // 처음 열 때는 가장 최근에 올라온 판을 보여 준다(같은 날이면 뒤쪽 판, 곧 마감).
        const newest = editions.map((e, i) => ({e, i, date: ((cache[e.key].index || [])[0] || {}).date || ''}))
          .sort((a, b) => (a.date === b.date ? b.i - a.i : a.date < b.date ? 1 : -1))[0];
        state.edition = newest.e.key;
      }
      const edition = editions.find(e => e.key === state.edition) || editions[0];
      const c = cache[edition.key], items = c.index || [], indexError = errors[editions.indexOf(edition)];
      const chosen = L.pick(items, state.ids[edition.key]);
      if (!chosen) return fail(edition, items, indexError ? `브리핑 목록을 불러오지 못했습니다(${indexError}).` : edition.none);
      state.ids[edition.key] = chosen.id;
      let brief = c.briefs[chosen.id], briefError = '';
      if (force || !brief) {
        try {
          if (!L.isDate(chosen.id)) throw new Error('날짜 형식 오류');
          brief = c.briefs[chosen.id] = await getJson(`${edition.dir}/${chosen.id}.json`);
        } catch (error) { briefError = error.message; }
      }
      if (mine !== token) return;
      if (!brief) return fail(edition, items, `${L.dateLabel(chosen.date)} 브리핑을 불러오지 못했습니다(${briefError}).`);
      const failed = indexError || briefError;
      paint(edition, items, brief, failed ? `<span class="basis mb-problem">새로 불러오지 못해 직전에 본 내용을 표시합니다(${esc(failed)})</span>` : '');
    }
    function onClick(event) {
      const t = event.target.closest('button');
      if (!t || !root.contains(t)) return;
      if (t.dataset.mb === 'reload') return render(true);
      if (t.dataset.mbEdition) { state.edition = t.dataset.mbEdition; return render(false); }
      if (t.dataset.mbId) { state.ids[state.edition] = t.dataset.mbId; window.scrollTo(0, 0); return render(false); }
      if (t.dataset.mbTab) { const nav = document.querySelector(`#nav button[data-tab="${t.dataset.mbTab}"]`); if (nav) nav.click(); return; }
      if (t.dataset.code && typeof window.openStockByCode === 'function') window.openStockByCode(t.dataset.code);
    }
    function onChange(event) {
      if (event.target.id !== config.select) return;
      state.ids[state.edition] = event.target.value;
      render(false);
    }
    // 주소가 #noon ↔ #close 로 바뀌면 판을 따라 바꾼다(탭을 여는 일은 index.html 이 한다).
    if (editions.some(e => e.hash)) window.addEventListener('hashchange', () => {
      const wanted = byHash();
      if (!wanted || wanted.key === state.edition) return;
      state.edition = wanted.key;
      if (root && root.style.display !== 'none') render(false);
    });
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

  window.MorningBrief = screen({view: 'view-brief', title: '모닝 브리핑', select: 'mbDate', editions: [
    {key: 'morning', dir: 'briefs', body: morningBody, validate: b => L.validate(b), none: '아직 올라온 브리핑이 없습니다.'},
  ]});
  window.NoonBrief = screen({view: 'view-noon', title: '한국장 브리핑', select: 'nbDate', editions: [
    {key: 'noon', label: '오전장', when: '12:00', hash: '#noon', dir: 'briefs/noon', body: noonBody, validate: b => L.validateNoon(b),
      none: '아직 올라온 오전장 브리핑이 없습니다. 평일 낮 12시 무렵에 올라옵니다.'},
    {key: 'close', label: '마감', when: '16:30', hash: '#close', dir: 'briefs/close', body: closeBody, validate: b => L.validateClose(b),
      none: '아직 올라온 마감 브리핑이 없습니다. 평일 16시 30분 무렵에 올라옵니다.'},
  ]});
})();
