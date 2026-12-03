"""임시 점검: 깃허브 서버에서 네이버 국내 장중 자료가 열리는지 본다. 병합 전에 지운다."""
import json, sys, urllib.request

UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
      'Referer': 'https://m.stock.naver.com/'}
URLS = [
    'https://m.stock.naver.com/api/index/KOSPI/basic',
    'https://m.stock.naver.com/api/index/KOSDAQ/basic',
    'https://m.stock.naver.com/api/index/KOSPI/integration',
    'https://m.stock.naver.com/api/index/KOSDAQ/integration',
    'https://m.stock.naver.com/api/index/KPI200/basic',
    'https://m.stock.naver.com/api/index/FUT/basic',
    'https://polling.finance.naver.com/api/realtime/domestic/index/KOSPI,KOSDAQ,KPI200,FUT',
    'https://api.stock.naver.com/index/KOSPI/price?page=1&pageSize=3',
    'https://m.stock.naver.com/api/index/KOSPI/price?page=1&pageSize=3',
    'https://m.stock.naver.com/api/stocks/marketValue/KOSPI?page=1&pageSize=100',
    'https://m.stock.naver.com/api/stocks/marketValue/KOSPI?page=2&pageSize=100',
    'https://m.stock.naver.com/api/stocks/marketValue/KOSDAQ?page=1&pageSize=100',
    'https://m.stock.naver.com/api/stocks/marketValue/all?page=1&pageSize=100',
    'https://m.stock.naver.com/api/stocks/up/KOSPI?page=1&pageSize=20',
    'https://m.stock.naver.com/api/stocks/down/KOSPI?page=1&pageSize=20',
    'https://m.stock.naver.com/api/stocks/priceTop/KOSPI?page=1&pageSize=20',
    'https://m.stock.naver.com/api/stocks/quantTop/KOSPI?page=1&pageSize=20',
    'https://m.stock.naver.com/api/stocks/searchTop/all?page=1&pageSize=20',
    'https://m.stock.naver.com/api/stocks/industry?page=1&pageSize=100',
    'https://m.stock.naver.com/api/stocks/theme?page=1&pageSize=30',
    'https://m.stock.naver.com/api/stocks/etf?page=1&pageSize=5',
    'https://m.stock.naver.com/api/stock/005930/basic',
    'https://m.stock.naver.com/api/stock/005930/integration',
    'https://m.stock.naver.com/api/stock/005930/trend?pageSize=3',
    'https://polling.finance.naver.com/api/realtime/domestic/stock/005930,000660',
    'https://api.stock.naver.com/marketindex/exchange/FX_USDKRW',
    'https://api.stock.naver.com/marketindex/exchange/FX_USDKRW/prices?page=1&pageSize=3',
    'https://m.stock.naver.com/front-api/marketIndex/productDetail?category=exchange&reutersCode=FX_USDKRW',
    'https://api.stock.naver.com/marketindex/bond/KR3YT%3DRR',
    'https://api.stock.naver.com/marketindex/bond/KR3YT%3DRR/prices?page=1&pageSize=3',
    'https://api.stock.naver.com/marketindex/bond/KR10YT%3DRR/prices?page=1&pageSize=3',
    'https://api.stock.naver.com/marketindex/bond',
    'https://m.stock.naver.com/front-api/marketIndex/bondList?countryCode=KOR',
    'https://m.stock.naver.com/api/index/KOSPI/investors',
    'https://m.stock.naver.com/api/index/KOSPI/trend?pageSize=3',
    'https://m.stock.naver.com/api/index/KOSPI/dealTrend',
    'https://m.stock.naver.com/api/index/KOSPI/programTrend',
    'https://m.stock.naver.com/api/index/KOSPI/enrollStocks?page=1&pageSize=5',
    'https://finance.naver.com/sise/sise_index.naver?code=KOSPI',
    'https://finance.naver.com/sise/investorDealTrendTime.naver?bizdate=20261203&sosok=',
    'https://finance.naver.com/sise/sise_deal_rank_iframe.naver?sosok=01&investor_gubun=9000&type=buy',
    'https://finance.naver.com/sise/sise_quant_high.naver',
]

def shape(v, depth=0):
    if isinstance(v, dict):
        if depth >= 2:
            return '{' + ','.join(list(v)[:40]) + '}'
        return {k: shape(x, depth + 1) for k, x in list(v.items())[:60]}
    if isinstance(v, list):
        return ['len=%d' % len(v)] + ([shape(v[0], depth + 1)] if v else [])
    s = str(v)
    return s if len(s) <= 60 else s[:57] + '...'

for url in URLS:
    print('=' * 8, url)
    try:
        req = urllib.request.Request(url, headers=UA)
        with urllib.request.urlopen(req, timeout=15) as res:
            raw = res.read()
            code = res.status
        print('status', code, 'bytes', len(raw))
        try:
            data = json.loads(raw.decode('utf-8'))
            print(json.dumps(shape(data), ensure_ascii=False)[:2600])
        except Exception:
            text = raw.decode('euc-kr', 'replace') if b'euc-kr' in raw[:2000].lower() or b'EUC-KR' in raw[:2000] else raw.decode('utf-8', 'replace')
            import re
            text = re.sub(r'<script.*?</script>|<style.*?</style>', ' ', text, flags=re.S)
            text = re.sub(r'<[^>]+>', ' ', text)
            text = re.sub(r'\s+', ' ', text)
            print('TEXT', text[:1500])
    except Exception as e:
        print('ERR', type(e).__name__, str(e)[:200])
    sys.stdout.flush()
