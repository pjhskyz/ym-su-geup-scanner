"""임시 점검: GitHub 서버에서 네이버 해외 시세 경로가 무엇을 돌려주는지 본다(병합 전에 지운다)."""
import json
import urllib.parse
import urllib.request

AGENT = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
BASE = 'https://api.stock.naver.com'


def get(url):
    request = urllib.request.Request(url, headers={'User-Agent': AGENT, 'Accept': 'application/json', 'Referer': 'https://m.stock.naver.com/'})
    with urllib.request.urlopen(request, timeout=20) as response:
        return response.status, response.read().decode('utf-8')


def show(label, url, pick=None):
    try:
        status, body = get(url)
        try:
            data = json.loads(body)
            text = pick(data) if pick else body
        except Exception as error:  # noqa: BLE001
            text = f'parse {type(error).__name__}: {body[:160]}'
        print(f'{label} | {status} | {str(text)[:420]}')
    except Exception as error:  # noqa: BLE001
        print(f'{label} | ERR {type(error).__name__} {str(error)[:80]}')


first = lambda d: (d[0] if isinstance(d, list) and d else d)
for code in ['NVDA.O', 'XOM', 'XOM.N', 'BRK.B', 'BRKb', 'TSM', 'TSM.N', 'SPY', 'RSP', 'BOTZ.O', 'XLK']:
    show('stock ' + code, f'{BASE}/stock/{urllib.parse.quote(code, safe="")}/price?page=1&pageSize=2', first)
for market in ['NASDAQ', 'NYSE']:
    show('list ' + market, f'{BASE}/stock/exchange/{market}/marketValue?page=1&pageSize=3',
         lambda d: {'keys': list(d.keys()) if isinstance(d, dict) else type(d).__name__, 'total': d.get('totalCount') if isinstance(d, dict) else None,
                    'item_keys': list((d.get('stocks') or [{}])[0].keys())[:40] if isinstance(d, dict) else None,
                    'sample': [(x.get('symbolCode'), x.get('reutersCode'), x.get('stockName')) for x in (d.get('stocks') or [])][:3] if isinstance(d, dict) else None})
show('ac XOM', 'https://ac.stock.naver.com/ac?q=XOM&target=stock%2Cindex%2Cmarketindicator')
for code in ['.INX', '.IXIC', '.DJI', '.SOX', '.VIX', '.RUT']:
    show('index ' + code, f'{BASE}/index/{code}/price?page=1&pageSize=2', first)
for label, path in [('fx', 'marketindex/exchange/FX_USDKRW/prices'), ('wti', 'marketindex/energy/CLcv1/prices'),
                    ('us10y', 'marketindex/bond/US10YT%3DRR/prices'), ('dxy', 'marketindex/exchange/.DXY/prices'),
                    ('fx2', 'marketindex/exchange/FX_USDKRW'), ('major', 'marketindex/majors/part1')]:
    show(label, f'{BASE}/{path}?page=1&pageSize=2')
