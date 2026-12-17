"""모닝 브리핑 작성 도구.

  plan     오늘(한국시간) 보고서 날짜, 기대하는 미국 거래일, 브라우저에서 실행할 시세 수집 호출문을 알려 준다.
  draft    수집한 시세 조각 + 스캐너 수급 자료 + ETF 자료로 숫자가 채워진 초안을 만든다(글은 비어 있음).
  publish  완성한 브리핑을 검사한 뒤 briefs/ 에 쓰고 목록을 고친다.

숫자는 모두 이 도구가 계산한다. 작성자는 초안의 빈 글 칸만 채운다.
"""
import argparse
import json
import subprocess
import sys
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
KST = timezone(timedelta(hours=9))
MOVERS = 8


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def dump(path, data):
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')


def md(day):
    """'2026-12-01' → '12/1'"""
    return f'{int(day[5:7])}/{int(day[8:10])}'


def expected_us_day(report_day):
    """보고서 날짜(한국) 아침에 마감돼 있어야 할 미국 거래일: 바로 전 평일. 미국 휴장일은 시세 수집 단계에서 걸러진다."""
    d = date.fromisoformat(report_day) - timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d.isoformat()


def all_symbols(universe):
    syms = [i['sym'] for i in universe['indices']] + [universe['market']['sym'], universe['equal_weight']]
    syms += [s for _, s in universe['sectors']] + [s for _, s in universe['theme_etfs']] + list(universe['stocks'])
    seen, out = set(), []
    for s in syms:
        if s not in seen:
            seen.add(s)
            out.append(s)
    return out


def essential_symbols(universe):
    """없으면 브리핑을 만들 수 없는 시세: 주요 지수, 시장 대표 ETF, 업종 ETF 11개."""
    return [i['sym'] for i in universe['indices'] if i['kind'] == 'index'] + [universe['market']['sym']] + [s for _, s in universe['sectors']]


def quotes_from_json(data, us_day):
    """서버 수집 파일(brief_quotes.json) → (시세, 실패 목록, 부가 정보). 날짜가 다르거나 휴장이면 멈춘다."""
    if data.get('schema_version') != 1:
        raise ValueError('시세 파일 형식이 다릅니다.')
    if data.get('us_day') != us_day:
        raise ValueError(f'시세 파일의 미국 거래일({data.get("us_day")})이 기대한 날짜({us_day})와 다릅니다. 수집이 아직 돌지 않았습니다.')
    if data.get('status') == 'no_session':
        raise ValueError(f'미국 휴장: {us_day}에는 장이 열리지 않았습니다(마지막 거래일 {data.get("last_session")}).')
    if data.get('status') != 'ok':
        raise ValueError(f'시세 파일 상태가 정상이 아닙니다: {data.get("status")}')
    quotes = {}
    for sym, q in (data.get('quotes') or {}).items():
        if not q or not q.get('c') or not q.get('pc') or q['c'] <= 0 or q['pc'] <= 0:
            continue
        quotes[sym] = dict(q, d1=round((q['c'] / q['pc'] - 1) * 100, 2))
    return quotes, dict(data.get('errors') or {}), {'fx': data.get('fx') or [], 'source': data.get('source') or '서버 수집'}


def checksum(text):
    """브라우저 쪽과 같은 검사합: 글자마다 합×31+글자코드를 99991로 나눈 나머지."""
    total = 0
    for ch in text:
        total = (total * 31 + ord(ch)) % 99991
    return total


