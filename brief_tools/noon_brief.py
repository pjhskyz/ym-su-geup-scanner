"""오전장 브리핑 도구.

  collect  (서버용) 네이버 증권 국내 시세에서 장중 지수·종목·수급을 읽어 noon_quotes.json 한 파일로 만든다.
           GitHub Actions(noon-quotes.yml)에서 실행한다. 사람 컴퓨터나 브라우저가 필요 없다.
  plan     오늘 날짜와 수집 파일의 상태를 알려 준다.
  draft    수집 파일 → 숫자가 채워진 초안(글은 비어 있음).

게시는 모닝 브리핑과 같은 명령을 쓴다:  python3 brief_tools/build_brief.py publish --brief <파일>
숫자는 모두 이 도구가 계산한다. 작성자는 초안의 빈 글 칸만 채운다.
"""
import argparse
import html
import json
import re
import sys
import time
from datetime import datetime
from pathlib import Path

try:
    from brief_tools import build_brief as B, collect_quotes as C
except ImportError:  # python3 brief_tools/noon_brief.py 로 직접 실행할 때
    import build_brief as B
    import collect_quotes as C

ROOT = B.ROOT
M = 'https://m.stock.naver.com/api/'
POLL = 'https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI,KOSDAQ,KPI200,FUT'
FX = 'https://api.stock.naver.com/marketindex/exchange/FX_USDKRW'
BONDS = 'https://m.stock.naver.com/front-api/marketIndex/bondList?countryCode=KOR'
SOURCE = '네이버 증권 국내 시세(서버 수집)'
EOK = 1e8

MOVERS = 8                    # 특징주: 상승·하락 각각 최대
MOVER_MIN_VALUE = 200 * EOK   # 특징주 후보: 수집 시각까지 거래대금 200억 원 이상
MOVER_MIN_CAP = 5000 * EOK    # 특징주 후보: 시가총액 5,000억 원 이상
FLOW = 10                     # 거래대금 상위
GROUPS = 5                    # 업종·테마 상하위 개수
GROUP_MIN_COUNT = 5           # 종목이 이보다 적은 업종·테마는 뺀다
LEADERS = 3                   # 업종·테마마다 보여 줄 대표 종목 수
LEADER_MIN_VALUE = 30 * EOK   # 대표 종목 후보: 거래대금 30억 원 이상
REPORTS = 10                  # 종목 리포트 최대
STRATEGY = 5                  # 전략·시황 리포트 최대
MIN_STOCKS = 1500             # 종목 목록이 이보다 적게 모이면 수집 실패로 본다


def num(text):
    """'1,234.5' · '+3,282' · '15,576,308백만' → 숫자. 읽을 수 없으면 None."""
    if text is None:
        return None
    cleaned = re.sub(r'[^0-9.+-]', '', str(text))
    try:
        return float(cleaned)
    except ValueError:
        return None


def count(text):
    value = num(text)
    return int(value) if value is not None else None


def is_common(row):
    """보통주만: ETF·ETN·우선주·스팩·거래정지 종목은 뺀다."""
    return row['type'] == 'stock' and row['code'][-1:] == '0' and '스팩' not in row['name'] and row['trading']


def stock_row(item, market):
    stop = item.get('tradeStopType')
    stop = stop.get('name') if isinstance(stop, dict) else stop
    return {'code': str(item.get('itemCode') or ''), 'name': str(item.get('stockName') or ''), 'market': market,
            'type': item.get('stockEndType'), 'price': num(item.get('closePriceRaw')), 'pct': num(item.get('fluctuationsRatio')),
            'value': num(item.get('accumulatedTradingValueRaw')) or 0.0, 'cap': num(item.get('marketValueRaw')) or 0.0,
            'trading': stop in (None, 'TRADING')}


def paged(getter, url, key, limit=60):
    """page=1,2,… 로 끝까지 읽는다(한 쪽에 100개)."""
    rows, page = [], 1
    while page <= limit:
        data = getter(f'{url}{"&" if "?" in url else "?"}page={page}&pageSize=100')
        items = data.get(key) or []
        rows += items
        if not items or page * 100 >= int(data.get('totalCount') or 0):
            break
        page += 1
    return rows


