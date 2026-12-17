// 시장경보 달력 수집 — 맥미니 크롬의 KIND 탭에서 javascript_tool 로 실행한다(맨 앞에 `await ` 를 붙여서).
// GitHub 서버·예약 작업 셸은 KIND 가 403 으로 막으므로, 사람이 쓰는 크롬에서 화면의 '검색'과 같은 요청을 보낸다.
// 결과: window.__alResult = 압축 JSON 문자열(아래 형식). build_alert_data.py --compact 가 읽는다.
//   {v:1, d:오늘, as:투자주의 수집 시작일, t:[유형 이름…],
//    ws:경고·위험 수집 시작일,
//    w:[[종목명, 공시일, 지정일, 해제일|'', 시장(P/Q/X), KIND회사코드]…]  투자경고(WARN_DAYS일과 겹치는 지정)
//    r:[…같은 모양…]                                                    투자위험
//    a:[[지정일, 종목명, 시장, "유형번호.유형번호"]…]}                    투자주의(ATT_DAYS일)
// 옮길 글자 수를 줄이려고 최근분만 받는다. 그 이전 기록은 저장소의 alert_raw.json(누적본)에서 이어 쓴다.
// 돌려주는 값: "length=N warning=… risk=… attention=… as=… d=…" 한 줄. 결과 읽기는 1,000자씩(도구가 약 1,300자에서 자름).
(async () => {
  const ATT_DAYS = 5, WARN_DAYS = 30;
  const KST = new Date(Date.now() + 9 * 36e5);
  const today = KST.toISOString().slice(0, 10);
  const back = days => new Date(KST.getTime() - days * 864e5).toISOString().slice(0, 10);
  const until = new Date(KST.getTime() + 7 * 864e5).toISOString().slice(0, 10);   // 저녁 공시는 다음 거래일 날짜로 올라오므로 끝 날짜를 일주일 뒤로
  const MENUS = {attention: ['1', 'invstcautnisu_sub', '4', ATT_DAYS], warning: ['2', 'invstwarnisu_sub', '3', WARN_DAYS], risk: ['3', 'invstriskisu_sub', '3', WARN_DAYS]};
  const MK = {'유가증권': 'P', '코스닥': 'Q', '코넥스': 'X'};
  async function q(kind) {
    const [menu, fwd, order, days] = MENUS[kind];
    const body = new URLSearchParams({method: 'investattentwarnriskySub', currentPageSize: '3000', pageIndex: '1', orderMode: order, orderStat: 'D',
      searchCodeType: '', searchCorpName: '', repIsuSrtCd: '', menuIndex: menu, forward: fwd, searchFromDate: until, marketType: '',
      searchCorpNameTmp: '', etsIsuSrtCd: '', startDate: back(days), endDate: until});
    const r = await fetch('/investwarn/investattentwarnrisky.do', {method: 'POST', body,
      headers: {'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'X-Requested-With': 'XMLHttpRequest'}});
    if (!r.ok) throw new Error(kind + ' HTTP ' + r.status);
    const d = new DOMParser().parseFromString(await r.text(), 'text/html');
    if (!d.querySelector('table')) throw new Error(kind + ' 목록 표 없음');
    return [...d.querySelectorAll('tbody tr')].map(tr => {
      const td = [...tr.querySelectorAll('td')];
      if (td.length < 4) return null;
      const nameTd = td[1], a = nameTd.querySelector('a'), img = nameTd.querySelector('img');
      const code = ((a && a.getAttribute('onclick')) || '').match(/\d{5,6}/);
      return {n: (nameTd.getAttribute('title') || nameTd.textContent).trim(), c: td.slice(2).map(x => x.textContent.trim()),
        m: MK[img ? (img.getAttribute('alt') || '').trim() : ''] || '', k: code ? code[0] : ''};
    }).filter(Boolean);
  }
  const raw = {};
  for (const k of ['warning', 'risk', 'attention']) { raw[k] = await q(k); await new Promise(r => setTimeout(r, 800)); }
  // 경고·위험: c = [공시일, 지정일, 해제일]
  const wr = rows => rows.map(x => [x.n, x.c[0], x.c[1], /^\d{4}-/.test(x.c[2]) ? x.c[2] : '', x.m, x.k]);
  // 투자주의: c = [유형, 공시일, 지정일] → 같은 날·같은 종목은 한 줄로
  const types = [], byKey = new Map();
  for (const x of raw.attention) {
    let ti = types.indexOf(x.c[0]); if (ti < 0) { types.push(x.c[0]); ti = types.length - 1; }
    const key = x.c[2] + '|' + x.n;
    if (!byKey.has(key)) byKey.set(key, [x.c[2], x.n, x.m, []]);
    const row = byKey.get(key); if (!row[3].includes(ti)) row[3].push(ti);
  }
  const att = [...byKey.values()].map(r => [r[0], r[1], r[2], r[3].join('.')]);
  window.__alResult = JSON.stringify({v: 1, d: today, as: back(ATT_DAYS), ws: back(WARN_DAYS), t: types, w: wr(raw.warning), r: wr(raw.risk), a: att});
  return `length=${window.__alResult.length} warning=${raw.warning.length} risk=${raw.risk.length} attention=${raw.attention.length}(${att.length}줄) as=${back(ATT_DAYS)} d=${today}`;
})()
