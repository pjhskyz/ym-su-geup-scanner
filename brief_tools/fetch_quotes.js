/* 모닝 브리핑 시세 수집(브라우저용).
   로그인된 스캐너 화면(https://ymresearch-scanner.netlify.app/)에서 실행한다. 스캐너의 시세 연결(/yf)로 일별 종가를 읽어
   종목마다 한 줄로 줄이고, 여러 조각으로 나눠 돌려준다.
     await window.__briefFetch("종목 종목 ...", "YYYY-MM-DD")  → "ok 150 bad 0 chunks 6 | ..."
     window.__briefChunk(1) … window.__briefChunk(n)            → 조각 글
   조각 첫 줄: #조각번호/전체 거래일 줄수 검사합(글자마다 합×31+글자코드, 99991로 나눈 나머지 — 숫자 자리가 바뀌어도 잡는다)
   한 줄: 종목 종가 직전종가 직전거래일(MMDD) 5일수익률 20일수익률 거래량배율   (없는 값은 ~, 종목의 = 는 _ 로 적는다) */
(function () {
  const dayOf = (ts, tz) => new Intl.DateTimeFormat('en-CA', {timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit'}).format(new Date(ts * 1000));
  const fix = (x, d) => x == null || !Number.isFinite(x) ? '~' : x.toFixed(d);
  async function one(sym, day) {
    try {
      const response = await fetch('/yf/v8/finance/chart/' + encodeURIComponent(sym) + '?range=6mo&interval=1d&includePrePost=false', {cache: 'no-store'});
      if (!response.ok) return 'ERR http' + response.status;
      const result = (await response.json()).chart.result[0], tz = result.meta.exchangeTimezoneName;
      const ts = result.timestamp || [], q = result.indicators.quote[0], rows = [];
      for (let i = 0; i < ts.length; i++) if (q.close[i] != null) rows.push({d: dayOf(ts[i], tz), c: q.close[i], v: q.volume[i]});
      const i = rows.findIndex(r => r.d === day);
      if (i < 1) return 'ERR nodate ' + (rows.length ? rows[rows.length - 1].d.replace(/-/g, '') : 'empty');
      const c = rows[i].c, back = n => i - n >= 0 ? (c / rows[i - n].c - 1) * 100 : null;
      let ratio = null;
      if (i >= 20 && rows[i].v) { const mean = rows.slice(i - 20, i).reduce((sum, r) => sum + (r.v || 0), 0) / 20; if (mean > 0) ratio = rows[i].v / mean; }
      return [fix(c, 4), fix(rows[i - 1].c, 4), rows[i - 1].d.slice(5).replace('-', ''), fix(back(5), 2), fix(back(20), 2), fix(ratio, 2)].join(' ');
    } catch (error) { return 'ERR ' + String(error).replace(/[^A-Za-z0-9 ]/g, ' ').slice(0, 40); }
  }
  window.__briefFetch = async function (symbols, day) {
    const list = symbols.trim().split(/\s+/), lines = [];
    for (let k = 0; k < list.length; k += 8) {
      const part = list.slice(k, k + 8), got = await Promise.all(part.map(s => one(s, day)));
      part.forEach((s, n) => lines.push(s.replace(/=/g, '_') + ' ' + got[n]));
    }
    // 브라우저 도구가 돌려주는 글은 1,000자 안팎에서 잘리므로 조각을 800자 아래로 나눈다. 머리줄에 줄 수와 검사합을 적어 잘림·옮겨 적기 실수를 알아챈다.
    const chunks = [];
    let current = [], size = 0;
    lines.forEach(line => { if (current.length && size + line.length + 1 > 800) { chunks.push(current); current = []; size = 0; } current.push(line); size += line.length + 1; });
    if (current.length) chunks.push(current);
    const sum = text => { let total = 0; for (let i = 0; i < text.length; i++) total = (total * 31 + text.charCodeAt(i)) % 99991; return total; };
    window.__briefChunks = chunks.map((part, n) => { const body = part.join('\n'); return '#' + (n + 1) + '/' + chunks.length + ' ' + day.replace(/-/g, '') + ' ' + part.length + ' ' + sum(body) + '\n' + body; });
    const bad = lines.filter(line => line.includes(' ERR '));
    return 'ok ' + (lines.length - bad.length) + ' bad ' + bad.length + ' chunks ' + chunks.length + (bad.length ? ' | ' + bad.slice(0, 12).join(' ; ') : '');
  };
  window.__briefChunk = n => (window.__briefChunks || [])[n - 1] || 'no chunk ' + n;
  return 'ready';
})();