def index_row(item, name):
    value, change = num(item.get('closePriceRaw')), num(item.get('compareToPreviousClosePriceRaw'))
    return {'name': name, 'value': value, 'change': change, 'pct': num(item.get('fluctuationsRatioRaw')),
            'open': num(item.get('openPriceRaw')), 'high': num(item.get('highPriceRaw')), 'low': num(item.get('lowPriceRaw')),
            'prev': round(value - change, 2), 'turnover': num(item.get('accumulatedTradingValueRaw')),
            'traded_at': str(item.get('localTradedAt') or ''), 'status': item.get('marketStatus')}


def internals(data):
    """지수 종합 정보 → 등락 종목 수, 투자자별 순매수(억 원), 프로그램 순매수(억 원)."""
    deal, program, updown = data.get('dealTrendInfo') or {}, data.get('programTrendInfo') or {}, data.get('upDownStockInfo') or {}
    return {'day': deal.get('bizdate'), 'indiv': num(deal.get('personalValue')), 'frgn': num(deal.get('foreignValue')),
            'inst': num(deal.get('institutionalValue')), 'program': num(program.get('indexTotalReal')),
            'up': count(updown.get('riseCount')), 'limit_up': count(updown.get('upperCount')),
            'down': count(updown.get('fallCount')), 'limit_down': count(updown.get('lowerCount')), 'flat': count(updown.get('steadyCount'))}


def sector_rows(stocks, scan):
    """스캐너 업종(10개)별 시가총액 가중 등락률. 업종이 비어 있는 종목은 뺀다. 직전 시가총액 = 현재 시가총액 ÷ (1 + 등락률)."""
    sector_of = {row[23]: row[1] for row in scan['rows']}
    acc = {}
    for s in stocks:
        sector = sector_of.get(s['code'])
        if not sector or s['pct'] is None or not s['cap'] or not s['trading'] or s['pct'] <= -100:
            continue
        a = acc.setdefault(sector, {'now': 0.0, 'prev': 0.0, 'up': 0, 'down': 0, 'flat': 0})
        a['now'] += s['cap']
        a['prev'] += s['cap'] / (1 + s['pct'] / 100)
        a['up' if s['pct'] > 0 else 'down' if s['pct'] < 0 else 'flat'] += 1
    rows = [{'name': name, 'd1': round((a['now'] / a['prev'] - 1) * 100, 2), 'up': a['up'], 'down': a['down'], 'flat': a['flat']}
            for name, a in acc.items()]
    return sorted(rows, key=lambda r: -r['d1'])


def group_rows(getter, kind, by_code):
    """네이버 업종(industry)·테마(theme) 가운데 많이 오른 것과 내린 것, 그리고 그 안의 대표 종목."""
    rows = []
    for g in paged(getter, f'{M}stocks/{kind}', 'groups'):
        d1 = num(g.get('changeRate'))
        if d1 is not None and (g.get('totalCount') or 0) >= GROUP_MIN_COUNT and '기업인수목적' not in str(g.get('name')):
            rows.append({'no': g['no'], 'name': g['name'], 'd1': d1, 'up': g.get('riseCount'), 'down': g.get('fallCount'), 'count': g.get('totalCount')})
    out = {'up': sorted([r for r in rows if r['d1'] > 0], key=lambda r: -r['d1'])[:GROUPS],
           'down': sorted([r for r in rows if r['d1'] < 0], key=lambda r: r['d1'])[:GROUPS]}
    for side, sign in (('up', 1), ('down', -1)):
        for r in out[side]:
            members = paged(getter, f'{M}stocks/{kind}/{r.pop("no")}', 'stocks', limit=3)
            picks = [by_code[m['itemCode']] for m in members if m.get('itemCode') in by_code]
            picks = [p for p in picks if is_common(p) and p['pct'] is not None and p['pct'] * sign > 0 and p['value'] >= LEADER_MIN_VALUE]
            picks.sort(key=lambda p: -p['pct'] * sign)
            r['leaders'] = [[p['code'], p['name'], p['pct']] for p in picks[:LEADERS]]
    return out


