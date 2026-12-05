#!/usr/bin/env python3
"""모닝 브리핑 "미국 증시 맵" 붙이기.

Claude 앱의 브라우저로 FINVIZ 지도 화면을 캡처한 것을 받아, 그림(WebP)을 briefs/maps/<보고서 날짜>.webp 로 쓰고
초안의 map 칸을 채운다. 캡처를 받는 길은 브라우저 도구에 따라 둘이다.

  ① 도구가 그림 파일로 찍어 주는 경우(browser_repl — brief_tools/map_capture_repl.js)
     python3 brief_tools/brief_map.py attach --picture <도구가 저장한 그림> --meta '<MAP_META 뒤의 JSON>' --brief /tmp/brief.json

  ② 도구가 긴 결과를 파일로 저장해 주는 경우(brief_tools/map_capture.js)
     python3 brief_tools/brief_map.py attach --result <도구가 저장한 파일> --brief /tmp/brief.json

지도 화면이 아니거나, 그림이 깨졌거나, 캡처 시각이 그 미국 거래일의 장 마감 뒤가 아니면
아무것도 쓰지 않고 이유를 알린다(그날은 지도 없이 올린다).
"""
import argparse
import base64
import io
import json
import re
import sys
from datetime import date, datetime, time, timedelta, timezone
from pathlib import Path
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parent.parent
KIND = 'finviz-map'
NEW_YORK, SEOUL = ZoneInfo('America/New_York'), ZoneInfo('Asia/Seoul')
MAPS = {'sec': 'S&P 500', 'sec_all': '미국 상장주 전체'}   # 지도 주소의 t 값 → 화면에 적는 이름
MIN_WIDTH, MIN_HEIGHT = 1000, 450
MIN_BYTES, MAX_BYTES = 30_000, 1_500_000
PICTURE_WIDTH, PICTURE_QUALITY = 1600, 85               # 찍어 준 그림을 WebP 로 바꿀 때의 최대 가로와 품질


def read_result(path):
    """브라우저 도구가 저장한 파일에서 캡처 자료를 꺼낸다. 파일은 [{type, text}] 꼴이고 text 안에 JSON 글이 한 번 더 싸여 있다."""
    value = json.loads(Path(path).read_text(encoding='utf-8'))
    for _ in range(4):
        if isinstance(value, dict):
            if value.get('kind') == KIND:
                return value
            break
        if isinstance(value, list):
            texts = [item.get('text') for item in value if isinstance(item, dict) and isinstance(item.get('text'), str)]
            value = next((text for text in texts if KIND in text), None)
        elif isinstance(value, str):
            starts = [i for i in (value.find('{'), value.find('"')) if i >= 0]
            if not starts:
                break
            value, _end = json.JSONDecoder().raw_decode(value[min(starts):])
        else:
            break
    raise ValueError('캡처 결과 파일에서 지도 자료를 찾지 못했습니다.')


