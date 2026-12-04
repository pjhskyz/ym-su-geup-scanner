"""한국장 브리핑 도구: 오전장 브리핑(noon)과 마감 브리핑(close)을 함께 다룬다.

  collect  (서버용) 네이버 증권 국내 시세에서 지수·종목·수급과 지수의 1분 단위 값(장중 흐름 그래프용)을 읽어 한 파일로 만든다.
           오전장은 noon_quotes.json(noon-quotes.yml), 마감은 close_quotes.json(close-quotes.yml).
           GitHub Actions에서 실행한다. 사람 컴퓨터나 브라우저가 필요 없다.
  plan     오늘 날짜와 수집 파일의 상태를 알려 준다.
  draft    수집 파일 → 숫자가 채워진 초안(글은 비어 있음).
           마감 초안의 종목 종가·등락률·수급은 스캐너가 16시에 KRX에서 받아 둔 자료
           (scanner_data.json, stocks_data.json)로 계산한다. 네이버 증권의 종목 가격은 정규장이 끝난 뒤
           시간외 거래에 따라 바뀌므로 마감에서는 거래대금·분류·지수·수급 합계에만 쓴다.
           같은 날 오전장 브리핑이 있으면 "오전장 대비 변화"가 함께 들어간다.

--edition 을 주지 않으면 오전장이다.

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
MINUTES = 'https://api.stock.naver.com/chart/domestic/index/{code}/minute?startDateTime={day}0800&endDateTime={day}1800'
SOURCE = '네이버 증권 국내 시세(서버 수집)'
EOK = 1e8

MOVERS = 8                    # 특징주: 상승·하락 각각 최대
MOVER_MIN_VALUE = {'noon': 200 * EOK, 'close': 300 * EOK}   # 특징주 후보: 거래대금 하한(오전장은 수집 시각까지, 마감은 하루 전체)
MOVER_MIN_CAP = 5000 * EOK    # 특징주 후보: 시가총액 5,000억 원 이상
FLOW = 10                     # 거래대금 상위
INDUSTRIES = 10               # 세부 업종(네이버 증권 업종 분류) 상하위 개수
GROUPS = 5                    # 테마 상하위 개수
GROUP_MIN_COUNT = 5           # 종목이 이보다 적은 업종·테마는 뺀다
LEADERS = 3                   # 업종·테마마다 보여 줄 대표 종목 수
LEADER_MIN_VALUE = 30 * EOK   # 대표 종목 후보: 거래대금 30억 원 이상
REPORTS = 10                  # 종목 리포트 최대
STRATEGY = 5                  # 전략·시황 리포트 최대
MIN_STOCKS = 1500             # 종목 목록이 이보다 적게 모이면 수집 실패로 본다
EDITIONS = {'noon': {'file': 'noon_quotes.json', 'folder': 'noon', 'kind': 'kr-noon', 'label': '오전장'},
            'close': {'file': 'close_quotes.json', 'folder': 'close', 'kind': 'kr-close', 'label': '마감'}}
HISTORY_DAYS = 5              # 마감: 최근 거래일 등락을 며칠 보여 줄지
GROUP_POOL = 8                # 마감: 종가로 다시 줄 세울 테마 후보 수(네이버 등락률 기준 상하위). 업종은 전부 다시 계산한다
LIMIT_PCT = 30.5              # 하루 등락이 이보다 크면 권리락·분할 같은 조정으로 보고 쓰지 않는다
FLOW_BUY = 8                  # 마감: 종목별 순매수 상위
FLOW_SELL = 5                 # 마감: 종목별 순매도 상위
FLOW_MIN_WON = 100_000_000    # 마감: 종목별 수급 순위에는 순매수(순매도)가 1억 원 이상인 것만. 화면 단위가 억 원이라 그 아래는 0으로 보인다
DISCLOSURES = 12              # 마감: 공시 제목 최대
FLOW_MIN_BARS = 15            # 장중 흐름 그래프: 1분 단위 값이 이보다 적으면 그리지 않는다
FLOW_MAX_GAP = 5              # 장중 흐름 그래프: 1분 단위 값이 이보다 길게(분) 비어 있으면 그리지 않는다
REGULAR_CLOSE = '15:30'       # 정규장 마감 시각. 분 단위 값이 이보다 한참 뒤까지 있으면(개장이 늦춰진 날) 마지막 값의 시각을 쓴다
# 거래소가 기계적으로 내는 안내는 공시 목록에서 뺀다.
DISCLOSURE_NOISE = ('주식선물', '주식옵션', '가격제한폭', '기준가격', '매매거래', '투자주의', '투자경고', '투자위험', '단기과열', '공매도',
                    '변동성완화', '불성실공시', '조회공시', '상장', '수익증권', '증권발행실적', '결산실적공시 예고', '기업설명회')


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


def minute_bars(items, report_day, until):
    """네이버 지수 1분 단위 시세 → [[시:분, 그 1분의 마지막 값, 고가, 저가], …] 시각 순. until(시:분)보다 뒤의 줄,
    그날 것이 아닌 줄, 숫자가 아닌 줄은 버린다. 시각은 그 1분이 시작한 때다(09:00 줄 = 09:00:00~09:00:59)."""
    day, rows = report_day.replace('-', ''), {}
    for item in items if isinstance(items, list) else []:
        stamp = str(item.get('localDateTime') or '')
        values = [num(item.get(key)) for key in ('currentPrice', 'highPrice', 'lowPrice')]
        if len(stamp) != 14 or not stamp.isdigit() or stamp[:8] != day or any(v is None or v <= 0 for v in values):
            continue
        clock = f'{stamp[8:10]}:{stamp[10:12]}'
        if clock <= until:
            rows[clock] = [clock, *values]
    return [rows[clock] for clock in sorted(rows)]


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


def group_rows(getter, kind, by_code, limit=GROUPS, keep_codes=False):
    """네이버 업종(industry)·테마(theme) 가운데 많이 오른 것과 내린 것, 그리고 그 안의 대표 종목.
    limit: 오른 쪽·내린 쪽에서 각각 몇 개까지(None 이면 전부).
    keep_codes: 구성 종목(보통주) 코드도 남긴다 — 마감 초안이 KRX 종가로 다시 계산할 때 쓴다."""
    rows = []
    for g in paged(getter, f'{M}stocks/{kind}', 'groups'):
        d1 = num(g.get('changeRate'))
        if d1 is not None and (g.get('totalCount') or 0) >= GROUP_MIN_COUNT and '기업인수목적' not in str(g.get('name')):
            rows.append({'no': g['no'], 'name': g['name'], 'd1': d1, 'up': g.get('riseCount'), 'down': g.get('fallCount'), 'count': g.get('totalCount')})
    out = {'up': sorted([r for r in rows if r['d1'] > 0], key=lambda r: -r['d1'])[:limit],
           'down': sorted([r for r in rows if r['d1'] < 0], key=lambda r: r['d1'])[:limit]}
    if limit is None:   # 전부 남길 때는 보합인 묶음도 빠뜨리지 않는다
        out['flat'] = [r for r in rows if r['d1'] == 0]
    for side, sign in (('up', 1), ('down', -1), ('flat', 0)):
        for r in out.get(side, []):
            members = paged(getter, f'{M}stocks/{kind}/{r.pop("no")}', 'stocks', limit=3)
            picks = [by_code[m['itemCode']] for m in members if m.get('itemCode') in by_code]
            if keep_codes:
                r['codes'] = [p['code'] for p in picks if is_common(p)]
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


def mover_rows(stocks, sector_of, edition='noon'):
    pool = [s for s in stocks if is_common(s) and s['pct'] is not None and s['value'] >= MOVER_MIN_VALUE[edition] and s['cap'] >= MOVER_MIN_CAP]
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


def signed_ratio(item):
    """일별 시세의 등락률. 부호 없이 오는 경우를 대비해 "하락" 표시가 있으면 음수로 맞춘다."""
    value = num(item.get('fluctuationsRatio'))
    name = (item.get('compareToPreviousPrice') or {}).get('name')
    if value is not None and name in ('FALLING', 'LOWER_LIMIT') and value > 0:
        value = -value
    return value


def history(fetch, report_day):
    """마감용: 최근 거래일의 지수 일별 등락률과 연속 상승(+)·하락(-) 일수. 종목·테마는 초안이 KRX 종가로 계산한다."""
    out = {'days': [], 'indices': {}, 'streak': {}}
    for key, name in (('kospi', 'KOSPI'), ('kosdaq', 'KOSDAQ')):
        rows = [(str(r.get('localTradedAt') or '')[:10], signed_ratio(r)) for r in fetch(f'{M}index/{name}/price?pageSize=20&page=1') or []]
        rows = [(d, p) for d, p in rows if d <= report_day and p is not None]   # 최신 날짜부터
        if not rows or rows[0][0] != report_day:
            raise ValueError(f'{name} 일별 시세에 오늘이 없습니다.')
        if not out['days']:
            out['days'] = [d for d, _ in rows[:HISTORY_DAYS]][::-1]
        by_day = dict(rows)
        out['indices'][key] = [by_day.get(d) for d in out['days']]
        sign = 1 if rows[0][1] > 0 else -1 if rows[0][1] < 0 else 0
        run = 0
        for _, p in rows:
            if sign == 0 or p * sign <= 0:
                break
            run += 1
        out['streak'][key] = run * sign
    return out


def disclosure_rows(fetch, report_day, picks):
    """마감용: 오늘 눈에 띈 종목(특징주·거래대금 상위·관심 테마·업종 대표)의 오늘 공시 제목. 시가총액이 큰 종목부터."""
    rows = []
    for stock in picks:
        for item in fetch(f'{M}stock/{stock["code"]}/disclosure?pageSize=10&page=1') or []:
            stamp, title = str(item.get('datetime') or ''), clean(item.get('title'))
            if stamp[:10] == report_day and title and not any(word in title for word in DISCLOSURE_NOISE):
                rows.append({'code': stock['code'], 'name': stock['name'], 'title': title, 'time': stamp[11:16], 'cap': stock['cap']})
    rows.sort(key=lambda r: (-r['cap'], r['time']))
    return [{k: r[k] for k in ('code', 'name', 'title', 'time')} for r in rows[:DISCLOSURES]]


def build(report_day, getter, scan, themes, now, pause=time.sleep, edition='noon'):
    """수집 파일 한 건을 만든다. 오늘 장이 열리지 않았으면 status 가 no_session,
    마감용인데 아직 장이 끝나지 않았으면 not_closed 이다."""
    def fetch(url):
        pause(0.05)
        return getter(url)

    base = {'schema_version': 1, 'edition': edition, 'report_day': report_day, 'source': SOURCE, 'generated_at': now.isoformat(timespec='seconds')}
    poll = {d['itemCode']: d for d in fetch(POLL)['datas']}
    indices = {'kospi': index_row(poll['KOSPI'], '코스피'), 'kosdaq': index_row(poll['KOSDAQ'], '코스닥'),
               'k200': index_row(poll['KPI200'], '코스피 200'), 'fut': index_row(poll['FUT'], '코스피200 선물')}
    traded = indices['kospi']['traded_at']
    if traded[:10] != report_day:
        return {**base, 'status': 'no_session', 'last_session': traded[:10]}
    if edition == 'close' and indices['kospi']['status'] != 'CLOSE':
        return {**base, 'status': 'not_closed', 'market_status': indices['kospi']['status']}

    errors = []
    def soft(label, fn, default):
        """없어도 브리핑은 만들 수 있는 자료: 실패하면 적어 두고 넘어간다."""
        try:
            return fn()
        except Exception as error:  # noqa: BLE001 — 어떤 실패든 기록만 하고 계속한다
            errors.append(f'{label}: {type(error).__name__} {str(error)[:80]}')
            return default

    # 장중 흐름 그래프용 1분 단위 지수 값. 지수 값과 시각이 어긋나지 않게 지수 바로 다음에 받는다.
    # 오전장은 수집 시각까지, 마감은 그날 전부(어디까지 쓸지는 초안이 정한다).
    until = '23:59' if edition == 'close' else traded[11:16]
    intraday = {key: soft(f'{name} 1분 단위 값', lambda code=code: minute_bars(fetch(MINUTES.format(code=code, day=report_day.replace('-', ''))), report_day, until), [])
                for key, name, code in (('kospi', '코스피', 'KOSPI'), ('kosdaq', '코스닥', 'KOSDAQ'))}

    stocks = [stock_row(i, market) for market in ('KOSPI', 'KOSDAQ') for i in paged(fetch, f'{M}stocks/marketValue/{market}', 'stocks')]
    by_code = {s['code']: s for s in stocks}
    common = [s for s in stocks if is_common(s)]
    if len(common) < MIN_STOCKS:
        raise ConnectionError(f'종목 목록이 부족합니다({len(common)}개).')
    sector_of = {row[23]: row[1] for row in scan['rows']}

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

    movers = mover_rows(stocks, sector_of, edition)
    # 마감 뒤에는 지수 시각이 시간외 거래 시각으로 넘어가므로 정규장 마감 시각으로 적는다.
    snapshot = {**base, 'status': 'ok', 'asof': '15:30' if edition == 'close' else traded[11:16], 'market_status': indices['kospi']['status'],
                'indices': indices, 'intraday': intraday,
                'internals': {key: soft(f'{name} 수급', lambda name=name: internals(fetch(f'{M}index/{name}/integration')), {})
                              for key, name in (('kospi', 'KOSPI'), ('kosdaq', 'KOSDAQ'))},
                'fx': soft('원/달러', fx, None), 'bonds': soft('국고채', bonds, {}),
                'sectors': sector_rows(stocks, scan),
                # 업종은 전부 남긴다(화면의 "전체 보기"와, 마감에서 종가로 다시 줄 세우는 데 쓴다). 테마는 상하위만.
                # 마감은 구성 종목 코드도 남긴다.
                'groups': {kind: soft(f'{label} 상하위', lambda kind=kind, limit=limit: group_rows(fetch, kind, by_code, limit, edition == 'close'), {'up': [], 'down': []})
                           for kind, label, limit in (('industry', '업종', None), ('theme', '테마', GROUP_POOL if edition == 'close' else GROUPS))},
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
    if edition == 'close':
        snapshot['history'] = soft('최근 거래일 지수 등락', lambda: history(fetch, report_day), None)
        # 종목별 이름·시장·거래대금(억 원): 초안이 KRX 종가와 맞춰 특징주·거래대금 상위를 다시 고를 때 쓴다.
        wanted = {s['code'] for t in themes['themes'] for s in t['stocks']}
        snapshot['universe'] = {s['code']: [s['name'], s['market'], round(s['value'] / EOK, 1)] for s in stocks
                                if is_common(s) and (s['value'] >= LEADER_MIN_VALUE or s['code'] in wanted)}
        picks = {}
        leaders = [l[0] for kind in snapshot['groups'].values() for side in kind.values() for g in side[:INDUSTRIES] for l in g.get('leaders', [])]
        for code in ([m['code'] for m in movers['up'] + movers['down']] + [m['code'] for m in snapshot['flow']]
                     + [s['code'] for t in snapshot['themes'] for s in t['stocks']] + leaders):
            if code in by_code:
                picks[code] = by_code[code]
        snapshot['disclosures'] = soft('공시', lambda: disclosure_rows(fetch, report_day, list(picks.values())), [])
    snapshot['errors'] = errors
    return snapshot


# ---- 초안 ----
def load_snapshot(data, report_day, edition='noon'):
    if data.get('schema_version') != 1:
        raise ValueError('수집 파일 형식이 다릅니다.')
    if data.get('edition', 'noon') != edition:
        raise ValueError(f'{EDITIONS[edition]["label"]} 브리핑용 수집 파일이 아닙니다.')
    if data.get('report_day') != report_day:
        raise ValueError(f'수집 파일이 {data.get("report_day")} 것입니다(오늘 {report_day}). 수집을 다시 실행하세요.')
    if data.get('status') == 'no_session':
        raise ValueError(f'오늘은 장이 열리지 않았습니다(마지막 거래일 {data.get("last_session")}).')
    if data.get('status') == 'not_closed':
        raise ValueError('아직 장이 끝나지 않았습니다. 15시 40분 뒤에 수집을 다시 실행하세요.')
    if data.get('status') != 'ok':
        raise ValueError('수집 파일 상태가 정상이 아닙니다.')
    return data


def figures(snap):
    close = snap.get('edition') == 'close'
    out = []
    for key in ('kospi', 'kosdaq', 'fut'):
        i = snap['indices'][key]
        note = f'{"" if close else "장중 "}고가 {i["high"]:,.2f} · 저가 {i["low"]:,.2f}' + ('' if close or key != 'fut' else ' · 20분 지연 시세')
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


def clock_add(clock, minutes):
    total = int(clock[:2]) * 60 + int(clock[3:]) + minutes
    return f'{total // 60:02d}:{total % 60:02d}'


def intraday_rows(snap):
    """장중 흐름 그래프: 개장부터 기준 시각까지 코스피·코스닥의 1분 단위 값.
    values 는 from 시각부터 1분 간격의 값이다(k번째 값 = from + k분). 첫 값은 시가, 그 뒤는 1분이 끝날 때마다의 값,
    마지막 값은 기준 시각(to)의 지수 값(핵심 수치와 같은 값)이고, 값이 없는 분은 None 이다.
    고가·저가는 지수 시세의 값을 쓰고, 그 값이 나온 1분을 분 단위 값에서 찾아 시각으로 적는다(못 찾으면 시각 없이).
    분 단위 값이 모자라거나 지수의 고가·저가 범위를 벗어나면 그 지수는 뺀다."""
    close, rows = snap.get('edition') == 'close', []
    for key in ('kospi', 'kosdaq'):
        i, bars = snap['indices'][key], (snap.get('intraday') or {}).get(key) or []
        if not bars or any(i.get(k) is None for k in ('value', 'change', 'pct', 'open', 'high', 'low', 'prev')) or i['prev'] <= 0:
            continue
        # 마감: 정규장 마감 뒤 몇 분은 같은 종가가 되풀이되므로 정규장 마감 시각에서 끊는다. 개장이 늦춰진 날은 마지막 값의 시각까지.
        end = snap['asof'] if not close else REGULAR_CLOSE if bars[-1][0] <= clock_add(REGULAR_CLOSE, 10) else bars[-1][0]
        bars = [b for b in bars if b[0] <= end]
        minute = lambda clock: int(clock[:2]) * 60 + int(clock[3:])
        steps = [minute(b[0]) - minute(a[0]) for a, b in zip(bars, bars[1:])] + [minute(end) - minute(bars[-1][0])] if bars else []
        if len(bars) < FLOW_MIN_BARS or max(steps) > FLOW_MAX_GAP:   # 중간이나 끝이 비어 있으면 선이 사실과 다르게 이어진다
            continue
        start, after = bars[0][0], {clock_add(t, 1): last for t, last, _, _ in bars}   # 09:00 줄의 마지막 값 = 09:01 의 값
        values = [i['open']] + [after.get(clock_add(start, k)) for k in range(1, minute(end) - minute(start))] + [i['value']]
        if any(value is not None and not i['low'] - 0.011 <= value <= i['high'] + 0.011 for value in values):
            continue
        def mark(value, column):
            out = {'value': value, 'pct': round((value / i['prev'] - 1) * 100, 2)}
            when = next((b[0] for b in bars if abs(b[column] - value) <= 0.011), None)
            if not when and abs(value - i['value']) <= 0.011:   # 방금 찍힌 고가·저가: 1분 단위 값에는 아직 없지만 지금 값이 곧 그 값이다
                when = end
            return {**out, 'time': when} if when else out
        rows.append({'id': key, 'name': i['name'], 'from': start, 'to': end, 'prev': i['prev'], 'value': i['value'], 'change': i['change'], 'pct': i['pct'],
                     'open': i['open'], 'open_pct': round((i['open'] / i['prev'] - 1) * 100, 2), 'high': mark(i['high'], 2), 'low': mark(i['low'], 3), 'values': values})
    return rows


def flow_hint(row, step=30):
    """글을 쓸 때 참고할 장중 흐름 요약: 30분마다의 값과 전일 대비 등락률, 고가·저가 시각."""
    at = lambda clock, value: f'{clock} {value:,.2f}({(value / row["prev"] - 1) * 100:+.2f}%)'
    points = [(clock_add(row['from'], k), value) for k, value in enumerate(row['values'])]
    marks = [p for n, p in enumerate(points) if p[1] is not None and (n in (0, len(points) - 1) or int(p[0][3:]) % step == 0)]
    edge = lambda label, m: f'{label} {m["value"]:,.2f}({m["pct"]:+.2f}%' + (f', {m["time"]}' if m.get('time') else '') + ')'
    return ' → '.join(at(*p) for p in marks) + f' · {edge("고가", row["high"])} · {edge("저가", row["low"])} · 전일 종가 {row["prev"]:,.2f}'


def market_rows(snap):
    rows = []
    hist = snap.get('history') or {}
    for key in ('kospi', 'kosdaq'):
        i, n = snap['indices'][key], (snap.get('internals') or {}).get(key) or {}
        row = {'id': key, 'name': i['name'], 'value': i['value'], 'pct': i['pct'], 'open': i['open'], 'high': i['high'], 'low': i['low'],
               'prev': i['prev'], 'turnover': i['turnover']}
        if n.get('day') == snap['report_day'].replace('-', ''):
            row.update({k: n.get(k) for k in ('up', 'limit_up', 'down', 'limit_down', 'flat', 'indiv', 'frgn', 'inst', 'program')})
        if (hist.get('indices') or {}).get(key):
            row.update({'days': hist['indices'][key], 'streak': hist['streak'][key]})
        rows.append(row)
    return rows


def run_length(series):
    """끝에서부터 같은 방향(순매수 +, 순매도 -)이 며칠 이어졌는지."""
    values = list(series or [])
    if not values or not values[-1]:
        return 0
    sign = 1 if values[-1] > 0 else -1
    count = 0
    for value in reversed(values):
        if not value or value * sign <= 0:
            break
        count += 1
    return count * sign


def krx_table(stocks_data, scan, report_day):
    """스캐너가 16시에 KRX에서 받아 둔 일별 시세·수급(stocks_data.json) → 종목별 종가, 등락률, 최근 거래일 등락, 수급 연속 일수.
    오늘 자료가 아니면 None. 등락률은 종가÷전일 종가로 계산하되, 권리락·분할처럼 그 계산이 어긋나는 날은
    스캐너 자료의 KRX 공식 등락률(소수 첫째 자리)을 쓴다."""
    day = report_day.replace('-', '')
    dates = (stocks_data or {}).get('dates') or []
    if not dates or dates[-1] != day:
        return None
    official = {row[23]: row[20] for row in scan['rows']} if scan and scan.get('asof') == day else {}
    table = {}
    for code, series in stocks_data['c'].items():
        closes = list(series[3][-(HISTORY_DAYS + 1):])
        if len(closes) < 2 or not closes[-1]:
            continue
        days = []
        for prev, now in zip(closes, closes[1:]):
            pct = round((now / prev - 1) * 100, 2) if prev and now else None
            days.append(pct if pct is not None and abs(pct) <= LIMIT_PCT else None)
        days = [None] * (HISTORY_DAYS - len(days)) + days
        reference = official.get(code)
        if reference is not None and (days[-1] is None or abs(days[-1] - reference) > 0.06):
            days[-1] = reference
        if days[-1] is None:
            continue
        flows = (stocks_data.get('s') or {}).get(code) or [[], []]
        table[code] = {'price': closes[-1], 'pct': days[-1], 'days': days, 'inst_days': run_length(flows[0]), 'frgn_days': run_length(flows[1])}
    return {'days': [f'{d[:4]}-{d[4:6]}-{d[6:]}' for d in dates[-HISTORY_DAYS:]], 'stocks': table}


def close_tables(snap, scan, krx):
    """마감용: 업종·관심 테마·특징주·거래대금 상위·업종/테마 상하위를 KRX 종가로 다시 만든다.
    거래대금과 분류(구성 종목)는 수집 파일의 네이버 증권 값을 쓴다."""
    quotes, universe, details = krx['stocks'], snap.get('universe') or {}, scan['rank_details']
    sector_of = {row[23]: row[1] or '' for row in scan['rows']}
    value_of = lambda code: universe[code][2] * EOK if code in universe else None
    mean = lambda values: round(sum(values) / len(values), 2)

    acc = {}
    for row in scan['rows']:
        code, sector = row[23], row[1]
        cap, quote = (details.get(code) or {}).get('cap_won'), quotes.get(code)
        if not sector or not cap or not quote or quote['pct'] <= -100:
            continue
        a = acc.setdefault(sector, {'now': 0.0, 'prev': 0.0, 'up': 0, 'down': 0, 'flat': 0})
        a['now'] += cap
        a['prev'] += cap / (1 + quote['pct'] / 100)
        a['up' if quote['pct'] > 0 else 'down' if quote['pct'] < 0 else 'flat'] += 1
    sectors = sorted([{'name': name, 'd1': round((a['now'] / a['prev'] - 1) * 100, 2), 'up': a['up'], 'down': a['down'], 'flat': a['flat']}
                      for name, a in acc.items()], key=lambda r: -r['d1'])

    themes = []
    for t in snap['themes']:
        stocks = [{'code': s['code'], 'name': s['name'], 'price': quotes[s['code']]['price'], 'pct': quotes[s['code']]['pct'], 'value': s['value']}
                  for s in t['stocks'] if s['code'] in quotes]
        if not stocks:
            continue
        days = []
        for i in range(HISTORY_DAYS):
            values = [quotes[s['code']]['days'][i] for s in stocks if quotes[s['code']]['days'][i] is not None]
            days.append(mean(values) if values else None)
        themes.append({'id': t['id'], 'name': t['name'], 'd1': mean([s['pct'] for s in stocks]), 'stocks': stocks, 'days': days})
    themes.sort(key=lambda r: -r['d1'])
    for t in themes:
        t['days'][-1] = t['d1']

    def item(code):
        name, market, _ = universe[code]
        return {'code': code, 'name': name, 'market': market, 'sector': sector_of.get(code, ''), 'price': quotes[code]['price'],
                'pct': quotes[code]['pct'], 'value': value_of(code)}
    listed = [code for code in universe if code in quotes]
    pool = [code for code in listed if value_of(code) >= MOVER_MIN_VALUE['close'] and ((details.get(code) or {}).get('cap_won') or 0) >= MOVER_MIN_CAP]
    movers = {'up': [item(c) for c in sorted([c for c in pool if quotes[c]['pct'] > 0], key=lambda c: (-quotes[c]['pct'], c))[:MOVERS]],
              'down': [item(c) for c in sorted([c for c in pool if quotes[c]['pct'] < 0], key=lambda c: (quotes[c]['pct'], c))[:MOVERS]]}
    flow = [item(c) for c in sorted(listed, key=lambda c: (-value_of(c), c))[:FLOW]]

    groups = {}
    for kind, sides in snap['groups'].items():
        rows = []
        for g in sides['up'] + sides['down'] + sides.get('flat', []):
            codes = [c for c in g.get('codes') or [] if c in quotes]
            if len(codes) < 3:
                continue
            pcts = [quotes[c]['pct'] for c in codes]
            d1 = mean(pcts)
            if kind == 'industry':   # 업종은 네이버 증권과 같이 시가총액 가중(스캐너의 시가총액이 있는 종목만), 테마는 단순 평균
                weighted = [(quotes[c]['pct'], (details.get(c) or {}).get('cap_won') or 0) for c in codes]
                weighted = [(pct, cap) for pct, cap in weighted if cap > 0 and pct > -100]
                if len(weighted) < 3:
                    continue
                d1 = round((sum(cap for _, cap in weighted) / sum(cap / (1 + pct / 100) for pct, cap in weighted) - 1) * 100, 2)
            rows.append({'name': g['name'], 'd1': d1, 'up': sum(p > 0 for p in pcts), 'down': sum(p < 0 for p in pcts), 'count': len(codes), 'codes': codes})
        for r in rows:   # 대표 종목: 오른 묶음은 많이 오른 종목, 내린 묶음은 많이 내린 종목
            sign = 1 if r['d1'] > 0 else -1 if r['d1'] < 0 else 0
            picks = [c for c in r.pop('codes') if c in universe and value_of(c) >= LEADER_MIN_VALUE and quotes[c]['pct'] * sign > 0]
            picks.sort(key=lambda c: (-quotes[c]['pct'] * sign, c))
            r['leaders'] = [[c, universe[c][0], quotes[c]['pct']] for c in picks[:LEADERS]]
        groups[kind] = industry_table(rows) if kind == 'industry' else {
            'up': sorted([r for r in rows if r['d1'] > 0], key=lambda r: -r['d1'])[:GROUPS],
            'down': sorted([r for r in rows if r['d1'] < 0], key=lambda r: r['d1'])[:GROUPS]}
    return {'sectors': sectors, 'themes': themes, 'movers': movers, 'flow': flow, 'groups': groups}


def industry_table(rows):
    """업종 줄들을 화면에 맞게 나눈다: 많이 오른 것, 많이 내린 것(각 INDUSTRIES개), 그리고 등락률 순 전체."""
    rows = [{k: v for k, v in r.items() if k != 'codes'} for r in rows]
    ranked = sorted(rows, key=lambda r: (-r['d1'], r['name']))
    return {'up': [r for r in ranked if r['d1'] > 0][:INDUSTRIES],
            'down': sorted([r for r in ranked if r['d1'] < 0], key=lambda r: (r['d1'], r['name']))[:INDUSTRIES],
            'all': ranked}


def scanner_flows(scan, report_day, krx=None):
    """스캐너 수급 자료(장 마감 뒤 16시 수집분)에서 종목별 외국인·기관 순매수 표를 만든다. 오늘 것이 아니면 None.
    순위는 시가총액 대비 순매수 비율(순매수 금액 ÷ 그날 시가총액) 순이다. 금액이 1억 원 미만인 것은 뺀다.
    동반은 외국인과 기관이 같은 방향으로 각각 1억 원 이상 거래한 종목을 두 비율의 합 순으로 놓는다.
    by_amount 는 글을 쓸 때 참고할 금액 순위(대형주의 큰 매매는 비율 순위에 잘 안 나온다)."""
    if not scan or scan.get('asof') != report_day.replace('-', ''):
        return None
    items = []
    quotes = (krx or {}).get('stocks') or {}
    for row in scan['rows']:
        detail = scan['rank_details'].get(row[23]) or {}
        net, cap = detail.get('net_won'), detail.get('cap_won')
        if net:
            quote = quotes.get(row[23]) or {}
            item = {'code': row[23], 'name': row[0], 'sector': row[1] or '', 'pct': quote.get('pct', row[20]), 'frgn': net.get('frgn') or 0, 'inst': net.get('inst') or 0,
                    'frgn_days': quote.get('frgn_days', 0), 'inst_days': quote.get('inst_days', 0)}
            if cap and cap > 0:
                item.update(cap=cap, frgn_ratio=round(item['frgn'] / cap * 100, 2) + 0.0, inst_ratio=round(item['inst'] / cap * 100, 2) + 0.0)   # + 0.0: -0.0 을 0.0 으로
            items.append(item)
    ranked = [i for i in items if i.get('cap')]
    enough = lambda i, key, sign: i[key] * sign >= FLOW_MIN_WON
    def top(key, sign, limit):
        return sorted([i for i in ranked if enough(i, key, sign)], key=lambda i: (-i[key] / i['cap'] * sign, i['code']))[:limit]
    both = lambda sign: [i for i in ranked if enough(i, 'frgn', sign) and enough(i, 'inst', sign)]
    total = lambda i: (i['frgn'] + i['inst']) / i['cap']
    amount = lambda key, sign, limit: sorted([i for i in items if i[key] * sign > 0], key=lambda i: (-i[key] * sign, i['code']))[:limit]
    return {'by_code': {i['code']: i for i in items},
            'frgn': {'buy': top('frgn', 1, FLOW_BUY), 'sell': top('frgn', -1, FLOW_SELL)},
            'inst': {'buy': top('inst', 1, FLOW_BUY), 'sell': top('inst', -1, FLOW_SELL)},
            'both': {'buy': sorted(both(1), key=lambda i: (-total(i), i['code']))[:FLOW_BUY],
                     'sell': sorted(both(-1), key=lambda i: (total(i), i['code']))[:FLOW_SELL]},
            'by_amount': {key: {'buy': amount(key, 1, FLOW_BUY), 'sell': amount(key, -1, FLOW_SELL)} for key in ('frgn', 'inst')}}


def flow_hints(flows, themes):
    """글을 쓸 때 참고할 수급 금액(억 원): 금액이 큰 종목과 관심 테마 종목. 화면의 순위는 시가총액 대비 비율이라 여기에만 나오는 종목이 있다."""
    eok = lambda won: f'{won / 1e8:+,.0f}억' if abs(won) >= 5e7 else '0억'
    run = lambda days: f'({abs(days)}일째)' if abs(days or 0) >= 2 else ''
    one = lambda i, key: f'{i["name"]} {eok(i[key])}{run(i[key + "_days"])}'
    label = {'frgn': '외국인', 'inst': '기관'}
    out = {f'{label[key]} 순{"매수" if side == "buy" else "매도"} 금액 상위': ', '.join(one(i, key) for i in flows['by_amount'][key][side])
           for key in ('frgn', 'inst') for side in ('buy', 'sell')}
    for theme in themes:
        picks = [flows['by_code'][s['code']] for s in theme.get('stocks') or [] if s['code'] in flows['by_code']]
        if picks:
            out[f'테마 {theme["name"]}'] = ', '.join(f'{i["name"]} 외국인 {eok(i["frgn"])}{run(i["frgn_days"])}·기관 {eok(i["inst"])}{run(i["inst_days"])}' for i in picks)
    return out


def versus_noon(noon, snap, market, themes):
    """같은 날 오전장 브리핑의 값과 마감 값을 나란히 둔다."""
    noon_market = {r['id']: r for r in (noon.get('market') or {}).get('rows', [])}
    index = [{'name': m['name'], 'noon': noon_market[m['id']]['value'], 'noon_pct': noon_market[m['id']]['pct'], 'close': m['value'], 'close_pct': m['pct']}
             for m in market if m['id'] in noon_market]
    investors = []
    for m in market:
        n = noon_market.get(m['id']) or {}
        for key, label in (('frgn', '외국인'), ('inst', '기관'), ('indiv', '개인')):
            if n.get(key) is not None and m.get(key) is not None:
                investors.append({'name': f'{m["name"]} {label}', 'noon': n[key], 'close': m[key]})
    noon_themes = {t['id']: t for t in (noon.get('themes') or {}).get('rows', [])}
    rows = [{'name': t['name'], 'noon_pct': noon_themes[t['id']]['d1'], 'close_pct': t['d1']} for t in themes if t['id'] in noon_themes]
    rows.sort(key=lambda r: -(r['close_pct'] - r['noon_pct']))
    return {'basis': f'오전장 브리핑({noon.get("asof")} 기준)의 값과 마감 값을 나란히 놓았습니다. 투자자별 순매수는 억 원이며 오전 값은 잠정치입니다. 테마는 오전보다 많이 오른 순서입니다.',
            'asof': noon.get('asof'), 'index': index, 'investors': investors, 'themes': rows,
            'points': [{'kind': a.get('kind'), 'text': a.get('text')} for a in noon.get('afternoon') or []]}


def build_draft(report_day, snap, morning=None, edition='noon', scan=None, noon=None, stocks_data=None):
    """수집 파일로 초안을 만든다. 글 칸은 비워 둔다.
    morning: 같은 날 모닝 브리핑(있으면 간밤 미국장·일정·테마별 확인할 점을 가져온다).
    마감(edition='close')일 때 scan: 스캐너 수급 자료, stocks_data: 스캐너의 KRX 일별 시세·수급, noon: 같은 날 오전장 브리핑."""
    snap = load_snapshot(snap, report_day, edition)
    close = edition == 'close'
    asof = snap['asof']
    hist = snap.get('history') if close else None
    today_scan = scan if close and scan and scan.get('asof') == report_day.replace('-', '') else None
    krx = krx_table(stocks_data, today_scan, report_day) if close and today_scan else None
    if krx and hist and hist['days'] != krx['days']:
        hist = None   # 두 자료의 거래일이 어긋나면 지수 쪽 추이를 뺀다
    flows = scanner_flows(scan, report_day, krx) if close else None
    net = (flows or {}).get('by_code', {})
    if krx:
        snap = {**snap, **close_tables(snap, today_scan, krx)}
    else:   # 오전장, 또는 스캐너의 KRX 자료가 없는 날의 마감: 네이버 증권 집계를 그대로 쓴다
        raw = snap['groups']
        snap = {**snap, 'groups': {'industry': industry_table(raw['industry']['up'] + raw['industry']['down'] + raw['industry'].get('flat', [])),
                                   'theme': {side: [{k: v for k, v in g.items() if k != 'codes'} for g in raw['theme'][side][:GROUPS]] for side in ('up', 'down')}}}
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
            if m['code'] in net:
                m.update({'frgn': net[m['code']]['frgn'], 'inst': net[m['code']]['inst']})
    hints = snap.get('hints') or {}
    names = {m['code']: m['name'] for side in snap['movers'].values() for m in side}
    market = market_rows({**snap, 'history': hist})
    flow_chart = intraday_rows(snap)
    basis_price = 'KRX 정규장 종가 기준(스캐너가 16시에 받아 둔 값)' if krx else '수집 시각의 네이버 증권 값'
    min_value, min_cap = int(MOVER_MIN_VALUE[edition] / EOK), int(MOVER_MIN_CAP / EOK)
    draft = {
        'schema_version': 1, 'id': report_day, 'kind': EDITIONS[edition]['kind'], 'report_date': report_day, 'asof': asof, 'title': '',
        'summary': [{'kind': 'fact', 'text': ''}, {'kind': 'fact', 'text': ''}, {'kind': 'infer', 'text': ''}],
        'figures': figures(snap),
        'market': {'basis': ('정규장 종가 기준입니다. 투자자별·프로그램 순매수(억 원)는 장 마감 직후 집계이며 최종 확정 전입니다.' if close else
                             f'{asof} 무렵 장중 값입니다. 투자자별·프로그램 순매수는 장중 잠정치(억 원)이며 마감 뒤 값과 다를 수 있습니다.')
                            + ' 상승·하락 종목 수의 괄호는 상한가·하한가입니다.', 'rows': market},
        'intraday': {'basis': f'개장부터 {"정규장 마감" if close else asof}까지 지수의 1분 단위 값입니다(네이버 증권). 점선은 전일 종가이고, 선은 전일 종가보다 위에 있으면 빨강, 아래에 있으면 파랑입니다. 그래프 아래 줄은 시가·고가·저가의 전일 종가 대비 등락률과 그 값이 나온 시각입니다.',
                     'rows': flow_chart},
        'news': {'market': []},
        'sectors': {'basis': '맨 위 줄은 스캐너 업종 대분류(10개)의 시가총액 가중 등락률입니다.', 'rows': snap['sectors']},
        'groups': {'basis': (f'세부 업종은 네이버 증권 업종 분류에서 많이 오른 {INDUSTRIES}개와 많이 내린 {INDUSTRIES}개입니다. 등락률은 업종에 속한 보통주의 KRX 종가로 다시 계산한 시가총액 가중 값입니다.' if krx else
                             f'세부 업종은 네이버 증권 업종 분류에서 많이 오른 {INDUSTRIES}개와 많이 내린 {INDUSTRIES}개입니다(종목 {GROUP_MIN_COUNT}개 미만 제외, 등락률은 네이버 증권 집계).')
                            + f' 오른쪽 숫자는 업종 안에서 오른 종목과 내린 종목 수이고, 종목 이름은 거래대금 {int(LEADER_MIN_VALUE / EOK)}억 원 이상인 보통주 가운데 움직임이 큰 순서입니다. 나머지 업종은 아래 "전체 보기"를 누르면 나옵니다.',
                   'theme_basis': (f'네이버 증권 테마 분류에서 많이 오른 {GROUPS}개와 많이 내린 {GROUPS}개입니다. 등락률은 테마에 속한 보통주의 KRX 종가 등락률을 단순 평균한 값입니다(네이버 등락률 상하위 {GROUP_POOL}개 가운데서 고름).' if krx else
                                   f'네이버 증권 테마 분류에서 많이 오른 {GROUPS}개와 많이 내린 {GROUPS}개입니다(종목 {GROUP_MIN_COUNT}개 미만 제외, 등락률은 네이버 증권 집계).')
                                  + f' 종목 이름은 거래대금 {int(LEADER_MIN_VALUE / EOK)}억 원 이상인 보통주 가운데 움직임이 큰 순서입니다.',
                   'industry': snap['groups']['industry'], 'theme': snap['groups']['theme']},
        'themes': {'basis': '모닝 브리핑 "한국 연결"과 같은 테마·종목 목록입니다. 테마 등락률은 종목 단순 평균이며, 종목은 사업 연관 기준으로 묶은 것입니다.'
                            + (' 작은 칸은 최근 5거래일의 테마 평균 등락률입니다(맨 오른쪽이 오늘, KRX 종가 기준).' if krx else ''), 'rows': themes},
        'movers': {'basis': f'보통주 가운데 {"하루" if close else asof + " 무렵"} 거래대금 {min_value}억 원 이상, 시가총액 {min_cap:,}억 원 이상인 종목을 등락률 순으로 {MOVERS}개씩 골랐습니다. 이유를 확인하지 못한 종목은 "촉매 미확인"으로 적습니다.'
                            + (f' 가격과 등락률은 {basis_price}입니다.' if close else '') + (' 외국인·기관 순매수는 스캐너 수급 자료 기준입니다.' if flows else ''), **movers},
        'flow': {'basis': f'{"하루" if close else asof + " 무렵"} 거래대금이 큰 보통주 {FLOW}개입니다.' + (f' 거래대금은 네이버 증권 값, 가격과 등락률은 {basis_price}입니다.' if close else ''), 'rows': snap['flow']},
        'reports': {'basis': '오늘 날짜로 네이버 증권 리서치에 올라온 증권사 리포트의 제목입니다. 종목 리포트는 시가총액이 큰 종목부터 적었습니다. 제목은 각 증권사의 의견이며 이 브리핑의 의견이 아닙니다.',
                    'company': snap['reports']['company'], 'strategy': snap['reports']['strategy']},
        ('next' if close else 'afternoon'): [{'kind': 'fact', 'text': ''}, {'kind': 'infer', 'text': ''}, {'kind': 'infer', 'text': ''}],
        'calendar': list((morning or {}).get('calendar') or []),
        'unverified': [],
        'sources': [
            {'name': '네이버 증권 국내 시세', 'what': f'지수·종목 {"종가" if close else "장중 시세"}' + (', 지수 1분 단위 값(장중 흐름 그래프)' if flow_chart else '') + ', 등락 종목 수, 투자자별·프로그램 순매수, 업종·테마 분류' + (', 공시 제목' if close else ''), 'url': 'https://m.stock.naver.com/domestic/index/KOSPI'},
            {'name': '하나은행 고시 환율(네이버 증권)', 'what': '원/달러', 'url': 'https://m.stock.naver.com/marketindex/exchange/FX_USDKRW'},
            {'name': '국고채 금리(네이버 증권, 레피니티브 기준)', 'what': '국고채 3년·10년', 'url': 'https://m.stock.naver.com/marketindex/bond/KR3YT=RR'},
            {'name': '네이버 증권 리서치', 'what': '오늘 나온 증권사 리포트 제목', 'url': 'https://m.stock.naver.com/research'},
            {'name': 'YM리서치 스캐너', 'what': '업종 분류(10개), 관심 테마 종목 목록' + (', 종목별 종가·등락률' if krx else '') + (', 종목별 외국인·기관 순매수(KRX, 16시 수집)' if flows else ''), 'url': ''},
        ],
        '_hints': {
            '특징주 오늘 기사 제목(제목만 본 것이면 제목에 있는 내용까지만 쓴다)': {names.get(code, code): rows for code, rows in (hints.get('stock_news') or {}).items()},
            '네이버 증권 주요 뉴스': hints.get('main_news') or [],
            '수집 중 실패한 자료': snap.get('errors') or [],
        },
    }
    if flow_chart:
        draft['_hints']['지수 장중 흐름(30분 간격, 괄호는 전일 종가 대비)'] = {row['name']: flow_hint(row) for row in flow_chart}
    else:
        del draft['intraday']
    if len(flow_chart) < 2:
        draft['unverified'].append('지수 장중 흐름 그래프: ' + ('코스피·코스닥 모두' if not flow_chart else '코스닥은' if flow_chart[0]['id'] == 'kospi' else '코스피는')
                                   + ' 1분 단위 값을 얻지 못해 넣지 않았습니다.')
    if morning and morning.get('title'):
        draft['overnight'] = {'text': morning['title'], 'link': {'tab': 'brief', 'label': '모닝 브리핑 열기'}}
        draft['_hints']['모닝 브리핑 30초 요약'] = [s.get('text') for s in morning.get('summary') or []]
    if not (snap.get('fx') and snap['fx'].get('value') is not None):
        draft['unverified'].append('원/달러 환율: 수집 시각에 값을 얻지 못했습니다.')
    if not snap.get('bonds'):
        draft['unverified'].append('국고채 금리: 수집 시각에 오늘 값을 얻지 못했습니다.')
    if any('up' not in row for row in draft['market']['rows']):
        draft['unverified'].append('등락 종목 수와 투자자별 순매수: 수집 시각에 오늘 값을 얻지 못했습니다.')
    if not close:
        return draft

    # ---- 마감에만 있는 것 ----
    if krx or hist:
        draft['days'] = (krx or hist)['days']
    if not hist:
        draft['unverified'].append('지수의 최근 5거래일 등락: 일별 시세를 얻지 못해 넣지 않았습니다.')
    if not krx:
        draft['unverified'].append('종목의 가격과 등락률은 수집 시각의 네이버 증권 값입니다. 스캐너의 KRX 종가 자료가 아직 오늘 것이 아니어서 정규장 종가와 다를 수 있습니다.')
    if flows:
        pick = lambda i: {k: i[k] for k in ('code', 'name', 'sector', 'pct', 'cap', 'frgn', 'inst', 'frgn_ratio', 'inst_ratio', 'frgn_days', 'inst_days')}
        floor = ((scan.get('metadata') or {}).get('universe') or {}).get('minimum_cap_won')
        universe = (f'시가총액 {floor / 1e8:,.0f}억 원 이상 종목 가운데 ' if floor else '') + '순매수(순매도)가 1억 원 이상인 종목'
        draft['flows'] = {'basis': f'스캐너 수급 자료(KRX, 16시 수집) 기준입니다. 순위는 시가총액 대비 순매수 비율(순매수 금액 ÷ 시가총액)이 큰 순서이고, 대상은 {universe}입니다. 동반은 외국인과 기관이 같은 방향으로 각각 1억 원 이상 거래한 종목을 두 비율의 합으로 줄 세웠습니다. 장 마감 뒤 집계이며 최종 확정 전이고, 시간외·대체거래소 거래의 반영 범위는 확인되지 않았습니다. 외국인은 기타외국인을 뺀 값, 기관은 기관 합계입니다. 등락률은 KRX 종가 기준이고, "n일째"는 같은 방향이 이어진 거래일 수입니다.',
                          **{key: {side: [pick(i) for i in flows[key][side]] for side in ('buy', 'sell')} for key in ('frgn', 'inst', 'both')}}
        draft['_hints']['수급 금액(억 원, 글 참고용 — 화면의 순위는 시가총액 대비 비율)'] = flow_hints(flows, draft['themes']['rows'])
    else:
        draft['unverified'].append('종목별 외국인·기관 순매수: 스캐너 수급 자료가 아직 오늘 것이 아니어서 넣지 않았습니다.')
    draft['disclosures'] = {'basis': '특징주, 거래대금 상위, 관심 테마, 업종·테마 대표 종목이 오늘 낸 공시의 제목입니다(거래소의 기계적 안내는 제외). 시가총액이 큰 종목부터 적었습니다. 내용은 제목까지만 확인한 것입니다.',
                            'rows': snap.get('disclosures') or []}
    if noon and not noon.get('sample') and noon.get('report_date') == report_day:
        draft['versus'] = versus_noon(noon, snap, market, themes)
        draft['_hints']['오전장 브리핑 요약'] = [s.get('text') for s in noon.get('summary') or []]
    return draft


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    edition = lambda p: p.add_argument('--edition', choices=sorted(EDITIONS), default='noon')
    c = sub.add_parser('collect'); c.add_argument('--out'); c.add_argument('--date'); edition(c)
    p = sub.add_parser('plan'); p.add_argument('--date'); edition(p)
    d = sub.add_parser('draft'); d.add_argument('--date', required=True); d.add_argument('--out', required=True); d.add_argument('--quotes'); edition(d)
    args = parser.parse_args(argv)
    now = datetime.now(B.KST)
    report = args.date or now.date().isoformat()
    spec = EDITIONS[args.edition]
    quotes_path = ROOT / spec['file']
    try:
        if args.command == 'collect':
            snapshot = build(report, C.get, B.load(ROOT / 'scanner_data.json'), B.load(ROOT / 'brief_themes.json'), now, edition=args.edition)
            B.dump(args.out or quotes_path, snapshot)
            print(f'{spec["label"]} · {report} · 상태 {snapshot["status"]} · 기준 {snapshot.get("asof", "-")} · 종목 {(snapshot.get("counts") or {}).get("common", 0)}개')
            for error in snapshot.get('errors') or []:
                print('못 얻은 자료:', error)
        elif args.command == 'plan':
            print(f'{spec["label"]} 브리핑 · 보고서 날짜(한국): {report}')
            if quotes_path.exists():
                q = B.load(quotes_path)
                fresh = q.get('report_day') == report
                state = ('오늘 쓸 수 있음' if fresh and q.get('status') == 'ok' else '오늘 장이 열리지 않음' if fresh and q.get('status') == 'no_session'
                         else '아직 장이 끝나지 않음' if fresh else '아직 오늘 것이 아님')
                print(f'서버 수집 자료: {q.get("report_day")} · 상태 {q.get("status")} · 기준 {q.get("asof", "-")} → {state}')
            else:
                print('서버 수집 자료: 파일 없음')
            if args.edition == 'close':
                scan = B.load(ROOT / 'scanner_data.json')
                ready = scan.get('asof') == report.replace('-', '')
                print(f'스캐너 수급 자료: {scan.get("asof")} · {scan.get("updated", "")[11:16]} 수집 → {"오늘 쓸 수 있음" if ready else "아직 오늘 것이 아님(종목별 순매수 없이 초안이 만들어짐)"}')
                prices = B.load(ROOT / 'stocks_data.json')
                ready = (prices.get('dates') or [''])[-1] == report.replace('-', '')
                print(f'스캐너 KRX 종가 자료: {(prices.get("dates") or ["-"])[-1]} · {str(prices.get("updated", ""))[11:16]} 수집 → {"오늘 쓸 수 있음" if ready else "아직 오늘 것이 아님(종목 등락률이 네이버 값으로 들어감 — 기다렸다가 다시 확인)"}')
                noon_path = ROOT / 'briefs' / 'noon' / f'{report}.json'
                print('오전장 브리핑: ' + ('있음(오전장 대비 변화가 들어감)' if noon_path.exists() and not B.load(noon_path).get('sample') else '없음'))
            print('이미 게시됨' if (ROOT / 'briefs' / spec['folder'] / f'{report}.json').exists() else '아직 게시 전')
        else:
            load_if = lambda path: B.load(path) if path.exists() else None
            draft = build_draft(args.date, B.load(args.quotes or quotes_path), load_if(ROOT / 'briefs' / f'{args.date}.json'), args.edition,
                                scan=B.load(ROOT / 'scanner_data.json') if args.edition == 'close' else None,
                                stocks_data=B.load(ROOT / 'stocks_data.json') if args.edition == 'close' else None,
                                noon=load_if(ROOT / 'briefs' / 'noon' / f'{args.date}.json') if args.edition == 'close' else None)
            B.dump(args.out, draft)
            print(f'초안: {args.out} ({spec["label"]} · {args.date} · {draft["asof"]} 기준)')
            if draft['unverified']:
                print('얻지 못한 값:', draft['unverified'])
    except (ValueError, ConnectionError) as error:
        print('중단:', error, file=sys.stderr)
        return 1
    return 0


if __name__ == '__main__':
    sys.exit(main())
