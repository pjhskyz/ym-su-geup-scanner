// 모아봄 캐릭터채팅 수집기 — 맥미니 크롬에서 moabom.kr 탭을 연 채로 실행한다(Claude in Chrome의 javascript 도구).
// GitHub 서버에서는 모아봄이 403(Cloudflare)으로 막혀, 실제 브라우저에서 같은 페이지를 받아 읽는다.
// 결과는 build_charchat_data.py --merge 가 읽는 JSON 문자열 하나다.
// 반환값에 물음표·앰퍼샌드가 있으면 도구가 결과를 가리므로 제목의 ? & 는 전각(？＆)으로 바꾼다.
(async () => {
  const PLATFORMS = ['zeta', 'whif', 'wrtn_crack', 'babechat', 'caveduck', 'chatple', 'genit', 'lunatalk', 'loveydovey', 'rofan', 'elyn', 'toptoon_chat'];
  const safe = s => s == null ? s : String(s).replace(/\?/g, '？').replace(/&/g, '＆');
  function parseRanking(html, id) {
    const t = html.replace(/\\"/g, '"');
    // 목록 이름은 플랫폼마다 다르다(대부분 chat:<id>:items, 크랙은 chat:<id>:characters).
    const mk = new RegExp('"chat:' + id + ':[a-z_]+",\\{').exec(t);
    if (!mk) return null;
    const s = mk.index;
    const seg = t.slice(s, s + 600000);
    const period = (seg.match(/"period":"(\d{4}-\d{2}-\d{2})"/) || [])[1];
    const at = seg.indexOf('"rows":[');
    if (!period || at < 0) return null;
    const body = seg.slice(at + 8), rows = [], re = /\{[^{}]*\}/y;
    let pos = 0;
    for (;;) {
      re.lastIndex = pos;
      const m = re.exec(body);
      if (!m) break;
      try { rows.push(JSON.parse(m[0])); } catch (e) { break; }
      pos = re.lastIndex;
      if (body[pos] === ',') pos++; else break;
    }
    const byRank = new Map();
    for (const r of rows) if (Number.isInteger(r.rank) && !byRank.has(r.rank)) byRank.set(r.rank, r);
    const ranked = [...byRank.values()].sort((a, b) => a.rank - b.rank);
    if (!ranked.length) return null;
    const num = v => typeof v === 'number' && Number.isFinite(v);
    return {
      period,
      rec: {
        sum: ranked.reduce((a, r) => a + (num(r.dailyDelta) ? r.dailyDelta : 0), 0),
        n: ranked.length,
        nulls: ranked.filter(r => !num(r.dailyDelta)).length,
        top: ranked.slice(0, 3).map(r => ({rank: r.rank, title: safe(r.title), author: safe(r.authorLabel), delta: num(r.dailyDelta) ? r.dailyDelta : null})),
      },
    };
  }
  function parseWeekly(html) {
    const starts = [...new Set((html.replace(/\\"/g, '"').match(/"weekStart":"\d{4}-\d{2}-\d{2}"/g) || []).map(x => x.slice(13, 23)))];
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const today = new Date(), out = {};
    for (const el of doc.querySelectorAll('[aria-label]')) {
      const m = el.getAttribute('aria-label').match(/(\d{1,2})\.(\d{1,2})~.*?대화수 \+([\d,]+(?:\.\d+)?)만/);
      if (!m || !/주차/.test(el.getAttribute('aria-label'))) continue;
      const mo = +m[1], d = +m[2];
      let iso = starts.find(s => +s.slice(5, 7) === mo && +s.slice(8, 10) === d);
      if (!iso) {
        const y = (mo * 100 + d) <= ((today.getMonth() + 1) * 100 + today.getDate()) ? today.getFullYear() : today.getFullYear() - 1;
        iso = y + '-' + String(mo).padStart(2, '0') + '-' + String(d).padStart(2, '0');
      }
      out[iso] = Math.round(parseFloat(m[3].replace(/,/g, '')) * 10000);
    }
    return out;
  }
  const result = {daily: {}, weekly: {}, status: {}};
  for (const id of PLATFORMS) {
    let msg = '';
    try {
      const r = parseRanking(await (await fetch('/rankings/' + id, {cache: 'no-store'})).text(), id);
      if (r) { (result.daily[r.period] = result.daily[r.period] || {})[id] = r.rec; msg = 'ok ' + r.period + ' n=' + r.rec.n + ' null=' + r.rec.nulls; }
      else msg = '랭킹 목록 없음';
    } catch (e) { msg = '일간 실패 ' + e.message; }
    try {
      const w = parseWeekly(await (await fetch('/trends/charchat/' + id, {cache: 'no-store'})).text());
      for (const [k, v] of Object.entries(w)) (result.weekly[k] = result.weekly[k] || {})[id] = v;
      msg += ' | 주간 ' + Object.keys(w).length + '주';
    } catch (e) { msg += ' | 주간 실패 ' + e.message; }
    result.status[id] = msg;
    await new Promise(r => setTimeout(r, 400));
  }
  // 주간 값은 최근 2주만 싣는다(지난 주는 바뀌지 않는다). 도구가 긴 결과를 잘라 보여 주므로
  // window.__ccResult 에 두고 길이와 상태만 돌려준다. 이어서 window.__ccResult.slice(i, i + 800) 으로 나눠 읽는다.
  const recent = Object.keys(result.weekly).sort().slice(-2), weekly = {};
  for (const k of recent) weekly[k] = result.weekly[k];
  result.weekly = weekly;
  window.__ccResult = JSON.stringify(result);
  return 'length=' + window.__ccResult.length + ' ' + Object.entries(result.status).map(([k, v]) => k + ': ' + v).join(' / ');
})();
