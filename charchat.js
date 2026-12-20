// 리서치 > 캐릭터채팅 대화수 (#charchat). 자료: charchat_data.json (build_charchat_data.py, 모아봄).
// 하위 탭 티즈·탑툰챗·비교·수익·가치(#charchat-teaz 등)는 teaz.js(TeazView)가 HTS 캐릭터챗 트래커 자료로 그린다.
(function () {
  'use strict';
  const L = window.CharchatLogic;
  const FONT = {mono: "'IBM Plex Mono','IBM Plex Sans KR',monospace", sans: "'IBM Plex Sans KR',sans-serif"};
  const PALETTE = ['#1fd1a3', '#ffb020', '#ff6b6b', '#5aa9ff', '#c084fc', '#f472b6', '#a3e635', '#22d3ee', '#fb923c', '#94a3b8', '#e879f9', '#facc15'];
  const state = {mode: 'daily', scale: 'log', hidden: new Set(), sub: 'moabom'};
  const SUB_IDS = ['teaz', 'toptoon', 'compare', 'value'];
  const subHash = sub => (sub === 'moabom' ? '#charchat' : '#charchat-' + sub);
  function pickFromHash(h) {
    const m = /^#charchat-([a-z]+)$/.exec(h || '');
    if (m && SUB_IDS.includes(m[1])) state.sub = m[1];
    else if (h === '#charchat') state.sub = 'moabom';
  }
  let root = null, data = null, error = '', loading = false, charts = [], lastLoad = 0;

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const md = iso => iso ? Number(iso.slice(5, 7)) + '/' + Number(iso.slice(8, 10)) : '—';
  const kst = iso => { const d = new Date(iso); return !iso || Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('sv-SE', {timeZone: 'Asia/Seoul'}).slice(0, 16) + ' KST'; };
  const color = id => { const i = (data ? data.platforms : []).findIndex(p => p.id === id); return PALETTE[i % PALETTE.length]; };
  function destroy() { charts.forEach(c => { try { c.destroy(); } catch (e) { /* 이미 해제됨 */ } }); charts = []; }

  async function load(force) {
    if (loading) return;
    loading = true;
    try {
      const res = await fetch('charchat_data.json', {cache: 'no-store'});
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json(); error = ''; lastLoad = Date.now();
    } catch (e) {
      error = e.message || String(e);
    } finally { loading = false; }
    render();
  }

  function takeaway(rows) {
    const ok = rows.filter(r => L.isNum(r.avg7));
    if (!ok.length) return '';
    const top = ok.slice().sort((a, b) => b.avg7 - a.avg7)[0];
    const ch = rows.filter(r => L.isNum(r.chg7));
    const up = ch.slice().sort((a, b) => b.chg7 - a.chg7)[0], down = ch.slice().sort((a, b) => a.chg7 - b.chg7)[0];
    let s = `최근 7일 평균 기준 가장 큰 곳은 <b>${esc(top.name)}</b>(하루 ${L.man(top.avg7)})입니다.`;
    if (up && up.chg7 > 0) s += ` 바로 전 7일보다 가장 많이 늘어난 곳은 <b class="cc-up">${esc(up.name)} ${L.pct(up.chg7)}</b>`;
    if (down && down.chg7 < 0) s += `${up && up.chg7 > 0 ? ', ' : ' '}가장 많이 줄어든 곳은 <b class="cc-down">${esc(down.name)} ${L.pct(down.chg7)}</b>`;
    if ((up && up.chg7 > 0) || (down && down.chg7 < 0)) s += '입니다.';
    // 크랙은 12/11까지 랭킹 작품 20~33개의 값이 비어 있었다. 비교 구간에 그 날짜가 들어가면 증가율이 부풀려진다.
    const last = rows.map(r => r.lastDate).filter(Boolean).sort().pop();
    if (up && up.id === 'wrtn_crack' && up.chg7 > 0 && last && L.addDays(last, -13) <= '2026-12-11') s += ' 다만 크랙은 12/11까지 비어 있던 작품 값이 많아, 이 증가율에는 누락이 줄어든 효과가 섞여 있습니다.';
    return s;
  }

  function table(rows) {
    const body = rows.map(r => {
      const t = r.top && r.top[0];
      const n = L.isNum(r.n) ? `<small>${r.n}위까지${r.nulls ? ` · 빈 값 ${r.nulls}` : ''}</small>` : '';
      return `<tr>
        <td class="cc-name"><i style="background:${color(r.id)}"></i>${esc(r.name)}</td>
        <td class="cc-num">${L.man(r.last)}${n}</td>
        <td class="cc-num">${L.man(r.avg7)}</td>
        <td class="cc-num cc-${L.direction(r.chg7)}">${L.pct(r.chg7)}</td>
        <td class="cc-num">${L.man(r.weekGain)}<small>${r.week ? md(r.week) + ' 주' : ''}</small></td>
        <td class="cc-num">${L.isNum(r.coverage) ? Math.round(r.coverage * 100) + '%' : '—'}</td>
        <td class="cc-top">${t ? `${esc(t.title)}<small>${esc(t.author || '')}${L.isNum(t.delta) ? ' · +' + L.man(t.delta) : ''}</small>` : '<span class="cc-dim">—</span>'}</td>
      </tr>`;
    }).join('');
    return `<div class="rs-tablebox cc-tablebox"><table class="rs-table cc-table" aria-label="플랫폼별 요약">
      <thead><tr><th>플랫폼</th><th class="cc-num">최근 일간</th><th class="cc-num">7일 평균</th><th class="cc-num">전 7일 대비</th><th class="cc-num">최근 주간 전체</th><th class="cc-num" title="같은 주 7일 일간 랭킹 합계 ÷ 주간 전체">랭킹 합계 비중</th><th title="모아봄 랭킹 1위. 랭킹 순서는 전일 대화 증가분 순서와 다를 수 있습니다">최근일 랭킹 1위</th></tr></thead>
      <tbody>${body}</tbody></table></div>`;
  }

  function chips() {
    return data.platforms.map(p => `<button type="button" class="cc-chip${state.hidden.has(p.id) ? ' off' : ''}" data-cc-chip="${esc(p.id)}" aria-pressed="${!state.hidden.has(p.id)}"><i style="background:${color(p.id)}"></i>${esc(p.name)}</button>`).join('');
  }

  function minis(rows) {
    return rows.map(r => `<div class="cc-mini">
      <div class="cc-mini-head"><b>${esc(r.name)}</b><span class="cc-${L.direction(r.chg7)}">${L.pct(r.chg7)}</span></div>
      <div class="cc-mini-v">${L.man(r.last)}<small>${md(r.lastDate)}</small></div>
      <div class="cc-mini-chart"><canvas id="cc-mini-${esc(r.id)}" aria-label="${esc(r.name)} 일별 대화수"></canvas></div>
    </div>`).join('');
  }

  // 제목 줄 + 하위 탭(모아봄 12개 플랫폼 · 티즈 · 탑툰챗 · 비교 · 수익·가치)
  function head(basis) {
    const tabs = [['moabom', '12개 플랫폼', '모아봄']].concat((window.TeazView ? window.TeazView.TABS : []).map(t => [t[0], t[1], '']));
    return `<div class="controls"><div class="title-block"><h1>캐릭터채팅 대화수</h1><span class="basis">${basis}</span></div><span class="spacer"></span><button class="btn" data-cc="reload">새로 확인</button></div>
      <nav class="cc-subtabs" aria-label="캐릭터채팅 화면">${tabs.map(([id, label, tag]) => `<button type="button" data-cc-sub="${id}" class="${state.sub === id ? 'on' : ''}" aria-current="${state.sub === id ? 'page' : 'false'}">${esc(label)}${tag ? `<small>${tag}</small>` : ''}</button>`).join('')}</nav>`;
  }

  function render() {
    if (!root) return;
    destroy();
    if (state.sub !== 'moabom' && window.TeazView) {
      root.innerHTML = `<div class="rs-wrap cc-wrap">${head('티즈 · 탑툰챗 공개 캐릭터별 누적 대화 지표 · 30분 스냅샷 (HTS 캐릭터챗 트래커 · 자체 수집)')}<div id="cc-tz"></div></div>`;
      window.TeazView.show(document.getElementById('cc-tz'), state.sub);
      return;
    }
    if (!data) {
      root.innerHTML = `<div class="rs-wrap cc-wrap">${head('모아봄 랭킹 기준')}<div class="rs-panel">${error ? '자료를 불러오지 못했습니다: ' + esc(error) : '불러오는 중…'}</div></div>`;
      return;
    }
    const rows = L.summary(data);
    const last = rows.map(r => r.lastDate).filter(Boolean).sort().pop();
    root.innerHTML = `<div class="rs-wrap cc-wrap">
      ${head(`모아봄 랭킹 기준 · 일간 ${md(last)}`)}
      <div class="rs-basis"><span>일간 기준일 ${esc(last || '—')}</span><span>수집 ${esc(kst(data.updated_at))}</span><span>기록 ${Object.keys(data.daily).length}일 · 주간 ${Object.keys(data.weekly).length}주</span>${error ? `<span class="rs-warn">새로 확인 실패(${esc(error)}) · 직전 자료 표시</span>` : ''}</div>
      <p class="cc-lead">${takeaway(rows)}</p>
      <section class="rs-panel"><div class="rs-panel-head"><h2>플랫폼 요약</h2><span class="cc-dim">일간 = 랭킹 작품의 전일 대화 증가분 합계 · 주간 = 한 주 랭킹에 든 작품 전체</span></div>${table(rows)}</section>
      <section class="rs-panel">
        <div class="rs-panel-head"><h2>${state.mode === 'daily' ? '일별 대화수 (랭킹 합계)' : '주간 대화수 증가 (플랫폼 전체)'}</h2>
          <div class="cc-tools">
            <div class="seg" aria-label="자료"><button type="button" data-cc-mode="daily" class="${state.mode === 'daily' ? 'on' : ''}">일별</button><button type="button" data-cc-mode="weekly" class="${state.mode === 'weekly' ? 'on' : ''}">주간</button></div>
            <div class="seg" aria-label="세로축"><button type="button" data-cc-scale="log" class="${state.scale === 'log' ? 'on' : ''}">로그</button><button type="button" data-cc-scale="linear" class="${state.scale === 'linear' ? 'on' : ''}">선형</button></div>
          </div></div>
        <div class="cc-chips">${chips()}<button type="button" class="cc-chip cc-chip-all" data-cc-all="1">${state.hidden.size ? '모두 보기' : '모두 끄기'}</button></div>
        <div class="cc-chart"><canvas id="cc-main" aria-label="플랫폼별 대화수 추이"></canvas></div>
        <p class="cc-cap">${state.scale === 'log' ? '플랫폼 간 규모 차이가 커서 로그 눈금으로 그립니다. 같은 높이 차이는 같은 비율 변화입니다.' : '선형 눈금에서는 작은 플랫폼이 바닥에 붙어 보입니다.'}</p>
      </section>
      <section><h2 class="rs-section">플랫폼별 일별 추이</h2><p class="cc-cap">플랫폼마다 세로축이 다릅니다. 큰 숫자는 최근 하루, 옆은 7일 평균의 전 7일 대비 변화입니다.</p><div class="cc-minis">${minis(rows)}</div></section>
      <details class="cc-notes"><summary>집계 방식과 주의할 점</summary><ul>
        <li>일간: 모아봄 플랫폼별 랭킹(최대 100위)에 오른 작품마다의 전일 대화 증가분을 더한 값입니다. 로판·탑툰챗은 50위, 러비더비는 80위대까지만 랭킹이 있습니다.</li>
        <li>값이 비어 있는 작품은 0으로 더합니다. 크랙은 12/11까지 매일 20~33개가 비어 있어 그 기간이 실제보다 낮고, 12/12 이후 상승 일부는 누락이 줄어든 효과입니다. 케이브덕도 매일 10~20개가 비어 있습니다.</li>
        <li>주간: 모아봄 트렌드의 주간 대화수 증가(0.1만 단위 반올림)로, 한 주 동안 랭킹에 든 작품 전체 기준입니다. 9/21·9/28 주는 수집 초기라 일부만 잡혔고, 크랙·젠잇·루나톡이 10월 중순에 몇 배 뛰는 것은 모아봄 집계 범위 확대일 가능성이 큽니다.</li>
        <li>랭킹 합계 비중 = 같은 주 7일 일간 합계 ÷ 주간 전체. 낮을수록 상위 랭킹 밖 대화가 많거나 일간 누락이 많다는 뜻입니다.</li>
        <li>매일 11시·22시 무렵(KST) 맥미니 크롬에서 전날 값을 받아 이어 붙입니다(GitHub 서버는 모아봄 접속이 막혀 있습니다). 로그인 없이 열리는 것은 가장 최근 하루뿐이라, 하루를 통째로 놓치면 그 날짜는 비어 있게 됩니다. 11/16 이전 일간과 11/17~12/16의 랭킹 개수·빈 값 수는 기록이 없습니다.</li>
      </ul></details>
    </div>`;
    drawMain();
    drawMinis(rows);
  }

  function axisCommon() {
    return {ticks: {color: '#8c9bad', font: {size: 10, family: FONT.mono}, maxRotation: 0, autoSkipPadding: 12}, grid: {color: 'rgba(255,255,255,.05)'}, border: {display: false}};
  }

  function drawMain() {
    const el = document.getElementById('cc-main');
    if (!el || !window.Chart) return;
    const daily = state.mode === 'daily';
    const s = daily ? L.dailySeries(data) : L.weeklySeries(data);
    const labels = (daily ? s.dates : s.weeks).map(d => daily ? md(d) : md(d) + '~');
    const sets = data.platforms.filter(p => !state.hidden.has(p.id)).map(p => ({
      label: p.name, data: s.values[p.id].map(v => (state.scale === 'log' && v === 0) ? null : v),
      borderColor: color(p.id), backgroundColor: color(p.id), borderWidth: 1.7, pointRadius: daily ? 0 : 2, pointHoverRadius: 3, tension: 0, spanGaps: false,
    }));
    const ax = axisCommon();
    charts.push(new Chart(el, {type: 'line', data: {labels, datasets: sets}, options: {
      responsive: true, maintainAspectRatio: false, animation: false, interaction: {mode: 'index', intersect: false},
      plugins: {legend: {display: false}, tooltip: {itemSort: (a, b) => (b.parsed.y || 0) - (a.parsed.y || 0), callbacks: {
        title: items => items.length ? (daily ? s.dates[items[0].dataIndex] : s.weeks[items[0].dataIndex] + ' 주') : '',
        label: c => ` ${c.dataset.label}: ${L.man(c.parsed.y)}`}}},
      scales: {x: ax, y: {...ax, type: state.scale === 'log' ? 'logarithmic' : 'linear', ticks: {...ax.ticks, callback: v => {
        if (state.scale === 'log') { const k = Math.log10(v); if (Math.abs(k - Math.round(k)) > 1e-9 && ![2, 5].includes(Math.round(v / Math.pow(10, Math.floor(k))))) return ''; }
        return L.manTick(v);
      }}}},
    }}));
  }

  function drawMinis(rows) {
    if (!window.Chart) return;
    const s = L.dailySeries(data);
    rows.forEach(r => {
      const el = document.getElementById('cc-mini-' + r.id);
      if (!el) return;
      const ax = axisCommon();
      charts.push(new Chart(el, {type: 'line', data: {labels: s.dates.map(md), datasets: [{label: r.name, data: s.values[r.id], borderColor: color(r.id), borderWidth: 1.5, pointRadius: 0, pointHoverRadius: 3, tension: 0, fill: false}]}, options: {
        responsive: true, maintainAspectRatio: false, animation: false, interaction: {mode: 'index', intersect: false},
        plugins: {legend: {display: false}, tooltip: {callbacks: {title: i => i.length ? s.dates[i[0].dataIndex] : '', label: c => ' ' + L.man(c.parsed.y)}}},
        scales: {x: {...ax, ticks: {...ax.ticks, maxTicksLimit: 4}}, y: {...ax, beginAtZero: true, ticks: {...ax.ticks, maxTicksLimit: 4, callback: v => L.manTick(v)}}},
      }}));
    });
  }

  function bind() {
    root.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !root.contains(b)) return;
      if (b.dataset.ccSub) {
        state.sub = b.dataset.ccSub;
        history.replaceState(null, '', location.pathname + location.search + subHash(state.sub));
        if (state.sub === 'moabom' && !data) return load();
        return render();
      }
      if (b.dataset.cc === 'reload') return state.sub === 'moabom' ? load(true) : window.TeazView && window.TeazView.reload();
      if (b.dataset.ccMode) { state.mode = b.dataset.ccMode; return render(); }
      if (b.dataset.ccScale) { state.scale = b.dataset.ccScale; return render(); }
      if (b.dataset.ccChip) { const id = b.dataset.ccChip; state.hidden.has(id) ? state.hidden.delete(id) : state.hidden.add(id); return render(); }
      if (b.dataset.ccAll) { if (state.hidden.size) state.hidden.clear(); else data.platforms.forEach(p => state.hidden.add(p.id)); return render(); }
    });
  }

  window.CharchatView = {
    mount: function () {
      if (!root) { root = document.getElementById('view-charchat'); if (!root) return; bind(); }
      if (location.hash !== subHash(state.sub)) history.replaceState(null, '', location.pathname + location.search + subHash(state.sub));
      if (state.sub === 'moabom' && (!data || Date.now() - lastLoad > 10 * 60 * 1000)) return load();
      render();
    },
    // 주소(#charchat-teaz 등)로 하위 탭을 고른다. index.html 이 화면을 열기 전에 부른다.
    pickFromHash: pickFromHash,
    unmount: destroy,
  };
  // 캐릭터채팅 화면을 보고 있는 중에 주소만 바뀐 경우(뒤로 가기·링크) 하위 탭을 따라간다.
  window.addEventListener('hashchange', () => {
    if (!root || root.style.display === 'none' || !/^#charchat(-|$)/.test(location.hash)) return;
    const before = state.sub;
    pickFromHash(location.hash);
    if (state.sub !== before) { if (state.sub === 'moabom' && !data) load(); else render(); }
  });
})();
