"""임시 점검 2: 실제 값 모양을 본다. 병합 전에 지운다."""
import json, sys, urllib.request
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Referer': 'https://m.stock.naver.com/'}
def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=15) as res:
        return json.loads(res.read().decode('utf-8'))
def show(label, value, limit=1500):
    print('##', label); print(json.dumps(value, ensure_ascii=False)[:limit]); sys.stdout.flush()
KEEP = ['stockEndType', 'itemCode', 'stockName', 'sosok', 'closePrice', 'compareToPreviousClosePrice', 'fluctuationsRatio', 'accumulatedTradingValue', 'accumulatedTradingValueKrwHangeul', 'marketValue', 'marketValueHangeul', 'marketStatus', 'tradeStopType', 'tradableStatus', 'tradableStatusCode', 'compareToPreviousClosePriceRaw', 'closePriceRaw', 'accumulatedTradingVolumeRaw', 'accumulatedTradingValueRaw', 'marketValueRaw', 'localTradedAt', 'stockType']
def slim(s): return {k: (s[k] if not isinstance(s.get(k), dict) else s[k].get('name') or s[k]) for k in KEEP if k in s}
def safe(label, fn):
    try: fn()
    except Exception as e: print('##', label, 'ERR', type(e).__name__, str(e)[:160]); sys.stdout.flush()

def a():
    d = get('https://m.stock.naver.com/api/stocks/marketValue/KOSPI?page=1&pageSize=100')
    show('kospi p1 first2', [slim(s) for s in d['stocks'][:2]], 2200)
    types = {}
    for page in (1, 9, 10, 12, 20, 25):
        dd = get(f'https://m.stock.naver.com/api/stocks/marketValue/KOSPI?page={page}&pageSize=100')
        for s in dd['stocks']:
            types[s.get('stockEndType')] = types.get(s.get('stockEndType'), 0) + 1
        st = dd['stocks']
        print('page', page, len(st), [(s['itemCode'], s['stockName'], s['stockEndType'], s['fluctuationsRatio'], s.get('tradeStopType', {}).get('name') if isinstance(s.get('tradeStopType'), dict) else s.get('tradeStopType')) for s in st[:2] + st[-1:]])
    print('types', types)
    d = get('https://m.stock.naver.com/api/stocks/marketValue/KOSDAQ?page=1&pageSize=100'); print('kosdaq total', d['totalCount'], slim(d['stocks'][0]))
    d = get('https://m.stock.naver.com/api/stocks/down/KOSPI?page=1&pageSize=5'); show('down sample', [slim(s) for s in d['stocks'][:2]], 1600)
safe('lists', a)
def b():
    d = get('https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI,KOSDAQ,KPI200,FUT')
    for x in d['datas']:
        x = {k: v for k, v in x.items() if k not in ('stockExchangeType',)}
        show('poll ' + x['itemCode'], x, 900)
safe('poll', b)
def c():
    for m in ('KOSPI', 'KOSDAQ'):
        d = get(f'https://m.stock.naver.com/api/index/{m}/integration')
        show(m + ' totalInfos', d['totalInfos'], 900); show(m + ' deal', [d['dealTrendInfo'], d['programTrendInfo'], d['upDownStockInfo']], 700)
safe('integration', c)
def e():
    d = get('https://m.stock.naver.com/api/stocks/industry?page=1&pageSize=100'); g = d['groups']; show('industry first3', g[:3], 600); show('industry last2', g[-2:], 400)
    no = g[0]['no']
    for u in (f'https://m.stock.naver.com/api/stocks/industry/{no}?page=1&pageSize=5', f'https://m.stock.naver.com/api/stocks/industry/{no}/stocks?page=1&pageSize=5'):
        try:
            dd = get(u); print('OK', u, list(dd)[:8] if isinstance(dd, dict) else type(dd)); st = dd.get('stocks') or []; print([(s['itemCode'], s['stockName'], s['fluctuationsRatio']) for s in st[:5]], dd.get('totalCount'))
        except Exception as ex: print('ERR', u, ex)
    d = get('https://m.stock.naver.com/api/stocks/theme?page=1&pageSize=100'); g = d['groups']; print('theme n', len(g), d['totalCount']); show('theme first4', g[:4], 700)
    no = g[0]['no']
    for u in (f'https://m.stock.naver.com/api/stocks/theme/{no}?page=1&pageSize=5', f'https://m.stock.naver.com/api/stocks/theme/{no}/stocks?page=1&pageSize=5'):
        try:
            dd = get(u); print('OK', u, list(dd)[:8] if isinstance(dd, dict) else type(dd)); st = dd.get('stocks') or []; print([(s['itemCode'], s['stockName'], s['fluctuationsRatio']) for s in st[:5]], dd.get('totalCount'))
        except Exception as ex: print('ERR', u, ex)
    d = get('https://m.stock.naver.com/api/stocks/theme?page=3&pageSize=100'); print('theme p3', len(d['groups']), d['groups'][-1])
safe('groups', e)
def f():
    d = get('https://m.stock.naver.com/front-api/marketIndex/bondList?countryCode=KOR'); show('bondList', [{k: v for k, v in r.items() if k in ('name', 'closePrice', 'fluctuations', 'fluctuationsRatio', 'localTradedAt', 'marketStatus', 'reutersCode', 'delayTimeName')} for r in d['result']], 1800)
    d = get('https://api.stock.naver.com/marketindex/exchange/FX_USDKRW'); x = d['exchangeInfo']; show('fx', {k: x[k] for k in ('localTradedAt', 'closePrice', 'fluctuations', 'fluctuationsRatio', 'marketStatus', 'description', 'degreeCount', 'priceDataType')}, 500)
    d = get('https://api.stock.naver.com/marketindex/bond/KR3YT%3DRR'); show('kr3y', {k: d[k] for k in ('localTradedAt', 'closePrice', 'fluctuations', 'fluctuationsRatio', 'marketStatus', 'statementSource', 'delayTimeName')}, 500); show('kr3y totals', d['marketIndexTotalInfos'], 600)
    for u in ('https://m.stock.naver.com/api/stocks/high52week/KOSPI?page=1&pageSize=5', 'https://m.stock.naver.com/api/stocks/newHigh/KOSPI?page=1&pageSize=5', 'https://m.stock.naver.com/api/stocks/foreignBuy/KOSPI?page=1&pageSize=5', 'https://m.stock.naver.com/api/stocks/upperLimit/KOSPI?page=1&pageSize=5', 'https://m.stock.naver.com/api/index/KOSPI/trend', 'https://m.stock.naver.com/api/index/KOSDAQ/trend', 'https://m.stock.naver.com/api/stock/005930/trend?pageSize=2'):
        try:
            dd = get(u); print('OK', u, json.dumps(dd, ensure_ascii=False)[:420])
        except Exception as ex: print('ERR', u, ex)
safe('macro', f)
