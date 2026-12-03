"""임시 점검: 일별 시세·공시 응답 모양. 병합 전에 지운다."""
import json, sys, urllib.request
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Referer': 'https://m.stock.naver.com/'}
URLS = [
 'https://m.stock.naver.com/api/stock/267260/price?pageSize=6&page=1',
 'https://api.stock.naver.com/stock/267260/price?pageSize=6&page=1',
 'https://m.stock.naver.com/api/stock/267260/disclosure?pageSize=5&page=1',
 'https://m.stock.naver.com/api/stock/336260/disclosure?pageSize=5&page=1',
 'https://m.stock.naver.com/api/disclosure/list?pageSize=5&page=1',
 'https://m.stock.naver.com/api/news/disclosure?pageSize=5&page=1',
 'https://m.stock.naver.com/api/stock/267260/trend?pageSize=3',
 'https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI,FUT',
 'https://m.stock.naver.com/api/index/KOSPI/integration',
 'https://api.stock.naver.com/marketindex/exchange/FX_USDKRW',
 'https://m.stock.naver.com/api/index/KOSPI/price?pageSize=6&page=1',
]
for url in URLS:
    print('##', url)
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=15) as res:
            d = json.loads(res.read().decode('utf-8'))
        if 'integration' in url:
            d = {k: d.get(k) for k in ('dealTrendInfo', 'programTrendInfo', 'upDownStockInfo')}
        if 'FX_USDKRW' in url:
            d = {k: d['exchangeInfo'].get(k) for k in ('localTradedAt', 'closePrice', 'fluctuations', 'fluctuationsRatio', 'degreeCount', 'marketStatus')}
        if 'realtime' in url:
            d = [{k: x.get(k) for k in ('itemCode', 'closePriceRaw', 'fluctuationsRatioRaw', 'marketStatus', 'localTradedAt', 'openPriceRaw', 'highPriceRaw', 'lowPriceRaw')} for x in d['datas']]
        print(json.dumps(d, ensure_ascii=False)[:1500])
    except Exception as e:
        print('ERR', type(e).__name__, str(e)[:120])
    sys.stdout.flush()
