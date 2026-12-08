"""리포트 브리핑 도구: 그날 나온 증권사 리포트(기업·산업)를 모아 스캐너 "리포트 브리핑" 화면에 올린다.

  collect  (서버용) 두 곳을 읽는다. ① 네이버 증권 리서치: 기업·산업 리포트의 목록, 요약 본문, 투자의견, 목표주가, 작성 시점 주가, PDF 주소.
           ② 내부 리포트 브리핑 사이트: FnGuide 기준 그날 전체 목록, 작성자, 목표주가 방향(상향·유지·하향·신규), 공식 요약을 정리한 글.
           GitHub Actions(report-feed.yml)에서 실행한다. 결과는 저장소에 올리지 않고 실행 기록(로그)에 압축해 적는다.
  fetch    방금 끝난 수집 실행의 기록에서 자료를 꺼내 파일로 만들고, 그 실행의 기록은 바로 지운다(요약 본문이 남지 않게).
  plan     오늘 날짜, 이미 게시했는지, 받아 둔 수집 파일의 상태를 알려 준다.
  draft    수집 파일 → 두 목록을 한 목록으로 합친 초안(글은 비어 있음). 다른 날 이미 올린 리포트는 빼고, 같은 날 먼저 올린 것은
           써 둔 글을 그대로 가져온다(저녁에 다시 돌리면 새로 나온 것만 쓰면 된다). 종목 리포트는 시가총액이 큰 순서로 둔다.
  publish  검사한 뒤 briefs/reports/ 에 쓰고 목록을 고친다. 검사에 걸리면 쓰지 않는다.

투자의견·목표주가·목표주가 방향·작성 시점 주가·괴리율·작성자는 모두 이 도구가 넣는다. 작성자는 요약 글만 채운다.
"""
import argparse
import base64
import gzip
import html
import json
import re
import subprocess
import sys
import urllib.error
import urllib.request
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

try:
    from brief_tools import collect_quotes as C
except ImportError:  # python3 brief_tools/report_brief.py 로 직접 실행할 때
    import collect_quotes as C

ROOT = Path(__file__).resolve().parent.parent
M = 'https://m.stock.naver.com/api/'
KST = timezone(timedelta(hours=9))
KINDS = {'company': '기업', 'industry': '산업'}
SOURCE = '네이버 증권 리서치 + 내부 리포트 브리핑 사이트(FnGuide 목록) · 서버 수집'
BOARD = 'https://roy-market-brief.pjhskyz.chatgpt.site/reports/'   # FnGuide 목록을 싣는 내부 브리핑 사이트. 로그인 없이 열린다.
BOARD_AGENT = 'ym-su-geup-scanner report brief (+https://github.com/pjhskyz/ym-su-geup-scanner)'
FN_VIEW = 'https://www.fnguide.com/Research/PdfViewer?rptId='      # FnGuide 원문 보기(로그인 필요)
CHANGES = {'up': '상향', 'down': '하향', 'keep': '유지', 'new': '신규'}   # 목표주가 방향
MIN_TEXT = 80             # 읽을 글이 이보다 짧으면 "본문 확인 불가"로 둔다
FOLDER = 'reports'
PAGES = 6                 # 목록을 몇 쪽까지 읽을지(한 쪽 20건)
LOOKBACK = 4              # 직전 브리핑 뒤에 올라온 지난 날짜 리포트를 며칠까지 되짚을지
SUMMARY_LINES = 3
MIN_POINTS, MAX_POINTS = 2, 4
MAX_ITEM_CHARS = 420      # 한 건의 요약 글(한 줄 요약 + 핵심 논지 + 확인할 점) 길이 상한
COPY_WINDOW = 22          # 원문과 이 글자 수 이상 똑같이 이어지면 베낀 것으로 본다(공백 제외)
SENTENCE_KINDS = {'fact', 'press', 'infer'}
STATUSES = {'summarized', 'unread'}
OPINION = re.compile(r'(매수|매도)\s*(추천|권유|하세요|하십시오)|사야\s*(한다|합니다)|팔아야\s*(한다|합니다)|비중\s*(확대|축소)\s*(권고|추천)')
TRACE = re.compile(r'\b\d{1,2}:\d{2}:\d{2}\b|\.(py|mjs|js|zip|json)\b|sha-?256|content_hash|stdin|workspace/', re.I)
HTTPS = re.compile(r'^https://[^\s"\'<>]+$')


def load(path):
    return json.loads(Path(path).read_text(encoding='utf-8'))


