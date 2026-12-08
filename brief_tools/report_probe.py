"""임시 점검용: 네이버 증권 리서치 응답의 항목 이름과 길이만 찍는다(본문은 찍지 않는다)."""
import json
try:
    from brief_tools import collect_quotes as C
except ImportError:
    import collect_quotes as C
M = 'https://m.stock.naver.com/api/'

def shape(value, depth=0):
    if isinstance(value, dict):
        return {k: shape(v, depth + 1) for k, v in list(value.items())[:40]}
    if isinstance(value, list):
        return [len(value), shape(value[0], depth + 1) if value else None]
    if isinstance(value, str):
        return value if len(value) <= 60 else f'<str {len(value)}> ' + value[:40]
    return value

for kind in ('company', 'industry', 'invest', 'market', 'economy', 'debenture'):
    try:
        items = C.get(f'{M}research/{kind}?pageSize=20&page=1') or []
        print('LIST', kind, len(items), json.dumps(shape(items[0]) if items else None, ensure_ascii=False))
        days = {}
        for page in range(1, 6):
            rows = C.get(f'{M}research/{kind}?pageSize=20&page={page}') or []
            for r in rows:
                days[r.get('writeDate')] = days.get(r.get('writeDate'), 0) + 1
            if len(rows) < 20:
                break
        print('DAYS', kind, json.dumps(days, ensure_ascii=False))
        if items and kind in ('company', 'industry'):
            for path in (f"research/{kind}/{items[0].get('researchId') or items[0].get('id')}",):
                try:
                    detail = C.get(M + path)
                    print('DETAIL', kind, path, json.dumps(shape(detail), ensure_ascii=False)[:3000])
                except Exception as error:
                    print('DETAIL-ERR', kind, path, repr(error)[:200])
    except Exception as error:
        print('ERR', kind, repr(error)[:200])
