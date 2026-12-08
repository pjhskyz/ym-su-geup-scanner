"""리포트 브리핑 도구: 그날 나온 증권사 리포트(기업·산업)를 모아 스캐너 "리포트 브리핑" 화면에 올린다.

  collect  (서버용) 네이버 증권 리서치에서 기업·산업 리포트의 목록과 요약 본문·투자의견·목표주가를 읽는다.
           GitHub Actions(report-feed.yml)에서 실행한다. 결과는 저장소에 올리지 않고 실행 기록(로그)에 압축해 적는다.
  fetch    방금 끝난 수집 실행의 기록에서 자료를 꺼내 파일로 만들고, 그 실행의 기록은 바로 지운다(요약 본문이 남지 않게).
  plan     오늘 날짜, 이미 게시했는지, 받아 둔 수집 파일의 상태를 알려 준다.
  draft    수집 파일 → 항목이 채워진 초안(글은 비어 있음). 이미 올린 리포트는 빼고, 종목 리포트는 시가총액이 큰 순서로 둔다.
  publish  검사한 뒤 briefs/reports/ 에 쓰고 목록을 고친다. 검사에 걸리면 쓰지 않는다.

투자의견·목표주가·작성 시점 주가·괴리율은 모두 이 도구가 넣는다. 작성자는 요약 글만 채운다.
"""
import argparse
import base64
import gzip
import html
import json
import re
import subprocess
import sys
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
SOURCE = '네이버 증권 리서치(서버 수집)'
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


# ---- collect (서버) ----
def collect(getter=C.get, now=None, days=LOOKBACK):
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
            'source': SOURCE, 'items': items, 'failed': failed}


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
def published(root=ROOT):
    """이미 올린 브리핑들: (가장 최근 날짜, 그동안 실은 리포트 id 모음)."""
    folder = Path(root) / 'briefs' / FOLDER
    index = load(folder / 'index.json') if (folder / 'index.json').exists() else {'items': []}
    days = sorted((i['id'] for i in index.get('items', [])), reverse=True)
    ids = set()
    for day in days[:LOOKBACK + 2]:
        path = folder / f'{day}.json'
        if path.exists():
            ids.update(i['id'] for i in load(path).get('items', []))
    return (days[0] if days else None), ids


def scanner_lookup(root=ROOT):
    """스캐너 수급 자료에서 종목 코드별 업종·시가총액(억 원)."""
    path = Path(root) / 'scanner_data.json'
    if not path.exists():
        return {}
    out = {}
    for row in load(path).get('rows', []):
        try:
            out[row[-5]] = {'sector': row[1], 'cap': row[-1] or 0}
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


