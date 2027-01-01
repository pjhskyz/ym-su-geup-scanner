/* 수출입 분석 > 품목별 10일 단위 잠정치(TRASS): 자료 불러오기와 관리자용 올리기 창.
   공개 통계와 별도로 관리자 자료는 회원용 함수에서만 받는다. 표시 자체는 research.js 가 한다. */
(function () {
  'use strict';
  const L = window.TradePrelimLogic, R = window.ResearchLogic;
  if (!L || !R) return;
  const URL_ = '/.netlify/functions/trade-prelim', STALE_MS = 5 * 60 * 1000;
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
  function combine() { cache.data = {...cache.privateData, ...L.combined(cache.publicData,cache.privateData)}; }
  function load(force) {
    if (!force && cache.at && Date.now() - cache.at < STALE_MS) return Promise.resolve(cache);
    if (!pending) {
      const before = cache.privateData;
      pending = Promise.allSettled([
        fetch('/trade_releases.json', {cache: 'no-store', signal: AbortSignal.timeout(12000)}).then(async r => {
          if (!r.ok) throw new Error('공개 잠정치 조회 실패');
          const data = await r.json();
          if (!Array.isArray(data.entries)) throw new Error('공개 잠정치 형식 오류');
          cache.publicData = data;
        }),
        call({signal: AbortSignal.timeout(12000)}).then(data => { if (cache.privateData === before) cache.privateData = data; }),
      ]).then(([pub, priv]) => {
        if (priv.status === 'rejected' && cache.privateData === before) cache.privateData = null;
        cache.error = pub.status === 'rejected' ? '공개 자료를 불러오지 못했습니다' : priv.status === 'rejected' ? '회원 자료를 불러오지 못했습니다' : null;
        combine(); cache.at = cache.error ? 0 : Date.now(); return cache;
      }).finally(() => { pending = null; });
    }
    return pending;
  }

  function decode(bytes) {
    try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); } catch (e) { return new TextDecoder('euc-kr').decode(bytes); }
  }
  // 통계 사이트의 .xls 는 실제로는 HTML 표인 경우가 많다. 합쳐진 칸은 펼쳐서 채운다.
  function htmlTables(source) {
    let expanded = 0;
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
          expanded += down * (cell.colSpan || 1);
          if (expanded > 250000 || c + (cell.colSpan || 1) > 256) throw new Error('표를 더 작게 나눠 주세요.');
          for (let y = 0; y < down; y++) for (let x = 0; x < (cell.colSpan || 1); x++) { grid[r + y] = grid[r + y] || []; grid[r + y][c + x] = value; }
          c += cell.colSpan || 1;
        });
      });
      const rows = grid.map(row => Array.from(row, v => v ?? ''));
      return caption ? [[caption], ...rows] : rows;
    });
  }
  // 브라우저에서 필요한 워크시트의 셀 값만 읽는다. 외부 스크립트·링크·매크로는 실행하지 않는다.
  async function sheetTables(bytes) {
    const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const u16 = p => dv.getUint16(p,true), u32 = p => dv.getUint32(p,true);
    const fail = () => { throw new Error('이 통합 문서는 표를 복사해서 붙여넣어 주세요.'); };
    let end = bytes.length-22;
    while (end >= 0 && end > bytes.length-65600 && u32(end) !== 0x06054b50) end--;
    if (end < 0 || u32(end) !== 0x06054b50 || u16(end+10) > 500) fail();
    let p = u32(end+16), budget = 16*1024*1024, cells = 0;
    const decoder = new TextDecoder(), sheets = [], strings = [];
    for (let n = 0; n < u16(end+10); n++) {
      if (u32(p) !== 0x02014b50) fail();
      const name = decoder.decode(bytes.subarray(p+46, p+46+u16(p+28)));
      const start = u32(p+42), method = u16(p+10), len = u32(p+20), size = u32(p+24);
      p += 46 + u16(p+28) + u16(p+30) + u16(p+32);
      if (!/^xl\/(sharedStrings|worksheets\/sheet\d+)\.xml$/.test(name)) continue;
      if (size > budget || u32(start) !== 0x04034b50 || ![0,8].includes(method)) fail();
      const pos = start+30+u16(start+26)+u16(start+28);
      if (pos+len > bytes.length) fail();
      const data = bytes.subarray(pos,pos+len);
      let raw = data;
      if (method === 8) {
        const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
        raw = new Uint8Array(size);
        let k = 0;
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          if (chunk.value.length+k > size) { await reader.cancel(); fail(); }
          raw.set(chunk.value,k); k += chunk.value.length;
        }
        if (k !== size) fail();
      }
      if (raw.length !== size) fail();
      budget -= size;
      const xml = decoder.decode(raw);
      if (/<!DOCTYPE/i.test(xml)) fail();
      const doc = new DOMParser().parseFromString(xml,'application/xml');
      if (doc.querySelector('parsererror')) fail();
      if (name === 'xl/sharedStrings.xml') doc.querySelectorAll('si').forEach(node => strings.push(node.textContent));
      else sheets.push(doc);
    }
    if (!sheets.length) fail();
    const coord = ref => {
      const m = /^([A-Z]{1,3})([1-9]\d{0,4})$/.exec(ref);
      if (!m) fail();
      const x = [...m[1]].reduce((v,c) => v*26+c.charCodeAt(0)-64,0)-1, y = Number(m[2])-1;
      if (x > 255 || y >= 20000) fail();
      return [x,y];
    };
    return sheets.map(doc => {
      const grid = [];
      doc.querySelectorAll('sheetData row c').forEach(c => {
        if (++cells > 250000) fail();
        const [x,y] = coord(c.getAttribute('r')), t = c.getAttribute('t'), val = c.querySelector('v')?.textContent ?? '';
        (grid[y] ||= [])[x] = t === 's' && val ? strings[Number(val)] ?? '' : t === 'inlineStr' ? c.querySelector('is')?.textContent || '' : val;
      });
      doc.querySelectorAll('mergeCell').forEach(node => {
        const [[x,y],[right,bottom]] = node.getAttribute('ref').split(':').map(coord);
        for (let j=y;j<=bottom;j++) for (let k=x;k<=right;k++) {
          if (++cells > 250000) fail();
          (grid[j] ||= [])[k] = grid[y]?.[x] ?? '';
        }
      });
      return Array.from(grid,row=>Array.from(row || [],v=>v ?? ''));
    });
  }
  async function readFile(file) {
    if (file.size > 8*1024*1024) throw new Error('파일을 8MB 이하로 나눠 주세요.');
    const bytes = new Uint8Array(await file.arrayBuffer()), magic = [...bytes.slice(0, 4)].map(b => b.toString(16).padStart(2, '0')).join('');
    if (magic === '504b0304') return sheetTables(bytes);
    if (magic === 'd0cf11e0') throw new Error('구형 XLS 파일은 표를 복사해 붙여넣거나 XLSX로 변환해 주세요.');
    const source = decode(bytes);
    return /<table[\s>]/i.test(source) ? htmlTables(source) : [L.splitText(source)];
  }

  // ---- 올리기 창 (관리자) ----
  const due = () => L.latestDue(Date.now());
  const form = {open: false, month: null, span: null, flow: 'exp', unit: 'auto', hs: '', worldCount: '', sources: [], pasted: '', busy: false, message: null, result: null};
  let box = null, trade = null, onSaved = null;

  function analyse() {
    form.result = null;
    const sources = [...form.sources, ...(form.pasted.trim() ? [{name: '붙여넣은 표', tables: [L.splitText(form.pasted)]}] : [])];
    if (!sources.length) return;
    const items = trade.items || [], options = {month: form.month, span: form.span, flow: form.flow, unit: form.unit === 'auto' ? 'auto' : Number(form.unit), hs: form.hs || null, worldCount: form.worldCount, codes: L.trackedCodes(items).map(i => i.hs), now: Date.now()};
    const found = new Map(), errors = [], notes = new Set();
    if (form.worldCount && (sources.length !== 1 || sources[0].tables.filter(t => t.length).length !== 1)) {
      form.result = {rows: [], notes: [], errors: ['국가 전체 원표는 한 번에 하나씩 넣어 주세요.']}; return;
    }
    for (const source of sources) {
      const reads = source.tables.filter(rows => rows.length).map(rows => L.readTable(rows, options)), good = reads.filter(r => r.entries.length);
      if (!good.length) { errors.push(`${source.name}: ${source.error || (reads.find(r => r.errors.length) || {errors: ['읽을 표가 없습니다.']}).errors[0]}`); continue; }
      for (const read of good) {
        read.errors.forEach(e => errors.push(`${source.name}: ${e}`));
        read.notes.forEach(n => notes.add(n));
        for (const e of read.entries) {
          const key = [e.hs, e.flow, e.month, e.span].join('|'), before = found.get(key);
          if (before && (before.amount !== e.amount || before.weight !== e.weight)) errors.push(`같은 칸에 다른 값이 있습니다: HS ${e.hs} ${L.spanLabel(e.month, e.span)}`);
          else found.set(key, e);
        }
      }
    }
    const codes = cache.data?.codes || {};
    const changes = [...found.values()].filter(e => {
      const prev = codes[e.hs]?.[e.flow]?.[e.month]?.[e.span];
      return !prev?.[2]?.member || prev[0] !== e.amount || prev[1] !== (e.weight ?? null);
    });
    if (found.size > changes.length) notes.add(`기존 TRASS 저장값과 같은 ${found.size - changes.length}건은 그대로 유지합니다.`);
    const rows = L.compare(changes, items), get = (e, span) => { const hit = found.get([e.hs, e.flow, e.month, span].join('|')); if (hit) return hit.amount; const kept = (((codes[e.hs] || {})[e.flow] || {})[e.month] || {})[span]; return kept ? kept[0] : null; };
    rows.forEach(e => { const smaller = L.SPANS.slice(0, L.SPANS.indexOf(e.span)).map(s => get(e, s)).filter(R.isNumber); e.shrunk = smaller.some(v => v > e.amount); });
    if (rows.some(e => e.hs.startsWith('US:'))) {
      if (rows.some(e => !e.hs.startsWith('US:'))) errors.push('미국향과 전 세계 자료를 따로 저장하세요.');
      if (rows.some(e => e.shrunk)) errors.push('미국향 수출 누계가 감소했습니다. 구간과 금액을 다시 확인하세요.');
    }
    form.result = {rows, errors, notes: [...notes]};
  }
  const labelOf = hs => { if (hs.startsWith('US:')) return '색조화장품(미국)'; const codes = L.trackedCodes(trade.items), item = codes.find(i => hs === i.hs) || codes.find(i => hs.startsWith(i.hs)); return item ? item.label : '—'; };

  const precise = value => R.isNumber(value) ? value.toLocaleString('ko-KR', {maximumFractionDigits: 4}) : '—';
  function usTargets() {
    if (form.flow !== 'exp' || !trade.items.some(i => i.destination === 'US')) return '';
    const missing = L.US_COLOR.filter(hs => !cache.data.codes['US:' + hs]?.exp?.[form.month]?.[form.span]?.[2]?.member);
    return `<div class="tp-codes"><h3 class="rs-sub">색조화장품(미국) · 수출 · TRASS ${L.US_COLOR.length-missing.length}/${L.US_COLOR.length}개</h3>
      ${missing.length ? `<p class="tp-msg">미확인 HS ${missing.join(', ')} · 미국향만 별도 입력하세요. 목적국은 US, 단위는 달러와 kg입니다.</p>
        <button type="button" class="rs-link" data-tp-copy="${esc(L.usHeader)}">미국향 표 머리글 복사</button>` : ''}</div>`;
  }
  function targets() {
    const {month, span, flow} = form, items = trade.items || [];
    const {status, groups, done, publicOnly} = L.coverage(items, cache.data, flow, month, span);
    const batches = groups.map(codes => `<button type="button" data-tp-copy="${esc(codes.join(','))}" title="다중조회용 코드 복사">${esc(codes.join(','))}</button>`).join('');
    const singles = status.map(i => {
      const hit = i.done ? cache.data.codes[i.hs][flow][month][span] : null;
      return `<tr><td><button type="button" class="rs-link" data-tp-copy="${esc(i.hs)}" title="HS 코드 복사">${esc(i.hs)}</button></td><td>${esc(i.label)}</td>
        <td>${i.done ? '<span class="tp-ok">TRASS</span>' : i.publicOnly ? '공개 자료만' : '미수신'}</td>
        <td class="n">${precise(hit?.[0])}</td><td class="n">${precise(hit?.[1])}</td></tr>`;
    }).join('');
    return `<div class="tp-codes"><h3 class="rs-sub">${flow === 'exp' ? '수출' : '수입'} · ${L.spanLabel(month, span, true)} · TRASS ${done}/${status.length}개${publicOnly ? ' · 공개 자료만 ' + publicOnly + '개' : ''}</h3>
      ${batches ? `<p class="tp-msg"><a class="rs-link" target="_blank" rel="noopener noreferrer" href="https://www.bandtrass.or.kr/customs/total.do?command=CUS001View&amp;viewCode=CUS00401">TRASS 잠정치조회 ↗</a> · 빠진 품목을 누르면 다중조회용 HS 코드가 복사됩니다.</p><div class="tp-chips tp-group-codes">${batches}</div>` : ''}
      <details><summary>품목별 수신 현황과 TRASS 저장값</summary>
        <div class="rs-tablebox tp-preview"><table class="rs-table"><thead><tr><th>HS</th><th>품목</th><th>구분</th><th class="n">금액(달러)</th><th class="n">중량(kg)</th></tr></thead><tbody>${singles}</tbody></table></div>
      </details></div>`;
  }
  function preview() {
    const r = form.result;
    if (!r) return '';
    const bad = r.rows.filter(e => e.ok === false).length, shrunk = r.rows.filter(e => e.shrunk).length, unit = r.rows.some(e => R.isNumber(e.diff) && Math.abs(e.diff) > 50), blocked = r.errors.length > 0 || !r.rows.length;
    const check = e => (e.ok === true ? '<span class="tp-ok">일치</span>' : e.ok === false ? `<span class="tp-bad">확정치와 ${R.signed(e.diff, 1)} 차이</span>` : e.shrunk ? '<span class="tp-bad">앞 구간보다 작음</span>' : '<span class="rs-dim">—</span>');
    return `${r.errors.map(e => `<p class="tp-msg bad">${esc(e)}</p>`).join('')}${r.notes.map(n => `<p class="tp-msg">${esc(n)}</p>`).join('')}
      ${bad ? `<p class="tp-msg bad">확정치와 1% 넘게 다른 값이 ${bad}칸 있습니다. 금액 단위와 기준 구간이 맞는지 먼저 확인해 주세요.${unit ? ' 차이가 50%를 넘어 저장을 막았습니다.' : ''}</p>` : ''}
      ${blocked ? '' : `<div class="rs-tablebox tp-preview"><table class="rs-table"><thead><tr><th>품목</th><th>HS</th><th>구분</th><th>구간</th><th class="n">금액(달러)</th><th class="n">중량(kg)</th><th>확정치 대조</th></tr></thead><tbody>${r.rows.map(e => `<tr><td>${esc(labelOf(e.hs))}</td><td class="n">${esc(e.hs)}</td><td>${e.flow === 'exp' ? '수출' : '수입'}</td><td>${L.spanLabel(e.month, e.span, true)}</td><td class="n">${precise(e.amount)}</td><td class="n">${precise(e.weight)}</td><td>${check(e)}</td></tr>`).join('')}</tbody></table></div>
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
    box.innerHTML = `<div class="rs-panel-head"><div><h2>TRASS 잠정치 올리기</h2><p>TRASS 잠정치조회에서 받은 XLSX·CSV 파일을 넣거나 표를 복사해 붙여넣으면 품목별로 나눠 담습니다. 저장한 자료는 로그인한 회원에게만 보입니다.</p></div><div class="rs-tools">${log ? `<span class="rs-dim tp-last">마지막 저장 ${esc(new Date(log.at).toLocaleString('ko-KR', {timeZone: 'Asia/Seoul', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false}))} · ${log.values}칸</span><button type="button" class="btn" data-tp="undo"${form.busy ? ' disabled' : ''}>직전 저장 되돌리기</button>` : ''}<button type="button" class="btn" data-tp="close">닫기</button></div></div>
      ${form.message ? `<p class="tp-msg ${form.message.bad ? 'bad' : 'good'}" role="status">${esc(form.message.text)}</p>` : ''}
      ${targets()}${usTargets()}
      <div class="tp-row"><label>기준 구간<select class="search" data-tp-field="period">${periods.map(([m, s]) => option(m + s, L.spanLabel(m, s, true), form.month + form.span)).join('')}</select></label>
        <label>구분<select class="search" data-tp-field="flow">${option('exp', '수출', form.flow)}${option('imp', '수입', form.flow)}</select></label>
        <label>금액 단위<select class="search" data-tp-field="unit">${option('auto', '표에서 읽기', form.unit)}${option('1', '달러', form.unit)}${option('1000', '천 달러', form.unit)}${option('1000000', '백만 달러', form.unit)}</select></label>
        <label>품목코드가 없는 표<select class="search" data-tp-field="hs">${option('', '해당 없음', form.hs)}${L.trackedCodes(trade.items).map(i => option(i.hs, `${i.label} ${i.hs}`, form.hs)).join('')}</select></label>
        <label>국가 전체 검색결과(건)<input type="number" class="search" placeholder="국가별 원표만 입력" data-tp-field="worldCount" min="1" step="1" value="${esc(form.worldCount)}"></label></div>
      <p class="tp-msg">국가별 원표는 TRASS에서 ‘국가 전체’로 조회한 뒤 검색결과 건수를 입력하고 순번부터 중량까지 모든 행을 한 표로 넣어 주세요. 품목별 합계표는 건수를 비워 둡니다.</p>
      <div class="tp-inputs"><label class="tp-drop" tabindex="0"><input type="file" multiple accept=".xls,.xlsx,.csv,.txt,.html,.htm" hidden><b>XLSX·CSV 파일 고르기</b><span>${form.sources.length ? esc(form.sources.map(s => s.name).join(', ')) : '여러 개를 한 번에 골라도 되고, 여기로 끌어다 놓아도 됩니다'}</span></label>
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
      cache.privateData = await call({method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
      combine(); cache.at = Date.now(); cache.error = null;
      form.message = {text: done};
      if (body.action === 'save') { form.sources = []; form.pasted = ''; form.worldCount = ''; form.result = null; }
    } catch (error) { form.message = {text: '저장하지 못했습니다: ' + error.message, bad: true}; }
    form.busy = false; paint();
    if (onSaved && !form.message.bad) onSaved();
  }

  function onClick(event) {
    const copy = event.target.closest('[data-tp-copy]'), action = event.target.closest('[data-tp]');
    if (copy) {
      const code = copy.dataset.tpCopy;
      const show = ok => { form.message = {text: ok ? `HS ${code} 복사 완료` : `복사하지 못했습니다. HS ${code}`, bad: !ok}; paint(); };
      return navigator.clipboard ? navigator.clipboard.writeText(code).then(() => show(true), () => show(false)) : show(false);
    }
    if (!action) return;
    const name = action.dataset.tp;
    if (name === 'close') { form.open = false; return paint(); }
    if (name === 'clear') { form.sources = []; form.pasted = ''; form.worldCount = ''; form.result = null; form.message = null; return paint(); }
    if (name === 'undo') return send({action: 'undo'}, '직전 저장을 되돌렸습니다. 한 번 더 누르면 다시 원래대로 돌아갑니다.');
    if (name === 'save' && form.result && !form.result.errors.length && form.result.rows.length && !form.result.rows.some(e=>R.isNumber(e.diff) && Math.abs(e.diff)>50)) return send({action: 'save', entries: form.result.rows.map(({hs, name: label, flow, month, span, amount, weight}) => ({hs, name: label, flow, month, span, amount, weight}))}, `${form.result.rows.length.toLocaleString('ko-KR')}칸을 저장했습니다.`);
  }
  function onChange(event) {
    if (event.target.type === 'file') return addFiles([...event.target.files]);
    const field = event.target.dataset.tpField;
    if (!field) return;
    if (field === 'worldCount' && event.target.value === form.worldCount) return;
    if (field === 'period' || field === 'flow') form.worldCount = '';
    if (field === 'period') { form.month = event.target.value.slice(0, 6); form.span = event.target.value.slice(6); } else form[field] = event.target.value;
    form.message = null; analyse(); paint();
  }
  function onInput(event) {
    if (event.target.dataset.tpField === 'worldCount') form.worldCount = event.target.value;
    else if (event.target.classList.contains('tp-paste')) form.pasted = event.target.value;
    else return;
    analyse(); paintResult();
  }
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