def parse_quotes(text, us_day):
    """시세 조각 글 → {종목: {c, pc, pd, d1, d5, d20, volx}}. 조각이 빠졌거나 날짜가 다르면 멈춘다."""
    quotes, errors, seen, total = {}, {}, set(), None
    stamp = us_day.replace('-', '')
    num = lambda v: None if v == '~' else float(v)
    want, got, sums, bodies, current = {}, {}, {}, {}, None
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith('#'):
            fields = line[1:].split()
            if len(fields) != 4:
                raise ValueError(f'시세 조각 머리줄 형식이 맞지 않습니다: {line[:40]}')
            index, count = (int(x) for x in fields[0].split('/'))
            if fields[1] != stamp:
                raise ValueError(f'시세 조각의 거래일({fields[1]})이 기대한 날짜({stamp})와 다릅니다.')
            if total not in (None, count):
                raise ValueError('서로 다른 수집의 조각이 섞였습니다.')
            total, current = count, index
            seen.add(index)
            want[index], got[index], sums[index], bodies[index] = int(fields[2]), 0, int(fields[3]), []
            continue
        if current is None:
            raise ValueError('시세 조각 머리줄(#n/m 날짜 줄수 검사합)이 없습니다.')
        got[current] += 1
        bodies[current].append(line)
        parts = line.split()
        sym = parts[0].replace('_', '=')
        if len(parts) > 1 and parts[1] == 'ERR':
            errors[sym] = ' '.join(parts[2:])
            continue
        if len(parts) != 7:
            raise ValueError(f'시세 줄 형식이 맞지 않습니다: {line[:60]}')
        c, pc = float(parts[1]), float(parts[2])
        if c <= 0 or pc <= 0:
            raise ValueError(f'{sym}: 종가가 0 이하입니다.')
        quotes[sym] = {'c': c, 'pc': pc, 'pd': parts[3], 'd1': round((c / pc - 1) * 100, 2),
                       'd5': num(parts[4]), 'd20': num(parts[5]), 'volx': num(parts[6])}
    if total is None:
        raise ValueError('시세 조각 머리줄(#n/m 날짜 줄수)이 없습니다.')
    missing = sorted(set(range(1, total + 1)) - seen)
    if missing:
        raise ValueError(f'시세 조각이 빠졌습니다: {missing} / {total}')
    cut = sorted(i for i in want if want[i] != got[i])
    if cut:
        raise ValueError(f'시세 조각이 중간에 잘렸습니다(줄 수가 머리줄과 다름): {cut}')
    wrong = sorted(i for i in sums if checksum('\n'.join(bodies[i])) != sums[i])
    if wrong:
        raise ValueError(f'시세 조각을 옮겨 적다가 글자가 바뀌었습니다(검사합이 다름): {wrong}')
    return quotes, errors


def figures(universe, quotes, us_day, source='Yahoo Finance 일별 종가(스캐너 시세 연결)', fx=None, kr_day=None):
    out, day = [], md(us_day)
    for item in universe['indices']:
        q = quotes.get(item['sym'])
        if not q:
            continue
        base = {'id': item['id'], 'name': item['name'], 'status': 'verified', 'source': source, 'unit': ''}
        # 일봉이 아직 없어 수집 때의 현재가로 대신한 값(collect_quotes.current). 종가·정산가라고 쓰지 않는다.
        now = bool(q.get('now'))
        if item['kind'] == 'yield':
            base.update(value=round(q['c'], 3), digits=3, unit='%', change=round((q['c'] - q['pc']) * 100, 1), change_unit='bp', pct=None,
                        note=(f'{day} 장 마감 뒤 현재가 · 일별 종가 아님' if now else f'{day} 종가 기준') + f' · 전일 {q["pc"]:.3f}%')
        else:
            unit = '달러' if item['kind'] in ('wti', 'etf') else 'pt'
            note = {'index': f'{day} 정규장 종가', 'level': f'{day} 종가', 'etf': f'{day} 정규장 종가',
                    'wti': f'{day} 근월물 종가 · 전일 {q["pc"]:.2f}달러'}[item['kind']]
            if now:
                note = (f'{day} 장 마감 뒤 현재가 · 정산가 아님 · 전일 {q["pc"]:.2f}달러' if item['kind'] == 'wti'
                        else f'{day} 장 마감 뒤 현재가 · 일별 종가 아님')
            base.update(value=round(q['c'], 2), digits=2, change=round(q['c'] - q['pc'], 2), change_unit=unit, pct=q['d1'], note=note)
            if item['kind'] == 'wti':
                base['unit'] = '달러/배럴'
        if now:
            base['status'] = 'quoted'
        out.append(base)
    # 아래 두 값은 시세 연결로 얻을 수 없다. 작성자가 확인해 채우거나, 못 얻으면 카드를 지우고 "확인하지 못한 것"에 적는다.
    krw = {'id': 'krw', 'name': '원/달러', 'value': None, 'digits': 2, 'unit': '원', 'change': None, 'change_unit': '원', 'pct': None,
           'note': '서울 주간 종가(15:30)', 'status': 'quoted', 'source': ''}
    rows = sorted((d, c) for d, c in (fx or []) if d and c)
    at = next((i for i, row in enumerate(rows) if row[0] == kr_day), -1)
    if at >= 1:
        # 서버 수집에 하나은행 고시 환율이 있으면 한국 거래일 종가로 채운다(서울 외환시장 15:30 종가와는 조금 다르다).
        krw.update(value=round(rows[at][1], 2), change=round(rows[at][1] - rows[at - 1][1], 2), status='verified',
                   note=f'{md(kr_day)} 하나은행 고시 종가', source='네이버 증권(하나은행 고시 환율)')
    out.append(krw)
    out.append({'id': 'k200f', 'name': '코스피200 야간선물', 'value': None, 'digits': 2, 'unit': '', 'change': None, 'change_unit': 'pt', 'pct': None,
                'note': '야간 마감 참고값 · eSignal 추정 · KRX 공식 종가 아님', 'status': 'quoted', 'source': ''})
    return out