def picture_result(path, meta):
    """브라우저 도구가 찍어 준 그림(자홍색 바탕 위에 지도만 띄운 것)을 캡처 자료로 바꾼다.

    meta 는 map_capture_repl.js 가 MAP_META 뒤에 인쇄한 것(주소·제목·캡처 시각·지도의 가로세로)이다.
    바탕색이 아닌 부분을 지도로 보고 잘라 낸다. 지도가 그림 가장자리에 닿았거나 가로세로 비율이 다르면 받지 않는다."""
    if not isinstance(meta, dict) or meta.get('kind') != KIND:
        raise ValueError('지도 정보(--meta)가 아닙니다.')
    if meta.get('error'):
        return meta
    try:
        from PIL import Image, ImageChops
    except ImportError:
        raise ValueError('그림을 다루는 Pillow가 없습니다(pip install pillow).') from None
    try:
        want = float(meta['width']), float(meta['height'])
    except (KeyError, TypeError, ValueError):
        raise ValueError('지도 정보에 가로세로가 없습니다.') from None
    if min(want) <= 0:
        raise ValueError('지도 정보에 가로세로가 없습니다.')
    with Image.open(path) as opened:
        whole = opened.convert('RGB')
    red, green, blue = whole.split()
    backdrop = ImageChops.multiply(ImageChops.multiply(red.point(lambda v: 255 if v >= 180 else 0), green.point(lambda v: 255 if v <= 80 else 0)),
                                   blue.point(lambda v: 255 if v >= 180 else 0))
    box = ImageChops.invert(backdrop).getbbox()
    if not box:
        raise ValueError('그림에 지도가 없습니다.')
    left, top, right, bottom = box
    if left <= 0 or top <= 0 or right >= whole.width or bottom >= whole.height:
        raise ValueError('지도가 그림 가장자리에서 잘렸습니다. 다시 찍습니다.')
    scale = (right - left) / want[0]
    if not 0.5 <= scale <= 4 or abs((bottom - top) / want[1] - scale) > 0.02 * scale:
        raise ValueError('그림의 가로세로 비율이 지도와 다릅니다. 다른 창이 겹쳤을 수 있으니 다시 찍습니다.')
    cut = whole.crop((left + 1, top + 1, right - 1, bottom - 1))   # 바탕색과 섞인 테두리 한 줄은 버린다
    if cut.width > PICTURE_WIDTH:
        cut = cut.resize((PICTURE_WIDTH, round(cut.height * PICTURE_WIDTH / cut.width)), Image.LANCZOS)
    packed = io.BytesIO()
    cut.save(packed, 'WEBP', quality=PICTURE_QUALITY, method=6)
    return {**meta, 'width': cut.width, 'height': cut.height, 'data': 'data:image/webp;base64,' + base64.b64encode(packed.getvalue()).decode()}


def read_meta(text):
    """--meta 값: JSON 글 그대로이거나 그 글이 든 파일 경로."""
    text = str(text or '').strip()
    if text and not text.startswith('{') and Path(text).is_file():
        text = Path(text).read_text(encoding='utf-8').strip()
    try:
        return json.loads(text[text.index('{'):])
    except ValueError:
        raise ValueError('지도 정보(--meta)를 읽지 못했습니다.') from None


def webp_size(raw):
    """WebP 머리글에서 가로·세로를 읽는다. 파일이 잘렸으면 알린다."""
    if len(raw) < 30 or raw[:4] != b'RIFF' or raw[8:12] != b'WEBP':
        raise ValueError('WebP 그림이 아닙니다.')
    if int.from_bytes(raw[4:8], 'little') + 8 > len(raw):
        raise ValueError('그림이 잘렸습니다.')
    chunk = raw[12:16]
    if chunk == b'VP8X':
        return 1 + int.from_bytes(raw[24:27], 'little'), 1 + int.from_bytes(raw[27:30], 'little')
    if chunk == b'VP8 ':
        return int.from_bytes(raw[26:28], 'little') & 0x3fff, int.from_bytes(raw[28:30], 'little') & 0x3fff
    if chunk == b'VP8L':
        bits = int.from_bytes(raw[21:25], 'little')
        return (bits & 0x3fff) + 1, ((bits >> 14) & 0x3fff) + 1
    raise ValueError('WebP 그림의 형식을 알 수 없습니다.')


def session_window(us_day):
    """그 미국 거래일의 지도가 화면에 떠 있는 동안: 장 마감 15분 뒤부터 다음 평일 개장 직전까지(뉴욕 시간)."""
    day = date.fromisoformat(us_day)
    following = day + timedelta(days=1)
    while following.weekday() >= 5:
        following += timedelta(days=1)
    return datetime.combine(day, time(16, 15), NEW_YORK), datetime.combine(following, time(9, 25), NEW_YORK)


def md(day):
    return f'{int(day[5:7])}/{int(day[8:10])}'


def captured_time(text):
    found = re.match(r'(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})', str(text or ''))
    if not found:
        raise ValueError('캡처 시각이 없습니다.')
    return datetime.fromisoformat(f'{found.group(1)}T{found.group(2)}:{found.group(3)}:00').replace(tzinfo=timezone.utc)