def theme_rows(themes, by_code):
    """관심 테마(brief_themes.json)의 한국 종목 장중 등락. 테마 등락률은 종목 단순 평균."""
    out = []
    for t in themes['themes']:
        stocks = []
        for s in t['stocks']:
            q = by_code.get(s['code'])
            if q and q['pct'] is not None and q['trading']:
                stocks.append({'code': s['code'], 'name': s.get('name') or q['name'], 'price': q['price'], 'pct': q['pct'], 'value': q['value']})
        if stocks:
            out.append({'id': t['id'], 'name': t['name'], 'd1': round(sum(s['pct'] for s in stocks) / len(stocks), 2), 'stocks': stocks})
    return sorted(out, key=lambda r: -r['d1'])


def mover_rows(stocks, sector_of):
    pool = [s for s in stocks if is_common(s) and s['pct'] is not None and s['value'] >= MOVER_MIN_VALUE and s['cap'] >= MOVER_MIN_CAP]
    item = lambda s: {'code': s['code'], 'name': s['name'], 'market': s['market'], 'sector': sector_of.get(s['code'], ''),
                      'price': s['price'], 'pct': s['pct'], 'value': s['value'], 'cap': s['cap']}
    return {'up': [item(s) for s in sorted([s for s in pool if s['pct'] > 0], key=lambda s: -s['pct'])[:MOVERS]],
            'down': [item(s) for s in sorted([s for s in pool if s['pct'] < 0], key=lambda s: s['pct'])[:MOVERS]]}


def flow_rows(stocks, sector_of):
    pool = sorted([s for s in stocks if is_common(s) and s['pct'] is not None], key=lambda s: -s['value'])[:FLOW]
    return [{'code': s['code'], 'name': s['name'], 'market': s['market'], 'sector': sector_of.get(s['code'], ''),
             'price': s['price'], 'pct': s['pct'], 'value': s['value']} for s in pool]


def clean(text, limit=200):
    return re.sub(r'\s+', ' ', html.unescape(str(text or ''))).strip()[:limit]


def stock_news(getter, code, day):
    """그 종목의 오늘 기사 제목(최대 3건). 특징주 이유를 찾을 때 참고하는 자료다."""
    out = []
    for cluster in getter(f'{M}news/stock/{code}?pageSize=5&page=1') or []:
        for item in (cluster.get('items') or [])[:1]:
            stamp = str(item.get('datetime') or '')
            if stamp[:8] == day.replace('-', ''):
                out.append({'title': clean(item.get('titleFull') or item.get('title')), 'office': item.get('officeName'),
                            'time': f'{stamp[8:10]}:{stamp[10:12]}', 'link': item.get('mobileNewsUrl'), 'body': clean(item.get('body'), 160)})
    return out[:3]


def report_rows(getter, day, by_code):
    """오늘 나온 증권사 리포트 제목: 종목 리포트는 시가총액이 큰 종목부터, 전략·시황은 최신순."""
    def today(kind, pages):
        rows = []
        for page in range(1, pages + 1):
            items = getter(f'{M}research/{kind}?pageSize=20&page={page}') or []
            rows += [i for i in items if i.get('writeDate') == day]
            if len(items) < 20 or any(i.get('writeDate') != day for i in items):
                break
        return rows
    company = [{'code': i.get('itemCode'), 'name': i.get('itemName'), 'broker': i.get('brokerName'), 'title': clean(i.get('title')), 'link': i.get('endUrl')}
               for i in today('company', 4) if i.get('itemCode') in by_code]
    company.sort(key=lambda r: -by_code[r['code']]['cap'])
    strategy = [{'broker': i.get('brokerName'), 'title': clean(i.get('title')), 'link': i.get('endUrl')} for i in today('invest', 1)]
    return {'company': company[:REPORTS], 'strategy': strategy[:STRATEGY]}