def sectors(universe, quotes, us_day):
    row = lambda name, sym: {'name': name, 'ticker': sym, 'd1': quotes[sym]['d1'], 'd5': quotes[sym]['d5'], 'd20': quotes[sym]['d20']}
    rows = sorted((row(n, s) for n, s in universe['sectors'] if s in quotes), key=lambda r: -r['d1'])
    m = universe['market']
    return {'basis': f'미국 업종 대표 ETF 11개의 {md(us_day)} 종가 기준 가격 수익률. 5일·20일은 거래일 기준이며 배당은 넣지 않았습니다.',
            'market': row(m['name'], m['sym']) if m['sym'] in quotes else None, 'rows': rows}


def baskets(universe, quotes, us_day):
    rows = []
    for b in universe['baskets']:
        members = sorted(([s, quotes[s]['d1']] for s in b['syms'] if s in quotes), key=lambda m: -m[1])
        if len(members) == len(b['syms']):
            rows.append({'name': b['name'], 'd1': round(sum(m[1] for m in members) / len(members), 2), 'members': members})
    etfs = sorted(({'name': n, 'ticker': s, 'd1': quotes[s]['d1']} for n, s in universe['theme_etfs'] if s in quotes), key=lambda e: -e['d1'])
    return {'basis': f'테마 묶음은 아래 종목의 {md(us_day)} 등락률을 단순 평균한 값입니다(종목 구성은 고정 목록). ETF는 해당 ETF의 가격 수익률입니다.',
            'rows': sorted(rows, key=lambda r: -r['d1']), 'etfs': etfs}


def movers(universe, quotes, us_day):
    rows = []
    for sym, (name, sector) in universe['stocks'].items():
        q = quotes.get(sym)
        if q:
            rows.append({'ticker': sym, 'name': name, 'sector': sector, 'close': round(q['c'], 2), 'pct': q['d1'],
                         'volx': None if q['volx'] is None else round(q['volx'], 2), 'why': ''})
    up = sorted((r for r in rows if r['pct'] > 0), key=lambda r: -r['pct'])[:MOVERS]
    down = sorted((r for r in rows if r['pct'] < 0), key=lambda r: r['pct'])[:MOVERS]
    volume_note = f' 거래량 배율은 {md(us_day)} 거래량을 직전 20거래일 평균으로 나눈 값입니다.' if any(r['volx'] is not None for r in rows) else ''
    return {'basis': f'미국 시가총액 상위 대형주와 관심 테마 종목 {len(rows)}개 표본 안에서 등락률 순으로 골랐습니다(시가총액 상위 500개 전체가 아닙니다).' + volume_note,
            'up': up, 'down': down, '_advancers': sum(r['pct'] > 0 for r in rows), '_decliners': sum(r['pct'] < 0 for r in rows)}


