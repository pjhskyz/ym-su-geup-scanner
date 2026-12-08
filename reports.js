/* 리포트 브리핑 화면(#reports): briefs/reports/index.json · briefs/reports/<날짜>.json
   그날 나온 증권사 리포트(기업·산업)를 상세요약과 전체목록 두 가지로 보여 준다. */
(function () {
  'use strict';
  const L = window.ReportsLogic, B = window.BriefLogic;
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const link = (url, text) => L.httpLink(url) ? `<a class="mb-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}</a>` : '';
  const tag = kind => B.kindLabel(kind) ? `<span class="mb-tag mb-${esc(kind)}">${B.kindLabel(kind)}</span>` : '';
  const state = {index: null, id: null, brief: null, type: 'all', change: 'all', view: 'detail', query: '', loading: false, error: ''};
  const changeBadge = item => { const c = L.change(item); return c ? `<span class="rb-change rb-ch-${c.tone}">${c.mark ? c.mark + ' ' : ''}${c.text}</span>` : ''; };
  const laterBadge = item => L.addedLater(item, state.brief) ? `<span class="rb-later" title="이날 ${esc(item.added)} 수집 때 더해진 리포트">${esc(item.added)} 추가</span>` : '';
  let root = null;

  async function getJson(path) {
    const response = await fetch(path, {cache: 'no-store'});
    if (!response.ok) throw new Error('HTTP ' + response.status);
    return response.json();
  }

  function nameOf(item) {
    const name = item.type === 'company' && item.code
      ? `<button class="mb-stock" data-code="${esc(item.code)}" title="개별종목 화면에서 열기">${esc(item.name)}</button><small>${esc(item.code)}</small>`
      : `<b>${esc(item.name)}</b>`;
    return `<span class="rb-name">${name}</span>`;
  }
  function facts(item) {
    const cells = [['증권사', esc(item.broker)]];
    if (item.author) cells.push(['작성자', esc(item.author)]);
    cells.push(['작성일', esc(B.shortDate(item.date))]);
    if (item.type === 'company') {
      cells.push(['투자의견', esc(item.opinion || '미제시')], ['목표주가', `${L.won(item.target)} ${changeBadge(item)}`], ['작성 시점 주가', L.won(item.price)],
        ['괴리율', `<span class="rs-${L.direction(item.upside)}">${L.signed(item.upside)}</span>`]);
    }
    return `<dl class="rb-facts">${cells.map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('')}</dl>`;
  }
  function card(item) {
    const body = item.status === 'summarized'
      ? `<p class="rb-one">${esc(item.one_line)}</p>
         <div class="rb-sec"><h4>핵심 논지</h4><ol>${(item.points || []).map(p => `<li>${esc(p)}</li>`).join('')}</ol></div>
         ${(item.checks || []).length ? `<div class="rb-sec"><h4>확인할 점</h4><ul>${item.checks.map(p => `<li>${esc(p)}</li>`).join('')}</ul></div>` : ''}`
      : `<p class="rb-unread">본문 확인 불가 — ${esc(item.unread_reason || '')}</p>`;
    return `<article class="rs-panel rb-card ${item.status === 'unread' ? 'rb-dim' : ''}">
      <header><span class="rb-label rb-${esc(item.type)}">${esc(L.label(item))}</span>${nameOf(item)}${item.sector ? `<span class="rb-sector">${esc(item.sector)}</span>` : ''}${laterBadge(item)}</header>
      <h3>${esc(item.title)}</h3>${facts(item)}${body}
      <footer>${link(item.link, L.linkLabel(item.link))}${link(item.pdf, '보고서 PDF')}</footer></article>`;
  }
  function table(items) {
    return `<div class="rs-panel rb-tablewrap"><table class="rb-table"><thead><tr><th>구분</th><th>종목 · 업종</th><th>증권사</th><th>제목</th><th>의견</th><th class="r">목표주가</th><th class="r">괴리율</th><th>원문</th></tr></thead>
      <tbody>${items.map(item => `<tr class="${item.status === 'unread' ? 'rb-dim' : ''}"><td><span class="rb-label rb-${esc(item.type)}">${esc(L.TYPES[item.type] || '')}</span></td><td>${nameOf(item)}</td><td>${esc(item.broker)}${item.author ? `<small class="rb-author">${esc(item.author)}</small>` : ''}</td>
        <td class="rb-title">${esc(item.title)}${item.status === 'unread' ? ' <small>본문 확인 불가</small>' : ''}</td><td>${item.type === 'company' ? esc(item.opinion || '미제시') : '—'}</td>
        <td class="r">${item.type === 'company' ? `${changeBadge(item)} ${L.won(item.target)}` : '—'}</td><td class="r"><span class="rs-${L.direction(item.upside)}">${item.type === 'company' ? L.signed(item.upside) : '—'}</span></td>
        <td>${link(item.link, '보기')}</td></tr>`).join('')}</tbody></table></div>`;
  }
  function dateList(items) {
    return `<aside class="mb-datelist" aria-label="날짜별 브리핑"><div class="mb-datelist-h">날짜별 · ${items.length}건</div>${items.map(i =>
      `<button data-rb-id="${esc(i.id)}" class="${i.id === state.id ? 'on' : ''}"><small>${esc(i.date)} (${esc(B.dateLabel(i.date).slice(-2, -1))}) · ${esc(String(i.total ?? ''))}건</small><b>${esc(i.title)}</b></button>`).join('')}</aside>`;
  }
  function seg(name, current, options) {
    return `<div class="rb-seg" role="group">${options.map(([value, text]) => `<button data-rb-${name}="${esc(value)}" class="${value === current ? 'on' : ''}">${text}</button>`).join('')}</div>`;
  }

  function paint() {
    if (!root) return;
    if (state.error) { root.innerHTML = `<div class="rs-wrap mb"><div class="rs-empty">${esc(state.error)}</div></div>`; return; }
    if (!state.brief) { root.innerHTML = `<div class="rs-wrap mb"><div class="rs-empty">리포트 브리핑을 불러오는 중입니다.</div></div>`; return; }
    const brief = state.brief, items = brief.items || [], total = L.counts(items), index = L.sortIndex(state.index.items);
    const shown = L.filter(items, {type: state.type, change: state.change, query: state.query, detailedOnly: false});
    const editions = (brief.editions || []).map(e => e.asof).filter(Boolean);
    const scroll = root.querySelector('.mb-datelist') ? root.querySelector('.mb-datelist').scrollTop : 0;
    const focused = document.activeElement && document.activeElement.id === 'rbSearch';
    root.innerHTML = `<div class="mb-split">${dateList(index)}<div class="rs-wrap mb rb">
      <div class="rb-head"><div><h1>리포트 브리핑 <span>${esc(brief.report_date)} (${esc(B.dateLabel(brief.report_date).slice(-2, -1))}) · ${esc(editions.length > 1 ? editions.join(' · ') : brief.asof)} 수집</span></h1><p class="rb-titleline">${esc(brief.title)}</p></div>
        <select id="rbDate" class="mb-date" aria-label="날짜">${index.map(i => `<option value="${esc(i.id)}" ${i.id === state.id ? 'selected' : ''}>${esc(i.date)}</option>`).join('')}</select></div>
      <div class="rb-stats"><div><b>${total.all}</b><span>이번 브리핑</span></div><div><b>${total.company}</b><span>기업</span></div><div><b>${total.industry}</b><span>산업</span></div><div><b>${total.detailed}</b><span>상세요약</span></div><div><b>${total.unread}</b><span>본문 확인 불가</span></div><div><b><span class="rs-up">▲${total.up}</span> <span class="rs-down">▼${total.down}</span></b><span>목표주가 상향 · 하향</span></div></div>
      <section class="rs-panel mb-panel"><div class="rs-panel-head"><div><h2>오늘 리포트의 흐름</h2></div></div>
        <ol class="mb-summary">${(brief.summary || []).map(s => `<li>${tag(s.kind)}<span>${esc(s.text)}</span></li>`).join('')}</ol></section>
      <div class="rb-tools">${seg('type', state.type, [['all', `전체 ${total.all}`], ['company', `기업 ${total.company}`], ['industry', `산업 ${total.industry}`]])}
        ${seg('change', state.change, [['all', '목표주가 전체'], ['up', `▲ 상향 ${total.up}`], ['down', `▼ 하향 ${total.down}`], ['new', `신규 ${total.new}`], ['keep', `유지 ${total.keep}`]])}
        ${seg('view', state.view, [['detail', '상세요약'], ['list', '전체목록']])}
        <input id="rbSearch" type="search" placeholder="종목 · 업종 · 증권사 · 제목 검색" value="${esc(state.query)}" autocomplete="off"></div>
      ${shown.length ? (state.view === 'list' ? table(shown) : `<div class="rb-cards">${shown.map(card).join('')}</div>`) : `<div class="rs-empty">조건에 맞는 리포트가 없습니다.</div>`}
      <details class="rs-panel rb-basis"><summary>기준과 출처${(brief.unverified || []).length ? ` · 확인하지 못한 것 ${brief.unverified.length}건` : ''}</summary>
        <p>${esc(brief.basis || '')}</p>
        ${(brief.unverified || []).length ? `<h4>확인하지 못한 것</h4><ul>${brief.unverified.map(u => `<li>${esc(u)}</li>`).join('')}</ul>` : ''}
        <h4>출처</h4><ul>${(brief.sources || []).map(s => `<li>${link(s.url, s.name) || esc(s.name)} — ${esc(s.what || '')}</li>`).join('')}</ul></details>
    </div></div>`;
    const list = root.querySelector('.mb-datelist'); if (list) list.scrollTop = scroll;
    if (focused) { const input = root.querySelector('#rbSearch'); input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  }

  async function open(id) {
    state.id = id; state.brief = null; state.error = ''; state.change = 'all'; paint();
    try { state.brief = await getJson(`briefs/reports/${encodeURIComponent(id)}.json`); }
    catch (error) { state.error = '리포트 브리핑을 불러오지 못했습니다. 잠시 뒤 다시 열어 주세요.'; }
    paint();
  }

  async function mount() {
    root = document.getElementById('view-reports');
    if (!root.dataset.bound) {
      root.dataset.bound = '1';
      root.addEventListener('click', event => {
        const t = event.target.closest('button');
        if (!t) return;
        if (t.dataset.rbId) return open(t.dataset.rbId);
        if (t.dataset.rbType) { state.type = t.dataset.rbType; return paint(); }
        if (t.dataset.rbChange) { state.change = t.dataset.rbChange; return paint(); }
        if (t.dataset.rbView) { state.view = t.dataset.rbView; return paint(); }
        if (t.dataset.code && typeof window.openStockByCode === 'function') window.openStockByCode(t.dataset.code);
      });
      root.addEventListener('change', event => { if (event.target.id === 'rbDate') open(event.target.value); });
      root.addEventListener('input', event => { if (event.target.id === 'rbSearch') { state.query = event.target.value; paint(); } });
    }
    paint();
    try {
      state.index = await getJson('briefs/reports/index.json');
      const items = L.sortIndex(state.index.items);
      if (!items.length) { state.error = '아직 올라온 리포트 브리핑이 없습니다.'; return paint(); }
      await open(items.some(i => i.id === state.id) ? state.id : items[0].id);
    } catch (error) { state.error = '아직 올라온 리포트 브리핑이 없습니다.'; paint(); }
  }

  window.ReportBrief = {mount};
})();