def build(report_day, getter, scan, themes, now, pause=time.sleep):
    """수집 파일 한 건을 만든다. 오늘 장이 열리지 않았으면 status 가 no_session 이다."""
    def fetch(url):
        pause(0.05)
        return getter(url)

    base = {'schema_version': 1, 'report_day': report_day, 'source': SOURCE, 'generated_at': now.isoformat(timespec='seconds')}
    poll = {d['itemCode']: d for d in fetch(POLL)['datas']}
    indices = {'kospi': index_row(poll['KOSPI'], '코스피'), 'kosdaq': index_row(poll['KOSDAQ'], '코스닥'),
               'k200': index_row(poll['KPI200'], '코스피 200'), 'fut': index_row(poll['FUT'], '코스피200 선물')}
    traded = indices['kospi']['traded_at']
    if traded[:10] != report_day:
        return {**base, 'status': 'no_session', 'last_session': traded[:10]}

    stocks = [stock_row(i, market) for market in ('KOSPI', 'KOSDAQ') for i in paged(fetch, f'{M}stocks/marketValue/{market}', 'stocks')]
    by_code = {s['code']: s for s in stocks}
    common = [s for s in stocks if is_common(s)]
    if len(common) < MIN_STOCKS:
        raise ConnectionError(f'종목 목록이 부족합니다({len(common)}개).')
    sector_of = {row[23]: row[1] for row in scan['rows']}

    errors = []
    def soft(label, fn, default):
        """없어도 브리핑은 만들 수 있는 자료: 실패하면 적어 두고 넘어간다."""
        try:
            return fn()
        except Exception as error:  # noqa: BLE001 — 어떤 실패든 기록만 하고 계속한다
            errors.append(f'{label}: {type(error).__name__} {str(error)[:80]}')
            return default

    def fx():
        info = fetch(FX)['exchangeInfo']
        return {'value': num(info.get('closePrice')), 'change': num(info.get('fluctuations')), 'pct': num(info.get('fluctuationsRatio')),
                'round': count(info.get('degreeCount')), 'traded_at': str(info.get('localTradedAt') or '')}

    def bonds():
        rows = {r.get('reutersCode'): r for r in fetch(BONDS)['result']}
        out = {}
        for key, code in (('kr3y', 'KR3YT=RR'), ('kr10y', 'KR10YT=RR')):
            r = rows.get(code)
            if r and str(r.get('localTradedAt') or '')[:10] == report_day:
                out[key] = {'value': num(r.get('closePrice')), 'change_bp': round(num(r.get('fluctuations')) * 100, 1)}
        return out

    movers = mover_rows(stocks, sector_of)
    snapshot = {**base, 'status': 'ok', 'asof': traded[11:16], 'market_status': indices['kospi']['status'],
                'indices': indices,
                'internals': {key: soft(f'{name} 수급', lambda name=name: internals(fetch(f'{M}index/{name}/integration')), {})
                              for key, name in (('kospi', 'KOSPI'), ('kosdaq', 'KOSDAQ'))},
                'fx': soft('원/달러', fx, None), 'bonds': soft('국고채', bonds, {}),
                'sectors': sector_rows(stocks, scan),
                'groups': {'industry': soft('업종 상하위', lambda: group_rows(fetch, 'industry', by_code), {'up': [], 'down': []}),
                           'theme': soft('테마 상하위', lambda: group_rows(fetch, 'theme', by_code), {'up': [], 'down': []})},
                'themes': theme_rows(themes, by_code), 'movers': movers, 'flow': flow_rows(stocks, sector_of),
                'reports': soft('증권사 리포트', lambda: report_rows(fetch, report_day, by_code), {'company': [], 'strategy': []}),
                'hints': {'stock_news': {}, 'main_news': []},
                'counts': {'all': len(stocks), 'common': len(common)}}
    for m in movers['up'] + movers['down']:
        news = soft(f'{m["name"]} 기사', lambda m=m: stock_news(fetch, m['code'], report_day), [])
        if news:
            snapshot['hints']['stock_news'][m['code']] = news
    snapshot['hints']['main_news'] = soft('주요 뉴스', lambda: [
        {'title': clean(i.get('tit')), 'office': i.get('ohnm'), 'time': f'{str(i.get("dt"))[8:10]}:{str(i.get("dt"))[10:12]}',
         'link': f'https://n.news.naver.com/mnews/article/{i.get("oid")}/{i.get("aid")}', 'body': clean(i.get('subcontent'), 160)}
        for i in fetch(f'{M}news/list?category=mainnews&pageSize=20&page=1') if str(i.get('dt'))[:8] == report_day.replace('-', '')], [])
    snapshot['errors'] = errors
    return snapshot


