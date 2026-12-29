// 리서치 > 캐릭터채팅 대화수 > 티즈 · 탑툰챗 · 비교 · 수익·가치 (#charchat-teaz 등). charchat.js 의 하위 탭에서 그린다.
// 자료: GitHub Actions(charchat-collect)가 30분마다 공개 API(myteaz.io · chat.toptoon.com)를 직접 받아 charchat-data 브랜치에 만드는
// teaz/view.json 을 /ccdata/teaz/view.json 으로 읽는다(자체 수집, 기본). HTS-Web [8000] 캐릭터챗 트래커의 /api/teaz 는 Netlify 가 /hts/teaz 로 중계한다.
// HTS 는 자체 수집이 6시간 넘게 멈췄을 때의 비상용이고, 평소에는 HTS 에만 있는 실시간 랭킹·캐릭터별 30일 증가·탑툰챗 썸네일만 가져온다.
// (컨센서스·DART 실적·수익 모델 가정은 수집기가 HTS 에서 받아 view.json 에 넣어 둔다.) 고르는 규칙은 teaz_logic.js 의 pickSource.
// 지표 단위가 다르다 — 티즈 message_count(메시지) vs 탑툰 chatCount(채팅). 원값 비율을 같은 잣대로 쓰지 않는다.
// 수익·가치 입력값은 이 브라우저에만 저장한다(localStorage, 막혀 있어도 기본값으로 동작). 프록시 모델이지 회사 공시가 아니다.
(function () {
  'use strict';
  const T = window.TeazLogic;
  const {N, n, K, sig, won, hm, md, mdhm, date, cls, arw} = T;
  const SRC = {hts: {url: '/hts/teaz', label: 'HTS'}, self: {url: '/ccdata/teaz/view.json', label: '자체 수집'}};
  const IMG = '/hts/teaz/img?u=';
  const LS_SRC = 'tz_src';
  const LS = 'tz_in1';
  const GCOL = ['#5aa9ff', '#1fd1a3', '#ffb020', '#c084fc', '#22d3ee', '#facc15', '#818cf8', '#fb923c', '#94a3b8'];
  const SVC_NAME = {teaz: '티즈', toptoon: '탑툰챗', toptoon_jp: '탑툰챗 일본', toptoon_na: '탑툰챗 북미', toptoon_tw: '탑툰챗 대만'};
  const SVC_LABEL = k => (k === 'toptoon' ? '탑툰챗' : '티즈');
  const TABSVC = {teaz: 'teaz', toptoon: 'toptoon'};

  let box = null, data = null, meta = null, error = '', loading = false, lastLoad = 0, inputs = null;
  const got = {hts: null, self: null}, fail = {hts: '', self: ''};
  let used = '', swapped = [], short = [];   // swapped: 캐릭터가 빠져 다른 쪽 자료로 바꿔 보이는 서비스 · short: 직접 고른 자료에서 캐릭터가 빠진 서비스
  const st = {tab: 'teaz', view: 'cum', src: 'auto'};
  try { const v = localStorage.getItem(LS_SRC); if (['auto', 'hts', 'self'].includes(v)) st.src = v; } catch (e) { /* 저장소 막힘 */ }

  const esc = v => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const tnum = (v, d = 0) => (N(v) == null ? '—' : n(v, d));
  const dl = (v, d = 0, suf = '') => { const x = N(v); return x == null ? '<span class="tz-dl flat">—</span>' : `<span class="tz-dl ${cls(x)} num">${arw(x)}${n(Math.abs(x), d)}${suf}</span>`; };
  // 티즈 그림은 바로 열리고, 탑툰챗 그림은 다른 사이트에서 바로 열 수 없어 늘 HTS 중계로 받는다(HTS 가 꺼지면 그림만 빈다)
  const direct = (src, s) => !/^https?:\/\/[^/]*toptoon\./.test(src) && !!(s && s.img_direct != null ? s.img_direct : data && data.img_direct);
  const img = (src, alt, s) => src
    ? `<img class="tz-av" src="${direct(src, s) ? esc(src) : IMG + encodeURIComponent(src)}" alt="" title="${esc(alt || '')}" onerror="this.style.visibility='hidden'" loading="lazy" decoding="async" referrerpolicy="no-referrer">`
    : '<span class="tz-av tz-av0" aria-hidden="true"></span>';
  // 차트 viewBox 폭 = 실제 본문 폭(글자 크기가 화면 폭에 따라 커지거나 줄지 않게)
  function W(frac, min, max) {
    const w = box && box.clientWidth ? box.clientWidth : 0;
    if (!w) return 720;
    return Math.round(Math.max(min || 300, Math.min(max || 1400, (w - (w < 600 ? 44 : 70)) * (frac || 1))));
  }
  const grid = (lo, hi, k, L, Wd, R, Y, fmt) => T.ticks(lo, hi, k).map(v => `<line x1="${L}" x2="${Wd - R}" y1="${Y(v).toFixed(1)}" y2="${Y(v).toFixed(1)}" class="tz-grid"/><text x="${L - 6}" y="${(Y(v) + 3.5).toFixed(1)}" class="tz-ax" text-anchor="end">${(fmt || K)(v)}</text>`).join('');

  // ------------------------------------------------------------ 입력값 (수익·가치)
  function loadInputs(P) {
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(LS) || '{}') || {}; } catch (e) { saved = {}; }
    inputs = T.mergeInputs(P, saved);
    return inputs;
  }
  function saveInputs() { try { localStorage.setItem(LS, JSON.stringify(inputs)); } catch (e) { /* 저장소 막힘 — 이번 화면에서만 */ } }

  // ------------------------------------------------------------ 차트
  function chart(svc, s) {
    const Wd = W(1), H = Wd < 520 ? 220 : Wd < 900 ? 250 : 290, L = Wd < 520 ? 44 : 56, R = Wd < 520 ? 14 : 22, Tp = 18, B = 30;
    const ser = (s.series || []).map(p => ({t: Date.parse(p.t), v: p.v, iso: p.t})).filter(p => Number.isFinite(p.t));
    if (ser.length < 2) return `<div class="tz-empty">스냅샷이 두 번 이상 쌓이면 추이를 그립니다 · 지금은 ${ser.length}점</div>`;
    const t0 = ser[0].t, t1 = ser[ser.length - 1].t, ts = (t1 - t0) || 1;
    const X = t => L + (t - t0) / ts * (Wd - L - R);
    const sameDay = ser[0].iso.slice(0, 10) === ser[ser.length - 1].iso.slice(0, 10);
    const xl = ms => { const d = new Date(ms + 9 * 3600e3).toISOString(); return sameDay ? d.slice(11, 16) : `${d.slice(5, 7)}/${d.slice(8, 10)}`; };
    let body = '', incX = null;
    if (st.view === 'inc') {
      const iv = (s.intervals || []).slice().reverse();
      const ymax = Math.max(1, ...iv.map(i => i.per_h || 0)) * 1.12;
      const Y = v => Tp + (1 - v / ymax) * (H - Tp - B);
      // 구간 길이(30분·1시간·하루·출시 초기 기록)가 달라도 막대 폭은 같게 — 구간마다 한 칸
      const slot = (Wd - L - R) / Math.max(1, iv.length);
      incX = iv.map((i, k) => ({x: L + (k + 0.5) * slot, iso: i.t1}));
      body = grid(0, ymax, 4, L, Wd, R, Y) + iv.map((i, k) => {
        const a = L + k * slot, w = Math.max(1, slot - 1), y = Y(Math.max(0, i.per_h));
        const tip = `${mdhm(i.t0)} → ${md(i.t0) === md(i.t1) ? hm(i.t1) : mdhm(i.t1)} · 증가 ${sig(i.d)} · 시간당 ${n(i.per_h, 0)} · 합계 ${n(i.v1)}`;
        return `<g class="tz-bg" data-tz-pick="1" data-tip="${esc(tip)}"><rect x="${a.toFixed(1)}" y="${Tp}" width="${slot.toFixed(1)}" height="${H - B - Tp}" class="tz-hit"/>
<rect x="${(a + 0.5).toFixed(1)}" y="${y.toFixed(1)}" width="${w.toFixed(1)}" height="${(H - B - y).toFixed(1)}" rx="1" class="tz-bar"><title>${esc(tip)}</title></rect></g>`;
      }).join('');
    } else {
      const ymax = Math.max(...ser.map(p => p.v)) * 1.08 || 1;
      const Y = v => Tp + (1 - v / ymax) * (H - Tp - B);
      // 집계가 빠진 구간(gaps)에서는 선을 끊고 점선으로만 잇는다
      const cut = new Set((s.gaps || []).map(g => Date.parse(g.t0)));
      const segs = [[]];
      ser.forEach((p, i) => { segs[segs.length - 1].push(p); if (cut.has(p.t) && i < ser.length - 1) segs.push([]); });
      const xy = p => `${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`;
      const area = segs.map(g => `<path class="tz-area" d="M${X(g[0].t).toFixed(1)},${H - B} ${g.map(p => 'L' + xy(p)).join(' ')} L${X(g[g.length - 1].t).toFixed(1)},${H - B} Z"/>`).join('');
      const lines = segs.map(g => `<polyline points="${g.map(xy).join(' ')}" class="tz-ln" fill="none"/>`).join('');
      const holes = segs.slice(1).map((g, i) => {
        const a = segs[i][segs[i].length - 1], b = g[0], x0 = X(a.t), x1 = X(b.t), end = x1 > Wd * 0.7;
        const tip = `${mdhm(a.iso)} ~ ${mdhm(b.iso)} 집계 누락 · 추정해 채우지 않음`;
        return `<rect x="${x0.toFixed(1)}" y="${Tp}" width="${Math.max(1, x1 - x0).toFixed(1)}" height="${H - B - Tp}" class="tz-hole"><title>${esc(tip)}</title></rect><line x1="${x0.toFixed(1)}" y1="${Y(a.v).toFixed(1)}" x2="${x1.toFixed(1)}" y2="${Y(b.v).toFixed(1)}" class="tz-gapln"/>
<text x="${(end ? x0 - 5 : x1 + 5).toFixed(1)}" y="${H - B - 8}" text-anchor="${end ? 'end' : 'start'}" class="tz-evt">${esc(`${md(a.iso)}~${md(b.iso)} 집계 누락`)}</text>`;
      }).join('');
      // 점이 수천 개라 하루에 하나(그날 마지막 점)만 동그라미로 찍는다
      const daily = [];
      ser.forEach((p, i) => { const nx = ser[i + 1]; if (!nx || new Date(nx.t + 9 * 3600e3).toISOString().slice(0, 10) !== new Date(p.t + 9 * 3600e3).toISOString().slice(0, 10)) daily.push(p); });
      const dots = daily.map(p => `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="2.4" class="tz-dot"><title>${esc(mdhm(p.iso))} · ${n(p.v)}</title></circle>`).join('');
      const last = ser[ser.length - 1];
      const lab = `<text x="${Math.min(X(last.t), Wd - R).toFixed(1)}" y="${(Y(last.v) - 9).toFixed(1)}" text-anchor="end" class="tz-lab">${n(last.v)}</text>`;
      body = grid(0, ymax, 4, L, Wd, R, Y) + holes + area + lines + dots + lab;
    }
    const xt = [];
    const k = Wd < 520 ? 4 : 6;
    if (incX && incX.length) {
      const m = Math.min(k, incX.length - 1);
      for (let i = 0; i <= m; i++) { const p = incX[Math.round(i * (incX.length - 1) / (m || 1))]; xt.push(`<text x="${p.x.toFixed(1)}" y="${H - 10}" class="tz-ax" text-anchor="${i === 0 && m ? 'start' : i === m && m ? 'end' : 'middle'}">${esc(mdhm(p.iso))}</text>`); }
    } else for (let i = 0; i <= k; i++) { const t = t0 + ts * i / k; xt.push(`<text x="${X(t).toFixed(1)}" y="${H - 10}" class="tz-ax" text-anchor="${i === 0 ? 'start' : i === k ? 'end' : 'middle'}">${xl(t)}</text>`); }
    return `<svg class="tz-chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="${esc(SVC_LABEL(svc))} 대화 지표 ${st.view === 'inc' ? '시간당 증가' : '누적'} 추이">
<line x1="${L}" x2="${Wd - R}" y1="${H - B}" y2="${H - B}" class="tz-base"/>${body}${xt.join('')}</svg>`;
  }

  // 일간 증가 — KST 하루 단위 막대. 첫날(출시일·첫 스냅샷)·오늘은 하루가 다 차지 않아 연하게
  function daily(svc, s, opt) {
    const o = opt || {};
    const rows = (s.daily || []).filter(r => r.d != null);
    if (!rows.length) return '<div class="tz-empty">하루치 스냅샷이 쌓이면 그립니다</div>';
    const Wd = W(1), H = o.h || (Wd < 520 ? 200 : 240), L = Wd < 520 ? 40 : 52, R = 10, Tp = 22, B = 26;
    const mx = Math.max(1, ...rows.map(r => r.d));
    // cap: 하루 튄 값이 나머지 막대를 눌러 버리지 않게 눈금을 자른다 — 잘린 막대는 끝까지 차고 실제 값을 적는다
    const ymax = (o.cap && o.cap < mx ? o.cap : mx) * 1.15;
    const Y = v => Tp + (1 - Math.min(v, ymax) / ymax) * (H - Tp - B);
    const slot = (Wd - L - R) / rows.length, labs = slot >= 34;
    const every = Math.max(1, Math.ceil(rows.length / (Wd < 520 ? 6 : 12)));
    const bars = rows.map((r, i) => {
      const a = L + i * slot, w = Math.max(2, Math.min(44, slot * 0.62)), x = a + (slot - w) / 2, y = Y(Math.max(0, r.d));
      const d = `${r.date.slice(5, 7)}/${r.date.slice(8, 10)}`;
      const note = r.launch_day ? ' (출시일 · 출시 시각부터)' : r.est ? ` (집계가 빠진 시간의 ${n(r.est)}은 추정)` : r.gap ? ' (집계가 빠진 시간 제외)' : r.partial ? (i === rows.length - 1 ? ' (오늘 · 진행 중)' : ' (첫 스냅샷부터)') : '';
      const over = r.d > ymax;
      const tip = `${d}${note} · 증가 ${sig(r.d)}${over ? ' (눈금 밖)' : ''} · 합계 ${r.v1_est ? '약 ' : ''}${n(r.v1)}${r.d_total != null && r.d_total !== r.d ? ` · 합계 차이로는 ${sig(r.d_total)} (목록 변동 포함)` : ''}`;
      const lastI = i === rows.length - 1;
      const lab = labs || over || r.d < 0 || lastI ? `<text x="${(lastI && !labs ? a + slot : a + slot / 2).toFixed(1)}" y="${(y - 6).toFixed(1)}" text-anchor="${lastI && !labs ? 'end' : 'middle'}" class="tz-vl${r.partial ? ' p' : ''}">${n(r.d)}</text>` : '';
      const xl = ((i % every === 0 && rows.length - 1 - i >= every / 2) || i === rows.length - 1) ? `<text x="${(a + slot / 2).toFixed(1)}" y="${H - 8}" text-anchor="middle" class="tz-ax">${d}</text>` : '';
      // 추정분(est)은 점선 테두리로 위에 쌓고, 실제로 센 만큼만 채운 막대로 그린다
      const ym = r.est ? Y(Math.max(0, r.d - r.est)) : y;
      const est = r.est ? `<rect x="${(x + 0.5).toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(1, w - 1).toFixed(1)}" height="${Math.max(0, ym - y).toFixed(1)}" class="tz-bar-e"><title>${esc(tip)}</title></rect>` : '';
      const real = r.est && r.d <= r.est ? '' : `<rect x="${x.toFixed(1)}" y="${ym.toFixed(1)}" width="${w.toFixed(1)}" height="${(H - B - ym).toFixed(1)}" rx="${r.est ? 0 : 3}" class="tz-bar${r.partial ? ' tz-bar-p' : ''}"><title>${esc(tip)}</title></rect>`;
      return `<g class="tz-bg" data-tz-pick="1" data-tip="${esc(tip)}"><rect x="${a.toFixed(1)}" y="${Tp}" width="${slot.toFixed(1)}" height="${H - B - Tp}" class="tz-hit"/>
${real}${est}${lab}${xl}</g>`;
    }).join('');
    return `<svg class="tz-chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="${esc(SVC_LABEL(svc))} 일간 증가">
<line x1="${L}" x2="${Wd - R}" y1="${H - B}" y2="${H - B}" class="tz-base"/>${grid(0, ymax, 3, L, Wd, R, Y)}${bars}</svg>`;
  }

  // 출시 후 경과 시간 축 — 티즈 곡선 vs 탑툰챗 KR 누적 일평균 참고선. 단위가 달라 모양(속도)만 본다
  function aligned(a, b) {
    const Wd = W(1), H = Wd < 520 ? 220 : 260, L = Wd < 520 ? 44 : 56, R = 18, Tp = 18, B = 30;
    const l0 = Date.parse(a.lifetime.launch);
    const pts = [{h: 0, v: 0, src: 'anchor'}].concat((a.series || []).map(p => ({h: (Date.parse(p.t) - l0) / 3600e3, v: p.v}))).filter(p => p.h >= 0);
    const hmax = Math.max(24, Math.ceil((pts[pts.length - 1] || {h: 24}).h / 6) * 6);
    const ref = N(b.lifetime.per_day_launch) || 0;
    const vmax = Math.max(...pts.map(p => p.v), ref * hmax / 24) * 1.08 || 1;
    const X = h => L + h / hmax * (Wd - L - R), Y = v => Tp + (1 - v / vmax) * (H - Tp - B);
    const days = hmax > 24 * 6;
    const xt = T.ticks(0, days ? hmax / 24 : hmax, Wd < 520 ? 4 : 8).map(t => { const h = days ? t * 24 : t; return `<text x="${X(h).toFixed(1)}" y="${H - 10}" class="tz-ax" text-anchor="middle">${t === 0 ? '출시' : days ? `D+${t}` : `+${t}h`}</text>`; }).join('');
    const line = `<polyline fill="none" class="tz-ln" points="${pts.map(p => `${X(p.h).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')}"/>`;
    const refLn = ref ? `<line x1="${X(0)}" y1="${Y(0)}" x2="${X(hmax).toFixed(1)}" y2="${Y(ref * hmax / 24).toFixed(1)}" class="tz-ln-tt"/>
<text x="${(X(hmax) - 4).toFixed(1)}" y="${(Y(ref * hmax / 24) - 7).toFixed(1)}" text-anchor="end" class="tz-evt tz-evt-tt">탑툰챗 KR ${K(ref)}/일</text>` : '';
    return `<svg class="tz-chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="출시 후 경과 시간 축 비교"><line x1="${L}" x2="${Wd - R}" y1="${H - B}" y2="${H - B}" class="tz-base"/>${grid(0, vmax, 4, L, Wd, R, Y)}${refLn}${line}${xt}</svg>`;
  }

  // 주가 1년 + 출시 이벤트 세로선 (indexed=true 면 첫 값 100)
  function px(lines, opt) {
    const Wd = W((opt && opt.frac) || 1, 300, 1400), H = Wd < 520 ? 190 : 220, L = Wd < 520 ? 40 : 48, R = 14, Tp = 16, B = 26;
    const ls = lines.filter(l => l.px && l.px.length > 1);
    if (!ls.length) return '<div class="tz-empty">주가 데이터를 아직 받지 못했습니다 (장 마감 뒤 하루 1회 수집)</div>';
    const idx = !!(opt && opt.indexed);
    const all = ls.map(l => Object.assign({}, l, {pts: l.px.map(p => ({t: Date.parse(p.t), v: idx ? p.v / l.px[0].v * 100 : p.v}))}));
    const t0 = Math.min(...all.map(l => l.pts[0].t)), t1 = Math.max(...all.map(l => l.pts[l.pts.length - 1].t)), ts = (t1 - t0) || 1;
    const vs = all.flatMap(l => l.pts.map(p => p.v)), lo = Math.min(...vs) * 0.96, hi = Math.max(...vs) * 1.04;
    const X = t => L + (t - t0) / ts * (Wd - L - R), Y = v => Tp + (1 - (v - lo) / (hi - lo || 1)) * (H - Tp - B);
    const ev = ((opt && opt.events) || []).filter(e => { const t = Date.parse(e[0]); return t >= t0 && t <= t1 + 86400e3 * 3; })
      .map((e, i) => { const x = X(Math.min(Date.parse(e[0]), t1)); return `<line x1="${x.toFixed(1)}" x2="${x.toFixed(1)}" y1="${Tp}" y2="${H - B}" class="tz-ev"/><text x="${(x - 3).toFixed(1)}" y="${Tp + 10 + (i % 3) * 11}" class="tz-evt" text-anchor="end">${esc(e[1])}</text>`; }).join('');
    const paths = all.map(l => `<polyline fill="none" class="tz-px" style="stroke:${l.color}" points="${l.pts.map(p => `${X(p.t).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' ')}"/>`).join('');
    // 끝값 라벨 — 선 색으로, 두 선이 겹치면 위아래로 벌린다
    const ey = all.map(l => Y(l.pts[l.pts.length - 1].v));
    if (ey.length === 2 && Math.abs(ey[0] - ey[1]) < 13) { const up = ey[0] <= ey[1] ? 0 : 1, gap = (13 - Math.abs(ey[0] - ey[1])) / 2; ey[up] -= gap; ey[1 - up] += gap; }
    const ends = all.map((l, i) => { const p = l.pts[l.pts.length - 1]; return `<circle cx="${X(p.t).toFixed(1)}" cy="${Y(p.v).toFixed(1)}" r="3.2" style="fill:${l.color}"/>
<text x="${(X(p.t) - 6).toFixed(1)}" y="${(ey[i] - 7).toFixed(1)}" text-anchor="end" class="tz-pxl" style="fill:${l.color}">${n(p.v, 0)}</text>`; }).join('');
    const xt = [0, 0.25, 0.5, 0.75, 1].map((f, i) => { const t = t0 + ts * f, d = new Date(t + 9 * 3600e3).toISOString(); return `<text x="${X(t).toFixed(1)}" y="${H - 8}" class="tz-ax" text-anchor="${i === 0 ? 'start' : i === 4 ? 'end' : 'middle'}">${d.slice(2, 4)}.${d.slice(5, 7)}</text>`; }).join('');
    return `<svg class="tz-chart" viewBox="0 0 ${Wd} ${H}" role="img" aria-label="모회사 주가 1년">${grid(lo, hi, 4, L, Wd, R, Y, v => idx ? n(v, 0) : K(v))}${ev}${paths}${ends}${xt}</svg>`;
  }

  // ------------------------------------------------------------ 서비스 탭 (티즈 · 탑툰챗)
  function kpis(s) {
    const Lt = s.latest || {}, g = s.growth || {}, lt = s.lifetime || {}, m = s.meta || {};
    const mom = g.mom != null
      ? `<div class="tz-kv num ${cls(g.mom_pct)}">${sig(g.mom_pct, 1)}%</div><div class="tz-ks">${dl(g.mom)} 30일 전 대비 · 기준 ${esc(md(g.mom_base_t))}${g.mom_base_est ? '(집계가 빠져 추정)' : ''}${g.mom_excl ? ` · 과거 값 없는 ${n(g.mom_excl)}개 제외` : ''}</div>`
      : `<div class="tz-kv tz-kv-s">MoM 데이터 쌓이는 중 <span class="tz-dn">D-${n(g.mom_days_left)}</span></div>
<div class="tz-ks">첫 기록 ${esc(mdhm(g.first_t))} 이후 ${dl(g.since_first)} · 24h ${g.d24 == null ? '<span class="flat">대기</span>' : dl(g.d24)} · 시간당 <b class="num">${tnum(g.rate_all)}</b></div>`;
    const ratio = g.rate_recent != null && g.rate_all ? g.rate_recent / g.rate_all : null;
    const newEv = (s.events || []).filter(e => e.kind === 'new').length;
    const new30 = (s.new30 || []).length;
    return `<div class="tz-kpis">
<div class="tz-k tz-hero"><div class="tz-kl">누적 ${esc(m.metric || '대화')} 수</div><div class="tz-kv num">${n(Lt.count)}</div>
<div class="tz-ks">${g.d24 != null ? `${dl(g.d24)} 24h · ` : (g.since_first != null ? `${dl(g.since_first)} 추적 후 · ` : '')}${esc(mdhm(s.asof))} 기준 · 캐릭터당 ${K(Lt.per_char)}</div></div>
<div class="tz-k"><div class="tz-kl">MoM 증가</div>${mom}</div>
<div class="tz-k"><div class="tz-kl">시간당 증가</div><div class="tz-kv num">${tnum(g.rate_recent)}<small>/h</small></div>
<div class="tz-ks">${g.rate_recent_from ? `최근 구간(${esc(hm(g.rate_recent_from))}~)` : '최근 구간 쌓이는 중'} · 전체 평균 ${tnum(g.rate_all)}/h${ratio ? ` · <span class="tz-dl ${ratio >= 1 ? 'up' : 'down'} num">${ratio >= 1 ? '▲' : '▼'}${n(ratio, 2)}×</span>` : ''}</div></div>
<div class="tz-k"><div class="tz-kl">캐릭터 수</div><div class="tz-kv num">${n(Lt.n_chars)}${new30 ? `<small> +${n(new30)}</small>` : ''}</div>
<div class="tz-ks">최근 30일 신규 ${n(new30)}${newEv ? ` · 추적 중 감지 ${newEv}` : ''}${Lt.n_hidden ? ` · 목록 숨김 ${n(Lt.n_hidden)}(계속 집계)` : ''}${Lt.n_official != null && Lt.n_official !== Lt.n_chars ? ` · 원작 IP ${n(Lt.n_official)} · 탑툰챗 오리지널 ${n(Lt.n_chars - Lt.n_official)}` : ''}</div></div>
</div>
<div class="tz-age">
<span><b>${esc(m.label)}</b> 출시 ${esc(date(lt.launch))}${String(lt.launch || '').slice(11, 16) && String(lt.launch || '').slice(11, 16) !== '00:00' ? ` ${esc(String(lt.launch).slice(11, 16))}` : ''} · <b class="tz-dplus num">D+${n(lt.dplus)}</b>${lt.days_launch < 2 ? ` <span class="flat">(${n(lt.hours_launch, 1)}시간째 · 시간당 ${K(lt.per_hour_launch)})</span>` : ` <span class="flat">(${n(lt.days_launch, 0)}일)</span>`}</span>
${lt.first_char ? `<span>첫 캐릭터 ${esc(date(lt.first_char))} 이후 <b class="num">${n(lt.days_first_char, 0)}일</b></span>` : ''}
<span>누적 일평균 <b class="num">${K(lt.per_day_launch)}</b>/일 <span class="flat">(출시 기준${lt.days_launch < 1 ? ' · 하루 미만은 1일로 나눔' : ''})</span></span>
${lt.per_day_first_char != null ? `<span>첫 캐릭터 기준 <b class="num">${K(lt.per_day_first_char)}</b>/일</span>` : ''}
</div>`;
  }

  function intervals(s) {
    const iv = s.intervals || [];
    if (!iv.length) return '<div class="tz-empty">구간이 생기려면 점이 두 개 필요합니다</div>';
    const mx = Math.max(1, ...iv.map(i => i.per_h || 0));
    // 30분 구간이 수천 개라 최근 200개만 표로 보인다
    const rows = iv.slice(0, 200);
    return `<div class="tz-x tz-ivs"><table class="tz-t">
<thead><tr><th class="nl">구간</th><th class="nr">합계</th><th class="nr">증가량</th><th class="nr">시간당</th></tr></thead>
<tbody>${rows.map(i => `<tr>
<td class="nl"><span class="num">${esc(`${mdhm(i.t0)} → ${md(i.t0) === md(i.t1) ? hm(i.t1) : mdhm(i.t1)}`)}</span></td>
<td class="nr num">${n(i.v1)}</td>
<td class="nr num ${cls(i.d)}">${sig(i.d)}</td>
<td class="nr"><span class="tz-hb"><i style="width:${Math.max(2, Math.max(0, i.per_h || 0) / mx * 100).toFixed(0)}%"></i></span><span class="num">${n(i.per_h, 0)}</span></td></tr>`).join('')}</tbody></table></div>
${iv.length > rows.length ? `<div class="tz-note">최근 ${n(rows.length)}구간만 표시 · 전체 ${n(iv.length)}구간은 위 증가량 차트에 있습니다</div>` : ''}`;
  }

  function top(s, k, limit, noNote) {
    const tt = k === 'toptoon';
    const rows = (s.chars || []).slice(0, limit || 5);
    const maxShare = Math.max(1, ...rows.map(c => c.share || 0));
    return `<div class="tz-x"><table class="tz-t tz-top">
<thead><tr><th class="nl">#</th><th class="nl">${esc(s.unit || '캐릭터')}</th><th class="nr">${esc((s.meta || {}).metric || '대화')}</th>
<th class="nr">24h</th><th class="nr">MoM</th><th class="nr">좋아요</th><th class="nr">일평균</th><th class="nr">점유율</th>${tt ? '<th class="nr">조회→채팅</th>' : ''}</tr></thead>
<tbody>${rows.map((c, i) => `<tr>
<td class="nl num tz-rk">${i + 1}</td>
<td class="nl"><div class="tz-who">${img(c.avatar, c.name, s)}<div><b>${esc(c.name)}</b><div class="tz-sub">${esc(c.work || '—')} · ${esc(T.genre(c.genre))}</div></div></div></td>
<td class="nr num"><b>${n(c.count)}</b></td>
<td class="nr num">${c.d24 != null ? `<span class="${cls(c.d24)}">${sig(c.d24)}</span>` : (c.since_first != null ? `<span class="flat" title="24시간 기록이 쌓이기 전 — 첫 스냅샷 이후 증가">${sig(c.since_first)}*</span>` : '—')}</td>
<td class="nr num">${c.mom != null ? `<span class="${cls(c.mom)}">${sig(c.mom)}</span>` : '<span class="flat" title="30일 기록이 쌓이는 중">—</span>'}</td>
<td class="nr num">${n(c.likes)}</td>
<td class="nr num" title="${esc(`출시·등록 중 늦은 날 이후 ${n(c.days, 1)}일 · 등록일 기준이면 ${n(c.per_day_created, 1)}/일`)}">${K(c.per_day)}</td>
<td class="nr"><span class="tz-hb"><i style="width:${((c.share || 0) / maxShare * 100).toFixed(0)}%"></i></span><span class="num">${n(c.share, 1)}%</span></td>
${tt ? `<td class="nr num">${c.conv == null ? '—' : `${n(c.conv, 2)}%`}</td>` : ''}</tr>`).join('')}</tbody></table></div>
${noNote ? '' : '<div class="tz-note">* 24시간 기록 전에는 첫 스냅샷 이후 증가 · 일평균 = 누적 ÷ (출시일과 캐릭터 등록일 중 늦은 날부터 경과일, 최소 1일)</div>'}`;
  }

  function bars(rows) {
    const mx = Math.max(1, ...rows.map(r => r.count));
    return `<div class="tz-bars">${rows.map((r, i) => `<div class="tz-br">
<div class="tz-bn">${esc(r.key)}<span class="flat"> · ${n(r.n)}캐릭터</span></div>
<div class="tz-bt"><i style="width:${(r.count / mx * 100).toFixed(1)}%;background:${GCOL[i % GCOL.length]}"></i></div>
<div class="tz-bv num">${K(r.count)} <span class="flat">${n(r.share, 1)}%</span></div></div>`).join('')}</div>`;
  }

  function genreMix(s) {
    const rows = s.by_genre || [];
    const stack = rows.map((r, i) => `<i style="width:${(r.share || 0).toFixed(2)}%;background:${GCOL[i % GCOL.length]}" title="${esc(T.genre(r.key))} ${n(r.share, 1)}%"></i>`).join('');
    return `<div class="tz-stack">${stack}</div>
<div class="tz-leg">${rows.map((r, i) => `<span><i style="background:${GCOL[i % GCOL.length]}"></i>${esc(T.genre(r.key))} <b class="num">${n(r.share, 1)}%</b> <span class="flat">${n(r.n)}캐릭터 · 캐릭터당 ${K(r.per_char)}</span></span>`).join('')}</div>`;
  }

  function eff(s) {
    const Lt = s.latest || {}, metric = (s.meta || {}).metric;
    const rows = (s.chars || []).filter(c => c.per_like != null).slice().sort((a, b) => b.likes / Math.max(1, b.count) - a.likes / Math.max(1, a.count)).slice(0, 6);
    return `<div class="tz-eff"><div><span class="tz-kl">전체</span><div class="tz-kv num">${tnum(Lt.per_like, 1)}</div><div class="tz-ks">${esc(metric)} / 좋아요 1</div></div>
${Lt.conv != null ? `<div><span class="tz-kl">조회 → 채팅</span><div class="tz-kv num">${n(Lt.conv, 2)}%</div><div class="tz-ks">chatCount ÷ viewCount</div></div>` : ''}
<div><span class="tz-kl">상위 5 집중도</span><div class="tz-kv num">${tnum((s.concentration || {}).top5_share, 1)}%</div><div class="tz-ks">HHI ${tnum((s.concentration || {}).hhi)}</div></div></div>
<div class="tz-x"><table class="tz-t"><thead><tr><th class="nl">좋아요 효율 높은 순</th><th class="nr">좋아요</th><th class="nr">${esc(metric)}</th><th class="nr">건/좋아요</th></tr></thead>
<tbody>${rows.map(c => `<tr><td class="nl">${esc(c.name)} <span class="flat">${esc(c.work || '')}</span></td><td class="nr num">${n(c.likes)}</td><td class="nr num">${K(c.count)}</td><td class="nr num">${n(c.per_like, 1)}</td></tr>`).join('')}</tbody></table></div>`;
  }

  function timeline(s) {
    const tl = s.timeline || [];
    const ev = (s.events || []).slice(0, 6);
    const evh = ev.length ? `<div class="tz-evs">${ev.map(e => `<span class="tz-chip ${e.kind === 'new' ? 'ok' : 'warn'}"${e.kind === 'hidden' ? ' title="목록 API 에서는 빠졌지만 상세 API 로는 살아 있어 계속 집계합니다"' : ''}>${T.evLabel(e.kind)} · ${esc(e.name)} · ${esc(mdhm(e.ts))}</span>`).join('')}</div>` : '<div class="tz-note">추적 시작 뒤 새로 생기거나 사라진 캐릭터가 여기 칩으로 뜹니다 (아직 없음)</div>';
    return `${evh}<ol class="tz-tl">${tl.map(c => `<li><span class="tz-tld num">${esc(date(c.created_at))}</span><span class="tz-tln"><b>${esc(c.name)}</b> <span class="flat">${esc(c.work || '')}</span></span><span class="tz-tlv num">${K(c.count)}</span></li>`).join('')}</ol>`;
  }

  function rank(s) {
    const r = (s.ranking || []).slice(0, 10);
    if (!r.length) return '';
    const by = {}; (s.chars || []).forEach(c => { by[c.id] = c; });
    const mx = Math.max(1, ...r.map(x => x.score || 0));
    return `<section class="tz-card"><h3>실시간 랭킹 <span class="tz-h3s">${esc(mdhm(s.ranking_ts))} · score = 사이트 실시간 점수</span></h3>
<div class="tz-x"><table class="tz-t"><tbody>${r.map(x => { const c = by[x.character_id] || {}; return `<tr><td class="nl num tz-rk">${x.rank}</td>
<td class="nl"><div class="tz-who">${img(c.avatar, x.name, s)}<b>${esc(x.name || c.name)}</b></div></td>
<td class="nr"><span class="tz-hb"><i style="width:${((x.score || 0) / mx * 100).toFixed(0)}%"></i></span><span class="num">${n(x.score, 0)}</span></td>
<td class="nr num">${c.count != null ? K(c.count) : '—'}</td></tr>`; }).join('')}</tbody></table></div></section>`;
  }

  // 집계가 빠져 추정으로 나눠 넣은 구간 안내
  const estNote = (s, who) => (s.gaps || []).filter(g => g.d).map(g => `<div class="tz-note">${who}${esc(mdhm(g.t0))} ~ ${esc(mdhm(g.t1))} 집계가 빠졌습니다. 그 사이 늘어난 합계 ${sig(g.d)}은 앞뒤 누적값으로 확인한 값이고, 날짜별로 나눈 것(점선 막대)만 직전 2주의 시간대별 비중으로 추정했습니다.</div>`).join('');

  function regionDaily(rows) {
    const have = rows.filter(r => (r[1].daily || []).some(x => x.d != null));
    if (have.length < 2) return '';
    const h = W(1) < 520 ? 150 : 170;
    return `<section class="tz-card"><h3>지역별 일간 증가 <span class="tz-h3s">채팅 수 하루 증가분 · KST 자정 기준 · 지역마다 세로 눈금이 다름 · 연한 막대 = 하루가 다 차지 않은 날${have.some(r => (r[1].daily || []).some(x => x.est)) ? ' · 점선 막대 = 집계가 빠져 추정한 값' : ''}</span></h3>
${have.map(([rg, s], i) => { const sx = T.regStat(s.daily); return `<h4 class="tz-h4${i ? '' : ' first'}">${rg} <span class="tz-h3s">${sx ? `${T.dayName(sx.last.date)} ${n(sx.last.d)} · 최근 ${n(sx.n7)}일 평균 ${n(sx.avg7)}${sx.est7 ? `(${sx.est7}일은 일부 추정)` : ''}${sx.chg == null ? '' : ` · 직전 7일 대비 ${sig(sx.chg, 1)}%`}` : '하루치 대기'}</span></h4>
${daily('toptoon', s, {h, cap: sx && sx.cap})}`; }).join('')}
<div class="tz-pick" aria-live="polite">막대를 누르면 날짜·증가량·합계가 여기 나옵니다</div>
${have.map(([rg, s]) => estNote(s, `${rg} `)).join('')}
<div class="tz-note">캐릭터 채팅만 집계(단체방 미포함 — 아래에 따로 표시). 캐릭터가 추가·삭제된 날은 누적 합계가 한 번에 움직여 증가분이 튀거나 음수가 될 수 있다 — 눈금 밖으로 튄 날은 막대를 끝까지 채우고 실제 값을 적는다. 지역 간 집계 단위가 같은지는 확인되지 않았다.</div></section>`;
  }

  // 탑툰챗 지역(KR·JP·NA·TW) — 같은 캐릭터라도 도메인마다 따로 센다
  function regions(kr, d) {
    const R = d.regions || {};
    const rows = [['KR', kr], ['JP', R.toptoon_jp], ['NA', R.toptoon_na], ['TW', R.toptoon_tw]].filter(r => r[1]);
    if (rows.length < 2) return '';
    const mx = Math.max(1, ...rows.map(r => (r[1].lifetime || {}).per_day_launch || 0));
    return `<section class="tz-card"><h3>지역별 탑툰챗 <span class="tz-h3s">chat.toptoon.com · .jp · global · .net — 지역 출시일(대략) 기준 일평균</span></h3>
<div class="tz-x"><table class="tz-t"><thead><tr><th class="nl">지역</th><th class="nr">출시</th><th class="nr">캐릭터</th><th class="nr">누적 채팅</th><th class="nr">조회</th><th class="nr">조회→채팅</th><th class="nr">출시 후 일평균</th><th class="nr">추적 후</th><th class="nl">1위</th></tr></thead>
<tbody>${rows.map(([rg, s]) => { const Lt = s.latest || {}, lt = s.lifetime || {}, g = s.growth || {}, t = (s.top5 || [])[0] || {}; return `<tr>
<td class="nl"><b>${rg}</b></td><td class="nr num">${esc(md(lt.launch))} <span class="flat">D+${n(lt.dplus)}</span></td>
<td class="nr num">${n(Lt.n_chars)}</td><td class="nr num"><b>${K(Lt.count)}</b></td><td class="nr num">${K(Lt.views)}</td><td class="nr num">${Lt.conv == null ? '—' : `${n(Lt.conv, 2)}%`}</td>
<td class="nr"><span class="tz-hb"><i style="width:${((lt.per_day_launch || 0) / mx * 100).toFixed(0)}%"></i></span><span class="num">${K(lt.per_day_launch)}</span></td>
<td class="nr num">${g.d24 != null ? `<span class="${cls(g.d24)}">${sig(g.d24)}</span> <span class="flat">24h</span>` : `<span class="${cls(g.since_first)}">${sig(g.since_first)}</span>`}</td>
<td class="nl">${esc(t.name || '—')} <span class="flat num">${K(t.count)}</span></td></tr>`; }).join('')}</tbody></table></div>
<div class="tz-note">JP·NA·TW 는 KR 원작 캐릭터를 현지 출시한 것 — 캐릭터 등록일(createdAt)이 지역 출시보다 앞서므로 지역 출시일 기준으로 나눈다. JP 5/27 · NA 7/31 · TW 5/27 은 대략값.</div></section>
${regionDaily(rows)}`;
  }

  // 단체방(여러 캐릭터 대화) — 사이트가 캐릭터와 따로 세는 항목이라 위 합계에 넣지 않는다. HTS 자료에는 이 모양이 없어 늘 자체 수집본을 쓴다
  function multiRooms() {
    const s = ((got.self || {}).data || {}).multi;
    if (!s || !(s.chars || []).length) return '';
    const Lt = s.latest || {}, g = s.growth || {}, err = (got.self.data.errors || {}).toptoon_multi;
    const has = (s.daily || []).some(r => r.d != null);
    return `<section class="tz-card"><h3>단체방 <span class="tz-h3s">여러 캐릭터와 함께 하는 대화 · KR · 위 누적·일간·지역 합계에 넣지 않고 따로 셈 · ${esc(mdhm(s.asof))} 기준</span></h3>
${err ? `<div class="tz-note">이번 회차 수집 실패 — 직전 값입니다: ${esc(err)}</div>` : ''}
<div class="tz-facts">
<div><span>누적 채팅</span><b class="num">${n(Lt.count)}</b><small>방당 ${K(Lt.per_char)}</small></div>
<div><span>단체방 수</span><b class="num">${n(Lt.n_chars)}</b><small>첫 공개 ${esc(date((s.lifetime || {}).launch))}</small></div>
<div><span>${g.d24 != null ? '24시간 증가' : '추적 후 증가'}</span><b class="num">${g.d24 != null ? sig(g.d24) : g.since_first != null ? sig(g.since_first) : '—'}</b><small>첫 기록 ${esc(mdhm(g.first_t))}</small></div>
<div><span>30일 증가</span><b class="num">${g.mom != null ? sig(g.mom) : '—'}</b><small>${g.mom != null ? `${sig(g.mom_pct, 1)}%` : `쌓이는 중 D-${n(g.mom_days_left)}`}</small></div>
</div>
${has ? `<h4 class="tz-h4">일간 증가 <span class="tz-h3s">KST 자정 기준 · 연한 막대 = 하루가 다 차지 않은 날</span></h4>${daily('toptoon', s, {h: W(1) < 520 ? 150 : 170})}<div class="tz-pick" aria-live="polite">막대를 누르면 날짜·증가량·합계가 여기 나옵니다</div>` : ''}
<h4 class="tz-h4">많이 대화한 단체방 <span class="tz-h3s">상위 ${n(Math.min(10, s.chars.length))} / ${n(s.chars.length)}</span></h4>${top(Object.assign({unit: '단체방'}, s), 'toptoon', 10, true)}</section>`;
  }

  function stock(k, s, d) {
    const co = ((d.market || {}).companies || {})[k];
    const m = s.meta || {}, p = m.parent || {};
    if (!co) return `<section class="tz-card"><h3>상장 모회사 · ${esc(p.name || '')} (${esc(p.code || '')})</h3><div class="tz-empty">주가·시총은 장 마감 뒤 하루 1회 받습니다 (아직 없음)</div></section>`;
    const mdl = T.model(T.svcAll(k, s, d), inputs[k], co, d.tax);
    const pxs = co.px || [];
    const r1y = pxs.length > 1 ? (pxs[pxs.length - 1].v / pxs[0].v - 1) * 100 : null;
    const q = co.quote || {};
    return `<section class="tz-card tz-stock"><h3>상장 모회사 · ${esc(co.name)} <span class="num">${esc(co.code)}</span>${co.old_name ? ` <span class="tz-h3s">구 ${esc(co.old_name)}</span>` : ''}</h3>
<div class="tz-g2s"><div>${px([{px: pxs, color: 'var(--tz-a)'}], {events: co.events, frac: W(1) > 860 ? 0.58 : 1})}</div>
<div class="tz-facts">
<div><span>현재가</span><b class="num">${tnum(co.price)}</b><small class="${cls(r1y)}">1년 ${r1y == null ? '—' : `${sig(r1y, 1)}%`}</small></div>
<div><span>시가총액</span><b class="num">${q.mcap_eok == null ? '—' : won(q.mcap_eok * 1e8)}</b><small>PER ${tnum(q.per, 1)} · PBR ${tnum(q.pbr, 2)}</small></div>
<div><span>${esc(mdl.coYear || '')} 영업이익</span><b class="num">${won(mdl.coOp)}</b><small>매출 ${won(mdl.coSales)}</small></div>
<div><span>${esc(m.label)} 모델 연매출</span><b class="num">${won(mdl.revY)}</b><small>회사 매출의 ${mdl.salesShare == null ? '—' : `${n(mdl.salesShare, mdl.salesShare < 1 ? 2 : 1)}%`} (수익·가치 탭 가정)</small></div>
</div></div>
<div class="tz-note">${esc(p.verify || '')}. ${k === 'teaz' ? '티즈는 레진(키다리스튜디오 연결 매출 대부분 = 웹툰)의 신규 서비스라 현재 매출 비중은 극히 작다 — 주가는 티즈보다 웹툰 본업·IP 이슈에 훨씬 크게 반응한다.' : '탑툰챗은 엔키AX(구 탑코미디어)가 직접 운영 — 성인 웹툰 본업 대비 비중은 모델 가정에 크게 좌우된다.'} 세로선 = 출시 이벤트.</div></section>`;
  }

  function service(k, d) {
    const s = (d.services || {})[k];
    const m = (s && s.meta) || {};
    if (!s) return `<div class="tz-empty">${esc(SVC_LABEL(k))} 첫 스냅샷을 기다리는 중입니다${(d.errors || {})[k] ? ` · 최근 실패 ${esc(d.errors[k])}` : ''}</div>`;
    const toggle = ['cum', 'inc'].map(v => `<button type="button" class="${st.view === v ? 'on' : ''}" data-tz-view="${v}">${v === 'cum' ? '누적' : '증가량'}</button>`).join('');
    const err = (d.errors || {})[k] ? `<span class="tz-chip warn" title="이번 회차 수집 실패 — 직전 스냅샷 기준">수집 실패 ${esc(d.errors[k])}</span>` : '';
    const part = s.incomplete ? '<span class="tz-chip warn" title="목록 변경으로 캐릭터가 통째로 빠진 스냅샷이라 합계가 실제보다 작다">캐릭터 누락 · 합계 믿지 말 것</span>' : '';
    const anom = (s.anomalies || []).length ? `<span class="tz-chip warn" title="직전 스냅샷보다 누적치가 줄었다 — 사이트 집계 정정·삭제 가능">감소 ${s.anomalies.length}캐릭터</span>` : '';
    return `<header class="tz-mast">
<div><div class="tz-eyebrow">${esc(m.operator)} · ${esc(m.en)}</div><h2>${esc(m.label)} <span>대화 지표 트래커</span></h2></div>
<div class="tz-mr">${err}${part}${anom}<span class="tz-chip">${esc(m.metric_note)}</span><span class="tz-chip">30분 스냅샷 · ${esc(mdhm(s.asof))}</span></div>
</header>
${kpis(s)}
<section class="tz-card"><h3>누적 ${esc(m.metric)} 추이 <span class="seg tz-seg" role="group" aria-label="차트 보기">${toggle}</span></h3>
${chart(k, s)}
${st.view === 'inc' ? '<div class="tz-pick" aria-live="polite">막대를 누르면 구간·증가량이 여기 나옵니다</div>' : ''}
<div class="tz-legend"><span><i class="tz-li"></i>${esc(m.label)} 누적</span>${st.view === 'inc' ? '<span class="flat">막대 = 구간 시간당 증가</span>' : '<span class="flat">점 = 하루 마지막 스냅샷</span>'}${(s.gaps || []).length && st.view !== 'inc' ? '<span class="flat">점선 = 집계가 빠진 구간(추정해 채우지 않음)</span>' : ''}</div>
${(s.added || []).map(a => `<div class="tz-note">${esc(md(a.t))}부터 로그인해야 보이던 캐릭터 ${n(a.n)}개(당시 ${n(a.count)}건)를 합계에 더했습니다. 그만큼 뛴 것은 일간·30일 증가에서 뺍니다.</div>`).join('')}
</section>
<section class="tz-card"><h3>일간 증가 <span class="tz-h3s">하루 단위 · KST 자정 기준 · 연한 막대 = 하루가 다 차지 않은 날(첫날·오늘${(s.gaps || []).some(g => !g.d) ? '·집계가 빠진 날' : ''})${(s.gaps || []).some(g => g.d) ? ' · 점선 막대 = 집계가 빠져 추정한 값' : ''}</span></h3>
${daily(k, s)}
<div class="tz-pick" aria-live="polite">막대를 누르면 날짜·증가량·합계가 여기 나옵니다</div>${estNote(s, '')}</section>
<div class="tz-g2">
<section class="tz-card"><h3>구간별 증가 <span class="tz-h3s">30분 스냅샷 · ${n((s.intervals || []).length)}구간</span></h3>${intervals(s)}</section>
<section class="tz-card"><h3>원작별 합계 <span class="tz-h3s">${k === 'toptoon' ? '첫 해시태그(원작·시나리오 제목) 기준 · 전부 회사 제작' : '웹툰별'}</span></h3>${bars(s.by_work || [])}${k === 'toptoon' ? `<h4 class="tz-h4">출처별 <span class="tz-h3s">원작 IP = 탑툰 웹툰·노벨피아 원작 / 탑툰챗 오리지널 = 회사 자체 기획</span></h4>${bars(s.by_kind || [])}` : ''}</section>
</div>
<section class="tz-card"><h3>TOP 5 캐릭터</h3>${top(s, k, 5)}</section>
<div class="tz-g2">
<section class="tz-card"><h3>장르별 비중</h3>${genreMix(s)}</section>
<section class="tz-card"><h3>좋아요 · 대화 효율</h3>${eff(s)}</section>
</div>
<div class="tz-g2">
<section class="tz-card"><h3>신규 캐릭터 타임라인 <span class="tz-h3s">등록일 최신순 · 최근 30일 ${n((s.new30 || []).length)}</span></h3>${timeline(s)}</section>
${rank(s) || `<section class="tz-card"><h3>전체 캐릭터 <span class="tz-h3s">${n((s.chars || []).length)}</span></h3>${top(s, k, 17, true)}</section>`}
</div>
${k === 'toptoon' ? regions(s, d) + multiRooms() : ''}
${stock(k, s, d)}`;
  }

  // ------------------------------------------------------------ 비교 탭
  function compare(d) {
    const S = d.services || {}, a = S.teaz, b = S.toptoon;
    if (!a || !b) return '<div class="tz-empty">두 서비스 스냅샷이 모두 있어야 비교합니다</div>';
    const C = (d.compare || {}).rows || {};
    const ra = C.teaz || {}, rb = C.toptoon || {};
    const growth = r => r.mom_pct != null ? `<b class="num ${cls(r.mom_pct)}">${sig(r.mom_pct, 1)}%</b> <span class="flat">MoM</span>`
      : (r.d24_pct != null ? `<b class="num ${cls(r.d24_pct)}">${sig(r.d24_pct, 1)}%</b> <span class="flat">24h · MoM D-${n(r.mom_days_left)}</span>`
        : `<span class="flat">MoM D-${n(r.mom_days_left)} · 24h 대기</span>`);
    const row = (lab, fa, fb, note) => `<tr><td class="nl">${lab}${note ? `<div class="tz-sub">${note}</div>` : ''}</td><td class="nr">${fa}</td><td class="nr">${fb}</td></tr>`;
    const coA = ((d.market || {}).companies || {}).teaz, coB = ((d.market || {}).companies || {}).toptoon;
    const topl = s => (s.top5 || []).map((c, i) => `<li>${img(c.avatar, c.name, s)}<span class="num tz-rk">${i + 1}</span><span class="tz-tln"><b>${esc(c.name)}</b><span class="flat"> ${esc(c.work || '')}</span></span><span class="num">${K(c.count)}</span></li>`).join('');
    const lines = [];
    if (coA && coA.px) lines.push({px: coA.px, color: 'var(--tz-a)'});
    if (coB && coB.px) lines.push({px: coB.px, color: 'var(--tz-b)'});
    return `<header class="tz-mast"><div><div class="tz-eyebrow">같은 화면 비교 · 원값이 아니라 속도와 밀도</div><h2>티즈 <span>×</span> 탑툰챗</h2></div></header>
${(d.compare || {}).caveat ? `<div class="tz-caveat">${esc(d.compare.caveat)}</div>` : ''}
<section class="tz-card"><div class="tz-x"><table class="tz-t tz-cmp">
<thead><tr><th class="nl">지표</th><th class="nr">티즈 <span class="flat">(메시지)</span></th><th class="nr">탑툰챗 <span class="flat">(채팅)</span></th></tr></thead>
<tbody>
${row('성장률', growth(ra), growth(rb), '헤드라인 비교 — MoM, 없으면 24h')}
${row('출시 후 경과', `<b class="num">D+${n(a.lifetime.dplus)}</b> <span class="flat">${esc(date(a.lifetime.launch))} 10:00</span>`, `<b class="num">D+${n(b.lifetime.dplus)}</b> <span class="flat">KR ${esc(date(b.lifetime.launch))} · 첫 캐릭터 ${esc(date(b.lifetime.first_char))} (${n(b.lifetime.days_first_char, 0)}일)</span>`)}
${row('누적 일평균', `<b class="num">${K(ra.per_day_launch)}</b>/일`, `<b class="num">${K(rb.per_day_launch)}</b>/일`, '출시일 기준 · 하루 미만은 1일')}
${row('캐릭터당 일평균', `<b class="num">${tnum(ra.per_day_per_char, 1)}</b>`, `<b class="num">${tnum(rb.per_day_per_char, 1)}</b>`)}
${row('캐릭터 수', `<b class="num">${n(ra.n_chars)}</b>`, `<b class="num">${n(rb.n_chars)}</b> <span class="flat">원작 IP ${n(b.latest.n_official)} · 오리지널 ${n(b.latest.n_chars - b.latest.n_official)}</span>`)}
${row('캐릭터당 누적', `<b class="num">${K(ra.per_char)}</b>`, `<b class="num">${K(rb.per_char)}</b>`)}
${row('최근 30일 신규 캐릭터', `<b class="num">${n(ra.new30)}</b>`, `<b class="num">${n(rb.new30)}</b>`)}
${row('상위 5 집중도', `<b class="num">${tnum(ra.top5_share, 1)}%</b>`, `<b class="num">${tnum(rb.top5_share, 1)}%</b>`)}
${row('누적 합계 (각자 단위)', `<span class="num">${n(ra.count)}</span>`, `<span class="num">${n(rb.count)}</span>`, '단위가 달라 나란히 놓기만 — 비율 해석 금지')}
${row('수익 모델 연매출', `<span class="num">${won(T.model(a, inputs.teaz, coA, d.tax).revY)}</span>`, `<span class="num">${won(T.model(T.svcAll('toptoon', b, d), inputs.toptoon, coB, d.tax).revY)}</span>`, '수익·가치 탭 가정 기준')}
</tbody></table></div></section>
<section class="tz-card"><h3>출시 후 경과 시간 축 <span class="tz-h3s">티즈 누적 곡선 vs 탑툰챗 KR 출시 후 누적 일평균(참고선) — 단위가 달라 기울기(속도)만 비교</span></h3>
${aligned(a, b)}
<div class="tz-legend"><span><i class="tz-li"></i>티즈 (출시 10:00 = 0 기준)</span><span><i class="tz-li tz-li-tt"></i>탑툰챗 KR ${K(b.lifetime.per_day_launch)}/일 × 경과일 (참고선)</span></div>
<div class="tz-note">탑툰챗은 스냅샷 이전 이력이 없어 실제 초기 곡선을 모른다 — 출시 후 ${n(b.lifetime.dplus)}일 누적을 일수로 나눈 평균 속도를 직선으로 그은 참고선이다. 출시 초기 속도는 평균보다 높거나 낮을 수 있다.</div></section>
<div class="tz-g2">
<section class="tz-card"><h3>티즈 TOP 5</h3><ol class="tz-tl tz-tl2">${topl(a)}</ol></section>
<section class="tz-card"><h3>탑툰챗 TOP 5</h3><ol class="tz-tl tz-tl2">${topl(b)}</ol></section>
</div>
<section class="tz-card"><h3>모회사 주가 1년 <span class="tz-h3s">첫 값 = 100</span></h3>
${px(lines, {indexed: true, events: [['2026-03-17', '탑툰챗 KR'], ['2026-07-25', '탑툰챗 NA'], ['2026-10-19', '티즈 오픈']]})}
<div class="tz-legend"><span><i class="tz-li" style="background:var(--tz-a)"></i>${esc((coA || {}).name || '키다리스튜디오')} 020120</span><span><i class="tz-li" style="background:var(--tz-b)"></i>${esc((coB || {}).name || '엔키AX')} 134580</span></div></section>`;
  }

  // ------------------------------------------------------------ 수익·가치 탭
  function field(k, f, label, val, hint, suf) {
    return `<label class="tz-f"><span>${label}</span><span class="tz-fi"><input type="text" inputmode="decimal" autocomplete="off" data-tzk="${k}:${f}"
value="${esc(T.fmtIn(val, 3))}" aria-label="${esc(label)}">${suf ? `<em>${esc(suf)}</em>` : ''}</span>${hint ? `<small>${hint}</small>` : ''}</label>`;
  }
  function out(k, d) {
    const s = (d.services || {})[k], co = ((d.market || {}).companies || {})[k];
    const inp = inputs[k], mdl = T.model(T.svcAll(k, s, d), inp, co, d.tax), m = s.meta || {};
    const unitF = `${K(mdl.act.v)}/일 × 30 × ${T.fmtIn(inp.charges_per_metric)} 응답/${esc(m.metric)} × ${T.fmtIn(inp.units_per_charge)}${esc(((d.pricing || {})[k] || {}).unit || '')} × ${T.fmtIn(inp.won_per_unit)}원 × 유료 ${T.fmtIn(inp.paid_share)}%`;
    const arpuF = `이용자 ${n(mdl.users, 0)}명${mdl.usersProxied ? ' (대리)' : ''} × ARPU ${n(mdl.arpu, 0)}원`;
    const cons = mdl.consNone
      ? `<div class="tz-cons0">컨센 없음 (추정기관 ${n((co && co.cons && co.cons.n_analyst) || 0)}) <span class="flat">WiseReport${co && co.cons && co.cons.date ? ` 기준 ${esc(co.cons.date)}` : ''} · 최근 3개월 의견 없음 · 네이버 추정 PER/EPS N/A</span></div>
${mdl.baseOp ? `<div class="tz-cons1">대신 기준 = <b>${esc(mdl.baseLabel)}</b> ${won(mdl.baseOp)} → AI챗 추정 영업이익(귀속)이 기존 영업이익 연환산의 <b class="num">${n(mdl.opShareBase, 1)}%</b> · 더하면 <b class="num up">+${n(mdl.opAttr / 1e8, 1)}억</b></div>
<div class="tz-note">${esc((co.baseline || {}).src || '')}</div>` : ''}`
      : mdl.cons.map(c => `<div class="tz-cons1"><b>${esc(c.y)}</b> 컨센 매출 ${n(c.sales, 0)}억 · 영업이익 ${n(c.op, 0)}억
→ AI챗 추정 영업이익이 컨센 영업이익의 <b class="num">${n(c.pct, 1)}%</b> · 컨센 대비 상향 여지 <b class="num up">+${n(c.up, 1)}억</b></div>`).join('')
        + `<div class="tz-note">컨센 기준 ${esc(co.cons.date || '—')} · 추정기관 ${n(co.cons.n_analyst || 0)}곳 · 상향 여지 = 컨센에 AI챗이 빠져 있다고 볼 때의 추정 영업이익 전부</div>`;
    return `<div class="tz-mode"><span class="tz-badge ${mdl.mode}">${mdl.mode === 'arpu' ? 'ARPU 강제' : '단가 모델'}</span>
<span class="tz-formula">${mdl.mode === 'arpu' ? `월매출 = ${arpuF}` : `월매출 = ${unitF}`}</span></div>
<div class="tz-res">
<div><span>월 매출</span><b class="num">${won(mdl.rev)}</b><small>연 ${won(mdl.revY)}</small></div>
<div><span>월 영업이익</span><b class="num">${won(mdl.op)}</b><small>연 ${won(mdl.opY)} · OPM ${T.fmtIn(inp.opm)}%</small></div>
<div><span>단독 가치 시 내재 PER</span><b class="num">${mdl.implied == null ? '—' : `${n(mdl.implied, 1)}배`}</b><small>시총 ${mdl.mcap ? won(mdl.mcap) : '—'} ÷ (연 OP${mdl.stake < 1 ? ` × 지분 ${n(mdl.stake * 100, 2)}%` : ''} × (1−${n(mdl.tax * 100, 0)}%))</small></div>
<div><span>기존 영업이익 대비</span><b class="num">${mdl.opShareBase == null ? (mdl.opShare == null ? '—' : `${n(mdl.opShare, 1)}%`) : `${n(mdl.opShareBase, 1)}%`}</b><small>${mdl.baseLabel ? `기준 ${esc(mdl.baseLabel)} = ${won(mdl.baseOp)} (최근 분기 연환산)` : ''}${mdl.opShare != null ? ` · ${esc(mdl.coYear || '')} OP ${won(mdl.coOp)} 대비 ${n(mdl.opShare, 1)}%` : ''}${mdl.opShareRun != null ? ` · ${esc(mdl.coRunLabel)} 연율 대비 ${n(mdl.opShareRun, 1)}%` : ''}</small></div>
</div>
${mdl.stake < 1 ? `<div class="tz-note">지배지분 귀속 영업이익 = 연 OP ${won(mdl.opY)} × ${n(mdl.stake * 100, 2)}% = <b>${won(mdl.opAttr)}</b> (레진엔터테인먼트 지분, DART 반기보고서)</div>` : ''}
${mdl.platformAnn ? `<div class="tz-chk ${mdl.overPlatform ? 'bad' : 'ok'}">점검 · 모델 연매출 ${won(mdl.revY)} vs 공시 ${esc(mdl.platformLabel)} = ${won(mdl.platformAnn)}${mdl.overPlatform ? ' — <b>모델이 공시 플랫폼 매출(웹툰 포함)을 넘는다: 단위/무료 냥 비중 과대 가능</b>' : ` (${n(mdl.revY / mdl.platformAnn * 100, 0)}% — 웹툰 포함 플랫폼 매출 안쪽)`}</div>` : ''}
<div class="tz-alt"><span>단가 모델 월매출 <b class="num">${won(mdl.unitRev)}</b> (지표 1건 ${n(mdl.unitPrice, 1)}원 · 유료 ${T.fmtIn(inp.paid_share)}%)</span>
<span>ARPU 모델 월매출 <b class="num">${won((mdl.users || 0) * (mdl.arpu || 0))}</b></span>
<span>단가 모델이 함의하는 인당 월 결제 <b class="num">${mdl.arppu == null ? '—' : `${n(mdl.arppu, 0)}원`}</b></span>
<span>현재 PER <b class="num">${tnum(co && co.quote && co.quote.per, 1)}</b> · 포워드 ${tnum(co && co.quote && co.quote.fwd_per, 1)}</span></div>
<div class="tz-consw"><h4>컨센서스 대비</h4>${cons}</div>`;
  }
  function moneyCard(k, d) {
    const s = (d.services || {})[k];
    if (!s) return `<section class="tz-card"><div class="tz-empty">${esc(SVC_LABEL(k))} 스냅샷 대기</div></section>`;
    const P = (d.pricing || {})[k] || {}, inp = inputs[k], m = s.meta || {}, co = ((d.market || {}).companies || {})[k];
    const src = f => (P[f] ? `<b class="${P[f].kind === '미공개' ? 'tz-hid' : ''}">${esc(P[f].kind)}</b> · ${esc(P[f].src)}` : '');
    const mdl = T.model(T.svcAll(k, s, d), inp, co, d.tax);
    const basis = ['auto', 'd24', 'rate', 'life'].map(b => `<button type="button" class="${inp.basis === b ? 'on' : ''}" data-tz-basis="${k}:${b}">${{auto: '자동', d24: '24h 실측', rate: '시간당×24', life: '누적 일평균'}[b]}</button>`).join('');
    return `<section class="tz-card tz-money" data-svc="${k}">
<h3>${esc(m.label)} <span class="tz-h3s">${esc((co && co.name) || (m.parent || {}).name)} ${esc((m.parent || {}).code)}</span>
<span class="tz-acts"><button type="button" class="tz-tg ${inp.arpu_on ? 'on' : ''}" data-tz-arpu="${k}" aria-pressed="${inp.arpu_on}">ARPU 강제 ${inp.arpu_on ? 'ON' : 'OFF'}</button>
<button type="button" class="tz-rs" data-tz-reset="${k}">기본값</button></span></h3>
<div class="tz-act"><span class="tz-kl">활동량 기준</span><span class="seg tz-seg">${basis}</span>
<span class="tz-sub">→ <b class="num">${K(mdl.act.v)}</b> ${esc(m.metric)}/일 · ${esc(mdl.act.label)}</span></div>
<div class="tz-fs">
${field(k, 'arpu', 'ARPU (원/월)', inp.arpu, inp.arpu === T.ARPU ? '사용자 지정 ARPU 5.8만원' : '직접 입력', '원')}
${field(k, 'users', '이용자 수 (MAU·결제자)', inp.users, `비우면 대리값 ${n(mdl.usersProxy, 0)}명 = 월 ${esc(m.metric)} ÷ 1인당`, '명')}
${field(k, 'per_user', `1인당 월 ${esc(m.metric)}`, inp.per_user, src('per_user'), '건')}
</div>
<details class="tz-det"${inp.arpu_on ? '' : ' open'}><summary>단가 모델 가정 (출처·근거)</summary><div class="tz-fs">
${field(k, 'won_per_unit', `${esc(P.unit)} 1개 = 원`, inp.won_per_unit, src('won_per_unit'), '원')}
${field(k, 'units_per_charge', `응답 1회 = ${esc(P.unit)}`, inp.units_per_charge, src('units_per_charge'), P.unit)}
${field(k, 'charges_per_metric', `${esc(m.metric)} 1건당 과금 응답`, inp.charges_per_metric, src('charges_per_metric'), '회')}
${field(k, 'paid_share', '유료 비중', inp.paid_share, src('paid_share'), '%')}
</div></details>
<div class="tz-fs">${field(k, 'opm', '영업이익률 (OPM)', inp.opm, src('opm'), '%')}</div>
<div class="tz-outw" data-tzout="${k}">${out(k, d)}</div>
</section>`;
  }
  function money(d) {
    return `<header class="tz-mast"><div><div class="tz-eyebrow">활동량 × 단가 · 또는 이용자 × ARPU → 영업이익 → 모회사 가치</div><h2>수익 · 가치 <span>모델</span></h2></div></header>
<div class="tz-caveat">프록시 모델 — 회사 공시가 아니다. 공개된 값(탑툰 1코인=220원·응답 100/150냥)만 출처로 쓰고 나머지는 가정(입력칸 아래 근거). 입력값은 이 브라우저에만 저장된다.</div>
<div class="tz-g2">${T.SVC.map(k => moneyCard(k, d)).join('')}</div>`;
  }

  // ------------------------------------------------------------ 본문 · 불러오기
  function body() {
    if (!data) return `<div class="rs-panel">${error ? `티즈·탑툰챗 자료를 불러오지 못했습니다: ${esc(error)}<div class="tz-note">HTS-Web 서버와 자체 수집본 모두 응답하지 않았습니다. 잠시 뒤 '새로 확인'을 눌러 주세요.</div>` : '티즈·탑툰챗 자료를 불러오는 중…'}</div>`;
    if (!inputs) loadInputs(data.pricing);
    const view = st.tab === 'compare' ? compare(data) : st.tab === 'value' ? money(data) : service(TABSVC[st.tab] || 'teaz', data);
    const stale = T.staleHours(meta && meta.asof);
    const srcInfo = k => got[k] ? `${SRC[k].label} ${mdhm(got[k].asof)}` : `${SRC[k].label} ${fail[k] ? '응답 없음' : '—'}`;
    const seg = ['auto', 'hts', 'self'].map(k => `<button type="button" class="${st.src === k ? 'on' : ''}" data-tz-src="${k}" title="${k === 'auto' ? '자체 수집이 기본 · 6시간 넘게 멈추면 HTS · 어느 한쪽에 캐릭터가 빠져 있으면 그 서비스만 온전한 쪽' : esc(srcInfo(k))}">${k === 'auto' ? '자동' : SRC[k].label}</button>`).join('');
    const other = used === 'self' ? 'hts' : 'self';
    const names = a => a.map(x => `${SVC_NAME[x.svc]}${x.missing ? ` ${n(x.missing)}개` : ''}`).join(' · ');
    const tt = swapped.length ? `${SRC[used].label} 집계에 캐릭터가 빠져(${names(swapped)}) 그 서비스는 ${SRC[other].label} 값 표시`
      : short.length ? `${SRC[used].label} 집계에 캐릭터가 빠져(${names(short)}) 합계가 실제보다 작음 · '자동'을 고르면 온전한 값 표시` : '';
    const why = st.src === 'auto' && used === 'hts' ? (got.self ? '자체 수집이 6시간 넘게 멈춰 HTS 값 표시' : '자체 수집본 응답 없음 · HTS 값 표시')
      : st.src !== 'auto' && used !== st.src ? `${SRC[st.src].label} 자료가 없어 ${SRC[used].label} 표시` : '';
    return `<div class="tz">
<div class="tz-srcbar"><span class="tz-kl">자료</span><span class="seg tz-seg">${seg}</span><span class="tz-sub">지금 <b>${esc(SRC[used] ? SRC[used].label : '')}</b> · ${esc(srcInfo('self'))} · ${esc(srcInfo('hts'))}</span></div>
<div class="rs-basis"><span>스냅샷 ${esc(mdhm(meta && meta.asof))}</span><span>배치 ${esc(String(data.built || '').slice(0, 16).replace('T', ' '))}</span><span>모회사 ${esc((data.market_asof || '').slice(0, 16).replace('T', ' ') || '수집 전')}</span>${why ? `<span class="rs-warn">${esc(why)}</span>` : ''}${tt ? `<span class="rs-warn">${esc(tt)}</span>` : ''}${stale ? `<span class="rs-warn">${n(stale, 0)}시간째 새 스냅샷 없음 · 수집 확인 필요</span>` : ''}${error ? `<span class="rs-warn">새로 확인 실패(${esc(error)}) · 직전 자료 표시</span>` : ''}</div>
${view}
<footer class="tz-foot">출처 ${esc(meta && meta.source)}${used === 'self' ? (data.market_src === 'self' ? ' · 모회사 주가·시총·PER·PBR 은 네이버 일봉 자체 수집' + (data.market_asof ? `(${esc(mdhm(data.market_asof))})` : '') + ' · 수익 모델 가정·컨센서스·DART 실적은' : ' · 수익 모델 가정·모회사 시장 자료는') + ' HTS-Web 이 마지막으로 열렸을 때 값' + (data.hts_static_asof ? `(${esc(mdhm(data.hts_static_asof))})` : '') + ' · 실시간 랭킹과 캐릭터별 30일 증가(자체 기록 30일 전까지)는 HTS' : ' · HTS-Web [8000] 캐릭터챗 트래커'} · 수치는 각 서비스가 공개 API 로 내보내는 누적 카운터 그대로(봇·테스트 대화 포함 가능)</footer></div>`;
  }

  function paint() {
    if (!box) return;
    box.innerHTML = body();
  }

  async function load(force) {
    if (loading) return;
    if (!force && data && Date.now() - lastLoad < 10 * 60 * 1000) return paint();
    loading = true;
    if (!data) paint();
    // HTS 와 자체 수집본을 함께 받는다. 한쪽이 15초 안에 답하지 않으면 그쪽은 실패로 본다.
    await Promise.all(Object.keys(SRC).map(async k => {
      const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = ctl ? setTimeout(() => ctl.abort(), 15000) : null;
      try {
        const res = await fetch(SRC[k].url, {cache: 'no-store', signal: ctl ? ctl.signal : undefined});
        if (!res.ok) throw new Error('HTTP ' + res.status);
        const j = await res.json();
        if (!j || !j.ok || !j.data) throw new Error((j && j.error) || '자료 형식 오류');
        got[k] = j; fail[k] = '';
        // 자체 수집이 먼저 오면 HTS 를 기다리지 않고 그린다. HTS 가 뒤이어 오면 랭킹 등을 채워 다시 그린다.
        if (k === 'self' && st.src !== 'hts' && !got.hts && choose()) paint();
      } catch (e) {
        fail[k] = e.name === 'AbortError' ? '시간 초과' : (e.message || String(e));
      } finally { if (timer) clearTimeout(timer); }
    }));
    loading = false;
    if (!choose()) error = `HTS ${fail.hts || '없음'} · 자체 수집 ${fail.self || '없음'}`;
    else { error = ''; lastLoad = Date.now(); }
    paint();
  }

  // 보여 줄 자료 고르기 — 규칙은 teaz_logic.js 의 pickSource
  function choose() {
    const r = T.pickSource(got.hts, got.self, st.src);
    if (!r) return false;
    used = r.used; data = r.data; swapped = r.swapped; short = r.short;
    meta = {asof: got[used].asof, source: got[used].source};
    if (!inputs) loadInputs(data.pricing);
    return true;
  }

  function recalc(k) {
    if (!data || !box) return;
    box.querySelectorAll(`[data-tzout="${k}"]`).forEach(el => { el.innerHTML = out(k, data); });
  }

  function onClick(e) {
    const g = e.target.closest('[data-tz-pick]');
    if (g && box.contains(g)) {
      const card = g.closest('.tz-card');
      if (!card) return;
      card.querySelectorAll('.tz-bg.on').forEach(x => x.classList.remove('on'));
      g.classList.add('on');
      const o = card.querySelector('.tz-pick');
      if (o) { o.textContent = g.getAttribute('data-tip') || ''; o.classList.add('on'); }
      return;
    }
    const b = e.target.closest('button');
    if (!b || !box.contains(b)) return;
    if (b.dataset.tzSrc) { st.src = b.dataset.tzSrc; try { localStorage.setItem(LS_SRC, st.src); } catch (err) { /* 저장소 막힘 */ } choose(); return paint(); }
    if (b.dataset.tzView) { st.view = b.dataset.tzView === 'inc' ? 'inc' : 'cum'; return paint(); }
    if (b.dataset.tzBasis) { const [k, v] = b.dataset.tzBasis.split(':'); inputs[k].basis = v; saveInputs(); return paint(); }
    if (b.dataset.tzArpu) { const k = b.dataset.tzArpu; inputs[k].arpu_on = !inputs[k].arpu_on; saveInputs(); return paint(); }
    if (b.dataset.tzReset) { const k = b.dataset.tzReset; inputs[k] = T.defaults(data.pricing)[k]; saveInputs(); return paint(); }
  }
  function onInput(e) {
    const el = e.target.closest('input[data-tzk]');
    if (!el) return;
    const [k, f] = el.dataset.tzk.split(':');
    if (!inputs || !inputs[k] || !(f in inputs[k])) return;
    inputs[k][f] = T.parseIn(el.value);
    saveInputs();
    recalc(k);
  }
  function onChange(e) {
    const el = e.target.closest('input[data-tzk]');
    if (el) el.value = T.fmtIn(T.parseIn(el.value), 3);
  }

  window.TeazView = {
    TABS: [['teaz', '티즈'], ['toptoon', '탑툰챗'], ['compare', '비교'], ['value', '수익·가치']],
    // el: 그릴 자리. tab: teaz | toptoon | compare | value
    show: function (el, tab, force) {
      if (box !== el) {
        box = el;
        el.addEventListener('click', onClick);
        el.addEventListener('input', onInput);
        el.addEventListener('change', onChange);
      }
      st.tab = tab;
      load(force);
    },
    reload: function () { return load(true); },
  };
})();