def build_draft(feed, report_day, root=ROOT):
    last_day, done = published(root)
    lookup = scanner_lookup(root)
    picked = []
    for item in feed.get('items', []):
        if item['id'] in done or item['date'] > report_day:
            continue
        # 오늘 것은 모두, 지난 날짜 것은 직전 브리핑 이후에 올라와 빠졌던 것만 싣는다.
        if item['date'] == report_day or (last_day and last_day < report_day and item['date'] >= last_day):
            picked.append(item)
    def order(item):
        cap = lookup.get(item.get('code'), {}).get('cap', 0)
        return (0 if item['type'] == 'company' else 1, -cap if item['type'] == 'company' else 0, item['date'] < report_day, item['broker'], item['title'])
    picked.sort(key=order)
    items, counts = [], {'company': 0, 'industry': 0}
    for item in picked:
        counts[item['type']] += 1
        text = item.get('text') or ''
        entry = {'id': item['id'], 'type': item['type'], 'no': counts[item['type']], 'name': display_name(item), 'code': item.get('code') or '',
                 'sector': lookup.get(item.get('code'), {}).get('sector', '') if item['type'] == 'company' else item.get('category', ''),
                 'broker': item['broker'], 'date': item['date'], 'title': item['title'],
                 'opinion': opinion_of(item.get('opinion')), 'target': item.get('target'), 'price': item.get('price'),
                 'upside': upside(item.get('target'), item.get('price')), 'link': item.get('link') or '', 'pdf': item.get('pdf') or '',
                 'status': 'summarized' if len(text) >= 80 else 'unread', 'one_line': '', 'points': [], 'checks': [],
                 '_text': text}
        if entry['status'] == 'unread':
            entry['unread_reason'] = '네이버 증권 리서치에 요약 본문이 없거나 너무 짧습니다.'
        items.append(entry)
    stamp = feed.get('collected_at', '')
    return {'schema_version': 1, 'id': report_day, 'kind': 'reports', 'report_date': report_day, 'asof': stamp[11:16], 'title': '',
            'summary': [{'kind': 'fact', 'text': ''}, {'kind': 'fact', 'text': ''}, {'kind': 'infer', 'text': ''}],
            'basis': '요약은 네이버 증권 리서치에 실린 요약 본문을 읽고 다시 쓴 것입니다. 보고서 전체(PDF)는 확인하지 않았습니다. 투자의견·목표주가는 각 증권사의 것이며 이 브리핑의 의견이 아닙니다. 괴리율은 목표주가와 리포트 작성 시점 주가(네이버 증권 표기)로 계산했습니다.',
            'items': items, 'unverified': [f'수집하지 못한 리포트: {line}' for line in feed.get('failed', [])],
            'sources': [{'name': '네이버 증권 리서치', 'what': '기업·산업 리포트 목록, 요약 본문, 투자의견, 목표주가', 'url': 'https://m.stock.naver.com/research'}],
            '_hints': {'수집 시각': stamp, '직전 브리핑': last_day or '없음',
                       '건수': f"기업 {counts['company']} · 산업 {counts['industry']} · 본문 없음 {sum(1 for i in items if i['status'] == 'unread')}"}}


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
            'detailed': sum(1 for i in items if i['status'] == 'summarized'), 'unread': sum(1 for i in items if i['status'] == 'unread')}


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
    d = sub.add_parser('draft'); d.add_argument('--feed', required=True); d.add_argument('--date'); d.add_argument('--out', required=True)
    u = sub.add_parser('publish'); u.add_argument('--brief', required=True)
    args = parser.parse_args(argv)
    if args.command == 'collect':
        feed = collect()
        if args.out:
            dump(args.out, feed)
        if args.log:
            print('\n'.join(encode_feed(feed)))
        counts = {k: sum(1 for i in feed['items'] if i['type'] == k) for k in KINDS}
        print(f"수집: 기업 {counts['company']} · 산업 {counts['industry']} · 실패 {len(feed['failed'])} · {feed['collected_at']}")
        return 0 if feed['items'] else 1
    if args.command == 'fetch':
        feed = fetch_feed(args.run, args.out, args.keep_log)
        print(f"받은 자료: {args.out} · {len(feed['items'])}건 · {feed['collected_at']}" + ('' if args.keep_log else ' · 실행 기록은 지웠습니다'))
        return 0
    if args.command == 'plan':
        day = today_kst().date().isoformat()
        last_day, _ = published()
        print(f'리포트 브리핑 · 보고서 날짜(한국): {day}')
        print('이미 게시됨' if last_day == day else f"아직 게시 전 (직전 브리핑: {last_day or '없음'})")
        if args.feed and Path(args.feed).exists():
            feed = load(args.feed)
            today = [i for i in feed['items'] if i['date'] == day]
            print(f"수집 파일: {feed['collected_at']} · 오늘 날짜 리포트 {len(today)}건(기업 {sum(1 for i in today if i['type'] == 'company')} · 산업 {sum(1 for i in today if i['type'] == 'industry')})")
        return 0
    if args.command == 'draft':
        feed = load(args.feed)
        day = args.date or feed['report_day']
        draft = build_draft(feed, day)
        dump(args.out, draft)
        print(f"초안: {args.out} ({day} · {draft['_hints']['건수']})")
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