# ---- 초안 ----
def load_snapshot(data, report_day):
    if data.get('schema_version') != 1:
        raise ValueError('수집 파일 형식이 다릅니다.')
    if data.get('report_day') != report_day:
        raise ValueError(f'수집 파일이 {data.get("report_day")} 것입니다(오늘 {report_day}). 수집을 다시 실행하세요.')
    if data.get('status') == 'no_session':
        raise ValueError(f'오늘은 장이 열리지 않았습니다(마지막 거래일 {data.get("last_session")}).')
    if data.get('status') != 'ok':
        raise ValueError('수집 파일 상태가 정상이 아닙니다.')
    return data


def figures(snap):
    out = []
    for key in ('kospi', 'kosdaq', 'fut'):
        i = snap['indices'][key]
        note = f'장중 고가 {i["high"]:,.2f} · 저가 {i["low"]:,.2f}' + (' · 20분 지연 시세' if key == 'fut' else '')
        out.append({'id': key, 'name': i['name'], 'value': i['value'], 'digits': 2, 'unit': 'pt', 'change': i['change'], 'change_unit': '',
                    'pct': i['pct'], 'note': note, 'status': 'verified', 'source': SOURCE})
    fx = snap.get('fx')
    if fx and fx.get('value') is not None and fx.get('traded_at', '')[:10] == snap['report_day']:
        out.append({'id': 'usdkrw', 'name': '원/달러', 'value': fx['value'], 'digits': 2, 'unit': '원', 'change': fx['change'], 'change_unit': '',
                    'pct': fx['pct'], 'note': f'하나은행 {fx["round"]}회차 고시' if fx.get('round') else '하나은행 고시', 'status': 'verified',
                    'source': '하나은행 고시 환율(네이버 증권)'})
    for key, name in (('kr3y', '국고채 3년'), ('kr10y', '국고채 10년')):
        b = (snap.get('bonds') or {}).get(key)
        if b and b.get('value') is not None:
            out.append({'id': key, 'name': name, 'value': b['value'], 'digits': 3, 'unit': '%', 'change': b['change_bp'], 'change_unit': 'bp',
                        'note': '전일 대비', 'status': 'verified', 'source': '레피니티브 기준 국고채 금리(네이버 증권)'})
    return out


def market_rows(snap):
    rows = []
    for key in ('kospi', 'kosdaq'):
        i, n = snap['indices'][key], (snap.get('internals') or {}).get(key) or {}
        row = {'id': key, 'name': i['name'], 'value': i['value'], 'pct': i['pct'], 'open': i['open'], 'high': i['high'], 'low': i['low'],
               'prev': i['prev'], 'turnover': i['turnover']}
        if n.get('day') == snap['report_day'].replace('-', ''):
            row.update({k: n.get(k) for k in ('up', 'limit_up', 'down', 'limit_down', 'flat', 'indiv', 'frgn', 'inst', 'program')})
        rows.append(row)
    return rows


