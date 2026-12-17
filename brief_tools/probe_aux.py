"""임시 점검: 고친 수집 코드를 실제 네이버 응답으로 돌려 본다. 파일을 올리지 않는다. 병합하지 않는다."""
import json, sys
sys.path.insert(0, 'brief_tools')
import build_brief as B, collect_quotes as C
u = B.load(B.ROOT / 'brief_universe.json')
us_day = sys.argv[1]
data = C.build('2026-12-18', us_day, u, {}, pause=lambda s: None) if False else None
aux = [i for i in u['indices'] if i.get('naver_now')]
for i in aux:
    print('\n==', i['sym'])
    rows = []
    try:
        rows = C.closes(C.get(C.API + i['naver'] + '?page=1&pageSize=60'))
        print('일봉 마지막 3개:', rows[-3:])
        try: print('일봉으로 만든 값:', C.summarize(rows, us_day))
        except C.NoSession as e: print('일봉 없음:', e)
    except ConnectionError as e:
        print('일봉 목록 실패:', e)
    try:
        now = C.get(C.API + i['naver_now'])
        print('현재가 응답:', {k: now.get(k) for k in ('localTradedAt', 'closePrice', 'compareToPreviousClosePrice', 'fluctuations', 'marketStatus', 'priceDataType')},
              [x for x in now.get('marketIndexTotalInfos') or [] if x.get('code') == 'lastClosePrice'])
        for label, r in (('일봉이 아직 없다고 치고', [x for x in rows if x[0] < us_day]), ('일별 목록을 아예 못 받았다고 치고', [])):
            try: print(label, '→', C.current(now, us_day, r))
            except C.NoSession as e: print(label, '→ 쓰지 않음:', e)
    except ConnectionError as e:
        print('현재가 실패:', e)
print('\n== 전체 수집(올리지 않음)')
only = dict(u, stocks=[], sectors=u['sectors'][:1], theme_etfs=[], baskets=u.get('baskets'))
data = C.build('2026-12-18', us_day, only, {})
print('상태', data['status'], '· 현재가로 채운 것', data['now'], '· 실패', data['errors'])
quotes, errors, extra = B.quotes_from_json(data, us_day)
for f in B.figures(u, quotes, us_day, source=data['source']):
    if f['id'] in ('vix', 'tnx', 'dxy', 'wti', 'spx'): print(f['id'], f['value'], f['change'], f.get('pct'), f['status'], '|', f['note'])