def attach(result, brief, root=ROOT):
    """캡처 자료를 검사해 그림을 쓰고 brief['map'] 을 채운다. 돌려주는 값은 그 map 칸이다."""
    if result.get('error'):
        raise ValueError(f'지도 화면에서 그림을 읽지 못했습니다: {result["error"]}')
    url = urlparse(str(result.get('url') or ''))
    if url.scheme != 'https' or url.hostname not in ('finviz.com', 'www.finviz.com') or not url.path.startswith('/map'):
        raise ValueError('FINVIZ 지도 화면에서 캡처한 것이 아닙니다.')
    which = (parse_qs(url.query).get('t') or ['sec'])[0]
    if which not in MAPS:
        raise ValueError(f'준비되지 않은 지도 종류입니다: {which}')
    us_day, report_day = brief['us_trade_date'], brief['report_date']
    date.fromisoformat(report_day)
    taken = captured_time(result.get('captured_at'))
    opens, closes = session_window(us_day)
    if not opens <= taken < closes:
        raise ValueError(f'캡처 시각이 미국 {us_day} 장 마감 뒤(다음 개장 전)가 아닙니다.')
    data = str(result.get('data') or '')
    if not data.startswith('data:image/webp;base64,'):
        raise ValueError('그림 자료가 없습니다.')
    raw = base64.b64decode(data.split(',', 1)[1], validate=True)
    width, height = webp_size(raw)
    if (width, height) != (result.get('width'), result.get('height')):
        raise ValueError('그림 크기가 캡처할 때 적힌 값과 다릅니다.')
    if width < MIN_WIDTH or height < MIN_HEIGHT:
        raise ValueError(f'그림이 너무 작습니다({width}x{height}). 화면 크기를 1600x1000으로 맞추고 다시 캡처합니다.')
    if not MIN_BYTES <= len(raw) <= MAX_BYTES:
        raise ValueError(f'그림 파일 크기가 맞지 않습니다({len(raw)}바이트).')
    image = f'briefs/maps/{report_day}.webp'
    target = Path(root) / image
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_bytes(raw)
    link = f'https://finviz.com/map.ashx?t={which}'
    brief['map'] = {'image': image, 'width': width, 'height': height, 'name': MAPS[which], 'source': 'FINVIZ',
                    'link': link, 'trade_date': us_day, 'captured': taken.astimezone(SEOUL).strftime('%Y-%m-%d %H:%M')}
    # 맨 아래 "기준과 출처"에도 한 줄 적는다(다시 붙여도 한 줄만 남는다).
    sources = [s for s in brief.get('sources') or [] if s.get('name') != 'FINVIZ']
    brief['sources'] = sources + [{'name': 'FINVIZ', 'what': f'{MAPS[which]} 지도 그림({md(us_day)} 종가 기준, 브라우저 화면 캡처)', 'url': link}]
    return brief['map']


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest='command', required=True)
    a = sub.add_parser('attach')
    a.add_argument('--result', help='도구가 저장한 캡처 결과 파일(map_capture.js)')
    a.add_argument('--picture', help='도구가 찍어 준 그림 파일(map_capture_repl.js)')
    a.add_argument('--meta', help="그림과 함께 인쇄된 MAP_META JSON 한 줄(또는 그 글이 든 파일)")
    a.add_argument('--brief', required=True)
    args = parser.parse_args(argv)
    if bool(args.result) == bool(args.picture) or (args.picture and not args.meta):
        parser.error('--result 하나만 주거나, --picture 와 --meta 를 함께 준다.')
    brief = json.loads(Path(args.brief).read_text(encoding='utf-8'))
    try:
        result = picture_result(args.picture, read_meta(args.meta)) if args.picture else read_result(args.result)
        added = attach(result, brief, root=ROOT)
    except (ValueError, KeyError, OSError) as error:
        print(f'지도를 붙이지 못했습니다: {error}')
        return 1
    Path(args.brief).write_text(json.dumps(brief, ensure_ascii=False, indent=1) + '\n', encoding='utf-8')
    size = (ROOT / added['image']).stat().st_size
    print(f'지도: {added["image"]} ({added["width"]}x{added["height"]}, {size // 1000}KB) · {added["name"]} · 캡처 {added["captured"]}(한국시간)')
    return 0


if __name__ == '__main__':
    sys.exit(main())