def build_draft(report_day, snap, morning=None):
    """수집 파일(+같은 날 모닝 브리핑이 있으면 그것)으로 초안을 만든다. 글 칸은 비워 둔다."""
    snap = load_snapshot(snap, report_day)
    asof = snap['asof']
    checks = {t['id']: t.get('check') for t in ((morning or {}).get('korea') or {}).get('themes', [])}
    themes = []
    for t in snap['themes']:
        row = {**t, 'read': '', 'read_kind': 'infer'}
        if checks.get(t['id']):
            row['morning'] = checks[t['id']]
        themes.append(row)
    movers = {side: [{**m, 'why': ''} for m in snap['movers'][side]] for side in ('up', 'down')}
    for side in movers.values():
        for m in side:
            m.pop('cap', None)
    hints = snap.get('hints') or {}
    names = {m['code']: m['name'] for side in snap['movers'].values() for m in side}
    draft = {
        'schema_version': 1, 'id': report_day, 'kind': 'kr-noon', 'report_date': report_day, 'asof': asof, 'title': '',
        'summary': [{'kind': 'fact', 'text': ''}, {'kind': 'fact', 'text': ''}, {'kind': 'infer', 'text': ''}],
        'figures': figures(snap),
        'market': {'basis': f'{asof} 무렵 장중 값입니다. 투자자별·프로그램 순매수는 장중 잠정치(억 원)이며 마감 뒤 값과 다를 수 있습니다. 상승·하락 종목 수의 괄호는 상한가·하한가입니다.',
                   'rows': market_rows(snap)},
        'news': {'market': []},
        'sectors': {'basis': '스캐너 업종 분류(10개)에 속한 종목의 시가총액 가중 등락률입니다. 오른쪽은 업종 안에서 오른 종목과 내린 종목 수입니다.', 'rows': snap['sectors']},
        'groups': {'basis': f'네이버 증권의 업종·테마 분류에서 등락률 상위와 하위 {GROUPS}개씩입니다(종목 {GROUP_MIN_COUNT}개 미만 제외). 종목 이름은 그 안에서 거래대금 {int(LEADER_MIN_VALUE / EOK)}억 원 이상인 보통주 가운데 움직임이 큰 순서입니다.',
                   'industry': snap['groups']['industry'], 'theme': snap['groups']['theme']},
        'themes': {'basis': '모닝 브리핑 "한국 연결"과 같은 테마·종목 목록입니다. 테마 등락률은 종목 단순 평균이며, 종목은 사업 연관 기준으로 묶은 것입니다.', 'rows': themes},
        'movers': {'basis': f'보통주 가운데 {asof} 무렵 거래대금 {int(MOVER_MIN_VALUE / EOK)}억 원 이상, 시가총액 {int(MOVER_MIN_CAP / EOK):,}억 원 이상인 종목을 등락률 순으로 {MOVERS}개씩 골랐습니다. 이유를 확인하지 못한 종목은 "촉매 미확인"으로 적습니다.',
                   **movers},
        'flow': {'basis': f'{asof} 무렵 거래대금이 큰 보통주 {FLOW}개입니다.', 'rows': snap['flow']},
        'reports': {'basis': '오늘 날짜로 네이버 증권 리서치에 올라온 증권사 리포트의 제목입니다. 종목 리포트는 시가총액이 큰 종목부터 적었습니다. 제목은 각 증권사의 의견이며 이 브리핑의 의견이 아닙니다.',
                    'company': snap['reports']['company'], 'strategy': snap['reports']['strategy']},
        'afternoon': [{'kind': 'fact', 'text': ''}, {'kind': 'infer', 'text': ''}, {'kind': 'infer', 'text': ''}],
        'calendar': list((morning or {}).get('calendar') or []),
        'unverified': [],
        'sources': [
            {'name': '네이버 증권 국내 시세', 'what': '지수·종목 장중 시세, 등락 종목 수, 투자자별·프로그램 순매수(잠정), 업종·테마 분류', 'url': 'https://m.stock.naver.com/domestic/index/KOSPI'},
            {'name': '하나은행 고시 환율(네이버 증권)', 'what': '원/달러', 'url': 'https://m.stock.naver.com/marketindex/exchange/FX_USDKRW'},
            {'name': '국고채 금리(네이버 증권, 레피니티브 기준)', 'what': '국고채 3년·10년', 'url': 'https://m.stock.naver.com/marketindex/bond/KR3YT=RR'},
            {'name': '네이버 증권 리서치', 'what': '오늘 나온 증권사 리포트 제목', 'url': 'https://m.stock.naver.com/research'},
            {'name': 'YM리서치 스캐너', 'what': '업종 분류(10개), 관심 테마 종목 목록', 'url': ''},
        ],
        '_hints': {
            '특징주 오늘 기사 제목(제목만 본 것이면 제목에 있는 내용까지만 쓴다)': {names.get(code, code): rows for code, rows in (hints.get('stock_news') or {}).items()},
            '네이버 증권 주요 뉴스': hints.get('main_news') or [],
            '수집 중 실패한 자료': snap.get('errors') or [],
        },
    }
    if morning and morning.get('title'):
        draft['overnight'] = {'text': morning['title'], 'link': {'tab': 'brief', 'label': '모닝 브리핑 열기'}}
        draft['_hints']['모닝 브리핑 30초 요약'] = [s.get('text') for s in morning.get('summary') or []]
    if not (snap.get('fx') and snap['fx'].get('value') is not None):
        draft['unverified'].append('원/달러 환율: 수집 시각에 값을 얻지 못했습니다.')
    if not snap.get('bonds'):
        draft['unverified'].append('국고채 금리: 수집 시각에 오늘 값을 얻지 못했습니다.')
    if any('up' not in row for row in draft['market']['rows']):
        draft['unverified'].append('등락 종목 수와 투자자별 순매수: 수집 시각에 오늘 값을 얻지 못했습니다.')
    return draft


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    c = sub.add_parser('collect'); c.add_argument('--out', default=str(ROOT / 'noon_quotes.json')); c.add_argument('--date')
    p = sub.add_parser('plan'); p.add_argument('--date')
    d = sub.add_parser('draft'); d.add_argument('--date', required=True); d.add_argument('--out', required=True)
    d.add_argument('--quotes', default=str(ROOT / 'noon_quotes.json'))
    args = parser.parse_args(argv)
    now = datetime.now(B.KST)
    report = args.date or now.date().isoformat()
    try:
        if args.command == 'collect':
            snapshot = build(report, C.get, B.load(ROOT / 'scanner_data.json'), B.load(ROOT / 'brief_themes.json'), now)
            B.dump(args.out, snapshot)
            print(f'{report} · 상태 {snapshot["status"]} · 기준 {snapshot.get("asof", "-")} · 종목 {(snapshot.get("counts") or {}).get("common", 0)}개')
            for error in snapshot.get('errors') or []:
                print('못 얻은 자료:', error)
        elif args.command == 'plan':
            print(f'보고서 날짜(한국): {report}')
            path = ROOT / 'noon_quotes.json'
            if path.exists():
                q = B.load(path)
                fresh = q.get('report_day') == report
                state = '오늘 쓸 수 있음' if fresh and q.get('status') == 'ok' else '오늘 장이 열리지 않음' if fresh else '아직 오늘 것이 아님'
                print(f'서버 수집 자료: {q.get("report_day")} · 상태 {q.get("status")} · 기준 {q.get("asof", "-")} → {state}')
            else:
                print('서버 수집 자료: 파일 없음')
            print('이미 게시됨' if (ROOT / 'briefs' / 'noon' / f'{report}.json').exists() else '아직 게시 전')
        else:
            morning_path = ROOT / 'briefs' / f'{args.date}.json'
            draft = build_draft(args.date, B.load(args.quotes), B.load(morning_path) if morning_path.exists() else None)
            B.dump(args.out, draft)
            print(f'초안: {args.out} ({args.date} · {draft["asof"]} 기준)')
            if draft['unverified']:
                print('얻지 못한 값:', draft['unverified'])
    except (ValueError, ConnectionError) as error:
        print('중단:', error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
