// 종목 > 시장경보 달력 (#alert). 자료: alert_data.json (build_alert_data.py — KIND 지정내역 + stocks_data.json 종가).
(function () {
  'use strict';
  const L = window.AlertLogic;
  const state = {month: null, mkt: 'all', show: {judge: true, designate: true, release: true, notice: true, attention: true}};
  let root = null, data = null, error = '', loading = false, lastLoad = 0;

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const MK = {KOSPI: '유', KOSDAQ: '코', KONEX: '넥'};
  const todayKst = () => new Date(Date.now() + 9 * 36e5).toISOString().slice(0, 10);

  async function load() {
    if (loading) return;
    loading = true;
    try {
      const res = await fetch('alert_data.json', {cache: 'no-store'});
      if (!res.ok) throw new Error('HTTP ' + res.status);
      data = await res.json(); error = ''; lastLoad = Date.now();
    } catch (e) { error = e.message || String(e); }
    finally { loading = false; }
    render();
  }

  const nameBtn = a => a.c && !a.src ? `<button type="button" class="al-name" data-al-code="${esc(a.c)}" title="개별종목 화면 열기">${esc(a.n)}</button>` : `<span class="al-name al-name-x">${esc(a.n)}</span>`;
  const mk = m => MK[m] ? `<i class="al-mk al-mk-${esc(m)}">${MK[m]}</i>` : '';

  function judgeCard(a) {
    const c = a.calc, s = L.st(a);
    const badge = c ? `<span class="al-badge">${L.pct(c.margin)}</span>` : '';
    const line = c ? `<div class="al-px">${L.won(c.last)} → <b>${L.won(c.allowed)} 이하</b></div><div class="al-basis">${esc(L.basis(c, data.rule))}${c.stale ? ' · 최근 종가 없음' : ''}</div>`
      : `<div class="al-basis">${a.lv === '위험' ? '투자위험 판단일(가격 기준 미계산)' : '가격 자료 없음'}</div>`;
    const late = a.late ? `<div class="al-basis al-late">첫 판단 ${L.md(a.first)} 미충족 → 연장</div>` : '';
    return `<div class="al-card al-${s}">${mk(a.m)}${nameBtn(a)}${badge}${line}${late}</div>`;
  }

  function chips(list, cls, label) {
    if (!list.length) return '';
    return `<div class="al-chips"><span class="al-chip-h ${cls}">${label}</span>${list.map(a => `<span class="al-chip ${cls}">${mk(a.m)}${nameBtn(a)}</span>`).join('')}</div>`;
  }

  function cell(c, B) {
    const d = c.d, b = B[d] || {judge: [], judged: [], designate: [], release: [], notice: [], attention: []};
    const hol = data.holidays && data.holidays[d];
    const trading = (data.trading_days || []).includes(d) || (!hol && d > (data.trading_days || []).slice(-1)[0]);
    const isToday = d === todayKst();
    const rel = [...new Set(b.judge.map(a => a.exp_rel).filter(Boolean))];
    const head = `<div class="al-cell-h"><span class="al-day">${L.md(d)}</span>${b.judge.length ? '<span class="al-tag">판단</span>' : ''}${rel.length ? `<span class="al-rel">→ 해제 ${rel.map(L.md).join('·')}</span>` : ''}</div>`;
    if (!c.inMonth) return `<div class="al-cell al-out">${head}</div>`;
    if (hol || !trading) return `<div class="al-cell al-hol${isToday ? ' al-today' : ''}">${head}<div class="al-hol-t">${esc(hol || '휴장')}</div></div>`;
    const S = state.show;
    let body = '';
    if (S.judge) body += b.judge.map(judgeCard).join('');
    if (S.judge && b.judged.length) body += `<div class="al-chips"><span class="al-chip-h al-c-judged">판단 충족</span>${b.judged.map(a => `<span class="al-chip al-c-judged">${mk(a.m)}${nameBtn(a)}</span>`).join('')}</div>`;
    if (S.designate) {
      body += chips(b.designate.filter(a => a.lv === '위험'), 'al-c-risk', '위험 지정');
      body += chips(b.designate.filter(a => a.lv === '경고'), 'al-c-warn', '경고 지정');
    }
    if (S.release) body += chips(b.release, 'al-c-rel', '해제');
    if (S.notice) body += chips(b.notice, 'al-c-notice', '지정예고');
    if (S.attention && b.attention.length) {
      body += `<details class="al-att"><summary>투자주의 ${b.attention.length}</summary><ul>${b.attention.map(a => `<li>${mk(a.m)}${nameBtn(a)}<small>${esc(a.t.join(' · '))}</small></li>`).join('')}</ul></details>`;
    }
    return `<div class="al-cell${isToday ? ' al-today' : ''}">${head}${body}</div>`;
  }

  function summaryCards() {
    const act = (data.alerts || []).filter(a => !a.rel && L.marketOk(a.m, state.mkt) && a.judge)
      .sort((x, y) => (x.judge < y.judge ? -1 : x.judge > y.judge ? 1 : (x.n < y.n ? -1 : 1)));
    if (!act.length) return '<p class="al-empty">진행 중인 투자경고·위험 종목이 없습니다.</p>';
    return `<div class="al-sum">${act.map(a => {
      const c = a.calc;
      return `<div class="al-sum-c al-${L.st(a)}">
        <div class="al-sum-h">${mk(a.m)}${nameBtn(a)}<span class="al-lv al-lv-${a.lv === '위험' ? 'risk' : 'warn'}">${a.lv}</span><b>${c ? L.won(c.last) : '—'}</b></div>
        <div class="al-sum-v">${esc(L.verdict(a))}</div>
        <div class="al-sum-d">지정 ${L.md(a.d)} · 판단 ${L.md(a.judge)}${a.late ? '(연장)' : ''} → 해제 ${L.md(a.exp_rel)}${c ? ' · ' + esc(L.basis(c, data.rule)) : ''}</div>
      </div>`;
    }).join('')}</div>`;
  }

  function render() {
    if (!root) return;
    if (!data) {
      root.innerHTML = `<div class="rs-wrap"><div class="rs-panel">${error ? '자료를 불러오지 못했습니다: ' + esc(error) : '불러오는 중…'}</div></div>`;
      return;
    }
    if (!state.month) state.month = L.monthKey(todayKst());
    const B = L.bucket(data, state.mkt);
    const k = L.counts(data, state.mkt);
    const weeks = L.monthWeeks(state.month);
    const seg = (key, val, label) => `<button type="button" class="${state[key] === val ? 'on' : ''}" data-al-${key}="${val}">${label}</button>`;
    const tog = (key, label, cls) => `<button type="button" class="al-tog ${cls} ${state.show[key] ? 'on' : ''}" data-al-show="${key}">${label}</button>`;
    root.innerHTML = `<div class="rs-wrap al-wrap">
      <section class="rs-panel">
        <div class="rs-panel-head">
          <div><h2>시장경보 달력 — 투자경고 해제 판단일</h2>
            <p>가격 기준 ${L.md(data.asof)} 종가 · KIND 지정내역 ${esc(data.updated)} 수집 · 날짜 칸의 카드 = 판단일(그날 종가로 결정) · %는 기준일 종가 대비 해제 상한까지의 여유</p></div>
          <div class="al-stats"><span>진행 중 <b>${k.active}</b></span><span class="al-s-ok">해제 예상 <b>${k.ok}</b></span><span class="al-s-tie">최고가 동률 <b>${k.tie}</b></span><span class="al-s-drop">하락 필요 <b>${k.drop}</b></span>${k.risk ? `<span class="al-s-risk">투자위험 <b>${k.risk}</b></span>` : ''}</div>
        </div>
        <div class="al-tools">
          <div class="al-month"><button type="button" data-al-mv="-1" aria-label="이전 달">◀</button><b>${state.month.replace('-', '. ')}</b><button type="button" data-al-mv="1" aria-label="다음 달">▶</button><button type="button" data-al-mv="0">오늘</button></div>
          <div class="seg al-seg">${seg('mkt', 'all', '전체')}${seg('mkt', 'KOSPI', '코스피')}${seg('mkt', 'KOSDAQ', '코스닥')}</div>
          <div class="al-togs">${tog('judge', '해제 판단', 'al-t-judge')}${tog('designate', '경고·위험 지정', 'al-t-warn')}${tog('release', '해제', 'al-t-rel')}${tog('notice', '지정예고', 'al-t-notice')}${tog('attention', '투자주의', 'al-t-att')}</div>
        </div>
        <div class="al-legend"><span class="al-lg al-ok"></span>현재가 그대로 해제 예상<span class="al-lg al-tie"></span>최고가와 같음(1호가 하락 시 확실)<span class="al-lg al-drop"></span>하락해야 해제<span class="al-lg al-risk"></span>투자위험</div>
        <div class="al-grid">
          ${['월', '화', '수', '목', '금'].map(d => `<div class="al-dow">${d}</div>`).join('')}
          ${weeks.map(w => w.map(c => cell(c, B)).join('')).join('')}
        </div>
      </section>
      <section class="rs-panel">
        <div class="rs-panel-head"><div><h2>${L.md(data.asof)} 종가 기준 — 해제되려면?</h2><p>판단일 순. 아직 오지 않은 날의 종가는 ${L.md(data.asof)} 종가로 가정합니다. 판단일 전에 새 최고 종가가 나오면 해제 가능 종가도 올라갑니다.</p></div></div>
        ${summaryCards()}
      </section>
      <details class="cc-notes al-notes"><summary>해제 조건과 계산 방식</summary><ul>
        <li>투자경고 해제(판단일 T 종가 기준): ① T-5 종가 대비 60% 미만 상승 ② T-15 종가 대비 100% 미만 상승 ③ 최근 15일(T 포함) 종가 중 최고가가 아님 → 셋 다 충족하면 다음 거래일 해제, 해제일 1일 투자주의.</li>
        <li>지정일을 1일째로 세어 10거래일째가 첫 판단일이고, 미충족이면 매 거래일 다시 판단합니다. 12/31 연말 휴장·공휴일은 거래일에서 뺍니다.</li>
        <li>해제 가능 종가 = 세 기준 각각을 '미만'으로 만족하는 가장 높은 호가(호가단위 반영) 중 가장 낮은 값. ③은 직전 14거래일 최고 종가보다 1호가 낮은 가격이며, 최고 종가와 같은 종가의 해석은 갈려 노란색으로 따로 표시합니다.</li>
        <li>시가총액 상위 종목 등은 지정 공시에 다른 해제요건이 적힐 수 있습니다. 투자위험은 첫 판단일만 표시합니다. 이 화면은 참고 자료이며 최종 해제는 KRX 공시로 확인하세요.</li>
        <li>자료: KIND 투자주의·경고·위험 지정내역(평일 08:20·18:40·21:10 무렵 갱신), 종가는 스캐너 개별종목 자료(KRX 정규장 종가). 종목명이 스캐너 종목 목록과 다르면(신규상장·코넥스 등) 가격 계산이 빠집니다.</li>
      </ul></details>
    </div>`;
  }

  function bind() {
    root.addEventListener('click', e => {
      const b = e.target.closest('button');
      if (!b || !root.contains(b)) return;
      if (b.dataset.alCode) { if (typeof window.openStockByCode === 'function') window.openStockByCode(b.dataset.alCode); return; }
      if (b.dataset.alMv) { const n = Number(b.dataset.alMv); state.month = n ? L.shiftMonth(state.month, n) : L.monthKey(todayKst()); return render(); }
      if (b.dataset.alMkt) { state.mkt = b.dataset.alMkt; return render(); }
      if (b.dataset.alShow) { state.show[b.dataset.alShow] = !state.show[b.dataset.alShow]; return render(); }
    });
  }

  window.AlertView = {
    mount: function () {
      if (!root) { root = document.getElementById('view-alert'); if (!root) return; bind(); }
      if (!data || Date.now() - lastLoad > 10 * 60 * 1000) return load();
      render();
    },
    unmount: function () {},
  };
})();