def korea(themes, scan, quotes):
    rows = {r[23]: r for r in scan['rows']}
    details = scan['rank_details']
    kr_day = f'{scan["asof"][:4]}-{scan["asof"][4:6]}-{scan["asof"][6:]}'
    out = []
    for t in themes['themes']:
        stocks = []
        for s in t['stocks']:
            row, net = rows.get(s['code']), (details.get(s['code']) or {}).get('net_won') or {}
            if not row:
                continue
            item = {'code': s['code'], 'name': row[0], 'd1': row[20], 'd5': row[21], 'inst': net.get('inst'), 'frgn': net.get('frgn'), 'basis': s.get('basis', 'business')}
            if s.get('basis_link'):
                item['basis_link'] = s['basis_link']
            stocks.append(item)
        members = [[s, quotes[s]['d1']] for s in t['us'] if s in quotes]
        facts = {'미국 관련 종목 등락률': sorted(members, key=lambda m: -m[1]),
                 '단순 평균': round(sum(m[1] for m in members) / len(members), 2) if members else None}
        if t.get('us_etf') and t['us_etf'] in quotes:
            facts['관련 ETF'] = [t['us_etf'], quotes[t['us_etf']]['d1']]
        out.append({'id': t['id'], 'name': t['name'], 'us': '', 'us_kind': 'fact', 'stocks': stocks, 'read': '', 'read_kind': 'infer', 'check': '', '_us_facts': facts})
    return {'basis': f'한국 종목의 등락률과 기관·외국인 순매수는 스캐너 수급 자료의 {md(kr_day)} 종가 기준입니다. 종목은 테마별 고정 목록이며, '
                     '표시가 "사업 연관 기준"인 종목은 해당 미국 기업과의 공급·수주 관계를 확인한 것이 아닙니다.', 'themes': out}, kr_day


def etf_facts(etf):
    """ETF 주도섹터 자료에서 고점·시장 대비 강약만 뽑는다. 문장은 작성자가 쓴다."""
    out = {'기준일': etf.get('expected_dates'), '시장': {}}
    for market in ('US', 'KR'):
        rows = [r for r in etf['rows'] if r['market'] == market and r.get('status') == 'fresh']
        state = lambda r: (r.get('high') or {}).get('state') or ''
        brief = lambda r: [r['symbol'], r['name'], r['group'], None if (r.get('high') or {}).get('gap') is None else round(r['high']['gap'] * 100, 2)]
        ranked = [r for r in rows if r.get('representative') and r.get('rs_price_21') is not None]
        rs = lambda r: [r['symbol'], r['name'], r['group'], round(r['rs_price_21'] * 100, 1)]
        out['시장'][market] = {
            '자료 날짜': sorted({r['date'] for r in rows}), '순위 대상 수': len(rows),
            '신고가 후보': [brief(r) for r in rows if state(r).startswith('new_')],
            '고점 유지': [brief(r) for r in rows if state(r).startswith('high_held')],
            '고점 3% 이내': [brief(r) for r in rows if state(r).startswith('near')],
            '최근 고점 뒤 약화': [brief(r) for r in rows if 'weak' in state(r)],
            '21거래일 시장 대비 강한 순(%p)': [rs(r) for r in sorted(ranked, key=lambda r: -r['rs_price_21'])[:6]],
            '21거래일 시장 대비 약한 순(%p)': [rs(r) for r in sorted(ranked, key=lambda r: r['rs_price_21'])[:5]],
        }
    return out


