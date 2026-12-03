"""모닝 브리핑 미국 시세 수집(서버용).

GitHub Actions에서 실행한다. Yahoo Finance 일별 종가를 종목마다 읽어 brief_quotes.json 한 파일로 만든다.
사람 컴퓨터나 브라우저가 필요 없다. 계산식은 brief_tools/fetch_quotes.js(브라우저용)와 같다.

  python3 brief_tools/collect_quotes.py --out brief_quotes.json [--us-day YYYY-MM-DD]
"""
import argparse
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date, datetime, timezone
from pathlib import Path
from zoneinfo import ZoneInfo

try:
    from brief_tools import build_brief as B
except ImportError:  # python3 brief_tools/collect_quotes.py 로 직접 실행할 때
    import build_brief as B

HOSTS = ('query1.finance.yahoo.com', 'query2.finance.yahoo.com')
AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'


class NoSession(ValueError):
    """그 날짜의 일봉이 없다(휴장이거나 아직 장이 끝나지 않음)."""


def summarize(chart, day):
    """Yahoo 차트 응답 → {c, pc, pd, d5, d20, volx}. day(거래소 현지 날짜)의 일봉이 없으면 NoSession."""
    result = chart['chart']['result'][0]
    zone = ZoneInfo(result['meta']['exchangeTimezoneName'])
    quote = result['indicators']['quote'][0]
    rows = []
    for ts, close, volume in zip(result.get('timestamp') or [], quote.get('close') or [], quote.get('volume') or []):
        if close is not None:
            rows.append((datetime.fromtimestamp(ts, zone).date().isoformat(), float(close), volume))
    index = next((i for i, row in enumerate(rows) if row[0] == day), -1)
    if index < 1:
        raise NoSession(rows[-1][0] if rows else 'empty')
    close = rows[index][1]
    back = lambda n: round((close / rows[index - n][1] - 1) * 100, 2) if index - n >= 0 else None
    ratio = None
    if index >= 20 and rows[index][2]:
        mean = sum((row[2] or 0) for row in rows[index - 20:index]) / 20
        if mean > 0:
            ratio = round(rows[index][2] / mean, 2)
    previous = rows[index - 1]
    return {'c': round(close, 4), 'pc': round(previous[1], 4), 'pd': previous[0][5:].replace('-', ''),
            'd5': back(5), 'd20': back(20), 'volx': ratio}


def fetch(symbol, opener=urllib.request.urlopen, pause=time.sleep):
    path = '/v8/finance/chart/' + urllib.parse.quote(symbol, safe='') + '?range=6mo&interval=1d&includePrePost=false'
    last = None
    for attempt in range(4):
        url = 'https://' + HOSTS[attempt % len(HOSTS)] + path
        try:
            request = urllib.request.Request(url, headers={'User-Agent': AGENT, 'Accept': 'application/json'})
            with opener(request, timeout=20) as response:
                return json.loads(response.read().decode('utf-8'))
        except urllib.error.HTTPError as error:
            last = f'http{error.code}'
            if error.code not in (429, 500, 502, 503, 504):
                break
        except (urllib.error.URLError, TimeoutError, ValueError) as error:
            last = type(error).__name__
        pause(1.5 * (attempt + 1))
    raise ConnectionError(last or 'failed')


def collect(symbols, day, fetcher=fetch, pause=time.sleep):
    quotes, errors, missing_session = {}, {}, {}
    for symbol in symbols:
        try:
            quotes[symbol] = summarize(fetcher(symbol), day)
        except NoSession as gap:
            missing_session[symbol] = str(gap)
        except (ConnectionError, KeyError, IndexError, TypeError, ValueError) as error:
            errors[symbol] = f'{type(error).__name__} {error}'[:60]
        pause(0.15)
    return quotes, errors, missing_session


def build(report_day, us_day, universe, fetcher=fetch, pause=time.sleep, now=None):
    symbols = B.all_symbols(universe)
    quotes, errors, missing_session = collect(symbols, us_day, fetcher, pause)
    anchor = universe['indices'][0]['sym']
    # 대표 지수에 그날 일봉이 없으면 미국 장이 열리지 않은 것으로 본다.
    status = 'no_session' if anchor in missing_session else 'ok'
    errors.update({s: 'nodate ' + last for s, last in missing_session.items()})
    return {'schema_version': 1, 'status': status, 'report_day': report_day, 'us_day': us_day,
            'last_session': missing_session.get(anchor), 'source': 'Yahoo Finance 일별 종가(서버 수집)',
            'generated_at': (now or datetime.now(timezone.utc)).strftime('%Y-%m-%dT%H:%M:%SZ'),
            'count': len(quotes), 'quotes': quotes, 'errors': errors}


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
    data = build(report_day, us_day, universe)
    essential = [i['sym'] for i in universe['indices'] if i['kind'] == 'index'] + [universe['market']['sym']] + [s for _, s in universe['sectors']]
    lost = [s for s in essential if s not in data['quotes']]
    print(f'미국 거래일 {us_day} · 상태 {data["status"]} · 시세 {data["count"]}개 · 실패 {len(data["errors"])}개')
    if data['errors']:
        print('실패:', dict(list(data['errors'].items())[:15]))
    if data['status'] == 'ok' and lost:
        print('지수·업종 시세가 빠져 파일을 쓰지 않습니다:', lost, file=sys.stderr)
        return 1
    B.dump(args.out, data)
    return 0


if __name__ == '__main__':
    sys.exit(main())
