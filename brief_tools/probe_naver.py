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
keys = lambda d: {k: (v if not isinstance(v, (dict, list)) else '..') for k, v in first(d).items() if k != 'stockExchangeType'}
show('stock keys', f'{BASE}/stock/NVDA.O/price?page=1&pageSize=2', keys)
show('index keys', f'{BASE}/index/.INX/price?page=1&pageSize=2', keys)
show('rows per page', f'{BASE}/stock/NVDA.O/price?page=1&pageSize=60', lambda d: (len(d), d[-1]['localTradedAt'][:10]))
show('index rows', f'{BASE}/index/.SOX/price?page=1&pageSize=60', lambda d: (len(d), d[-1]['localTradedAt'][:10]))
show('wti rows', f'{BASE}/marketindex/energy/CLcv1/prices?page=1&pageSize=60', lambda d: (len(d), d[-1]['localTradedAt'][:10]))


def resolve(symbol, query=None):
    status, body = get('https://ac.stock.naver.com/ac?q=' + urllib.parse.quote(query or symbol) + '&target=stock%2Cindex%2Cmarketindicator')
    items = json.loads(body).get('items') or []
    exact = [i for i in items if i.get('code') == symbol and i.get('nationCode') == 'USA']
    return [(i.get('code'), i.get('reutersCode'), i.get('typeCode'), i.get('category')) for i in (exact or items)[:3]]


for symbol in ['V', 'T', 'C', 'MA', 'GE', 'XLRE', 'SOXX', 'ASML', 'ARM', 'ELF', 'EL', 'BE', 'ICLN', 'TAN', 'LLY', 'PLTR']:
    try:
        print('ac', symbol, '|', resolve(symbol))
    except Exception as error:  # noqa: BLE001
        print('ac', symbol, '| ERR', error)
for query in ['BRK', 'RUT', '러셀 2000', 'Russell 2000', '달러인덱스', '필라델피아 반도체']:
    try:
        print('acq', query, '|', resolve('~', query))
    except Exception as error:  # noqa: BLE001
        print('acq', query, '| ERR', error)
for code in ['.RUT', 'RUT', '.RUA', '.TNX', '.DXY']:
    show('index ' + code, f'{BASE}/index/{urllib.parse.quote(code, safe="")}/price?page=1&pageSize=1', lambda d: first(d).get('closePrice'))
