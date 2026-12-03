"""임시 점검 3: 종목 뉴스·리포트 목록. 병합 전에 지운다."""
import json, re, sys, urllib.request
UA = {'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36', 'Referer': 'https://m.stock.naver.com/'}
def raw(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=15) as res:
        return res.read()
URLS = [
 'https://m.stock.naver.com/api/news/stock/267260?pageSize=3&page=1',
 'https://m.stock.naver.com/api/news/list?category=mainnews&pageSize=5&page=1',
 'https://m.stock.naver.com/front-api/news/category?category=mainnews&pageSize=5&page=1',
 'https://m.stock.naver.com/api/news/list?category=flashnews&pageSize=5&page=1',
 'https://m.stock.naver.com/api/research/company?pageSize=5&page=1',
 'https://m.stock.naver.com/front-api/research/list?category=company&pageSize=5&page=1',
 'https://m.stock.naver.com/api/research/list?category=company&pageSize=5&page=1',
 'https://m.stock.naver.com/front-api/research/companyList?pageSize=5&page=1',
 'https://m.stock.naver.com/api/research/company/list?pageSize=5&page=1',
 'https://m.stock.naver.com/api/research/market?pageSize=5&page=1',
 'https://m.stock.naver.com/api/research/invest?pageSize=5&page=1',
 'https://m.stock.naver.com/api/stock/267260/integration',
 'https://finance.naver.com/research/company_list.naver',
 'https://finance.naver.com/research/market_info_list.naver',
 'https://finance.naver.com/news/mainnews.naver',
 'https://m.stock.naver.com/api/stocks/marketValue/KOSPI?page=1&pageSize=200',
]
for url in URLS:
    print('##', url)
    try:
        b = raw(url)
        try:
            d = json.loads(b.decode('utf-8'))
            if 'integration' in url:
                d = {'researches': d.get('researches'), 'industryCode': d.get('industryCode')}
            if 'marketValue' in url:
                d = {'n': len(d['stocks']), 'pageSize': d.get('pageSize')}
            print('JSON', json.dumps(d, ensure_ascii=False)[:1700])
        except Exception:
            t = b.decode('euc-kr', 'replace') if b'euc-kr' in b[:3000].lower() else b.decode('utf-8', 'replace')
            rows = re.findall(r'<tr[^>]*>(.*?)</tr>', t, flags=re.S)
            out = []
            for r in rows:
                if 'code=' in r or 'nid=' in r or '.pdf' in r:
                    cells = [re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', c)).strip() for c in re.findall(r'<td[^>]*>(.*?)</td>', r, flags=re.S)]
                    links = re.findall(r'href="([^"]+)"', r)
                    out.append((cells, links[:3]))
            print('HTML bytes', len(b), 'rows', len(out)); [print('  ', o) for o in out[:4]]
            if not out: print('  TEXT', re.sub(r'\s+', ' ', re.sub(r'<[^>]+>', ' ', t))[:300])
    except Exception as e:
        print('ERR', type(e).__name__, str(e)[:120])
    sys.stdout.flush()