def build_draft(report_day, us_day, quotes_input, universe, themes, scan, etf):
    """quotes_input: 브라우저에서 옮겨 적은 조각 글(str) 또는 서버 수집 파일 내용(dict)."""
    if isinstance(quotes_input, dict):
        quotes, errors, extra = quotes_from_json(quotes_input, us_day)
        source, source_name = extra['source'], '네이버 증권 해외 시세'
        source_what = f'지수·업종 ETF·테마 종목·특징주의 {md(us_day)} 종가와 등락률 (서버 수집)'
        source_url = 'https://m.stock.naver.com/worldstock/home/USA/marketValue/NASDAQ'
    else:
        quotes, errors = parse_quotes(quotes_input, us_day)
        extra = {'fx': []}
        source, source_name = 'Yahoo Finance 일별 종가(스캐너 시세 연결)', 'Yahoo Finance 일별 종가'
        source_what = f'지수·업종 ETF·테마 종목·특징주의 {md(us_day)} 종가, 등락률, 20일 거래량 배율 (스캐너 시세 연결로 조회)'
        source_url = 'https://finance.yahoo.com/'
    lost = [s for s in essential_symbols(universe) if s not in quotes]
    if lost:
        raise ValueError(f'지수·업종 시세가 빠져 초안을 만들 수 없습니다: {lost} {errors}')
    kr, kr_day = korea(themes, scan, quotes)
    mv = movers(universe, quotes, us_day)
    facts = etf_facts(etf)
    us_etf_day = (facts['시장']['US']['자료 날짜'] or ['?'])[-1]
    kr_etf_day = (facts['시장']['KR']['자료 날짜'] or ['?'])[-1]
    eq = universe['equal_weight']
    return {
        'schema_version': 1, 'id': report_day, 'kind': 'us-market-morning',
        'report_date': report_day, 'us_trade_date': us_day, 'kr_trade_date': kr_day,
        'title': '', 'summary': [],
        'figures': figures(universe, quotes, us_day, source, extra['fx'], kr_day),
        'sectors': sectors(universe, quotes, us_day),
        'themes': baskets(universe, quotes, us_day),
        'korea': kr, 'movers': mv,
        'news': {'market': [], 'topics': []}, 'calendar': [],
        'etf': {'basis': f'스캐너 ETF 주도섹터 자료 기준(미국 {md(us_etf_day)} 종가, 순위 대상 {facts["시장"]["US"]["순위 대상 수"]}개 · '
                         f'한국 {md(kr_etf_day)} 종가, {facts["시장"]["KR"]["순위 대상 수"]}개). 시장 대비 수익률은 21거래일 가격 수익률에서 SPY 또는 코스피 수익률을 뺀 값입니다.',
                'lines': [], 'link': {'tab': 'etf', 'label': 'ETF 주도섹터 화면에서 전체 보기'}},
        'unverified': [],
        'sources': [
            {'name': source_name, 'what': source_what, 'url': source_url},
            {'name': '스캐너 수급 자료', 'what': f'한국 종목의 {md(kr_day)} 등락률, 기관·외국인 순매수', 'url': ''},
            {'name': '스캐너 ETF 주도섹터 자료', 'what': 'ETF 고점 근접, 21거래일 시장 대비 수익률', 'url': ''},
        ],
        '_etf_facts': facts,
        '_extras': {'동일가중 S&P 500(RSP) 등락률': quotes[eq]['d1'] if eq in quotes else None,
                    '표본 상승 종목 수': mv['_advancers'], '표본 하락 종목 수': mv['_decliners'],
                    '시세를 못 얻은 종목': errors,
                    '일봉 대신 현재가를 쓴 시세': sorted(i['name'] for i in universe['indices'] if (quotes.get(i['sym']) or {}).get('now')),
                    '미국 ETF 자료가 이번 미국 거래일과 같은가': us_etf_day == us_day},
    }


def strip_private(value):
    if isinstance(value, dict):
        return {k: strip_private(v) for k, v in value.items() if not k.startswith('_')}
    if isinstance(value, list):
        return [strip_private(v) for v in value]
    return value


