/* 모닝 브리핑 화면: briefs/index.json(목록) · briefs/<날짜>.json(본문)을 읽어 9개 구역으로 보여 준다. */
(function () {
  'use strict';
  const L = window.BriefLogic;
  const state = {id: null};
  const cache = {index: null, briefs: {}};
  let root = null, token = 0;

  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const pct = (v, d = 2, suffix = '%') => `<span class="rs-${L.direction(v)}">${L.signed(v, d, suffix)}</span>`;
  const tag = kind => L.kindLabel(kind) ? `<span class="mb-tag mb-${esc(kind)}">${L.kindLabel(kind)}</span>` : '';
  const wait = status => status === 'quoted' ? `<span class="mb-wait" title="다른 자료에 적힌 내용을 옮긴 것으로, 이번 작성에서 원문을 다시 확인하지 못했습니다.">${L.statusLabel(status)}</span>` : '';
  const link = (url, label) => L.httpLink(url) ? `<a class="mb-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}</a>` : '';
  const panel = (no, title, sub, body, cls = '') => `<section class="rs-panel mb-panel ${cls}"><div class="rs-panel-head"><div><h2><span class="mb-no">${no}</span>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div></div>${body}</section>`;

  async function getJson(path) {
    const response = await fetch(path, {cache: 'no-store'});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  // ---- 구역별 그리기 ----
  function hero(b) {
    const legend = Object.keys(L.KINDS).map(k => tag(k)).join('') + '<span class="mb-wait">재확인 대기</span>';
    return `<section class="mb-hero">
      <div class="mb-hero-top">${b.sample ? '<span class="mb-sample">견본</span>' : ''}<span>${esc(L.dateLabel(b.report_date))} 아침</span><span>미국 ${esc(L.shortDate(b.us_trade_date))} 마감</span><span>한국 ${esc(L.shortDate(b.kr_trade_date))} 마감</span></div>
      <h2>${esc(b.title)}</h2>
      <div class="mb-legend">${legend}<small>문장 앞의 표시는 확인된 사실, 언론·애널리스트의 해석, 작성자의 추론을 구분합니다. 확인하지 못한 것은 맨 아래에 모았습니다.</small></div>
    </section>`;
  }
  function summary(b) {
    return panel(1, '30초 요약', '', `<ol class="mb-summary">${(b.summary || []).map(s => `<li>${tag(s.kind)}<span>${esc(s.text)}</span></li>`).join('')}</ol>`);
  }
  function figures(b) {
    const cards = (b.figures || []).map(f => {
      const dir = L.direction(L.isNumber(f.pct) ? f.pct : f.change);
      const change = [L.isNumber(f.change) ? L.signed(f.change, f.change_unit === 'bp' ? 1 : 2, f.change_unit || '') : '', L.isNumber(f.pct) ? L.signed(f.pct) : ''].filter(Boolean).join(' · ');
      return `<div class="rs-card mb-fig" title="출처: ${esc(f.source)}"><div class="mb-fig-k">${esc(f.name)}${wait(f.status)}</div>
        <div class="mb-fig-v">${L.number(f.value, L.isNumber(f.digits) ? f.digits : 2)}${f.unit === '%' ? '%' : ''}</div>
        <div class="mb-fig-c rs-${dir}">${esc(change || '—')}</div><div class="mb-fig-n">${esc(f.note || '')}</div></div>`;
    }).join('');
    return panel(2, '핵심 수치', '출처는 맨 아래 9번에서 눌러 볼 수 있습니다.', `<div class="mb-figs">${cards}</div>`);
  }
  function sectors(b) {
    const s = b.sectors || {}, rows = s.rows || [], max = L.maxAbs(rows.map(r => r.d1));
    const line = (r, cls = '') => `<div class="mb-bar-row ${cls}"><div class="mb-bar-name">${esc(r.name)}${r.ticker && !cls ? `<small>${esc(r.ticker)}</small>` : ''}</div>
      <div class="mb-bar"><div class="mb-bar-half mb-neg">${r.d1 < 0 ? `<i style="width:${L.barWidth(r.d1, max).toFixed(1)}%"></i>` : ''}</div><div class="mb-bar-half mb-pos">${r.d1 > 0 ? `<i style="width:${L.barWidth(r.d1, max).toFixed(1)}%"></i>` : ''}</div></div>
      <div class="mb-bar-v">${pct(r.d1)}</div><div class="mb-bar-s">${pct(r.d5, 1)}</div><div class="mb-bar-s">${pct(r.d20, 1)}</div></div>`;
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
      const stocks = (t.stocks || []).map(s => `<tr><td><button class="mb-stock" data-code="${esc(s.code)}" title="개별종목 화면에서 열기">${esc(s.name)}</button>${s.basis === 'direct' ? (link(s.basis_link, '직접') || '<small class="mb-direct">직접</small>') : ''}</td>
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
      <p>${tag(r.why_kind)}${wait(r.status)}${esc(r.why)} ${link(r.link, '원문')}</p></div>`).join('') : '<div class="rs-empty">해당 종목이 없습니다.</div>';
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">5</span>특징주</h2><p>${esc(m.basis || '')}</p></div></div>
      <div class="rs-grid rs-g2"><div><div class="mb-sub rs-up">상승</div>${list(m.up)}</div><div><div class="mb-sub rs-down">하락</div>${list(m.down)}</div></div></section>`;
  }
  function news(b) {
    const n = b.news || {};
    const list = rows => (rows || []).length ? rows.map(r => `<article class="mb-news"><h3>${esc(r.title)}</h3>
      <div class="mb-news-meta">${tag(r.kind)}${wait(r.status)}<span>${esc(L.shortDate(r.date))}</span><span>${esc(r.source || '')}</span>${link(r.link, '원문')}</div>
      <p>${esc(r.body || '')}</p>${r.react ? `<p class="mb-news-react"><em>가격 반응</em>${esc(r.react)}</p>` : ''}${r.note ? `<p class="mb-news-react"><em>의미</em>${esc(r.note)}</p>` : ''}</article>`).join('') : '<div class="rs-empty">해당 뉴스가 없습니다.</div>';
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">6</span>뉴스</h2><p>시장 전체를 움직인 뉴스와 관심 주제(에너지·풍력, AI·데이터센터·전력) 뉴스를 나눴습니다.</p></div></div>
      <div class="rs-grid rs-g2"><div><div class="mb-sub">시장을 움직인 뉴스</div>${list(n.market)}</div><div><div class="mb-sub">관심 주제 뉴스</div>${list(n.topics)}</div></div></section>`;
  }
  function calendar(b) {
    const rows = (b.calendar || []).map(c => `<li><b>${esc(c.when)}</b><span>${esc(c.what)}</span><small>${esc(c.basis || '')}</small></li>`).join('');
    return panel(7, '오늘·이번 주 일정', '시각은 한국시간입니다.', rows ? `<ul class="mb-cal">${rows}</ul>` : '<div class="rs-empty">확인된 일정이 없습니다.</div>');
  }
  function etf(b) {
    const e = b.etf || {};
    const lines = (e.lines || []).map(x => `<li>${tag(x.kind)}<span>${esc(x.text)}</span></li>`).join('');
    const go = e.link && e.link.tab ? `<button class="btn" data-mb-tab="${esc(e.link.tab)}">${esc(e.link.label || '화면 열기')}</button>` : '';
    return panel(8, 'ETF 점검', e.basis, `<ol class="mb-summary mb-etf">${lines}</ol>${go}`);
  }
  function basis(b) {
    const unverified = (b.unverified || []).map(t => `<li>${esc(t)}</li>`).join('');
    const list = b.sources || [];
    const sources = list.map(s => `<li><b>${link(s.url, s.name) || esc(s.name)}</b><span>${esc(s.what || '')}</span></li>`).join('');
    // 출처 목록은 접어 두고, 누르면 펼친다. 확인하지 못한 것은 항상 보인다.
    const fold = sources ? `<details class="mb-fold"><summary>출처 ${list.length}곳<small>눌러서 보기</small></summary><ul class="mb-list mb-src">${sources}</ul></details>` : '';
    return `<section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2><span class="mb-no">9</span>기준과 출처</h2></div></div>
      <div class="mb-sub">확인하지 못한 것</div>${unverified ? `<ul class="mb-list mb-unv">${unverified}</ul>` : '<div class="rs-empty">없습니다.</div>'}
      ${fold}
      <p class="rs-foot">이 브리핑은 투자 판단을 돕기 위한 정리이며 특정 종목을 사거나 팔라는 의견이 아닙니다. 가격은 정규장 종가 기준이며 시간외 거래는 넣지 않았습니다.</p></section>`;
  }

  function controls(items, current, note) {
    const options = items.map(i => `<option value="${esc(i.id)}"${i.id === current ? ' selected' : ''}>${esc(L.dateLabel(i.date))}${i.sample ? ' · 견본' : ''}</option>`).join('');
    return `<div class="controls"><div class="title-block"><h1>모닝 브리핑</h1></div>
      ${items.length ? `<select class="mb-date" id="mbDate" aria-label="브리핑 날짜">${options}</select>` : ''}${note || ''}
      <span class="spacer"></span><button class="btn" data-mb="reload">새로 확인</button></div>`;
  }
  function paint(items, brief, note) {
    const problems = L.validate(brief);
    const warn = problems.length ? `<span class="basis mb-problem" title="${esc(problems.join('\n'))}">작성 규칙 점검 ${problems.length}건</span>` : '';
    root.innerHTML = controls(items, brief.id, (note || '') + warn) + `<div class="rs-wrap mb">${hero(brief)}${summary(brief)}${figures(brief)}
      <div class="rs-grid rs-g2">${sectors(brief)}${themes(brief)}</div>${korea(brief)}${movers(brief)}${news(brief)}
      <div class="rs-grid rs-g2">${calendar(brief)}${etf(brief)}</div>${basis(brief)}</div>`;
  }
  function fail(items, message) {
    root.innerHTML = controls(items, state.id, '') + `<div class="rs-wrap"><div class="rs-empty">${esc(message)}</div></div>`;
  }

  async function render(force) {
    if (!root) return;
    if (!L) { root.innerHTML = '<div class="rs-empty">brief_logic.js를 불러오지 못했습니다.</div>'; return; }
    const mine = ++token;
    if (!root.innerHTML) root.innerHTML = controls([], null, '') + '<div class="rs-wrap"><div class="rs-empty">불러오는 중…</div></div>';
    let items = cache.index || [], indexError = '';
    if (force || !cache.index) {
      try { items = cache.index = L.sortIndex((await getJson('briefs/index.json')).items); }
      catch (error) { indexError = error.message; }
    }
    if (mine !== token) return;
    const chosen = L.pick(items, state.id);
    if (!chosen) return fail(items, indexError ? `브리핑 목록을 불러오지 못했습니다(${indexError}).` : '아직 올라온 브리핑이 없습니다.');
    state.id = chosen.id;
    let brief = cache.briefs[chosen.id], briefError = '';
    if (force || !brief) {
      try {
        if (!L.isDate(chosen.id)) throw new Error('날짜 형식 오류');
        brief = cache.briefs[chosen.id] = await getJson(`briefs/${chosen.id}.json`);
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
    if (event.target.id !== 'mbDate') return;
    state.id = event.target.value;
    render(false);
  }

  window.MorningBrief = {
    mount() {
      if (!root) {
        root = document.getElementById('view-brief');
        if (!root) return;
        root.addEventListener('click', onClick);
        root.addEventListener('change', onChange);
      }
      return render(false);
    },
    reload() { return render(true); },
  };
})();
