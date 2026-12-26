/* 수출입 분석 > 품목별 10일 단위 잠정치(TRASS): 자료 불러오기와 관리자용 올리기 창.
   자료는 서버 함수 /.netlify/functions/trade-prelim 에서만 받는다(공개 저장소에는 두지 않는다). 표시 자체는 research.js 가 한다. */
(function () {
  'use strict';
  const L = window.TradePrelimLogic, R = window.ResearchLogic;
  if (!L || !R) return;
  const URL_ = '/.netlify/functions/trade-prelim', STALE_MS = 5 * 60 * 1000;
  // .xls·.xlsx 를 읽는 도구. 올릴 때만 불러오고, 내용이 바뀌면 브라우저가 실행을 막는다(integrity).
  const SHEET = {src: 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js', integrity: 'sha384-vtjasyidUo0kW94K5MXDXntzOJpQgBKXmE7e2Ga4LG0skTTLeBi97eFAXsqewJjw'};
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const cache = {data: null, at: 0, error: null};
  let pending = null;

  function authHeaders() { const token = window.YMAuth && window.YMAuth.token && window.YMAuth.token(); return token ? {Authorization: 'Bearer ' + token} : {}; }
  async function call(options = {}) {
    const response = await fetch(URL_, {cache: 'no-store', ...options, headers: {...authHeaders(), ...(options.headers || {})}});
    const body = await response.json().catch(() => null);
    if (!response.ok || !body || !body.codes) throw new Error((body && body.error) || 'HTTP ' + response.status);
    return body;
  }
  function load(force) {
    if (!force && cache.at && Date.now() - cache.at < STALE_MS) return Promise.resolve(cache);
    if (!pending) pending = call().then(data => { cache.data = data; cache.error = null; }, error => { cache.error = error.message; }).then(() => { cache.at = Date.now(); pending = null; return cache; });
    return pending;
  }

  // ---- 파일 읽기 ----
  function loadSheetReader() {
    if (window.XLSX) return Promise.resolve(window.XLSX);
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      Object.assign(s, {src: SHEET.src, integrity: SHEET.integrity, crossOrigin: 'anonymous'});
      s.onload = () => (window.XLSX ? resolve(window.XLSX) : reject(new Error('엑셀 읽기 도구를 불러오지 못했습니다.')));
      s.onerror = () => { s.remove(); reject(new Error('엑셀 읽기 도구를 불러오지 못했습니다. 표를 복사해 아래 칸에 붙여넣어 주세요.')); };
      document.head.append(s);
    });
  }
  function decode(bytes) {
    try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch (e) { return new TextDecoder('euc-kr').decode(bytes); }
  }
  // 통계 사이트의 .xls 는 실제로는 HTML 표인 경우가 많다. 합쳐진 칸은 펼쳐서 채운다.
  function htmlTables(source) {
    const doc = new DOMParser().parseFromString(source, 'text/html'), tables = [...doc.querySelectorAll('table')].filter(t => !t.querySelector('table'));
    const outside = doc.body ? doc.body.cloneNode(true) : null;
    if (outside) outside.querySelectorAll('table,script,style').forEach(n => n.remove());
    const caption = outside ? outside.textContent.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
    return tables.map(table => {
      const grid = [];
      [...table.rows].forEach((tr, r) => {
        grid[r] = grid[r] || [];
        let c = 0;
        [...tr.cells].forEach(cell => {
          while (grid[r][c] !== undefined) c++;
          const value = cell.textContent.replace(/\s+/g, ' ').trim(), down = Math.min(cell.rowSpan || 1, table.rows.length - r);
          for (let y = 0; y < down; y++) for (let x = 0; x < (cell.colSpan || 1); x++) { grid[r + y] = grid[r + y] || []; grid[r + y][c + x] = value; }
          c += cell.colSpan || 1;
        });
      });
      const rows = grid.map(row => Array.from(row, v => v ?? ''));
      return caption ? [[caption], ...rows] : rows;
    });
  }
  function sheetTables(XLSX, bytes) {
    const book = XLSX.read(bytes, {type: 'array'});
    return book.SheetNames.map(name => {
      const sheet = book.Sheets[name], ref = sheet['!ref'];
      if (!ref) return [];
      const base = XLSX.utils.decode_range(ref).s, rows = XLSX.utils.sheet_to_json(sheet, {header: 1, raw: true, defval: '', blankrows: true});
      (sheet['!merges'] || []).forEach(m => {
        const value = (rows[m.s.r - base.r] || [])[m.s.c - base.c];
        for (let r = m.s.r; r <= m.e.r; r++) for (let c = m.s.c; c <= m.e.c; c++) if (rows[r - base.r]) rows[r - base.r][c - base.c] = value;
      });
      return rows;
    });
  }
  async function readFile(file) {
    const bytes = new Uint8Array(await file.arrayBuffer()), magic = [...bytes.slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
    if (magic === '504b0304' || magic === 'd0cf11e0') return sheetTables(await loadSheetReader(), bytes);
    const source = decode(bytes);
    return /<table[\s>]/i.test(source) ? htmlTables(source) : [L.splitText(source)];
  }

  // ---- 올리기 창 (관리자) ----
  const due = () => L.latestDue(Date.now());
  const form = {open: false, month: null, span: null, flow: 'exp', unit: 'auto', hs: '', sources: [], pasted: '', busy: false, message: null, result: null};
  let box = null, trade = null, onSaved = null;

  function analyse() {
    form.result = null;
    const sources = [...form.sources, ...(form.pasted.trim() ? [{name: '붙여넣은 표', tables: [L.splitText(form.pasted)]}] : [])];
    if (!sources.length) return;
    const items = trade.items || [], options = {month: form.month, span: form.span, flow: form.flow, unit: form.unit === 'auto' ? 'auto' : Number(form.unit), hs: form.hs || null, codes: items.map(i => i.hs), now: Date.now()};
    const found = new Map(), errors = [], notes = new Set();
    for (const source of sources) {
      const reads = source.tables.filter(rows => rows.length).map(rows => L.readTable(rows, options)), good = reads.filter(r => r.entries.length);
      if (!good.length) { errors.push(`${source.name}: ${source.error || (reads.find(r => r.errors.length) || {errors: ['읽을 표가 없습니다.']}).errors[0]}`); continue; }
      for (const read of good) {
        read.errors.forEach(e => errors.push(`${source.name}: ${e}`));
        read.notes.forEach(n => notes.add(n));
        for (const e of read.entries) {
          const key = [e.hs, e.flow, e.month, e.span].join('|'), before = found.get(key);
          if (before && Math.abs(before.amount - e.amount) > 1) errors.push(`같은 칸에 다른 값이 있습니다: HS ${e.hs} ${L.spanLabel(e.month, e.span)}`);
          else found.set(key, e);
        }
      }
    }
    const rows = L.compare([...found.values()], items), codes = (cache.data && cache.data.codes) || {}, get = (e, span) => { const hit = found.get([e.hs, e.flow, e.month, span].join('|')); if (hit) return hit.amount; const kept = (((codes[e.hs] || {})[e.flow] || {})[e.month] || {})[span]; return kept ? kept[0] : null; };
    rows.forEach(e => { const smaller = L.SPANS.slice(0, L.SPANS.indexOf(e.span)).map(s => get(e, s)).filter(R.isNumber); e.shrunk = smaller.some(v => v > e.amount); });
    form.result = {rows, errors, notes: [...notes]};
  }
  const labelOf = hs => { const item = (trade.items || []).find(i => hs === i.hs) || (trade.items || []).find(i => hs.startsWith(i.hs)); return item ? item.label : '—'; };

  function targets() {
    const d = due(), codes = (cache.data && cache.data.codes) || {}, has = i => { const pick = L.pickCodes({codes}, i.hs, form.flow); return Boolean(pick && pick.hs.every(hs => ((codes[hs][form.flow] || {})[d.month] || {})[d.span])); };
    const items = (trade.items || []).map(i => ({...i, done: has(i)})), done = items.filter(i => i.done).length;
    return `<div class="tp-codes"><h3 class="rs-sub">받을 품목 · ${L.spanLabel(d.month, d.span, true)} (${done}/${items.length} 받음)</h3><div class="tp-chips">${items.map(i => `<button type="button" class="${i.done ? 'done' : ''}" data-tp-copy="${esc(i.hs)}" title="누르면 HS 코드를 복사합니다">${i.done ? '✓ ' : ''}${esc(i.label)} <i>${esc(i.hs)}</i></button>`).join('')}</div></div>`;
  }
  function preview() {
    const r = form.result;
    if (!r) return '';
    const bad = r.rows.filter(e => e.ok === false).length, shrunk = r.rows.filter(e => e.shrunk).length, unit = r.rows.some(e => R.isNumber(e.diff) && Math.abs(e.diff) > 50), blocked = r.errors.length > 0 && !r.rows.length;
    const check = e => (e.ok === true ? '<span class="tp-ok">일치</span>' : e.ok === false ? `<span class="tp-bad">확정치와 ${R.signed(e.diff, 1)} 차이</span>` : e.shrunk ? '<span class="tp-bad">앞 구간보다 작음</span>' : '<span class="rs-dim">—</span>');
    return `${r.errors.map(e => `<p class="tp-msg bad">${esc(e)}</p>`).join('')}${r.notes.map(n => `<p class="tp-msg">${esc(n)}</p>`).join('')}
      ${bad ? `<p class="tp-msg bad">확정치와 1% 넘게 다른 값이 ${bad}칸 있습니다. 금액 단위와 기준 구간이 맞는지 먼저 확인해 주세요.${unit ? ' 차이가 50%를 넘어 저장을 막았습니다.' : ''}</p>` : ''}
      ${blocked ? '' : `<div class="rs-tablebox tp-preview"><table class="rs-table"><thead><tr><th>품목</th><th>HS</th><th>구분</th><th>구간</th><th class="n">금액</th><th class="n">중량(톤)</th><th>확정치 대조</th></tr></thead><tbody>${r.rows.map(e => `<tr><td>${esc(labelOf(e.hs))}</td><td class="n">${esc(e.hs)}</td><td>${e.flow === 'exp' ? '수출' : '수입'}</td><td>${L.spanLabel(e.month, e.span, true)}</td><td class="n">${R.usdLabel(e.amount)}</td><td class="n">${e.weight == null ? '—' : Math.round(e.weight / 1000).toLocaleString('ko-KR')}</td><td>${check(e)}</td></tr>`).join('')}</tbody></table></div>
      <div class="tp-row"><button type="button" class="btn tp-save" data-tp="save"${form.busy || unit || !r.rows.length ? ' disabled' : ''}>${form.busy ? '저장하는 중…' : `${r.rows.length.toLocaleString('ko-KR')}칸 저장`}</button><button type="button" class="btn" data-tp="clear">비우기</button>${shrunk && !bad ? '<span class="tp-bad">누계가 줄어든 칸이 있습니다</span>' : ''}</div>`}`;
  }
  function paintResult() { const el = box && box.querySelector('.tp-result'); if (el) el.innerHTML = preview(); }
  function paint() {
    if (!box) return;
    box.hidden = !(form.open && cache.data && cache.data.can_edit);
    if (box.hidden) { box.innerHTML = ''; return; }
    const d = due(), log = (cache.data.log || [])[0];
    if (!form.month) { form.month = d.month; form.span = d.span; }
    const periods = [];
    for (let i = 0; i < 14; i++) { const m = L.monthAdd(d.month, -i); for (const s of ['m', 'd20', 'd10']) if (L.isPublished(m, s, Date.now())) periods.push([m, s]); }
    const option = (value, label, now) => `<option value="${esc(value)}"${String(value) === String(now) ? ' selected' : ''}>${esc(label)}</option>`;
    box.innerHTML = `<div class="rs-panel-head"><div><h2>TRASS 잠정치 올리기</h2><p>TRASS 잠정치조회에서 받은 엑셀을 넣거나 표를 복사해 붙여넣으면 품목별로 나눠 담습니다. 저장한 자료는 로그인한 회원에게만 보입니다.</p></div><div class="rs-tools">${log ? `<span class="rs-dim tp-last">마지막 저장 ${esc(new Date(log.at).toLocaleString('ko-KR', {timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false}))} · ${log.values}칸</span><button type="button" class="btn" data-tp="undo"${form.busy ? ' disabled' : ''}>직전 저장 되돌리기</button>` : ''}<button type="button" class="btn" data-tp="close">닫기</button></div></div>
      ${form.message ? `<p class="tp-msg ${form.message.bad ? 'bad' : 'good'}" role="status">${esc(form.message.text)}</p>` : ''}
      ${targets()}
      <div class="tp-row"><label>기준 구간<select class="search" data-tp-field="period">${periods.map(([m, s]) => option(m + s, L.spanLabel(m, s, true), form.month + form.span)).join('')}</select></label>
        <label>구분<select class="search" data-tp-field="flow">${option('exp', '수출', form.flow)}${option('imp', '수입', form.flow)}</select></label>
        <label>금액 단위<select class="search" data-tp-field="unit">${option('auto', '표에서 읽기', form.unit)}${option('1', '달러', form.unit)}${option('1000', '천 달러', form.unit)}${option('1000000', '백만 달러', form.unit)}</select></label>
        <label>품목코드가 없는 표<select class="search" data-tp-field="hs">${option('', '해당 없음', form.hs)}${(trade.items || []).map(i => option(i.hs, `${i.label} ${i.hs}`, form.hs)).join('')}</select></label></div>
      <div class="tp-inputs"><label class="tp-drop" tabindex="0"><input type="file" multiple accept=".xls,.xlsx,.csv,.txt,.html,.htm" hidden><b>엑셀 파일 고르기</b><span>${form.sources.length ? esc(form.sources.map(s => s.name).join(', ')) : '여러 개를 한 번에 골라도 되고, 여기로 끌어다 놓아도 됩니다'}</span></label>
        <textarea class="search tp-paste" spellcheck="false" aria-label="TRASS 표 붙여넣기" placeholder="또는 TRASS 화면의 표를 머리글까지 복사해 여기에 붙여넣기">${esc(form.pasted)}</textarea></div>
      <div class="tp-result">${preview()}</div>`;
  }

  async function addFiles(files) {
    form.message = null;
    for (const file of files) {
      const source = {name: file.name, tables: [], error: null};
      try { source.tables = await readFile(file); } catch (error) { source.error = error.message || '파일을 읽지 못했습니다.'; }
      form.sources = [...form.sources.filter(s => s.name !== file.name), source];
    }
    analyse(); paint();
  }
  async function send(body, done) {
    if (form.busy) return;
    form.busy = true; form.message = null; paint();
    try {
      cache.data = await call({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      cache.at = Date.now(); cache.error = null;
      form.message = {text: done};
      if (body.action === 'save') { form.sources = []; form.pasted = ''; form.result = null; }
    } catch (error) { form.message = {text: '저장하지 못했습니다: ' + error.message, bad: true}; }
    form.busy = false; paint();
    if (onSaved && !form.message.bad) onSaved();
  }

  function onClick(event) {
    const copy = event.target.closest('[data-tp-copy]'), action = event.target.closest('[data-tp]');
    if (copy) {
      const code = copy.dataset.tpCopy;
      const show = ok => { form.message = {text: ok ? `HS ${code} 을 복사했습니다.` : `복사하지 못했습니다. HS ${code}`, bad: !ok}; paint(); };
      return navigator.clipboard ? navigator.clipboard.writeText(code).then(() => show(true), () => show(false)) : show(false);
    }
    if (!action) return;
    const name = action.dataset.tp;
    if (name === 'close') { form.open = false; return paint(); }
    if (name === 'clear') { form.sources = []; form.pasted = ''; form.result = null; form.message = null; return paint(); }
    if (name === 'undo') return send({action: 'undo'}, '직전 저장을 되돌렸습니다. 한 번 더 누르면 다시 원래대로 돌아갑니다.');
    if (name === 'save' && form.result) return send({action: 'save', entries: form.result.rows.map(({hs, name: label, flow, month, span, amount, weight}) => ({hs, name: label, flow, month, span, amount, weight}))}, `${form.result.rows.length.toLocaleString('ko-KR')}칸을 저장했습니다.`);
  }
  function onChange(event) {
    if (event.target.type === 'file') return addFiles([...event.target.files]);
    const field = event.target.dataset.tpField;
    if (!field) return;
    if (field === 'period') { form.month = event.target.value.slice(0, 6); form.span = event.target.value.slice(6); } else form[field] = event.target.value;
    form.message = null; analyse(); paint();
  }
  function onInput(event) { if (event.target.classList.contains('tp-paste')) { form.pasted = event.target.value; analyse(); paintResult(); } }
  function onDrop(event) {
    const zone = event.target.closest('.tp-drop');
    if (!zone) return;
    event.preventDefault();
    zone.classList.toggle('over', event.type === 'dragover');
    if (event.type === 'drop') addFiles([...event.dataTransfer.files]);
  }

  window.TradePrelim = {
    load,
    get data() { return cache.data; },
    get error() { return cache.error; },
    canEdit: () => Boolean(cache.data && cache.data.can_edit),
    toggle() { form.open = !form.open; form.message = null; paint(); if (form.open && box) box.scrollIntoView({block: 'nearest'}); },
    // 수출입 분석 화면이 다시 그려질 때마다 새 칸에 붙인다. 고르던 파일과 설정은 남겨 둔다.
    mount(element, tradeData, saved) {
      box = element; trade = tradeData; onSaved = saved;
      if (!box) return;
      box.addEventListener('click', onClick); box.addEventListener('change', onChange); box.addEventListener('input', onInput);
      ['dragover', 'dragleave', 'drop'].forEach(type => box.addEventListener(type, onDrop));
      paint();
    },
    repaint: paint,
  };
})();
