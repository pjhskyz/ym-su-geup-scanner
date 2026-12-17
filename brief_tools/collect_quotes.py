"""모닝 브리핑 미국 시세 수집(서버용).

GitHub Actions에서 실행한다. 네이버 증권 해외 시세(기존 ETF 수집과 같은 곳)에서 일별 종가를 읽어
brief_quotes.json 한 파일로 만든다. 사람 컴퓨터나 브라우저가 필요 없다.
(Yahoo Finance는 GitHub 서버에서 막혀 있어 쓰지 않는다.)

  python3 brief_tools/collect_quotes.py --out brief_quotes.json [--us-day YYYY-MM-DD]
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

try:
    from brief_tools import build_brief as B
except ImportError:  # python3 brief_tools/collect_quotes.py 로 직접 실행할 때
    import build_brief as B

API = 'https://api.stock.naver.com/'
SEARCH = 'https://ac.stock.naver.com/ac?target=stock%2Cindex%2Cmarketindicator&q='
AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
SOURCE = '네이버 증권 해외 시세(서버 수집)'


class NoSession(ValueError):
    """그 날짜의 일봉이 없다(휴장이거나 아직 장이 끝나지 않음)."""


def number(text):
    return float(str(text).replace(',', ''))


def get(url, opener=urllib.request.urlopen, pause=time.sleep):
    last = None
    for attempt in range(3):
        try:
            request = urllib.request.Request(url, headers={'User-Agent': AGENT, 'Accept': 'application/json', 'Referer': 'https://m.stock.naver.com/'})
            with opener(request, timeout=20) as response:
                return json.loads(response.read().decode('utf-8'))
        except urllib.error.HTTPError as error:
            last = f'http{error.code}'
            if error.code not in (429, 500, 502, 503, 504):
                break
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            last = type(error).__name__
        pause(1.2 * (attempt + 1))
    raise ConnectionError(last or 'failed')


def closes(items):
    """네이버 일별 시세 목록(최신순) → [(날짜, 종가)] 오래된 순."""
    rows = {}
    for item in items if isinstance(items, list) else []:
        day, close = str(item.get('localTradedAt', ''))[:10], item.get('closePrice')
        if len(day) == 10 and close not in (None, ''):
            rows[day] = number(close)
    return sorted(rows.items())


def summarize(rows, day, volumes=None):
    """[(날짜, 종가)] → {c, pc, pd, d5, d20, volx}. day의 일봉이 없으면 NoSession."""
    index = next((i for i, row in enumerate(rows) if row[0] == day), -1)
    if index < 1:
        raise NoSession(rows[-1][0] if rows else 'empty')
    close = rows[index][1]
    back = lambda n: round((close / rows[index - n][1] - 1) * 100, 2) if index - n >= 0 and rows[index - n][1] else None
    ratio = None
    if volumes:
        ordered = sorted(volumes.items())
        at = next((i for i, row in enumerate(ordered) if row[0] == day), -1)
        if at >= 20 and ordered[at][1]:
            mean = sum(v for _, v in ordered[at - 20:at]) / 20
            if mean > 0:
                ratio = round(ordered[at][1] / mean, 2)
    return {'c': round(close, 4), 'pc': round(rows[index - 1][1], 4), 'pd': rows[index - 1][0][5:].replace('-', ''),
            'd5': back(5), 'd20': back(20), 'volx': ratio}


def current(data, us_day, rows=()):
    """네이버 현재가 응답 → 일봉 대신 쓸 시세({..., 'now': True}).

    VIX·미 10년물·달러인덱스는 일봉이 지수보다 늦게 올라오고(07:20~08:15 KST), WTI 일별 시세는 로그인을 요구한다.
    그래서 일봉을 못 얻으면 현재가를 대신 쓴다. 정산가·일별 종가가 아니므로 'now' 표시를 남겨 브리핑이 그렇게 적게 한다.
    현재가가 그 거래일 것이 아니거나 전일 값을 믿을 수 없으면 NoSession(쓰지 않는다)."""
    if not isinstance(data, dict):
        raise NoSession('empty')
    day = str(data.get('localTradedAt') or '')[:10]
    if day != us_day:
        raise NoSession(day or 'empty')
    close = number(data['closePrice'])
    change = data.get('compareToPreviousClosePrice', data.get('fluctuations'))
    try:
        change = number(change)
    except (TypeError, ValueError):
        change = None
    earlier = [row for row in rows if row[0] < us_day]
    if earlier:
        prev_day, prev = earlier[-1]
    else:
        info = next((i for i in data.get('marketIndexTotalInfos') or [] if i.get('code') == 'lastClosePrice'), None) or {}
        prev_day = str(info.get('keyDesc') or '').strip().strip('.').replace('.', '-')
        try:
            prev = number(info.get('value'))
            date.fromisoformat(prev_day)
        except (TypeError, ValueError):
            raise NoSession('no_previous_close')
    gap = (date.fromisoformat(us_day) - date.fromisoformat(prev_day)).days
    if prev <= 0 or close <= 0 or not 1 <= gap <= 5:
        raise NoSession('previous_close ' + prev_day)
    # 현재가가 알려 주는 전일 대비와 목록의 전일 종가가 어긋나면(목록에 하루가 비었을 때) 쓰지 않는다.
    if change is not None and abs((close - change) - prev) > max(abs(prev) * 0.002, 0.02):
        raise NoSession('previous_close_mismatch ' + prev_day)
    if earlier:
        quote = summarize(earlier + [(us_day, close)], us_day)
    else:
        quote = {'c': round(close, 4), 'pc': round(prev, 4), 'pd': prev_day[5:].replace('-', ''), 'd5': None, 'd20': None, 'volx': None}
    quote['now'] = True
    return quote


def resolve(symbol, getter=get):
    """미국 티커 → 네이버 종목코드(예: NVDA → NVDA.O, XLRE → XLRE.K)."""
    items = (getter(SEARCH + urllib.parse.quote(symbol)) or {}).get('items') or []
    for item in items:
        if item.get('code') == symbol and item.get('nationCode') == 'USA' and item.get('reutersCode'):
            return item['reutersCode']
    raise LookupError('code_not_found')


def volumes_of(code, day, getter=get):
    """일별 거래량 {날짜: 거래량}. 얻지 못하면 빈 값(거래량 배율만 비게 된다)."""
    end = date.fromisoformat(day)
    url = (API + 'chart/foreign/item/' + urllib.parse.quote(code, safe='') + '/day?startDateTime='
           + (end - timedelta(days=60)).strftime('%Y%m%d') + '0000&endDateTime=' + end.strftime('%Y%m%d') + '2359')
    try:
        data = getter(url)
    except (ConnectionError, ValueError):
        return {}
    out = {}
    for item in data if isinstance(data, list) else []:
        raw, volume = str(item.get('localDate') or item.get('localTradedAt') or ''), item.get('accumulatedTradingVolume')
        day_text = f'{raw[:4]}-{raw[4:6]}-{raw[6:8]}' if len(raw) >= 8 and raw[:8].isdigit() else raw[:10]
        if len(day_text) == 10 and volume not in (None, ''):
            out[day_text] = number(volume)
    return out


def build(report_day, us_day, universe, known_codes=None, getter=get, pause=time.sleep, now=None):
    codes = dict(universe.get('naver_codes') or {})
    codes.update({k: v for k, v in (known_codes or {}).items() if k not in codes})
    fixed = {i['sym']: i['naver'] for i in universe['indices'] if i.get('naver')}
    # 꼭 필요한 지수(kind index)에는 쓰지 않는다. 지수는 정규장 종가 일봉이 올라올 때까지 기다린다.
    live = {i['sym']: i['naver_now'] for i in universe['indices'] if i.get('naver_now') and i.get('kind') != 'index'}
    stocks = set(universe['stocks'])
    quotes, errors, missing = {}, {}, {}
    for symbol in B.all_symbols(universe):
        try:
            if symbol in fixed:
                rows = []
                try:
                    rows = closes(getter(API + fixed[symbol] + '?page=1&pageSize=60'))
                    quote = summarize(rows, us_day)
                except (NoSession, ConnectionError) as gap:
                    if symbol not in live:
                        raise
                    try:
                        quote = current(getter(API + live[symbol]), us_day, rows)
                    except (NoSession, ConnectionError, KeyError, TypeError, ValueError):
                        raise gap from None      # 현재가도 못 쓰면 처음 실패를 그대로 남긴다
            else:
                if symbol not in codes:
                    codes[symbol] = resolve(symbol, getter)
                    pause(0.1)
                rows = closes(getter(API + 'stock/' + urllib.parse.quote(codes[symbol], safe='') + '/price?page=1&pageSize=60'))
                volumes = volumes_of(codes[symbol], us_day, getter) if symbol in stocks else None
                quote = summarize(rows, us_day, volumes)
            quotes[symbol] = quote
        except NoSession as gap:
            missing[symbol] = str(gap)
        except (ConnectionError, LookupError, KeyError, IndexError, TypeError, ValueError) as error:
            errors[symbol] = f'{type(error).__name__} {error}'[:60]
            codes.pop(symbol, None) if symbol not in (universe.get('naver_codes') or {}) else None
        pause(0.1)
    anchor = universe['indices'][0]['sym']
    # 대표 지수에 그날 일봉이 없으면 미국 장이 열리지 않은 것으로 본다.
    status = 'no_session' if anchor in missing else 'ok'
    errors.update({s: 'nodate ' + last for s, last in missing.items()})
    fx = []
    try:
        fx = [[d, c] for d, c in closes(getter(API + universe['fx']['naver'] + '?page=1&pageSize=20'))][-12:] if universe.get('fx') else []
    except (ConnectionError, ValueError, TypeError) as error:
        errors['원/달러'] = type(error).__name__
    return {'schema_version': 1, 'status': status, 'report_day': report_day, 'us_day': us_day, 'last_session': missing.get(anchor),
            'source': SOURCE, 'generated_at': (now or datetime.now(timezone.utc)).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'count': len(quotes), 'volume_count': sum(1 for q in quotes.values() if q['volx'] is not None),
            'now': sorted(s for s, q in quotes.items() if q.get('now')),
            'quotes': quotes, 'fx': fx, 'errors': errors, 'codes': codes}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('--out', required=True)
    parser.add_argument('--us-day', default='')
    parser.add_argument('--date', default='')
    args = parser.parse_args(argv)
    report_day = args.date or datetime.now(B.KST).date().isoformat()
    us_day = args.us_day.strip() or B.expected_us_day(report_day)
    date.fromisoformat(us_day)
    universe = B.load(B.ROOT / 'brief_universe.json')
    known = {}
    if Path(args.out).exists():
        try:
            known = B.load(args.out).get('codes') or {}
        except ValueError:
            known = {}
    data = build(report_day, us_day, universe, known)
    lost = [s for s in B.essential_symbols(universe) if s not in data['quotes']]
    print(f'미국 거래일 {us_day} · 상태 {data["status"]} · 시세 {data["count"]}개 · 거래량 {data["volume_count"]}개 · 실패 {len(data["errors"])}개')
    if data['now']:
        print('일봉 대신 현재가를 쓴 시세:', data['now'])
    if data['errors']:
        print('실패:', dict(list(data['errors'].items())[:15]))
    if data['status'] == 'ok' and not data['volume_count']:
        # 거래량을 하나도 못 얻었을 때 원인을 볼 수 있게 응답 앞부분을 남긴다.
        code = data['codes'].get(next(iter(universe['stocks'])))
        end = date.fromisoformat(us_day)
        url = (API + 'chart/foreign/item/' + urllib.parse.quote(code or '', safe='') + '/day?startDateTime='
               + (end - timedelta(days=60)).strftime('%Y%m%d') + '0000&endDateTime=' + end.strftime('%Y%m%d') + '2359')
        try:
            request = urllib.request.Request(url, headers={'User-Agent': AGENT, 'Accept': 'application/json', 'Referer': 'https://m.stock.naver.com/'})
            with urllib.request.urlopen(request, timeout=20) as response:
                print('거래량 응답 점검:', response.status, response.read().decode('utf-8')[:300])
        except Exception as error:  # noqa: BLE001
            print('거래량 응답 점검 실패:', type(error).__name__, str(error)[:120])
    if data['status'] == 'ok' and lost:
        print('지수·업종 시세가 빠져 파일을 쓰지 않습니다:', lost, file=sys.stderr)
        # 네이버는 나스닥·필라델피아 반도체 같은 지수의 일봉을 미국 마감 뒤 한 시간 넘게 지나서 올린다.
        # 그날 일봉만 아직 없는 경우(nodate)는 3으로 끝내 워크플로가 기다렸다 다시 돌게 한다.
        if all(str(data['errors'].get(s, '')).startswith('nodate') for s in lost):
            return 3
        return 1
    B.dump(args.out, data)
    return 0


if __name__ == '__main__':
    sys.exit(main())