def publish(brief, root=ROOT, check=True):
    """검사한 뒤 briefs/ 에 쓰고 목록을 고친다. 오전장(kr-noon)은 briefs/noon/, 마감(kr-close)은 briefs/close/ 에 둔다."""
    clean = strip_private(brief)
    clean.pop('sample', None)
    day = clean['id']
    date.fromisoformat(day)
    korea = {'kr-noon': 'noon', 'kr-close': 'close'}.get(clean.get('kind'))   # 한국장 브리핑(오전장·마감)은 따로 둔다
    folder = Path(root) / 'briefs' / korea if korea else Path(root) / 'briefs'
    target = folder / f'{day}.json'
    folder.mkdir(parents=True, exist_ok=True)
    previous = target.read_text(encoding='utf-8') if target.exists() else None
    dump(target, clean)
    if check:
        result = subprocess.run(['node', str(Path(root) / 'brief_tools' / 'check.js'), str(target)], capture_output=True, text=True)
        if result.returncode != 0:
            # 검사에 걸리면 올리지 않는다. 직전 파일이 있었으면 되돌린다.
            if previous is None:
                target.unlink()
            else:
                target.write_text(previous, encoding='utf-8')
            raise ValueError('작성 규칙 검사에 걸렸습니다.\n' + (result.stdout + result.stderr).strip())
    index_path = folder / 'index.json'
    index = load(index_path) if index_path.exists() else {'schema_version': 1, 'items': []}
    items = [i for i in index.get('items', []) if i.get('id') != day]
    entry = {'id': day, 'date': clean['report_date'], 'title': clean['title']}
    entry.update({'asof': clean['asof']} if korea else {'us_trade_date': clean['us_trade_date']})
    items.append(entry)
    index['items'] = sorted(items, key=lambda i: i['date'], reverse=True)
    dump(index_path, index)
    return target


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    p = sub.add_parser('plan'); p.add_argument('--date'); p.add_argument('--browser', action='store_true')
    d = sub.add_parser('draft'); d.add_argument('--quotes'); d.add_argument('--quotes-json', default=str(ROOT / 'brief_quotes.json')); d.add_argument('--date', required=True); d.add_argument('--us-day'); d.add_argument('--out', required=True)
    d.add_argument('--scanner', default=str(ROOT / 'scanner_data.json')); d.add_argument('--etf', default=str(ROOT / 'etf_data.json'))
    u = sub.add_parser('publish'); u.add_argument('--brief', required=True)
    args = parser.parse_args(argv)
    universe = load(ROOT / 'brief_universe.json')
    try:
        if args.command == 'plan':
            report = args.date or datetime.now(KST).date().isoformat()
            us_day = expected_us_day(report)
            print(f'보고서 날짜(한국): {report}\n기대하는 미국 거래일: {us_day}')
            quotes_file = ROOT / 'brief_quotes.json'
            if quotes_file.exists():
                q = load(quotes_file)
                fresh = q.get('us_day') == us_day
                print(f'서버 수집 시세: 미국 {q.get("us_day")} · 상태 {q.get("status")} · {q.get("count")}개 → ' + ('오늘 쓸 수 있음' if fresh and q.get('status') == 'ok' else '휴장' if fresh else '아직 오늘 것이 아님'))
            else:
                print('서버 수집 시세: 파일 없음')
            if args.browser:
                print('브라우저 호출문:\nawait window.__briefFetch("' + ' '.join(all_symbols(universe)) + f'", "{us_day}")')
        elif args.command == 'draft':
            us_day = args.us_day or expected_us_day(args.date)
            source = Path(args.quotes).read_text(encoding='utf-8') if args.quotes else load(args.quotes_json)
            draft = build_draft(args.date, us_day, source, universe,
                                load(ROOT / 'brief_themes.json'), load(args.scanner), load(args.etf))
            dump(args.out, draft)
            print(f'초안: {args.out} (미국 {draft["us_trade_date"]} · 한국 {draft["kr_trade_date"]})')
            if draft['_extras']['시세를 못 얻은 종목']:
                print('시세를 못 얻은 종목:', draft['_extras']['시세를 못 얻은 종목'])
            if draft['_extras']['일봉 대신 현재가를 쓴 시세']:
                print('일봉 대신 현재가를 쓴 시세(종가 아님, "확인하지 못한 것"에 적는다):', draft['_extras']['일봉 대신 현재가를 쓴 시세'])
        else:
            print('게시 파일:', publish(load(args.brief)))
    except ValueError as error:
        print('중단:', error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