def dump(path, data):
    Path(path).write_text(json.dumps(data, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')


def today_kst(now=None):
    return (now or datetime.now(KST)).astimezone(KST)


def plain(text):
    """요약 본문의 HTML을 줄글로 바꾼다."""
    text = re.sub(r'<\s*(br|/p|/div|/li)\s*/?>', '\n', text or '', flags=re.I)
    text = html.unescape(re.sub(r'<[^>]+>', '', text))
    return re.sub(r'\n\s*\n+', '\n', re.sub(r'[ \t\xa0]+', ' ', text)).strip()


def number(value):
    try:
        result = float(str(value).replace(',', ''))
    except (TypeError, ValueError):
        return None
    return result if result > 0 else None


def opinion_of(value):
    """투자의견. 네이버가 "없음"으로 주는 것은 빈칸으로 둔다(화면에는 "미제시")."""
    text = (value or '').strip()
    return '' if text in ('없음', '-', 'N/A', 'NR', 'Not Rated') else text


def upside(target, price):
    return round((target / price - 1) * 100, 1) if target and price else None


# ---- 내부 리포트 브리핑 사이트(FnGuide 목록) 읽기 ----
def strip_tags(text):
    text = re.sub(r'<!--.*?-->', '', text or '', flags=re.S)
    text = re.sub(r'</?(li|p|td|th|dd|dt|div|tr|br|h\d|span|strong|time)\b[^>]*>', ' ', text, flags=re.I)
    return re.sub(r'\s+', ' ', html.unescape(re.sub(r'<[^>]+>', '', text))).strip()


def first(pattern, text):
    found = re.search(pattern, text, re.S)
    return strip_tags(found.group(1)) if found else ''


CHANGE_CLASSES = {'raise': 'up', 'raised': 'up', 'upper': 'up', 'higher': 'up', 'up': 'up', 'lower': 'down', 'lowered': 'down', 'down': 'down',
                  'maintain': 'keep', 'maintained': 'keep', 'keep': 'keep', 'same': 'keep', 'new': 'new', 'initial': 'new', 'initiate': 'new'}


def change_of(part):
    """카드의 목표주가 방향 표시 → up/down/keep/new. 알 수 없으면 빈칸. 표시의 종류 이름을 먼저 보고, 없으면 그 글자를 본다."""
    found = re.search(r'research-target-status ([a-z_]+)"', part)
    if not found:
        return ''
    if found.group(1) in CHANGE_CLASSES:
        return CHANGE_CLASSES[found.group(1)]
    label = strip_tags(part[found.end():found.end() + 120].split('<dl')[0])
    for key, word in CHANGES.items():
        if word in label:
            return key
    return ''


def parse_board(page):
    """리포트 브리핑 사이트의 하루치 화면(HTML)에서 리포트 카드를 읽는다."""
    head = strip_tags(page.split('<article class="research-card"')[0])[-4000:]
    clock = re.search(r'조회\s*\d{1,2}\.\s*\d{1,2}\.\s*(\d{2}:\d{2})\s*KST', head)
    items = []
    for part in page.split('<article class="research-card"')[1:]:
        part = part.split('</article>')[0]
        rid, kind = re.search(r'id="report-fnguide-(\d+)"', part), re.search(r'research-kind (company|industry)', part)
        if not rid or not kind:
            continue
        pairs = {strip_tags(k): strip_tags(v) for k, v in re.findall(r'<dt[^>]*>(.*?)</dt>\s*<dd[^>]*>(.*?)</dd>', part, re.S)}
        opinion = first(r'research-opinion">(.*?)</span>', part).replace('투자의견', '').strip()
        target = number(re.sub(r'[^\d.]', '', first(r'research-card-target">.*?<strong[^>]*>(.*?)</strong>', part)))
        block = lambda pattern: (re.search(pattern, part, re.S) or [None, ''])[1]
        rows = lambda body: [t for t in (strip_tags(x) for x in re.findall(r'<(?:li|tr)[^>]*>(.*?)</(?:li|tr)>', body, re.S)) if t]
        risks = [t for t in rows(block(r'<ul class="research-risks"[^>]*>(.*?)</ul>')) if '공식 제공 요약 범위' not in t]
        text = [first(r'<p class="research-takeaway"[^>]*>(.*?)</p>', part)] + rows(block(r'<ol[^>]*>(.*?)</ol>')) + rows(block(r'<tbody[^>]*>(.*?)</tbody>')) + risks
        items.append({'rid': rid.group(1), 'type': kind.group(1), 'name': first(r'research-subject">(.*?)</strong>', part),
                      'broker': pairs.get('증권사', ''), 'date': pairs.get('발간일', ''), 'author': pairs.get('작성자', ''),
                      'title': first(r'<h2[^>]*>(.*?)</h2>', part), 'opinion': '' if '미확인' in opinion else opinion_of(opinion),
                      'target': target, 'change': change_of(part),
                      'text': '\n'.join(t for t in text if t)})
    return {'asof': clock.group(1) if clock else '', 'items': items}


def read_page(url, opener=urllib.request.urlopen):
    request = urllib.request.Request(url, headers={'User-Agent': BOARD_AGENT, 'Accept': 'text/html'})
    with opener(request, timeout=25) as response:
        return response.read().decode('utf-8', 'replace')


def collect_board(day, reader=read_page):
    """그날 FnGuide 목록. 못 읽으면 이유만 남기고 빈 목록을 돌려준다(막힌 곳을 돌아가지 않는다)."""
    try:
        board = parse_board(reader(BOARD + day))
    except (urllib.error.URLError, TimeoutError, ValueError, OSError) as error:
        code = getattr(error, 'code', '')
        return {'day': day, 'asof': '', 'items': [], 'error': f'{type(error).__name__}{code}'}
    board['day'] = day
    if not board['items']:
        board['error'] = '화면에서 리포트를 한 건도 읽지 못했습니다'
    return board


# ---- collect (서버) ----
def collect(getter=C.get, now=None, days=LOOKBACK, reader=read_page):
    stamp = today_kst(now)
    earliest = (stamp.date() - timedelta(days=days)).isoformat()
    items, failed = [], []
    for kind in KINDS:
        seen = []
        for page in range(1, PAGES + 1):
            rows = getter(f'{M}research/{kind}?pageSize=20&page={page}') or []
            seen += [r for r in rows if (r.get('writeDate') or '') >= earliest]
            if len(rows) < 20 or any((r.get('writeDate') or '') < earliest for r in rows):
                break
        for row in seen:
            rid = row.get('researchId')
            entry = {'id': f'{kind}-{rid}', 'type': kind, 'name': row.get('itemName') or row.get('category') or '', 'code': row.get('itemCode') or '',
                     'category': row.get('category') or '', 'broker': row.get('brokerName') or '', 'date': row.get('writeDate') or '',
                     'title': re.sub(r'\s+', ' ', row.get('title') or '').strip(), 'link': row.get('endUrl') or ''}
            try:
                detail = (getter(f'{M}research/{kind}/{rid}') or {}).get('researchContent') or {}
                entry.update(opinion=opinion_of(detail.get('opinion')), target=number(detail.get('goalPrice')), price=number(detail.get('priceAtWriteDate')),
                             pdf=detail.get('attachUrl') or '', text=plain(detail.get('content')))
            except Exception as error:  # 한 건이 실패해도 나머지는 모은다
                failed.append(f"{entry['broker']} · {entry['title']}: {type(error).__name__}")
                entry.update(opinion='', target=None, price=None, pdf='', text='')
            items.append(entry)
    return {'schema_version': 1, 'kind': 'report-feed', 'collected_at': stamp.strftime('%Y-%m-%dT%H:%M+09:00'), 'report_day': stamp.date().isoformat(),
            'source': SOURCE, 'items': items, 'failed': failed, 'board': collect_board(stamp.date().isoformat(), reader)}


# ---- 실행 기록으로 주고받기 ----
MARK = 'FEED:'
REPO = 'pjhskyz/ym-su-geup-scanner'


def encode_feed(feed, width=1500):
    text = base64.b64encode(gzip.compress(json.dumps(feed, ensure_ascii=False).encode('utf-8'))).decode('ascii')
    return [f'{MARK}{n:04d}:{text[i:i + width]}' for n, i in enumerate(range(0, len(text), width))] + [f'{MARK}END:{len(text)}']


def decode_feed(log_text):
    chunks, total = {}, None
    for line in log_text.splitlines():
        at = line.find(MARK)
        if at < 0:
            continue
        key, _, body = line[at + len(MARK):].partition(':')
        if key == 'END':
            total = int(body.strip())
        elif key.isdigit():
            chunks[int(key)] = body.strip()
    text = ''.join(chunks[n] for n in sorted(chunks))
    if total is None or len(text) != total or sorted(chunks) != list(range(len(chunks))):
        raise ValueError('실행 기록에서 수집 자료를 온전히 읽지 못했습니다.')
    return json.loads(gzip.decompress(base64.b64decode(text)).decode('utf-8'))


def fetch_feed(run_id, out, keep_log=False):
    log = subprocess.run(['gh', 'run', 'view', str(run_id), '--repo', REPO, '--log'], capture_output=True, text=True, check=True).stdout
    feed = decode_feed(log)
    dump(out, feed)
    if not keep_log:
        subprocess.run(['gh', 'api', '-X', 'DELETE', f'repos/{REPO}/actions/runs/{run_id}/logs'], capture_output=True, text=True, check=True)
        for cached in (Path.home() / '.cache' / 'gh').glob(f'run-log-{run_id}-*.zip'):   # gh 가 내려받아 둔 사본도 지운다
            cached.unlink()
    return feed


# ---- draft ----
def published(root=ROOT, skip=None):
    """다른 날 올린 브리핑들: (가장 최근 날짜, 그동안 실은 리포트 id 모음). skip 날짜의 것은 세지 않는다."""
    folder = Path(root) / 'briefs' / FOLDER
    index = load(folder / 'index.json') if (folder / 'index.json').exists() else {'items': []}
    days = sorted((i['id'] for i in index.get('items', []) if i['id'] != skip), reverse=True)
    ids = set()
    for day in days[:LOOKBACK + 2]:
        path = folder / f'{day}.json'
        if path.exists():
            for item in load(path).get('items', []):
                ids.update(x for x in (item.get('id'), item.get('nid')) if x)
    return (days[0] if days else None), ids


def scanner_lookup(root=ROOT):
    """스캐너 수급 자료에서 종목 코드별 업종·시가총액(억 원)·이름."""
    path = Path(root) / 'scanner_data.json'
    if not path.exists():
        return {}
    out = {}
    for row in load(path).get('rows', []):
        try:
            out[row[-5]] = {'sector': row[1], 'cap': row[-1] or 0, 'name': row[0]}
        except (IndexError, TypeError):
            continue
    return out


def display_name(item):
    """산업 리포트의 이름: 네이버 분류가 "기타"이면 제목 맨 앞의 [분야] 표기를 쓴다."""
    if item['type'] == 'company':
        return item['name']
    category = (item.get('category') or '').strip()
    tagged = re.match(r'^\[([^\]]{1,20})\]', item.get('title') or '')
    if category in ('', '기타'):
        return tagged.group(1).strip() if tagged else '기타 산업'
    return category


def norm(text):
    return re.sub(r'[^0-9a-z가-힣]', '', (text or '').lower())


def broker_key(name):
    key = norm(name)
    for word in ('금융투자', '투자증권', '증권', '리서치'):
        key = key.replace(word, '')
    return key


def same_report(fn, nv):
    """FnGuide 목록의 한 건과 네이버의 한 건이 같은 리포트인가: 구분·증권사가 같고 제목이 같거나(한쪽이 다른 쪽을 품거나), 종목·날짜가 같다."""
    if fn['type'] != nv['type'] or broker_key(fn['broker']) != broker_key(nv['broker']):
        return False
    a, b = norm(fn['title']), norm(nv['title'])
    if a and b and (a == b or (min(len(a), len(b)) >= 8 and (a in b or b in a))):
        return True
    return fn['type'] == 'company' and fn['date'] == nv['date'] and norm(fn['name']) == norm(nv['name']) != ''


def merge(feed):
    """FnGuide 목록(브리핑 사이트)과 네이버 목록을 한 목록으로 합친다. 같은 리포트는 한 건으로 묶는다."""
    naver = list(feed.get('items', []))
    used, out = set(), []
    for fn in (feed.get('board') or {}).get('items', []):
        hits = [n for n, nv in enumerate(naver) if n not in used and same_report(fn, nv)]
        nv = naver[hits[0]] if len(hits) == 1 else None      # 여러 건이 걸리면 묶지 않는다
        if nv:
            used.add(hits[0])
        company = fn['type'] == 'company'
        out.append({'id': f"fn-{fn['rid']}", 'nid': nv['id'] if nv else '', 'type': fn['type'],
                    'name': (nv['name'] if company else display_name(nv)) if nv and (company or display_name(nv) != '기타 산업') else fn['name'],
                    'code': nv.get('code', '') if nv else '', 'category': fn['name'] if not company else '',
                    'broker': fn['broker'], 'date': fn['date'] or (nv['date'] if nv else ''), 'title': fn['title'], 'author': fn.get('author', ''),
                    'opinion': (nv.get('opinion') if nv else '') or fn.get('opinion', ''), 'target': (nv.get('target') if nv else None) or fn.get('target'),
                    'change': fn.get('change', ''), 'price': nv.get('price') if nv else None,
                    'link': (nv.get('link') if nv else '') or FN_VIEW + fn['rid'], 'pdf': nv.get('pdf', '') if nv else '',
                    'text': '\n'.join(t for t in ((nv.get('text') if nv else ''), fn.get('text')) if t), 'src': ['fnguide'] + (['naver'] if nv else [])})
    for n, nv in enumerate(naver):
        if n not in used:
            out.append({'id': nv['id'], 'nid': nv['id'], 'type': nv['type'], 'name': display_name(nv), 'code': nv.get('code', ''),
                        'category': nv.get('category', ''), 'broker': nv['broker'], 'date': nv['date'], 'title': nv['title'], 'author': '',
                        'opinion': nv.get('opinion', ''), 'target': nv.get('target'), 'change': '', 'price': nv.get('price'),
                        'link': nv.get('link', ''), 'pdf': nv.get('pdf', ''), 'text': nv.get('text', ''), 'src': ['naver']})
    return out


def build_draft(feed, report_day, root=ROOT, restart=False):
    """restart: 같은 날 먼저 올린 글은 가져오되 회차는 처음부터 다시 센다(아직 공개 전인 것을 고쳐 만들 때)."""
    last_day, done = published(root, skip=report_day)
    lookup = scanner_lookup(root)
    codes = {}
    for code, row in lookup.items():
        codes.setdefault(norm(row['name']), code)
    same_day = Path(root) / 'briefs' / FOLDER / f'{report_day}.json'
    earlier = load(same_day) if same_day.exists() else {}
    written = {}
    for old in earlier.get('items', []):
        for key in (old.get('id'), old.get('nid')):
            if key:
                written[key] = old
    stamp = feed.get('collected_at', '')
    asof = stamp[11:16]
    picked = []
    for item in merge(feed):
        if item['id'] in done or item['nid'] in done or item['date'] > report_day:
            continue
        # 오늘 것은 모두, 지난 날짜 것은 직전 브리핑 이후에 올라와 빠졌던 것만 싣는다.
        if item['date'] == report_day or (last_day and last_day < report_day and item['date'] >= last_day):
            if item['type'] == 'company' and not item['code']:
                item['code'] = codes.get(norm(item['name']), '')
            picked.append(item)
    def order(item):
        cap = lookup.get(item.get('code'), {}).get('cap', 0)
        return (0 if item['type'] == 'company' else 1, -cap if item['type'] == 'company' else 0, item['date'] < report_day, item['broker'], item['title'])
    picked.sort(key=order)
    items, counts, fresh = [], {'company': 0, 'industry': 0}, 0
    for item in picked:
        counts[item['type']] += 1
        text = item.get('text') or ''
        old = written.get(item['id']) or written.get(item['nid']) or {}
        entry = {'id': item['id'], 'nid': item['nid'], 'type': item['type'], 'no': counts[item['type']], 'name': item['name'], 'code': item.get('code') or '',
                 'sector': lookup.get(item.get('code'), {}).get('sector', '') if item['type'] == 'company' else item.get('category', ''),
                 'broker': item['broker'], 'author': item.get('author') or '', 'date': item['date'], 'title': item['title'],
                 'opinion': opinion_of(item.get('opinion')), 'target': item.get('target'), 'change': item.get('change') or '', 'price': item.get('price'),
                 'upside': upside(item.get('target'), item.get('price')), 'link': item.get('link') or '', 'pdf': item.get('pdf') or '',
                 'src': item['src'], 'added': (old.get('added') or earlier.get('asof')) if old and not restart else asof,
                 'status': 'summarized' if len(text) >= MIN_TEXT else 'unread', 'one_line': '', 'points': [], 'checks': [],
                 '_text': text}
        if entry['status'] == 'unread':
            entry['unread_reason'] = 'FnGuide 공식 요약과 네이버 증권 요약 본문이 모두 없거나 너무 짧습니다.'
        elif old.get('status') == 'summarized':      # 같은 날 먼저 올리며 써 둔 글은 그대로 둔다
            entry.update(one_line=old.get('one_line', ''), points=list(old.get('points') or []), checks=list(old.get('checks') or []), _kept=True)
        if not entry.get('_kept') and entry['status'] == 'summarized':
            fresh += 1
        items.append(entry)
    board = feed.get('board') or {}
    editions = [e for e in (earlier.get('editions') or ([{'asof': earlier['asof'], 'total': len(earlier.get('items', []))}] if earlier else [])) if e.get('asof') != asof and not restart]
    unverified = [f'수집하지 못한 리포트: {line}' for line in feed.get('failed', [])]
    if not board.get('items'):
        unverified.append('FnGuide 목록을 읽지 못해 이번에는 네이버 증권 리서치에 올라온 리포트만 실었습니다.')
    return {'schema_version': 2, 'id': report_day, 'kind': 'reports', 'report_date': report_day, 'asof': asof, 'title': '',
            'editions': editions + [{'asof': asof, 'total': len(items)}],
            'summary': [{'kind': 'fact', 'text': ''}, {'kind': 'fact', 'text': ''}, {'kind': 'infer', 'text': ''}],
            'basis': '목록·작성자·목표주가 방향은 FnGuide 기준이고, 목표주가 금액·작성 시점 주가·PDF는 네이버 증권 리서치 기준입니다. 요약은 FnGuide 공식 요약을 정리한 내부 브리핑과 네이버 증권의 요약 본문을 읽고 다시 쓴 것이며, 보고서 전체(PDF)는 확인하지 않았습니다. 투자의견·목표주가는 각 증권사의 것이고 이 브리핑의 의견이 아닙니다. 괴리율은 목표주가와 리포트 작성 시점 주가(네이버 증권 표기)로 계산했고, 네이버 증권에 없는 리포트는 비워 둡니다.',
            'items': items, 'unverified': unverified,
            'sources': [{'name': 'FnGuide 리서치', 'what': '그날 전체 리포트 목록, 작성자, 목표주가 방향, 공식 요약(내부 리포트 브리핑 사이트를 거쳐 읽음)', 'url': 'https://www.fnguide.com/Research/SearchReport'},
                        {'name': '네이버 증권 리서치', 'what': '투자의견, 목표주가, 작성 시점 주가, 요약 본문, 보고서 PDF', 'url': 'https://m.stock.naver.com/research'}],
            '_hints': {'수집 시각': stamp, '직전 브리핑': last_day or '없음', 'FnGuide 목록': f"{len(board.get('items', []))}건 · {board.get('asof') or board.get('error') or '시각 미확인'}",
                       '건수': f"기업 {counts['company']} · 산업 {counts['industry']} · 본문 없음 {sum(1 for i in items if i['status'] == 'unread')}",
                       '새로 쓸 것': f"{fresh}건 (_kept 가 없는 summarized 항목)"}}


# ---- publish ----
def strip_private(value):
    if isinstance(value, dict):
        return {k: strip_private(v) for k, v in value.items() if not k.startswith('_')}
    if isinstance(value, list):
        return [strip_private(v) for v in value]
    return value


def squeeze(text):
    return re.sub(r'\s+', '', text or '')


def copied(text, source, window=COPY_WINDOW):
    """원문과 window 글자 이상 똑같이 이어지는 부분이 있으면 그 부분을 돌려준다(공백은 무시)."""
    a, b = squeeze(text), squeeze(source)
    if len(a) < window or len(b) < window:
        return ''
    grams = {b[i:i + window] for i in range(len(b) - window + 1)}
    for i in range(len(a) - window + 1):
        if a[i:i + window] in grams:
            return a[i:i + window]
    return ''


def stats(items):
    return {'total': len(items), 'company': sum(1 for i in items if i['type'] == 'company'), 'industry': sum(1 for i in items if i['type'] == 'industry'),
            'detailed': sum(1 for i in items if i['status'] == 'summarized'), 'unread': sum(1 for i in items if i['status'] == 'unread'),
            'up': sum(1 for i in items if i.get('change') == 'up'), 'down': sum(1 for i in items if i.get('change') == 'down'),
            'new': sum(1 for i in items if i.get('change') == 'new')}


def validate(brief):
    problems, add = [], lambda text: problems.append(text)
    is_text = lambda v: isinstance(v, str) and v.strip()
    if brief.get('kind') != 'reports':
        add('kind 가 reports 가 아닙니다.')
    try:
        date.fromisoformat(brief.get('id', ''))
    except ValueError:
        add('id 가 날짜가 아닙니다.')
    if brief.get('id') != brief.get('report_date'):
        add('id 와 report_date 가 다릅니다.')
    if not re.fullmatch(r'([01]\d|2[0-3]):[0-5]\d', brief.get('asof') or ''):
        add('수집 시각(asof)이 없습니다.')
    if not is_text(brief.get('title')):
        add('제목이 비어 있습니다.')
    summary = brief.get('summary') or []
    if len(summary) != SUMMARY_LINES:
        add(f'요약은 정확히 {SUMMARY_LINES}줄이어야 합니다.')
    for n, line in enumerate(summary, 1):
        if not is_text(line.get('text')):
            add(f'요약 {n}줄: 비어 있습니다.')
        if line.get('kind') not in SENTENCE_KINDS:
            add(f'요약 {n}줄: 사실/언론 해석/추론 표시가 없습니다.')
    items = brief.get('items') or []
    if not items:
        add('리포트가 한 건도 없습니다.')
    seen = set()
    for item in items:
        where = f"{item.get('broker', '')} · {item.get('name', '')}"
        if item.get('id') in seen:
            add(f'{where}: 같은 리포트가 두 번 들어 있습니다.')
        seen.add(item.get('id'))
        if item.get('type') not in KINDS:
            add(f'{where}: 구분(기업/산업)이 없습니다.')
        for key in ('name', 'broker', 'date', 'title'):
            if not is_text(item.get(key)):
                add(f'{where}: {key} 가 비어 있습니다.')
        if not HTTPS.match(item.get('link') or ''):
            add(f'{where}: 원문 링크가 맞지 않습니다.')
        if item.get('pdf') and not HTTPS.match(item['pdf']):
            add(f'{where}: PDF 링크가 맞지 않습니다.')
        if item.get('upside') != upside(item.get('target'), item.get('price')):
            add(f'{where}: 괴리율이 목표주가·작성 시점 주가와 맞지 않습니다.')
        if (item.get('change') or '') not in ('', *CHANGES):
            add(f'{where}: 목표주가 방향 표기가 맞지 않습니다.')
        if item.get('status') not in STATUSES:
            add(f'{where}: 상태가 없습니다.')
        written = [item.get('one_line') or ''] + list(item.get('points') or []) + list(item.get('checks') or [])
        if item.get('status') == 'summarized':
            if not is_text(item.get('one_line')):
                add(f'{where}: 한 줄 요약이 비어 있습니다.')
            if not MIN_POINTS <= len(item.get('points') or []) <= MAX_POINTS or not all(is_text(p) for p in item.get('points') or []):
                add(f'{where}: 핵심 논지는 {MIN_POINTS}~{MAX_POINTS}줄입니다.')
            if sum(len(t) for t in written) > MAX_ITEM_CHARS:
                add(f'{where}: 요약이 너무 깁니다({MAX_ITEM_CHARS}자 이내).')
            for text in written:
                same = copied(text, item.get('_text') or '')
                if same:
                    add(f'{where}: 원문을 그대로 옮긴 부분이 있습니다("{same}"). 자기 말로 다시 씁니다.')
        elif item.get('status') == 'unread':
            if not is_text(item.get('unread_reason')):
                add(f'{where}: 본문을 확인하지 못한 이유가 없습니다.')
            if any(is_text(t) for t in written):
                add(f'{where}: 본문을 확인하지 못한 리포트에는 요약을 쓰지 않습니다.')
        for text in written:
            if OPINION.search(text):
                add(f'{where}: 이 브리핑의 매수·매도 의견으로 읽히는 문장이 있습니다("{text[:30]}").')
            if TRACE.search(text):
                add(f'{where}: 작업 과정의 흔적이 있습니다("{text[:30]}").')
    for text in [brief.get('title') or ''] + [line.get('text') or '' for line in summary]:
        if OPINION.search(text):
            add(f'매수·매도 의견으로 읽히는 문장이 있습니다("{text[:30]}").')
        if TRACE.search(text):
            add(f'작업 과정의 흔적이 있습니다("{text[:30]}").')
    for source in brief.get('sources') or []:
        if source.get('url') and not HTTPS.match(source['url']):
            add(f"출처 {source.get('name', '')}: 링크 주소가 맞지 않습니다.")
    return problems


def publish(brief, root=ROOT):
    problems = validate(brief)
    if problems:
        raise ValueError('작성 규칙 검사에 걸렸습니다.\n' + '\n'.join('- ' + p for p in problems))
    clean = strip_private(brief)
    clean['stats'] = stats(clean['items'])
    folder = Path(root) / 'briefs' / FOLDER
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / f"{clean['id']}.json"
    dump(target, clean)
    index_path = folder / 'index.json'
    index = load(index_path) if index_path.exists() else {'schema_version': 1, 'items': []}
    rows = [i for i in index.get('items', []) if i.get('id') != clean['id']]
    if clean.get('editions'):
        clean['editions'][-1]['total'] = clean['stats']['total']
    rows.append({'id': clean['id'], 'date': clean['report_date'], 'title': clean['title'], 'asof': clean['asof'], 'total': clean['stats']['total']})
    index['items'] = sorted(rows, key=lambda i: i['date'], reverse=True)
    dump(index_path, index)
    return target


def main(argv=None):
    parser = argparse.ArgumentParser(description='리포트 브리핑 도구')
    sub = parser.add_subparsers(dest='command', required=True)
    c = sub.add_parser('collect'); c.add_argument('--out'); c.add_argument('--log', action='store_true')
    f = sub.add_parser('fetch'); f.add_argument('--run', required=True); f.add_argument('--out', required=True); f.add_argument('--keep-log', action='store_true')
    p = sub.add_parser('plan'); p.add_argument('--feed')
    d = sub.add_parser('draft'); d.add_argument('--feed', required=True); d.add_argument('--date'); d.add_argument('--out', required=True); d.add_argument('--restart', action='store_true')
    u = sub.add_parser('publish'); u.add_argument('--brief', required=True)
    args = parser.parse_args(argv)
    if args.command == 'collect':
        feed = collect()
        if args.out:
            dump(args.out, feed)
        if args.log:
            print('\n'.join(encode_feed(feed)))
        counts = {k: sum(1 for i in feed['items'] if i['type'] == k) for k in KINDS}
        board = feed['board']
        print(f"수집: 네이버 기업 {counts['company']} · 산업 {counts['industry']} · 실패 {len(feed['failed'])} · {feed['collected_at']}")
        print(f"FnGuide 목록(브리핑 사이트): {len(board['items'])}건 · " + (board.get('error') or f"조회 {board.get('asof') or '시각 미확인'}"))
        return 0 if feed['items'] else 1
    if args.command == 'fetch':
        feed = fetch_feed(args.run, args.out, args.keep_log)
        board = feed.get('board') or {}
        print(f"받은 자료: {args.out} · 네이버 {len(feed['items'])}건 · FnGuide 목록 {len(board.get('items', []))}건"
              + (f"({board['error']})" if board.get('error') else '') + f" · {feed['collected_at']}" + ('' if args.keep_log else ' · 실행 기록은 지웠습니다'))
        return 0
    if args.command == 'plan':
        day = today_kst().date().isoformat()
        last_day, _ = published()
        print(f'리포트 브리핑 · 보고서 날짜(한국): {day}')
        same = load(ROOT / 'briefs' / FOLDER / f'{day}.json') if last_day == day else {}
        editions = same.get('editions') or [{'asof': same.get('asof', '')}]
        print(f"오늘 이미 게시됨 ({len(editions)}회 · 마지막 수집 {editions[-1].get('asof', '')}) — 다시 돌리면 새로 나온 리포트만 더합니다" if last_day == day
              else f"아직 게시 전 (직전 브리핑: {last_day or '없음'})")
        if args.feed and Path(args.feed).exists():
            feed = load(args.feed)
            today = [i for i in feed['items'] if i['date'] == day]
            board = feed.get('board') or {}
            print(f"수집 파일: {feed['collected_at']} · 네이버 오늘 날짜 리포트 {len(today)}건(기업 {sum(1 for i in today if i['type'] == 'company')} · 산업 {sum(1 for i in today if i['type'] == 'industry')})")
            print(f"FnGuide 목록: {len(board.get('items', []))}건 · " + (board.get('error') or f"조회 {board.get('asof') or '시각 미확인'}"))
        return 0
    if args.command == 'draft':
        feed = load(args.feed)
        day = args.date or feed['report_day']
        draft = build_draft(feed, day, restart=args.restart)
        dump(args.out, draft)
        print(f"초안: {args.out} ({day} · {draft['_hints']['건수']} · 새로 쓸 것 {draft['_hints']['새로 쓸 것']})")
        return 0
    try:
        target = publish(load(args.brief))
    except ValueError as error:
        print(error)
        return 1
    print(f'게시 파일: {target}')
    return 0


if __name__ == '__main__':
    sys.exit(main())
