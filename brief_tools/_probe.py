"""임시 점검: 정규장 종가와 시간외 가격이 어떻게 오는지. 병합 전에 지운다."""
import json, sys, urllib.request
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Referer': 'https://m.stock.naver.com/'}
def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=15) as res:
        return json.loads(res.read().decode('utf-8'))
def show(label, fn):
    print('##', label)
    try: print(json.dumps(fn(), ensure_ascii=False)[:2600])
    except Exception as e: print('ERR', type(e).__name__, str(e)[:150])
    sys.stdout.flush()
def from_list(code):
    for page in (1, 2):
        for s in get(f'https://m.stock.naver.com/api/stocks/marketValue/KOSPI?page={page}&pageSize=100')['stocks']:
            if s['itemCode'] == code: return s
show('list 267260 raw', lambda: from_list('267260'))
show('basic 267260', lambda: get('https://m.stock.naver.com/api/stock/267260/basic'))
show('polling stock 267260,005930', lambda: get('https://polling.finance.naver.com/api/realtime/domestic/stock/267260,005930'))
show('integration totalInfos 267260', lambda: get('https://m.stock.naver.com/api/stock/267260/integration').get('totalInfos'))
for q in ('?exchangeType=KRX', '?tradeType=KRX', '?stockExchangeType=KRX', '?marketType=KRX'):
    show('list with ' + q, lambda q=q: [(s['itemCode'], s['closePrice'], s['fluctuationsRatio']) for s in get('https://m.stock.naver.com/api/stocks/marketValue/KOSPI' + q + '&page=1&pageSize=100')['stocks'] if s['itemCode'] in ('005930', '267260')])
show('polling KRX', lambda: [(d.get('itemCode'), d.get('closePrice'), d.get('fluctuationsRatio')) for d in get('https://polling.finance.naver.com/api/realtime/domestic/stock/267260?exchange=KRX')['datas']])
show('up list', lambda: [(s['itemCode'], s['stockName'], s['closePrice'], s['fluctuationsRatio']) for s in get('https://m.stock.naver.com/api/stocks/up/KOSPI?page=1&pageSize=8')['stocks']])
