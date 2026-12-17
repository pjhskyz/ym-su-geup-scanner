// 홈 화면: 이미 수집된 브리핑 파일만 읽어 한눈에 보여 준다. 새 숫자를 만들지 않는다.
(function () {
  'use strict';
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const isNum = v => typeof v === 'number' && Number.isFinite(v);
  const fmt = (v, d) => isNum(v) ? v.toLocaleString('ko-KR', {minimumFractionDigits: d, maximumFractionDigits: d}) : '—';
  const signed = (v, d) => isNum(v) ? (v > 0 ? '+' : '') + fmt(v, d) : '—';
  const dir = v => !isNum(v) || v === 0 ? 'flat' : v > 0 ? 'up' : 'down';
  const md = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(iso || '')); return m ? `${Number(m[2])}/${Number(m[3])}` : ''; };
  let root = null, token = 0;

  async function get(path) {
    const response = await fetch(path, {cache: 'no-store'});
    if (!response.ok) throw new Error(`${path} ${response.status}`);
    return response.json();
  }
  // 목록 파일의 맨 앞(가장 최근) 브리핑을 읽는다. 없거나 실패하면 null.
  async function latest(folder) {
    try {
      const index = await get(`${folder}index.json`);
      const item = (index.items || []).find(i => !i.sample) || (index.items || [])[0];
      return item ? await get(`${folder}${item.id}.json`) : null;
    } catch (error) { return null; }
  }
  // 한국장은 마감 판과 오전장 판 가운데 더 최근 것을 쓴다(같은 날이면 마감 판).
  function pickKorea(close, noon) {
    if (!close) return noon;
    if (!noon) return close;
    return String(noon.report_date) > String(close.report_date) ? noon : close;
  }

  function flowChart(row) {
    const values = (row.values || []).filter(isNum);
    if (values.length < 2 || !isNum(row.prev)) return '<p class="hm-empty">장중 흐름 자료가 없습니다.</p>';
    const w = 640, h = 180, lo = Math.min(...values, row.prev), hi = Math.max(...values, row.prev), pad = (hi - lo) * 0.08 || 1;
    const y = v => (hi + pad - v) / (hi - lo + pad * 2) * h;
    const points = values.map((v, i) => `${(i / (values.length - 1) * w).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    const base = y(row.prev).toFixed(1);
    const said = `${row.name} ${row.from}부터 ${row.to}까지 흐름, 전일 종가 ${fmt(row.prev, 2)}, 현재 ${fmt(row.value, 2)}`;
    return `<svg class="hm-chart" role="img" aria-label="${esc(said)}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">
      <defs><clipPath id="hmAbove"><rect x="0" y="0" width="${w}" height="${base}"/></clipPath><clipPath id="hmBelow"><rect x="0" y="${base}" width="${w}" height="${h}"/></clipPath></defs>
      <line x1="0" x2="${w}" y1="${base}" y2="${base}" class="hm-base"/>
      <polyline points="${points}" class="hm-line up" clip-path="url(#hmAbove)"/><polyline points="${points}" class="hm-line down" clip-path="url(#hmBelow)"/>
    </svg><div class="hm-axis"><span>${esc(row.from)}</span><span>점선 = 전일 종가 ${fmt(row.prev, 2)}</span><span>${esc(row.to)}</span></div>`;
  }

  function hero(kr, morning) {
    const row = kr && kr.intraday && (kr.intraday.rows || []).find(r => r.id === 'kospi');
    const when = kr ? `${md(kr.report_date)} ${esc(kr.asof || '')} 기준` : '';
    const left = row ? `<section class="hm-card hm-grow3">
        <div class="hm-cap">코스피 · ${when}</div>
        <div class="hm-big"><b>${fmt(row.value, 2)}</b><span class="hm-${dir(row.pct)}">${signed(row.change, 2)} (${signed(row.pct, 2)}%)</span></div>
        ${flowChart(row)}
        <div class="hm-meta"><span>시가 ${fmt(row.open, 2)}</span><span>고가 ${fmt(row.high && row.high.value, 2)} · ${esc(row.high && row.high.time)}</span><span>저가 ${fmt(row.low && row.low.value, 2)} · ${esc(row.low && row.low.time)}</span></div>
      </section>` : '<section class="hm-card hm-grow3"><p class="hm-empty">한국장 브리핑을 불러오지 못했습니다.</p></section>';
    const lines = morning ? (morning.summary || []).slice(0, 2).map(s => `<p>${esc(s.text)}</p>`).join('') : '';
    const right = `<section class="hm-card hm-grow2">
        <div class="hm-cap">${morning ? `모닝 브리핑 · ${md(morning.report_date)}` : '모닝 브리핑'}</div>
        ${morning ? `<h2 class="hm-title">${esc(morning.title)}</h2><div class="hm-sum">${lines}</div>` : '<p class="hm-empty">모닝 브리핑을 불러오지 못했습니다.</p>'}
        ${kr ? `<div class="hm-cap hm-gap">한국장 브리핑 · ${md(kr.report_date)} ${esc(kr.asof || '')}</div><p class="hm-sub">${esc(kr.title)}</p>` : ''}
        <div class="hm-actions"><button type="button" class="hm-btn primary" data-hm-go="brief">모닝 브리핑 읽기</button><button type="button" class="hm-btn" data-hm-go="noon">한국장 브리핑</button></div>
      </section>`;
    return `<div class="hm-row">${left}${right}</div>`;
  }

  function figureTable(title, figures) {
    const rows = (figures || []).filter(f => isNum(f.value)).map(f => {
      const d = isNum(f.digits) ? f.digits : 2, move = isNum(f.pct) ? `${signed(f.pct, 2)}%` : isNum(f.change) ? signed(f.change, 1) + (f.change_unit ? esc(f.change_unit) : '') : '';
      const tone = dir(isNum(f.pct) ? f.pct : f.change);
      return `<div class="hm-tr"><span>${esc(f.name)}${f.status && f.status !== 'verified' ? ' <i class="hm-tag">추정</i>' : ''}</span><b>${fmt(f.value, d)}${f.unit && f.unit !== 'pt' ? `<small>${esc(f.unit)}</small>` : ''}</b><em class="hm-${tone}">${move}</em></div>`;
    }).join('');
    return `<section class="hm-card hm-grow1"><div class="hm-cap">${title}</div>${rows || '<p class="hm-empty">자료가 없습니다.</p>'}</section>`;
  }

  function bothCard(close) {
    const rows = close && close.flows && close.flows.both && (close.flows.both.buy || []).slice(0, 5);
    const body = rows && rows.length ? `<div class="hm-tr head"><span>종목</span><b>외국인</b><em>기관</em></div>` + rows.map(r =>
      `<div class="hm-tr"><span>${esc(r.name)} <small>${esc(r.sector || '')}</small></span><b class="hm-${dir(r.frgn_ratio)}">${signed(r.frgn_ratio, 2)}%</b><em class="hm-${dir(r.inst_ratio)}">${signed(r.inst_ratio, 2)}%</em></div>`).join('')
      + '<p class="hm-note">시가총액 대비 순매수 비율</p>' : '<p class="hm-empty">마감 브리핑의 수급 자료가 없습니다.</p>';
    return `<section class="hm-card hm-grow1"><div class="hm-cap hm-split"><span>외국인·기관 동반 순매수${close ? ` · ${md(close.report_date)}` : ''}</span><button type="button" class="hm-link" data-hm-go="su">수급 스캐너</button></div>${body}</section>`;
  }

  function investorCard(kr) {
    const row = kr && kr.market && (kr.market.rows || []).find(r => r.id === 'kospi');
    const items = row ? [['외국인', row.frgn], ['기관', row.inst], ['개인', row.indiv], ['프로그램', row.program]].filter(x => isNum(x[1])) : [];
    const max = Math.max(...items.map(x => Math.abs(x[1])), 1);
    const body = items.length ? items.map(([name, v]) => `<div class="hm-bar"><span>${name}</span><div><i class="${dir(v)}" style="width:${(Math.abs(v) / max * 100).toFixed(0)}%"></i></div><b class="hm-${dir(v)}">${signed(v, 0)}억</b></div>`).join('')
      + (kr.kind === 'kr-noon' ? '<p class="hm-note">장중 잠정치 · 마감 뒤 값과 다를 수 있습니다</p>' : '<p class="hm-note">장 마감 직후 집계 · 최종 확정 전</p>') : '<p class="hm-empty">투자자별 자료가 없습니다.</p>';
    return `<section class="hm-card hm-grow1"><div class="hm-cap">코스피 투자자별 순매수${kr ? ` · ${md(kr.report_date)} ${esc(kr.asof || '')}` : ''}</div>${body}</section>`;
  }

  function calendarCard(morning, kr) {
    const src = morning && (morning.calendar || []).length ? morning : kr;
    const rows = src ? (src.calendar || []).slice(0, 5) : [];
    const body = rows.length ? rows.map(c => `<div class="hm-cal"><b>${esc(c.when)}</b><span>${esc(c.what)}</span></div>`).join('') : '<p class="hm-empty">일정 자료가 없습니다.</p>';
    return `<section class="hm-card hm-grow1"><div class="hm-cap">앞으로의 일정${src ? ` · ${src.kind === 'us-morning' || src === morning ? '모닝' : '한국장'} 브리핑 ${md(src.report_date)}` : ''}</div>${body}</section>`;
  }

  // 시장경보 달력(alert_data.json) 요약: 가장 가까운 투자경고 해제 판단일과 최근 지정·해제.
  function alertCard(al) {
    const L = window.AlertLogic;
    const head = `<div class="hm-cap hm-split"><span>시장경보 · 투자경고 해제 판단${al ? ` · ${md(al.asof)} 종가 기준` : ''}</span><button type="button" class="hm-link" data-hm-go="alert">시장경보 달력</button></div>`;
    if (!al || !L) return `<section class="hm-card hm-grow1">${head}<p class="hm-empty">시장경보 자료를 불러오지 못했습니다.</p></section>`;
    const today = new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);
    const h = L.homeSummary(al, today);
    const k = h.counts;
    const dowOf = iso => L.DOW[L.dow(iso)];
    const tone = {ok: 'hm-al-ok', tie: 'hm-al-tie', drop: 'hm-al-drop'};
    const rows = h.list.length ? h.list.map(a => {
      const c = a.calc;
      const right = c ? `<b>${L.won(c.last)} → ${L.won(c.allowed)}</b><em class="${tone[c.status] || ''}">${c.status === 'ok' ? '해제 예상' : c.status === 'tie' ? '최고가 동률' : '하락 필요'} ${L.pct(c.margin)}</em>`
        : `<b>—</b><em>${a.lv === '위험' ? '투자위험' : '가격 없음'}</em>`;
      return `<div class="hm-tr"><span>${esc(a.n)}${a.late ? ' <small>연장</small>' : ''}</span>${right}</div>`;
    }).join('') : '<p class="hm-empty">진행 중인 투자경고 종목이 없습니다.</p>';
    const names = list => list.slice(0, 6).map(a => esc(a.n)).join(', ') + (list.length > 6 ? ` 외 ${list.length - 6}` : '');
    const e = h.events;
    const evLines = e ? [
      e.risk.length ? `<span class="hm-al-chip risk">위험 지정 ${e.risk.length}</span>${names(e.risk)}` : '',
      e.warn.length ? `<span class="hm-al-chip warn">경고 지정 ${e.warn.length}</span>${names(e.warn)}` : '',
      e.rel.length ? `<span class="hm-al-chip rel">해제 ${e.rel.length}</span>${names(e.rel)}` : '',
      e.notice.length ? `<span class="hm-al-chip notice">지정예고 ${e.notice.length}</span>${names(e.notice)}` : '',
    ].filter(Boolean).map(x => `<p class="hm-al-ev">${x}</p>`).join('') : '';
    return `<section class="hm-card hm-grow1 hm-al">${head}
      <div class="hm-al-grid">
        <div>
          ${h.next ? `<div class="hm-al-day"><b>${md(h.next)}(${dowOf(h.next)}) 판단</b><span>→ 해제 ${md(h.exp_rel)}</span><small>${h.list.length}종목 · 그날 종가로 결정</small></div>` : ''}
          <div class="hm-tr head"><span>종목</span><b>기준일 종가 → 해제 가능가</b><em>상태</em></div>${rows}
          ${h.after ? `<p class="hm-note">그다음 판단일: ${md(h.after)}(${dowOf(h.after)}) ${h.afterCount}종목</p>` : ''}
        </div>
        <div class="hm-al-side">
          <div class="hm-al-stats"><span>진행 중 <b>${k.active}</b></span><span>해제 예상 <b class="hm-al-ok">${k.ok}</b></span><span>최고가 동률 <b class="hm-al-tie">${k.tie}</b></span><span>하락 필요 <b class="hm-al-drop">${k.drop}</b></span>${k.risk ? `<span>투자위험 <b class="hm-al-risk">${k.risk}</b></span>` : ''}</div>
          ${h.evDay ? `<div class="hm-cap hm-gap">${h.isToday ? '오늘' : md(h.evDay)} 지정·해제 (KIND ${esc(al.updated.slice(5).replace('-', '/'))} 수집)</div>${evLines}` : ''}
          <p class="hm-note">해제 가능가 = T-5×1.6·T-15×2·15일 최고가 기준 중 가장 낮은 호가. 아직 오지 않은 날의 종가는 기준일 종가로 가정한 참고값입니다.</p>
        </div>
      </div>
    </section>`;
  }

  function chips(kr) {
    const box = document.getElementById('topChips');
    if (!box) return;
    const pick = id => kr && (kr.figures || []).find(f => f.id === id && isNum(f.value));
    const one = (f, label) => f ? `<span class="chip">${label} ${fmt(f.value, isNum(f.digits) ? f.digits : 2)}${isNum(f.pct) ? ` <b class="hm-${dir(f.pct)}">${signed(f.pct, 2)}%</b>` : ''}</span>` : '';
    box.innerHTML = kr ? one(pick('kospi'), '코스피') + one(pick('kosdaq'), '코스닥') + one(pick('usdkrw'), '원/달러') + `<span class="basis">${md(kr.report_date)} ${esc(kr.asof || '')} 기준</span>` : '';
  }

  async function mount() {
    root = document.getElementById('view-home');
    if (!root) return;
    const mine = ++token;
    if (!root.firstChild) root.innerHTML = '<div class="hm-wrap"><p class="hm-empty">홈 화면 자료를 불러오고 있습니다.</p></div>';
    const [morning, close, noon, alerts] = await Promise.all([latest('briefs/'), latest('briefs/close/'), latest('briefs/noon/'), get('alert_data.json').catch(() => null)]);
    if (mine !== token) return;
    const kr = pickKorea(close, noon);
    chips(kr);
    root.innerHTML = `<div class="hm-wrap">
      ${hero(kr, morning)}
      <div class="hm-row">${figureTable(`한국${kr ? ` · ${md(kr.report_date)} ${esc(kr.asof || '')} 기준` : ''}`, kr && kr.figures)}${figureTable(`미국 · 원자재${morning ? ` · 모닝 브리핑 ${md(morning.report_date)}` : ''}`, morning && morning.figures)}</div>
      <div class="hm-row">${bothCard(close)}${investorCard(kr)}${calendarCard(morning, kr)}</div>
      <div class="hm-row">${alertCard(alerts)}</div>
      <p class="hm-foot">홈 화면의 숫자는 브리핑에 실린 값이고, 시장경보 칸은 시장경보 달력 자료(KIND·KRX 종가)입니다. 기준 시각은 칸마다 적혀 있으며, 정보 제공용이고 투자 권유가 아닙니다.</p>
    </div>`;
  }

  document.addEventListener('click', event => {
    const t = event.target.closest('[data-hm-go]');
    if (!t || !root || !root.contains(t)) return;
    const nav = document.querySelector(`#nav button[data-tab="${t.dataset.hmGo}"]`);
    if (nav) nav.click();
  });

  // 홈이 아닌 화면으로 바로 들어와도 상단 요약은 채운다.
  Promise.all([latest('briefs/close/'), latest('briefs/noon/')]).then(([close, noon]) => { if (!token) chips(pickKorea(close, noon)); });

  window.HomeView = {mount};
})();
