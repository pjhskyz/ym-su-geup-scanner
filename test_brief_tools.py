import json
import subprocess
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest import mock

from brief_tools import build_brief as B
from brief_tools import collect_quotes as C
from brief_tools import noon_brief as N

ROOT = Path(__file__).resolve().parent
QUOTES = (ROOT / 'brief_tools' / 'fixtures' / 'quotes_2026-12-01.txt').read_text(encoding='utf-8')
UNIVERSE = B.load(ROOT / 'brief_universe.json')
THEMES = B.load(ROOT / 'brief_themes.json')
SAMPLE = B.load(ROOT / 'briefs' / '2026-12-02.json')


def scan_stub():
    """견본에 적힌 한국 종목 숫자로 수급 자료 모양을 흉내 낸다."""
    rows, details = [], {}
    for theme in SAMPLE['korea']['themes']:
        for s in theme['stocks']:
            row = [None] * 28
            row[0], row[20], row[21], row[23] = s['name'], s['d1'], s['d5'], s['code']
            rows.append(row)
            details[s['code']] = {'net_won': {'inst': s['inst'], 'frgn': s['frgn']}}
    return {'asof': '20261201', 'rows': rows, 'rank_details': details}


class Dates(unittest.TestCase):
    def test_expected_us_day_is_previous_weekday(self):
        self.assertEqual(B.expected_us_day('2026-12-02'), '2026-12-01')   # 수요일 아침 → 화요일 장
        self.assertEqual(B.expected_us_day('2026-12-05'), '2026-12-04')   # 토요일 아침 → 금요일 장
        self.assertEqual(B.expected_us_day('2026-12-07'), '2026-12-04')   # 월요일 아침 → 금요일 장
        self.assertEqual(B.md('2026-12-01'), '12/1')


class Parse(unittest.TestCase):
    def test_parses_all_chunks(self):
        quotes, errors = B.parse_quotes(QUOTES, '2026-12-01')
        self.assertEqual(len(quotes), 150)
        self.assertEqual(errors, {})
        self.assertEqual(quotes['^GSPC']['d1'], 0.81)
        self.assertEqual(quotes['CL=F']['c'], 86.41)          # 파일에는 CL_F 로 적힌다
        self.assertIsNone(quotes['^SOX']['volx'])
        # 브라우저 수집 때는 러셀 2000 지수(^RUT)를, 지금 목록은 같은 자리에 ETF(IWM)를 쓴다.
        self.assertEqual(set(B.all_symbols(UNIVERSE)) - {'IWM'}, set(quotes) - {'^RUT'})

    def test_stops_on_wrong_day_missing_cut_or_changed(self):
        with self.assertRaisesRegex(ValueError, '기대한 날짜'):
            B.parse_quotes(QUOTES, '2026-12-02')
        without_last = QUOTES[:QUOTES.index('#9/9')]
        with self.assertRaisesRegex(ValueError, '빠졌습니다'):
            B.parse_quotes(without_last, '2026-12-01')
        lines = QUOTES.splitlines()
        with self.assertRaisesRegex(ValueError, '잘렸습니다'):
            B.parse_quotes('\n'.join(lines[:5] + lines[6:]), '2026-12-01')
        with self.assertRaisesRegex(ValueError, '검사합'):
            B.parse_quotes(QUOTES.replace('^GSPC 7404.2002', '^GSPC 7404.2020'), '2026-12-01')
        with self.assertRaisesRegex(ValueError, '머리줄'):
            B.parse_quotes('SPY 1 1 1130 1 1 1', '2026-12-01')

    def test_error_lines_are_reported_not_used(self):
        body = 'SPY ERR nodate 20261125'
        text = f'#1/1 20261201 1 {B.checksum(body)}\n{body}'
        quotes, errors = B.parse_quotes(text, '2026-12-01')
        self.assertEqual(quotes, {})
        self.assertEqual(errors, {'SPY': 'nodate 20261125'})


class Draft(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.draft = B.build_draft('2026-12-02', '2026-12-01', QUOTES, UNIVERSE, THEMES, scan_stub(), B.load(ROOT / 'etf_data.json'))

    def test_numbers_match_the_checked_sample(self):
        sample = {f['id']: f for f in SAMPLE['figures']}
        for f in self.draft['figures']:
            if f['value'] is not None:
                for key in ('value', 'change', 'pct', 'change_unit'):
                    self.assertEqual(f[key], sample[f['id']][key], (f['id'], key))
        self.assertEqual(self.draft['sectors']['rows'], SAMPLE['sectors']['rows'])
        self.assertEqual(self.draft['themes']['etfs'], SAMPLE['themes']['etfs'])
        for side in ('up', 'down'):
            pick = lambda rows: [(m['ticker'], m['close'], m['pct'], m['volx']) for m in rows]
            self.assertEqual(pick(self.draft['movers'][side]), pick(SAMPLE['movers'][side]))
        by_id = {t['id']: t for t in self.draft['korea']['themes']}
        for theme in SAMPLE['korea']['themes']:
            self.assertEqual(by_id[theme['id']]['stocks'], theme['stocks'])

    def test_text_is_left_for_the_writer_and_unknown_values_are_empty(self):
        self.assertEqual(self.draft['title'], '')
        self.assertEqual(self.draft['summary'], [])
        self.assertTrue(all(m['why'] == '' for m in self.draft['movers']['up']))
        unknown = {f['id'] for f in self.draft['figures'] if f['value'] is None}
        self.assertEqual(unknown, {'krw', 'k200f'})
        self.assertEqual(self.draft['kr_trade_date'], '2026-12-01')
        self.assertEqual(self.draft['_extras']['동일가중 S&P 500(RSP) 등락률'], 0.41)
        self.assertIn('미국 관련 종목 등락률', self.draft['korea']['themes'][0]['_us_facts'])

    def test_missing_index_stops_the_draft(self):
        broken = '\n'.join(line for line in QUOTES.splitlines() if not line.startswith('XLK '))
        with self.assertRaises(ValueError):
            B.build_draft('2026-12-02', '2026-12-01', broken, UNIVERSE, THEMES, scan_stub(), B.load(ROOT / 'etf_data.json'))


def naver_rows(closes, start='2026-10-01'):
    """네이버 일별 시세 모양(최신순, 쉼표 든 문자열)."""
    from datetime import date, timedelta
    day, out = date.fromisoformat(start), []
    for close in closes:
        while day.weekday() >= 5:
            day += timedelta(days=1)
        out.append({'localTradedAt': day.isoformat() + 'T16:00:00-05:00', 'closePrice': f'{close:,.2f}'})
        day += timedelta(days=1)
    return list(reversed(out))


class Collect(unittest.TestCase):
    def test_closes_and_summary(self):
        items = naver_rows([100 + i for i in range(30)])
        rows = C.closes(items)
        self.assertEqual(rows[0], ('2026-10-01', 100.0))
        last_day = rows[-1][0]
        volumes = {day: 1000 for day, _ in rows}
        volumes[last_day] = 2500
        got = C.summarize(rows, last_day, volumes)
        self.assertEqual(got['c'], 129.0)
        self.assertEqual(got['pc'], 128.0)
        self.assertEqual(got['d5'], round((129 / 124 - 1) * 100, 2))
        self.assertEqual(got['d20'], round((129 / 109 - 1) * 100, 2))
        self.assertEqual(got['volx'], 2.5)
        self.assertIsNone(C.summarize(rows, last_day)['volx'])
        with self.assertRaises(C.NoSession):
            C.summarize(rows, '2026-12-25')
        self.assertEqual(C.closes([{'localTradedAt': '2026-12-02', 'closePrice': '1,327.50'}]), [('2026-12-02', 1327.5)])

    def test_resolve_needs_exact_us_match(self):
        answer = {'items': [{'code': 'XMTR', 'reutersCode': 'XMTR.O', 'nationCode': 'USA'}, {'code': 'XOM', 'reutersCode': 'XOM', 'nationCode': 'USA'}]}
        self.assertEqual(C.resolve('XOM', lambda url: answer), 'XOM')
        with self.assertRaises(LookupError):
            C.resolve('XO', lambda url: answer)

    def fake(self, closes_by_code, missing=()):
        def getter(url):
            if 'ac.stock.naver.com' in url:
                symbol = url.rsplit('q=', 1)[1]
                return {'items': [{'code': symbol, 'reutersCode': symbol + '.O', 'nationCode': 'USA'}]}
            if '/chart/' in url:
                return [{'localDate': row['localTradedAt'][:10].replace('-', ''), 'accumulatedTradingVolume': 1000} for row in naver_rows([1] * 45)]
            if any(m in url for m in missing):
                return naver_rows([50 + i for i in range(40)])
            return naver_rows([50 + i for i in range(45)])
        return getter

    def test_build_collects_everything_without_a_browser(self):
        day = C.closes(naver_rows([1] * 45))[-1][0]
        data = C.build('2026-12-03', day, UNIVERSE, getter=self.fake({}), pause=lambda s: None)
        self.assertEqual(data['status'], 'ok')
        self.assertEqual(data['count'], len(B.all_symbols(UNIVERSE)))
        self.assertEqual(data['errors'], {})
        self.assertEqual(data['codes']['BRK-B'], 'BRKb')           # 예외 목록
        self.assertEqual(data['codes']['NVDA'], 'NVDA.O')          # 자동으로 찾은 코드
        self.assertEqual(data['volume_count'], len(UNIVERSE['stocks']))
        self.assertTrue(data['fx'])
        quotes, errors, extra = B.quotes_from_json(data, day)
        self.assertEqual(len(quotes), data['count'])
        self.assertEqual(quotes['^GSPC']['d1'], round((94 / 93 - 1) * 100, 2))

    def test_current_quote_stands_in_for_a_late_daily_bar(self):
        every = C.closes(naver_rows([20 + i for i in range(11)]))
        day, rows = every[-1][0], every[:-1]                       # 그 거래일 일봉만 아직 없다
        now = {'localTradedAt': day + 'T16:15:01-05:00', 'closePrice': '27.50', 'compareToPreviousClosePrice': '-1.50'}
        got = C.current(now, day, rows)
        self.assertEqual((got['c'], got['pc'], got['pd']), (27.5, 29.0, rows[-1][0][5:].replace('-', '')))
        self.assertEqual(got['d5'], round((27.5 / rows[-5][1] - 1) * 100, 2))
        self.assertTrue(got['now'])
        with self.assertRaises(C.NoSession):                       # 현재가가 전날 것
            C.current(dict(now, localTradedAt=rows[-1][0] + 'T16:15:01-05:00'), day, rows)
        with self.assertRaises(C.NoSession):                       # 전일 대비가 목록의 전일 종가와 어긋남
            C.current(dict(now, compareToPreviousClosePrice='-0.50'), day, rows)
        with self.assertRaises(C.NoSession):                       # 목록의 마지막 날이 너무 오래됨
            C.current(now, day, rows[:3])

    def test_current_quote_without_a_price_list_uses_the_stated_previous_close(self):
        every = C.closes(naver_rows([1] * 6))
        day, before = every[-1][0], every[-2][0]
        info = lambda d: [{'code': 'lastClosePrice', 'key': '전일', 'keyDesc': d.replace('-', '.') + '.', 'value': '78.34'}]
        now = {'localTradedAt': day + 'T15:20:00-06:00', 'closePrice': '81.17', 'fluctuations': '-', 'marketIndexTotalInfos': info(before)}
        got = C.current(now, day)
        self.assertEqual((got['c'], got['pc'], got['pd'], got['d5'], got['now']), (81.17, 78.34, before[5:].replace('-', ''), None, True))
        with self.assertRaises(C.NoSession):                       # "전일" 칸이 이미 그 거래일로 넘어감
            C.current(dict(now, marketIndexTotalInfos=info(day)), day)
        with self.assertRaises(C.NoSession):
            C.current(dict(now, marketIndexTotalInfos=[]), day)

    def test_build_fills_late_side_quotes_from_the_current_quote_and_says_so(self):
        every = C.closes(naver_rows([50 + i for i in range(45)]))
        day, before = every[-1][0], every[-2][0]
        base = self.fake({})

        def getter(url):
            if 'index/.VIX/basic' in url:
                return {'localTradedAt': day + 'T16:15:01-05:00', 'closePrice': '95.00', 'compareToPreviousClosePrice': '2.00'}
            if 'marketindex/energy/CLcv1/prices' in url:
                raise ConnectionError('http401')
            if 'marketindex/energy/CLcv1' in url:
                return {'localTradedAt': day + 'T15:20:00-06:00', 'closePrice': '81.17', 'fluctuations': '-',
                        'marketIndexTotalInfos': [{'code': 'lastClosePrice', 'keyDesc': before.replace('-', '.') + '.', 'value': '78.34'}]}
            if 'marketindex/bond/US10YT%3DRR/prices' in url or 'index/.VIX/price' in url:
                return naver_rows([50 + i for i in range(44)])      # 그 거래일 일봉이 아직 없다
            if 'marketindex/bond/US10YT%3DRR' in url:
                return {'localTradedAt': before + 'T17:04:35-05:00', 'closePrice': '4.9890', 'fluctuations': '0.0943'}   # 현재가도 전날 것
            return base(url)

        data = C.build('2026-12-03', day, UNIVERSE, getter=getter, pause=lambda s: None)
        self.assertEqual(data['status'], 'ok')
        self.assertEqual(data['now'], ['CL=F', '^VIX'])
        self.assertEqual(data['errors'], {'^TNX': 'nodate ' + before})
        quotes, errors, extra = B.quotes_from_json(data, day)
        figures = {f['id']: f for f in B.figures(UNIVERSE, quotes, day)}
        self.assertEqual((figures['vix']['value'], figures['vix']['change'], figures['vix']['status']), (95.0, 2.0, 'quoted'))
        self.assertIn('현재가 · 일별 종가 아님', figures['vix']['note'])
        self.assertEqual((figures['wti']['value'], figures['wti']['status']), (81.17, 'quoted'))
        self.assertIn('정산가 아님', figures['wti']['note'])
        self.assertEqual(figures['dxy']['status'], 'verified')
        self.assertEqual(figures['spx']['status'], 'verified')
        self.assertNotIn('tnx', figures)

    def test_a_missing_main_index_never_falls_back_to_a_current_quote(self):
        day = C.closes(naver_rows([1] * 45))[-1][0]
        seen = []
        base = self.fake({}, missing=('index/.IXIC',))

        def getter(url):
            seen.append(url)
            return base(url)

        data = C.build('2026-12-03', day, UNIVERSE, getter=getter, pause=lambda s: None)
        self.assertTrue(data['errors']['^IXIC'].startswith('nodate'))
        self.assertEqual(data['now'], [])
        self.assertFalse([u for u in seen if 'index/.IXIC/basic' in u])

    def test_holiday_is_reported_as_no_session(self):
        day = C.closes(naver_rows([1] * 45))[-1][0]
        data = C.build('2026-12-03', day, UNIVERSE, getter=self.fake({}, missing=('index/.INX',)), pause=lambda s: None)
        self.assertEqual(data['status'], 'no_session')
        with self.assertRaisesRegex(ValueError, '미국 휴장'):
            B.quotes_from_json(data, day)

    def test_stale_or_broken_file_stops_the_draft(self):
        real = B.load(ROOT / 'brief_quotes.json')
        with self.assertRaisesRegex(ValueError, '기대한 날짜'):
            B.quotes_from_json(real, '2099-01-01')
        with self.assertRaisesRegex(ValueError, '형식'):
            B.quotes_from_json({'schema_version': 2}, real['us_day'])


class ServerDraft(unittest.TestCase):
    def test_draft_from_server_file_fills_fx_and_names_the_source(self):
        real = B.load(ROOT / 'brief_quotes.json')
        scan = scan_stub()
        scan['asof'] = real['fx'][-2][0].replace('-', '')
        draft = B.build_draft('2026-12-03', real['us_day'], real, UNIVERSE, THEMES, scan, B.load(ROOT / 'etf_data.json'))
        figures = {f['id']: f for f in draft['figures']}
        self.assertEqual(figures['krw']['status'], 'verified')
        self.assertEqual(figures['krw']['value'], real['fx'][-2][1])
        self.assertIn('하나은행', figures['krw']['source'])
        self.assertIn('네이버', figures['spx']['source'])
        self.assertEqual(figures['rut']['change_unit'], '달러')
        self.assertEqual(len(draft['sectors']['rows']), 11)
        self.assertEqual(draft['sources'][0]['name'], '네이버 증권 해외 시세')
        self.assertTrue(all(m['volx'] is not None for m in draft['movers']['up']))


class Publish(unittest.TestCase):
    def test_writes_brief_and_keeps_index_sorted(self):
        with tempfile.TemporaryDirectory() as tmp:
            first = dict(SAMPLE, _note='초안용', sample=True)
            B.publish(first, root=tmp, check=False)
            later = dict(SAMPLE, id='2026-12-03', report_date='2026-12-03', us_trade_date='2026-12-02', title='다음 날')
            B.publish(later, root=tmp, check=False)
            B.publish(dict(later, title='다음 날(고침)'), root=tmp, check=False)
            index = B.load(Path(tmp) / 'briefs' / 'index.json')
            self.assertEqual([i['id'] for i in index['items']], ['2026-12-03', '2026-12-02'])
            self.assertEqual(index['items'][0]['title'], '다음 날(고침)')
            saved = B.load(Path(tmp) / 'briefs' / '2026-12-02.json')
            self.assertNotIn('_note', saved)
            self.assertNotIn('sample', saved)

    def test_strip_private_removes_nested_helper_fields(self):
        self.assertEqual(B.strip_private({'a': [{'_x': 1, 'b': 2}], '_c': 3}), {'a': [{'b': 2}]})

    def test_unfinished_draft_is_refused_and_nothing_is_left_behind(self):
        draft = B.build_draft('2026-12-02', '2026-12-01', QUOTES, UNIVERSE, THEMES, scan_stub(), B.load(ROOT / 'etf_data.json'))
        draft['id'] = draft['report_date'] = '2026-12-30'
        target = ROOT / 'briefs' / '2026-12-30.json'
        before = (ROOT / 'briefs' / 'index.json').read_text(encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '작성 규칙 검사'):
            B.publish(draft)
        self.assertFalse(target.exists())
        self.assertEqual((ROOT / 'briefs' / 'index.json').read_text(encoding='utf-8'), before)


# ---- 오전장 브리핑 ----
EOK = 1e8
NOON_STOCKS = {
    'KOSPI': [  # 코드, 이름, 종류, 등락률, 거래대금(억), 시가총액(억), 거래 상태
        ('005930', '삼성전자', 'stock', 2.0, 20000, 10000000, 'TRADING'),
        ('000660', 'SK하이닉스', 'stock', 3.0, 30000, 9000000, 'TRADING'),
        ('267260', 'HD현대일렉트릭', 'stock', 17.65, 2712, 209000, 'TRADING'),
        ('001440', '대한전선', 'stock', 16.42, 3758, 44000, 'TRADING'),
        ('278470', '에이피알', 'stock', -3.52, 892, 118000, 'TRADING'),
        ('229200', 'KODEX 코스닥150', 'etf', 29.0, 9000, 30000, 'TRADING'),      # ETF: 제외
        ('005935', '삼성전자우', 'stock', 25.0, 5000, 500000, 'TRADING'),          # 우선주: 제외
        ('111110', '멈춘종목', 'stock', -20.0, 900, 90000, 'HALT'),               # 거래정지: 제외
        ('222220', '작은급등주', 'stock', 29.9, 900, 1000, 'TRADING'),             # 시가총액 미달: 특징주 제외
        ('333330', '한산한종목', 'stock', -9.0, 20, 90000, 'TRADING'),             # 거래대금 미달: 특징주 제외
    ],
    'KOSDAQ': [
        ('196170', '알테오젠', 'stock', -1.0, 467, 134000, 'TRADING'),
        ('456010', '아이씨티케이', 'stock', 29.96, 2335, 5263, 'TRADING'),
        ('444440', '엔에이치스팩99호', 'stock', 28.0, 800, 9000, 'TRADING'),       # 스팩: 제외
    ],
}
NOON_SECTORS = {'005930': 'IT', '000660': 'IT', '267260': '산업재', '001440': '산업재', '278470': '경기관련소비재',
                '196170': '건강관리', '456010': 'IT', '222220': '산업재', '333330': '금융'}


def noon_scan():
    rows = []
    for code, sector in NOON_SECTORS.items():
        row = [None] * 28
        row[1], row[23] = sector, code
        rows.append(row)
    return {'asof': '20261202', 'rows': rows, 'rank_details': {}}


def minute_items(day, first, last, until, start, end, high, low, high_at='10:30', low_at='09:05'):
    """1분 단위 지수 값의 가짜본. first~last 분(자정부터 센 분)의 줄을 만든다. 값은 시가(start)에서 until 분의 현재가(end)까지 곧게 움직이고,
    high_at·low_at 의 1분에 그날 고가·저가가 찍힌다."""
    at = lambda t: round(start + (end - start) * min(1, (t - first) / (until - first)), 2)
    rows = []
    for t in range(first, last + 1):
        clock, opened, closed = f'{t // 60:02d}:{t % 60:02d}', at(t), at(t + 1)
        rows.append({'localDateTime': f'{day.replace("-", "")}{clock.replace(":", "")}00', 'currentPrice': closed, 'openPrice': opened,
                     'highPrice': high if clock == high_at else max(opened, closed), 'lowPrice': low if clock == low_at else min(opened, closed),
                     'accumulatedTradingVolume': 100})
    return rows


def noon_getter(day='2026-12-03', clock='11:40:07', broken=(), status='OPEN', minutes=None):
    """네이버 증권 응답을 흉내 낸다. broken 에 든 글자가 주소에 있으면 실패한다.
    minutes: 1분 단위 지수 값을 바꿔 줄 때 쓴다(지수 코드 → 줄 목록)."""
    stamp = f'{day}T{clock}+09:00'

    def stock(row):
        code, name, kind, pct, value, cap, state = row
        return {'itemCode': code, 'stockName': name, 'stockEndType': kind, 'closePriceRaw': '10000', 'fluctuationsRatio': f'{pct:.2f}',
                'accumulatedTradingValueRaw': str(int(value * EOK)), 'marketValueRaw': str(int(cap * EOK)), 'tradeStopType': state}

    def index(code, value, change, pct):
        return {'itemCode': code, 'closePriceRaw': str(value), 'compareToPreviousClosePriceRaw': str(change), 'fluctuationsRatioRaw': str(pct),
                'openPriceRaw': str(value - change + 1), 'highPriceRaw': str(value + 5), 'lowPriceRaw': str(value - change - 1),
                'accumulatedTradingValueRaw': '8000000000000', 'marketStatus': status, 'localTradedAt': stamp}

    def get(url):
        if any(word in url for word in broken):
            raise ConnectionError('http503')
        if 'realtime/domestic/index' in url:
            return {'datas': [index('KOSPI', 5400.0, 51.14, 0.96), index('KOSDAQ', 740.0, 7.8, 1.07), index('KPI200', 840.0, 8.71, 1.05), index('FUT', 841.0, 10.2, 1.23)]}
        if 'chart/domestic/index/' in url:
            code = 'KOSPI' if '/KOSPI/' in url else 'KOSDAQ'
            if minutes is not None:
                return minutes[code]
            value, change = (5400.0, 51.14) if code == 'KOSPI' else (740.0, 7.8)
            now = min(int(clock[:2]) * 60 + int(clock[3:5]), 15 * 60 + 30)
            # 받는 사이에 1분이 더 지났고(오전장), 정규장이 끝난 뒤에도 같은 종가가 두 줄 더 온다(마감).
            return minute_items(day, 9 * 60, now + (2 if status == 'CLOSE' else 1), now, value - change + 1, value, value + 5, value - change - 1)
        for market, rows in NOON_STOCKS.items():
            if f'stocks/marketValue/{market}?' in url:
                return {'stocks': [stock(r) for r in rows] if 'page=1&' in url else [], 'totalCount': str(len(rows))}
        if 'index/KOSPI/price' in url or 'index/KOSDAQ/price' in url:
            rows = [('2026-12-04', '9.99', 'RISING'), (day, '0.96', 'RISING'), ('2026-12-02', '1.22', 'RISING'), ('2026-12-01', '0.50', 'FALLING'),
                    ('2026-11-30', '6.21', 'RISING'), ('2026-11-27', '4.34', 'RISING'), ('2026-11-26', '0.29', 'RISING')]
            return [{'localTradedAt': d, 'fluctuationsRatio': p, 'compareToPreviousPrice': {'name': n}} for d, p, n in rows]
        if '/disclosure' in url:
            if 'stock/267260/' in url:
                return [{'title': '에이치디현대일렉트릭(주) 주식선물ㆍ주식옵션 2단계 가격제한폭 확대요건 도달(상승)', 'datetime': f'{day}T10:16:00'},
                        {'title': '에이치디현대일렉트릭(주) 단일판매ㆍ공급계약체결', 'datetime': f'{day}T13:05:00'},
                        {'title': '에이치디현대일렉트릭(주) 타인에대한채무보증결정', 'datetime': '2026-11-09T06:52:00'}]
            if 'stock/278470/' in url:
                return [{'title': '(주)에이피알 자기주식취득결정', 'datetime': f'{day}T15:42:00'}]
            return []
        if '/integration' in url:
            return {'dealTrendInfo': {'bizdate': day.replace('-', ''), 'personalValue': '-7,000', 'foreignValue': '+350', 'institutionalValue': '+5,570'},
                    'programTrendInfo': {'indexTotalReal': '-316'},
                    'upDownStockInfo': {'upperCount': '2', 'riseCount': '600', 'lowerCount': '0', 'fallCount': '250', 'steadyCount': '40'}}
        if 'exchange/FX_USDKRW' in url:
            return {'exchangeInfo': {'closePrice': '1,321.50', 'fluctuations': '-6.00', 'fluctuationsRatio': '-0.45', 'degreeCount': 210, 'localTradedAt': stamp}}
        if 'bondList' in url:
            return {'result': [{'reutersCode': 'KR3YT=RR', 'closePrice': '3.7650', 'fluctuations': '0.0320', 'localTradedAt': stamp},
                               {'reutersCode': 'KR10YT=RR', 'closePrice': '3.9590', 'fluctuations': '-0.0100', 'localTradedAt': '2026-12-02T16:00:00+09:00'}]}
        if 'stocks/industry?' in url:
            return {'groups': [{'no': 306, 'name': '전기장비', 'totalCount': 35, 'changeRate': '11.57', 'riseCount': 28, 'fallCount': 3},
                               {'no': 266, 'name': '화장품', 'totalCount': 64, 'changeRate': '-1.43', 'riseCount': 25, 'fallCount': 33},
                               {'no': 1, 'name': '너무작은업종', 'totalCount': 2, 'changeRate': '20.00', 'riseCount': 2, 'fallCount': 0}], 'totalCount': '3'}
        if 'stocks/industry/306?' in url:
            return {'stocks': [{'itemCode': c} for c in ('222220', '267260', '001440', '005935')], 'totalCount': '4'}
        if 'stocks/industry/266?' in url:
            return {'stocks': [{'itemCode': '278470'}, {'itemCode': '333330'}], 'totalCount': '2'}
        if 'stocks/theme?' in url:
            return {'groups': [{'no': 426, 'name': '양자암호/양자컴퓨팅', 'totalCount': 26, 'changeRate': '12.61', 'riseCount': 24, 'fallCount': 2},
                               {'no': 9, 'name': '기업인수목적회사(SPAC)', 'totalCount': 68, 'changeRate': '-0.07', 'riseCount': 1, 'fallCount': 2}], 'totalCount': '2'}
        if 'stocks/theme/426?' in url:
            return {'stocks': [{'itemCode': '456010'}], 'totalCount': '1'}
        if 'research/company' in url:
            return [{'itemCode': '001440', 'itemName': '대한전선', 'title': '미국 전력망 &amp; 수주', 'brokerName': '가나증권', 'writeDate': day, 'endUrl': 'https://m.stock.naver.com/research/company/1'},
                    {'itemCode': '267260', 'itemName': 'HD현대일렉트릭', 'title': '증설 효과', 'brokerName': '다라증권', 'writeDate': day, 'endUrl': 'https://m.stock.naver.com/research/company/2'},
                    {'itemCode': '005930', 'itemName': '삼성전자', 'title': '어제 리포트', 'brokerName': '가나증권', 'writeDate': '2026-12-02', 'endUrl': 'https://m.stock.naver.com/research/company/3'}]
        if 'research/invest' in url:
            return [{'title': '12월 전략', 'brokerName': '가나증권', 'writeDate': day, 'endUrl': 'https://m.stock.naver.com/research/invest/1'}]
        if 'news/stock/267260' in url:
            return [{'items': [{'titleFull': '美 송전망 투자 기대에 전력기기株 급등', 'officeName': '가나일보', 'datetime': day.replace('-', '') + '1105',
                                'mobileNewsUrl': 'https://n.news.naver.com/mnews/article/001/1', 'body': '본문'}]},
                    {'items': [{'titleFull': '어제 기사', 'officeName': '가나일보', 'datetime': '202612021500', 'mobileNewsUrl': 'https://n.news.naver.com/mnews/article/001/0'}]}]
        if 'news/stock/' in url:
            return []
        if 'news/list' in url:
            return [{'tit': '코스피 상승 출발', 'ohnm': '가나일보', 'dt': day.replace('-', '') + '093000', 'oid': '001', 'aid': '9', 'subcontent': '요약'}]
        raise AssertionError('예상하지 못한 주소: ' + url)
    return get


def noon_snapshot(**kwargs):
    with mock.patch.object(N, 'MIN_STOCKS', 5):
        return N.build('2026-12-03', noon_getter(**kwargs), noon_scan(), THEMES, datetime(2026, 12, 3, 11, 40, 30, tzinfo=B.KST), pause=lambda s: None)


class NoonCollect(unittest.TestCase):
    def test_reads_text_numbers(self):
        self.assertEqual(N.num('15,576,308백만'), 15576308.0)
        self.assertEqual(N.num('+3,282'), 3282.0)
        self.assertEqual(N.num('-22,208'), -22208.0)
        self.assertIsNone(N.num(''))
        self.assertIsNone(N.num(None))
        self.assertEqual(N.count('1,357'), 1357)

    def test_snapshot_has_indices_internals_fx_and_bonds(self):
        snap = noon_snapshot()
        self.assertEqual((snap['status'], snap['asof'], snap['report_day'], snap['errors']), ('ok', '11:40', '2026-12-03', []))
        kospi = snap['indices']['kospi']
        self.assertEqual((kospi['value'], kospi['change'], kospi['pct'], kospi['prev']), (5400.0, 51.14, 0.96, 5348.86))
        self.assertEqual(snap['internals']['kospi'], {'day': '20261203', 'indiv': -7000.0, 'frgn': 350.0, 'inst': 5570.0, 'program': -316.0,
                                                      'up': 600, 'limit_up': 2, 'down': 250, 'limit_down': 0, 'flat': 40})
        self.assertEqual(snap['fx'], {'value': 1321.5, 'change': -6.0, 'pct': -0.45, 'round': 210, 'traded_at': '2026-12-03T11:40:07+09:00'})
        self.assertEqual(snap['bonds'], {'kr3y': {'value': 3.765, 'change_bp': 3.2}})   # 10년물은 오늘 값이 아니라 뺀다

    def test_movers_and_flow_use_common_stocks_only(self):
        snap = noon_snapshot()
        self.assertEqual([m['name'] for m in snap['movers']['up']], ['아이씨티케이', 'HD현대일렉트릭', '대한전선', 'SK하이닉스', '삼성전자'])
        self.assertEqual([m['name'] for m in snap['movers']['down']], ['에이피알', '알테오젠'])
        self.assertEqual(snap['movers']['up'][1]['sector'], '산업재')
        self.assertEqual(snap['movers']['up'][0]['market'], 'KOSDAQ')
        flow = [m['name'] for m in snap['flow']]
        self.assertEqual(flow[:4], ['SK하이닉스', '삼성전자', '대한전선', 'HD현대일렉트릭'])
        for excluded in ('KODEX 코스닥150', '삼성전자우', '멈춘종목', '엔에이치스팩99호'):
            self.assertNotIn(excluded, flow)
        self.assertEqual(snap['counts'], {'all': 13, 'common': 9})

    def test_sector_move_is_weighted_by_market_cap(self):
        rows = {r['name']: r for r in noon_snapshot()['sectors']}
        caps = {'267260': (209000, 17.65), '001440': (44000, 16.42), '222220': (1000, 29.9)}
        now = sum(c for c, _ in caps.values())
        prev = sum(c / (1 + p / 100) for c, p in caps.values())
        self.assertEqual(rows['산업재']['d1'], round((now / prev - 1) * 100, 2))
        self.assertEqual((rows['산업재']['up'], rows['산업재']['down']), (3, 0))
        self.assertEqual(rows['경기관련소비재']['d1'], -3.52)
        self.assertEqual([r['d1'] for r in rows.values()], sorted((r['d1'] for r in rows.values()), reverse=True))

    def test_groups_keep_sign_and_name_liquid_common_leaders(self):
        groups = noon_snapshot()['groups']
        up = groups['industry']['up']
        self.assertEqual([g['name'] for g in up], ['전기장비'])            # 종목이 너무 적은 업종은 뺀다
        self.assertEqual([l[1] for l in up[0]['leaders']], ['작은급등주', 'HD현대일렉트릭', '대한전선'])   # 우선주는 빠진다
        self.assertNotIn('no', up[0])
        down = groups['industry']['down']
        self.assertEqual([(g['name'], [l[1] for l in g['leaders']]) for g in down], [('화장품', [('에이피알')])])   # 거래대금 30억 미만은 빠진다
        self.assertEqual([g['name'] for g in groups['theme']['up']], ['양자암호/양자컴퓨팅'])
        self.assertEqual(groups['theme']['down'], [])                      # 스팩 묶음은 넣지 않는다

    def test_theme_rows_follow_the_theme_file(self):
        themes = {t['id']: t for t in noon_snapshot()['themes']}
        power = themes['power']
        self.assertEqual([s['name'] for s in power['stocks']], ['HD현대일렉트릭', '대한전선'])
        self.assertEqual(power['d1'], round((17.65 + 16.42) / 2, 2))
        self.assertEqual([s['name'] for s in themes['chip']['stocks']], ['삼성전자', 'SK하이닉스'])
        self.assertNotIn('robot', themes)                                  # 시세를 얻지 못한 테마는 넣지 않는다

    def test_reports_and_news_hints_are_todays_only(self):
        snap = noon_snapshot()
        self.assertEqual([(r['name'], r['broker'], r['title']) for r in snap['reports']['company']],
                         [('HD현대일렉트릭', '다라증권', '증설 효과'), ('대한전선', '가나증권', '미국 전력망 & 수주')])   # 시가총액 큰 순, 어제 것 제외
        self.assertEqual(snap['reports']['strategy'], [{'broker': '가나증권', 'title': '12월 전략', 'link': 'https://m.stock.naver.com/research/invest/1'}])
        self.assertEqual(snap['hints']['stock_news'], {'267260': [{'title': '美 송전망 투자 기대에 전력기기株 급등', 'office': '가나일보', 'time': '11:05',
                                                                   'link': 'https://n.news.naver.com/mnews/article/001/1', 'body': '본문'}]})
        self.assertEqual(snap['hints']['main_news'][0]['link'], 'https://n.news.naver.com/mnews/article/001/9')

    def test_closed_market_is_reported_as_no_session(self):
        snap = noon_snapshot(day='2026-12-02')
        self.assertEqual((snap['status'], snap['last_session']), ('no_session', '2026-12-02'))
        self.assertNotIn('movers', snap)
        with self.assertRaisesRegex(ValueError, '장이 열리지 않았습니다'):
            N.build_draft('2026-12-03', snap)

    def test_optional_data_failures_are_recorded_not_fatal(self):
        snap = noon_snapshot(broken=('FX_USDKRW', 'bondList', 'stocks/theme', 'research/', 'KOSDAQ/integration', 'news/'))
        self.assertEqual(snap['status'], 'ok')
        self.assertIsNone(snap['fx'])
        self.assertEqual((snap['bonds'], snap['groups']['theme'], snap['internals']['kosdaq']), ({}, {'up': [], 'down': []}, {}))
        self.assertEqual(snap['reports'], {'company': [], 'strategy': []})
        self.assertTrue(any(e.startswith('원/달러') for e in snap['errors']))
        self.assertEqual(len(snap['movers']['up']), 5)                     # 핵심 자료는 그대로다

    def test_missing_stock_list_stops_collection(self):
        with self.assertRaises(ConnectionError):
            noon_snapshot(broken=('stocks/marketValue/KOSPI',))
        with self.assertRaisesRegex(ConnectionError, '종목 목록이 부족'):
            N.build('2026-12-03', noon_getter(), noon_scan(), THEMES, datetime(2026, 12, 3, 11, 40, tzinfo=B.KST), pause=lambda s: None)


class NoonDraft(unittest.TestCase):
    def test_draft_fills_numbers_and_leaves_text_empty(self):
        morning = B.load(ROOT / 'briefs' / '2026-12-03.json')
        draft = N.build_draft('2026-12-03', noon_snapshot(), morning)
        self.assertEqual((draft['kind'], draft['id'], draft['asof'], draft['title']), ('kr-noon', '2026-12-03', '11:40', ''))
        self.assertEqual([f['id'] for f in draft['figures']], ['kospi', 'kosdaq', 'fut', 'usdkrw', 'kr3y'])
        self.assertIn('20분 지연', draft['figures'][2]['note'])
        self.assertEqual((draft['figures'][4]['change'], draft['figures'][4]['change_unit']), (3.2, 'bp'))
        self.assertEqual(draft['market']['rows'][0]['inst'], 5570.0)
        self.assertTrue(all(s['text'] == '' for s in draft['summary'] + draft['afternoon']))
        self.assertTrue(all(m['why'] == '' and 'cap' not in m for side in ('up', 'down') for m in draft['movers'][side]))
        self.assertEqual(draft['news'], {'market': []})
        self.assertEqual(draft['overnight']['text'], morning['title'])
        self.assertEqual(draft['calendar'], morning['calendar'])
        checks = {t['id']: t['check'] for t in morning['korea']['themes']}
        for row in draft['themes']['rows']:
            self.assertEqual(row.get('morning'), checks.get(row['id']))
        self.assertIn('HD현대일렉트릭', next(v for k, v in draft['_hints'].items() if k.startswith('특징주')))
        self.assertIn('11:40', draft['movers']['basis'])

    def test_draft_without_morning_brief_or_optional_data(self):
        snap = noon_snapshot(broken=('FX_USDKRW', 'bondList', '/integration'))
        draft = N.build_draft('2026-12-03', snap)
        self.assertNotIn('overnight', draft)
        self.assertEqual(draft['calendar'], [])
        self.assertEqual([f['id'] for f in draft['figures']], ['kospi', 'kosdaq', 'fut'])
        self.assertNotIn('inst', draft['market']['rows'][0])
        self.assertEqual(len(draft['unverified']), 3)                      # 못 얻은 값은 미확인 목록에 적힌다

    def test_stale_file_stops_the_draft(self):
        with self.assertRaisesRegex(ValueError, '수집을 다시 실행'):
            N.build_draft('2026-12-04', noon_snapshot())
        with self.assertRaisesRegex(ValueError, '형식'):
            N.build_draft('2026-12-03', {'schema_version': 2})

    def test_committed_snapshot_makes_a_valid_draft_shape(self):
        snap = B.load(ROOT / 'noon_quotes.json')
        draft = N.build_draft(snap['report_day'], snap)
        self.assertGreaterEqual(len(draft['sectors']['rows']), 5)
        self.assertLessEqual(len(draft['movers']['up']), N.MOVERS)
        self.assertEqual(len(draft['flow']['rows']), N.FLOW)


class NoonPublish(unittest.TestCase):
    def test_noon_brief_goes_to_its_own_folder_and_index(self):
        sample = B.load(ROOT / 'briefs' / 'noon' / '2026-12-03.json')
        with tempfile.TemporaryDirectory() as tmp:
            B.publish(dict(sample, _hints={'x': 1}), root=tmp, check=False)
            B.publish(dict(sample, id='2026-12-04', report_date='2026-12-04', asof='11:41', title='다음 날'), root=tmp, check=False)
            index = B.load(Path(tmp) / 'briefs' / 'noon' / 'index.json')
            self.assertEqual([(i['id'], i['asof']) for i in index['items']], [('2026-12-04', '11:41'), ('2026-12-03', '15:08')])
            self.assertNotIn('us_trade_date', index['items'][0])
            saved = B.load(Path(tmp) / 'briefs' / 'noon' / '2026-12-03.json')
            self.assertNotIn('_hints', saved)
            self.assertNotIn('sample', saved)
            self.assertFalse((Path(tmp) / 'briefs' / 'index.json').exists())      # 모닝 브리핑 목록은 건드리지 않는다

    def test_unfinished_noon_draft_is_refused_and_nothing_is_left_behind(self):
        draft = N.build_draft('2026-12-03', noon_snapshot())
        draft['id'] = draft['report_date'] = '2026-12-30'
        target = ROOT / 'briefs' / 'noon' / '2026-12-30.json'
        before = (ROOT / 'briefs' / 'noon' / 'index.json').read_text(encoding='utf-8')
        with self.assertRaisesRegex(ValueError, '작성 규칙 검사'):
            B.publish(draft)
        self.assertFalse(target.exists())
        self.assertEqual((ROOT / 'briefs' / 'noon' / 'index.json').read_text(encoding='utf-8'), before)


# ---- 마감 브리핑 ----
def close_snapshot(**kwargs):
    kwargs.setdefault('clock', '16:06:10')
    kwargs.setdefault('status', 'CLOSE')
    with mock.patch.object(N, 'MIN_STOCKS', 5):
        return N.build('2026-12-03', noon_getter(**kwargs), noon_scan(), THEMES, datetime(2026, 12, 3, 16, 6, 30, tzinfo=B.KST), pause=lambda s: None, edition='close')


# KRX 종가(스캐너가 16시에 받아 두는 자료)의 가짜본. 네이버 값과 일부러 다르게 둔다.
KRX_CLOSES = {   # 코드: 최근 6거래일 종가(맨 끝이 오늘)
    '005930': [180000, 185000, 190000, 192000, 195500, 201000],     # +2.81%
    '000660': [1200000, 1250000, 1280000, 1300000, 1291000, 1337000],
    '267260': [400000, 418000, 453000, 480000, 493000, 592000],     # +20.08% (네이버 가짜값 17.65)
    '001440': [18000, 19000, 20000, 20100, 20250, 23750],           # +17.28% (네이버 가짜값 16.42)
    '278470': [320000, 322000, 335000, 330000, 327000, 315500],     # -3.52%
    '196170': [190000, 191000, 189000, 190500, 189800, 193600],     # +2.00% (네이버 가짜값 -1.00)
    '456010': [16860, 21150, 23200, 28200, 27700, 36000],           # +29.96%
    '222220': [1000, 1000, 1000, 1000, 1000, 1299],
    '333330': [50000, 50000, 50000, 50000, 50000, 25000],           # 반 토막: 액면분할 같은 조정 → 공식 등락률을 쓴다
}
KRX_FLOWS = {   # 코드: [기관 일별, 외국인 일별] (백만 원)
    '005930': ([-45368, 8935, 290400], [100, 200, 300, 592880, 241440, 303343]),
    '000660': ([-10, -20, -30, -40, -50, -60, -60200], [5000, -28900]),
    '267260': ([7430, -7182, 3800], [2789, 5442, 27400]),
    '001440': ([100, 9300], [300, -15400]),
    '278470': ([-7500], [100, -12100]),
}


def close_stocks_data(day='20261203'):
    dates = ['20261126', '20261127', '20261130', '20261201', '20261202', day]
    return {'dates': dates, 'names': {}, 'updated': '2026-12-03 16:05',
            'c': {code: [closes, closes, closes, closes, [1] * len(closes)] for code, closes in KRX_CLOSES.items()},
            's': {code: [inst, frgn] for code, (inst, frgn) in KRX_FLOWS.items()}}


def close_scan(day='20261203'):
    names = {r[0]: r[1] for rows in NOON_STOCKS.values() for r in rows}
    caps = {r[0]: r[5] for rows in NOON_STOCKS.values() for r in rows}
    official = {'005930': 2.8, '000660': 3.6, '267260': 20.1, '001440': 17.3, '278470': -3.5, '196170': 2.0, '456010': 30.0, '222220': 29.9, '333330': 1.2}
    net = {'005930': (3033e8, 2904e8), '000660': (-289e8, -602e8), '267260': (274e8, 38e8), '001440': (-154e8, 93e8), '278470': (-121e8, -75e8)}
    rows, details = [], {}
    for code, sector in NOON_SECTORS.items():
        row = [None] * 28
        row[0], row[1], row[20], row[23] = names[code], sector, official[code], code
        rows.append(row)
        details[code] = {'cap_won': caps[code] * EOK, 'market': 'KOSPI'}
        if code in net:
            details[code]['net_won'] = {'frgn': net[code][0], 'inst': net[code][1]}
    return {'asof': day, 'updated': '2026-12-03T16:03:57+09:00', 'rows': rows, 'rank_details': details}


class CloseCollect(unittest.TestCase):
    def test_close_snapshot_waits_for_the_market_to_close(self):
        snap = close_snapshot(status='OPEN')
        self.assertEqual((snap['status'], snap['edition'], snap['market_status']), ('not_closed', 'close', 'OPEN'))
        with self.assertRaisesRegex(ValueError, '아직 장이 끝나지 않았습니다'):
            N.build_draft('2026-12-03', snap, edition='close')

    def test_close_snapshot_marks_the_regular_close_and_keeps_what_the_draft_needs(self):
        snap = close_snapshot()
        self.assertEqual((snap['status'], snap['edition'], snap['asof'], snap['errors']), ('ok', 'close', '15:30', []))   # 시간외 시각이 아니라 정규장 마감 시각
        self.assertEqual(snap['universe']['267260'], ['HD현대일렉트릭', 'KOSPI', 2712.0])
        self.assertEqual(snap['universe']['196170'], ['알테오젠', 'KOSDAQ', 467.0])
        self.assertNotIn('333330', snap['universe'])                       # 거래대금 30억 미만이고 관심 테마도 아니다
        for excluded in ('229200', '005935', '111110', '444440'):          # ETF·우선주·거래정지·스팩
            self.assertNotIn(excluded, snap['universe'])
        self.assertEqual(snap['groups']['industry']['up'][0]['codes'], ['222220', '267260', '001440'])   # 보통주 구성 종목
        self.assertEqual(snap['groups']['industry']['down'][0]['codes'], ['278470', '333330'])

    def test_index_history_ends_today_and_counts_the_streak(self):
        hist = close_snapshot()['history']
        self.assertEqual(hist['days'], ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'])   # 내일 날짜 줄은 버린다
        self.assertEqual(hist['indices']['kospi'], [4.34, 6.21, -0.5, 1.22, 0.96])                              # "하락" 표시는 음수로
        self.assertEqual(hist['streak'], {'kospi': 2, 'kosdaq': 2})

    def test_disclosures_are_todays_and_skip_exchange_notices(self):
        rows = close_snapshot()['disclosures']
        self.assertEqual([(r['name'], r['title'], r['time']) for r in rows],
                         [('HD현대일렉트릭', '에이치디현대일렉트릭(주) 단일판매ㆍ공급계약체결', '13:05'), ('에이피알', '(주)에이피알 자기주식취득결정', '15:42')])

    def test_noon_snapshot_has_no_close_only_parts(self):
        snap = noon_snapshot()
        for key in ('universe', 'history', 'disclosures'):
            self.assertNotIn(key, snap)
        self.assertNotIn('codes', snap['groups']['industry']['up'][0])
        with self.assertRaisesRegex(ValueError, '마감 브리핑용 수집 파일이 아닙니다'):
            N.build_draft('2026-12-03', snap, edition='close')
        with self.assertRaisesRegex(ValueError, '오전장 브리핑용 수집 파일이 아닙니다'):
            N.build_draft('2026-12-03', close_snapshot())


class KrxTable(unittest.TestCase):
    def test_close_to_close_change_and_five_day_history(self):
        krx = N.krx_table(close_stocks_data(), close_scan(), '2026-12-03')
        self.assertEqual(krx['days'], ['2026-11-27', '2026-11-30', '2026-12-01', '2026-12-02', '2026-12-03'])
        hd = krx['stocks']['267260']
        self.assertEqual((hd['price'], hd['pct']), (592000, 20.08))
        self.assertEqual(hd['days'], [4.5, 8.37, 5.96, 2.71, 20.08])
        self.assertEqual(krx['stocks']['005930']['pct'], 2.81)

    def test_adjusted_days_fall_back_to_the_official_change(self):
        krx = N.krx_table(close_stocks_data(), close_scan(), '2026-12-03')
        self.assertEqual(krx['stocks']['333330']['pct'], 1.2)              # 종가 비교는 -50%지만 KRX 공식 등락률은 +1.2%
        self.assertEqual(krx['stocks']['333330']['days'][-1], 1.2)
        self.assertEqual(krx['stocks']['456010']['pct'], 29.96)            # 반올림 차이(30.0)는 그대로 둔다
        self.assertIsNone(N.krx_table(close_stocks_data(), None, '2026-12-03')['stocks']['333330']['days'][-1] if '333330' in N.krx_table(close_stocks_data(), None, '2026-12-03')['stocks'] else None)

    def test_flow_streaks(self):
        krx = N.krx_table(close_stocks_data(), close_scan(), '2026-12-03')['stocks']
        self.assertEqual((krx['005930']['frgn_days'], krx['005930']['inst_days']), (6, 2))
        self.assertEqual((krx['000660']['inst_days'], krx['000660']['frgn_days']), (-7, -1))
        self.assertEqual((krx['456010']['frgn_days'], krx['456010']['inst_days']), (0, 0))
        self.assertEqual([N.run_length(x) for x in ([], [0], [1, -1, 0], [-2, 3, 4], [5, None, 6])], [0, 0, 0, 2, 1])

    def test_stale_price_file_is_not_used(self):
        self.assertIsNone(N.krx_table(close_stocks_data('20261202'), close_scan(), '2026-12-03'))
        self.assertIsNone(N.krx_table(None, close_scan(), '2026-12-03'))


class CloseDraft(unittest.TestCase):
    def draft(self, **kwargs):
        kwargs.setdefault('scan', close_scan())
        kwargs.setdefault('stocks_data', close_stocks_data())
        return N.build_draft('2026-12-03', close_snapshot(), B.load(ROOT / 'briefs' / '2026-12-03.json'), 'close', **kwargs)

    def test_stock_numbers_come_from_the_exchange_close_not_the_quote_site(self):
        d = self.draft()
        self.assertEqual((d['kind'], d['asof'], d['unverified']), ('kr-close', '15:30', []))
        up = [(m['name'], m['pct'], m['price']) for m in d['movers']['up']]
        self.assertEqual(up, [('아이씨티케이', 29.96, 36000), ('HD현대일렉트릭', 20.08, 592000), ('대한전선', 17.28, 23750), ('SK하이닉스', 3.56, 1337000),
                              ('삼성전자', 2.81, 201000), ('알테오젠', 2.0, 193600)])     # 알테오젠은 네이버 값으로는 하락이었다
        self.assertEqual([m['name'] for m in d['movers']['down']], ['에이피알'])
        self.assertEqual((d['movers']['up'][1]['frgn'], d['movers']['up'][1]['inst'], d['movers']['up'][1]['value']), (274e8, 38e8, 2712e8))
        self.assertNotIn('frgn', d['movers']['up'][0])                     # 수급 자료가 없는 종목에는 붙이지 않는다
        self.assertEqual([(r['name'], r['pct']) for r in d['flow']['rows'][:3]], [('SK하이닉스', 3.56), ('삼성전자', 2.81), ('대한전선', 17.28)])
        self.assertIn('KRX 정규장 종가 기준', d['movers']['basis'])
        self.assertIn('next', d)
        self.assertNotIn('afternoon', d)

    def test_sector_theme_and_group_moves_use_the_close(self):
        d = self.draft()
        sectors = {r['name']: r for r in d['sectors']['rows']}
        caps = {'267260': (209000, 20.08), '001440': (44000, 17.28), '222220': (1000, 29.9)}
        expect = round((sum(c for c, _ in caps.values()) / sum(c / (1 + p / 100) for c, p in caps.values()) - 1) * 100, 2)
        self.assertEqual((sectors['산업재']['d1'], sectors['산업재']['up']), (expect, 3))
        power = next(t for t in d['themes']['rows'] if t['id'] == 'power')
        self.assertEqual((power['d1'], [s['pct'] for s in power['stocks']]), (round((20.08 + 17.28) / 2, 2), [20.08, 17.28]))
        self.assertEqual(len(power['days']), 5)
        self.assertEqual(power['days'][-1], power['d1'])
        self.assertEqual(power['days'][0], round((4.5 + 5.56) / 2, 2))
        self.assertEqual(d['days'][-1], '2026-12-03')
        industry = d['groups']['industry']
        self.assertEqual([(g['name'], g['d1'], [l[1] for l in g['leaders']]) for g in industry['up']], [('전기장비', expect, ['작은급등주', 'HD현대일렉트릭', '대한전선'])])
        self.assertNotIn('codes', industry['up'][0])
        self.assertEqual(industry['down'], [])                             # 구성 종목이 3개 미만인 묶음은 뺀다
        self.assertEqual(d['market']['rows'][0]['days'], [4.34, 6.21, -0.5, 1.22, 0.96])
        self.assertEqual(d['market']['rows'][0]['streak'], 2)

    def test_flow_tables_rank_by_share_of_market_cap_and_carry_streaks(self):
        d = self.draft()
        flows = d['flows']
        # 순위는 순매수 금액 ÷ 시가총액. 금액으로는 삼성전자(3,033억)가 1위지만 비율로는 HD현대일렉트릭(274억 ÷ 20.9조)이 앞선다.
        self.assertEqual([(r['name'], r['frgn_ratio'], r['frgn'], r['frgn_days'], r['pct']) for r in flows['frgn']['buy']],
                         [('HD현대일렉트릭', 0.13, 274e8, 3, 20.08), ('삼성전자', 0.03, 3033e8, 6, 2.81)])
        self.assertEqual([(r['name'], r['frgn_ratio']) for r in flows['frgn']['sell']], [('대한전선', -0.35), ('에이피알', -0.1), ('SK하이닉스', 0.0)])
        self.assertEqual([(r['name'], r['inst_ratio']) for r in flows['inst']['buy']], [('대한전선', 0.21), ('삼성전자', 0.03), ('HD현대일렉트릭', 0.02)])
        self.assertEqual([(r['name'], r['inst_ratio'], r['inst_days']) for r in flows['inst']['sell']], [('에이피알', -0.06, -1), ('SK하이닉스', -0.01, -7)])
        self.assertEqual([r['name'] for r in flows['both']['buy']], ['HD현대일렉트릭', '삼성전자'])        # 두 비율의 합 순
        self.assertEqual([r['name'] for r in flows['both']['sell']], ['에이피알', 'SK하이닉스'])
        self.assertEqual(flows['frgn']['buy'][0]['cap'], 209000 * EOK)
        self.assertEqual(str(flows['frgn']['sell'][2]['frgn_ratio']), '0.0')                                # -0.0 으로 적지 않는다
        self.assertNotIn('by_code', flows)
        self.assertNotIn('by_amount', flows)
        self.assertIn('시가총액 대비 순매수 비율(순매수 금액 ÷ 시가총액)이 큰 순서', flows['basis'])
        self.assertNotIn('억 원 이상 종목 가운데', flows['basis'])                                          # 스캐너가 하한을 알려 주지 않으면 적지 않는다
        scan = close_scan()
        scan['metadata'] = {'universe': {'minimum_cap_won': 50_000_000_000}}
        self.assertIn('대상은 시가총액 500억 원 이상 종목 가운데 순매수(순매도)가 1억 원 이상인 종목입니다', self.draft(scan=scan)['flows']['basis'])

    def test_flow_tables_leave_out_amounts_under_100_million_won(self):
        def flows(change):
            scan = close_scan()
            change(scan['rank_details'])
            return self.draft(scan=scan)['flows']
        tiny = flows(lambda d: d['222220'].update(net_won={'frgn': 0.9e8, 'inst': 0.99e8}))               # 시총 1,000억에 0.9억: 비율은 높지만 화면에 0억으로 보인다
        self.assertNotIn('작은급등주', [r['name'] for key in ('frgn', 'inst', 'both') for r in tiny[key]['buy']])
        edge = flows(lambda d: d['222220'].update(net_won={'frgn': 2e8, 'inst': 0.5e8}))                   # 외국인만 1억 이상(2억 ÷ 1,000억 = 0.2%)
        self.assertEqual(edge['frgn']['buy'][0]['name'], '작은급등주')
        self.assertNotIn('작은급등주', [r['name'] for r in edge['inst']['buy'] + edge['both']['buy']])     # 동반은 둘 다 1억 이상이어야 한다
        both = flows(lambda d: d['222220'].update(net_won={'frgn': 2e8, 'inst': 1e8}))                    # 딱 1억은 들어간다
        self.assertEqual([(r['name'], r['frgn_ratio'], r['inst_ratio']) for r in both['both']['buy']][0], ('작은급등주', 0.2, 0.1))
        nocap = flows(lambda d: d['267260'].pop('cap_won'))                                                # 시가총액을 모르면 순위에서 뺀다
        self.assertEqual([r['name'] for r in nocap['frgn']['buy']], ['삼성전자'])

    def test_amount_leaders_stay_available_for_writing(self):
        d = self.draft()
        hints = d['_hints']['수급 금액(억 원, 글 참고용 — 화면의 순위는 시가총액 대비 비율)']
        self.assertEqual(hints['외국인 순매수 금액 상위'], '삼성전자 +3,033억(6일째), HD현대일렉트릭 +274억(3일째)')
        self.assertEqual(hints['외국인 순매도 금액 상위'], 'SK하이닉스 -289억, 대한전선 -154억, 에이피알 -121억')
        self.assertTrue(hints['기관 순매도 금액 상위'].startswith('SK하이닉스 -602억(7일째)'))
        self.assertIn('HD현대일렉트릭 외국인 +274억(3일째)·기관 +38억', hints['테마 전력기기·데이터센터 전력'])
        scan = close_scan()
        scan['rank_details']['222220']['net_won'] = {'frgn': -0.2e8, 'inst': 0}
        self.assertEqual(N.flow_hints(N.scanner_flows(scan, '2026-12-03'), [{'name': '시험', 'stocks': [{'code': '222220'}]}])['테마 시험'], '작은급등주 외국인 0억·기관 0억')
        mover = next(m for side in ('up', 'down') for m in d['movers'][side] if m['name'] == 'HD현대일렉트릭')
        self.assertEqual((mover['frgn'], mover['inst']), (274e8, 38e8))                                    # 특징주의 순매수 금액은 그대로

    def test_versus_noon_needs_a_real_noon_brief_of_the_same_day(self):
        sample = B.load(ROOT / 'briefs' / 'noon' / '2026-12-03.json')
        self.assertNotIn('versus', self.draft(noon=sample))                # 견본과는 비교하지 않는다
        self.assertNotIn('versus', self.draft(noon=dict(sample, sample=False, report_date='2026-12-02')))
        real = {k: v for k, v in sample.items() if k != 'sample'}
        v = self.draft(noon=real)['versus']
        self.assertEqual(v['asof'], '15:08')
        self.assertEqual(v['index'][0], {'name': '코스피', 'noon': 5477.4, 'noon_pct': 2.4, 'close': 5400.0, 'close_pct': 0.96})
        self.assertIn({'name': '코스피 외국인', 'noon': 3854.0, 'close': 350.0}, v['investors'])
        gaps = [round(t['close_pct'] - t['noon_pct'], 2) for t in v['themes']]
        self.assertEqual(gaps, sorted(gaps, reverse=True))                 # 오전보다 많이 오른 순서
        self.assertEqual({t['name'] for t in v['themes']}, {'전력기기·데이터센터 전력', 'AI 반도체·메모리', '바이오', '화장품'})
        self.assertEqual(v['themes'][0]['name'], '전력기기·데이터센터 전력')
        self.assertEqual(len(v['points']), len(sample['afternoon']))

    def test_without_todays_exchange_files_it_falls_back_and_says_so(self):
        d = self.draft(scan=close_scan('20261202'), stocks_data=close_stocks_data('20261202'))
        self.assertNotIn('flows', d)
        self.assertEqual([m['name'] for m in d['movers']['up'][:3]], ['아이씨티케이', 'HD현대일렉트릭', '대한전선'])
        self.assertEqual(d['movers']['up'][1]['pct'], 17.65)               # 네이버 값
        self.assertNotIn('codes', d['groups']['industry']['up'][0])
        notes = ' '.join(d['unverified'])
        self.assertIn('네이버 증권 값', notes)
        self.assertIn('종목별 외국인·기관 순매수', notes)
        self.assertNotIn('days', d['themes']['rows'][0])
        self.assertEqual(d['days'][-1], '2026-12-03')                      # 지수 추이는 남는다

    def test_real_files_of_the_sample_day_make_a_consistent_draft(self):
        snap, scan, prices = B.load(ROOT / 'close_quotes.json'), B.load(ROOT / 'scanner_data.json'), B.load(ROOT / 'stocks_data.json')
        if not (scan['asof'] == prices['dates'][-1] == snap['report_day'].replace('-', '')):
            self.skipTest('저장소의 수집 파일과 스캐너 자료의 날짜가 다르다(다른 날 자료로 바뀐 뒤).')
        d = N.build_draft(snap['report_day'], snap, edition='close', scan=scan, stocks_data=prices)
        # 1분 단위 값이 들어오기 전에 만든 수집 파일이면 그래프가 빠졌다는 안내만 남는다.
        self.assertEqual([note for note in d['unverified'] if not note.startswith('지수 장중 흐름 그래프')], [])
        self.assertEqual('intraday' in d, bool((snap.get('intraday') or {}).get('kospi')))
        self.assertEqual(len(d['movers']['up']), N.MOVERS)
        self.assertEqual(len(d['flows']['frgn']['buy']), N.FLOW_BUY)


class ClosePublish(unittest.TestCase):
    def test_close_brief_goes_to_its_own_folder(self):
        sample = B.load(ROOT / 'briefs' / 'close' / '2026-12-03.json')
        with tempfile.TemporaryDirectory() as tmp:
            B.publish(sample, root=tmp, check=False)
            index = B.load(Path(tmp) / 'briefs' / 'close' / 'index.json')
            self.assertEqual([(i['id'], i['asof'], i['title']) for i in index['items']], [('2026-12-03', '15:30', sample['title'])])
            self.assertFalse((Path(tmp) / 'briefs' / 'noon').exists())
            self.assertFalse((Path(tmp) / 'briefs' / 'index.json').exists())

    def test_unfinished_close_draft_is_refused(self):
        draft = N.build_draft('2026-12-03', close_snapshot(), edition='close', scan=close_scan(), stocks_data=close_stocks_data())
        draft['id'] = draft['report_date'] = '2026-12-30'
        with self.assertRaisesRegex(ValueError, '작성 규칙 검사'):
            B.publish(draft)
        self.assertFalse((ROOT / 'briefs' / 'close' / '2026-12-30.json').exists())


# ---- 세부 업종 상하위 ----
def many_groups_getter(up=12, down=3):
    """업종이 여러 개인 가짜 응답: 오른 업종 up개, 내린 업종 down개. 구성 종목은 세 종목씩."""
    groups = [{'no': 100 + i, 'name': f'오른업종{i:02d}', 'totalCount': 9, 'changeRate': f'{20 - i:.2f}', 'riseCount': 7, 'fallCount': 2} for i in range(up)]
    groups += [{'no': 200 + i, 'name': f'내린업종{i:02d}', 'totalCount': 9, 'changeRate': f'{-1 - i:.2f}', 'riseCount': 2, 'fallCount': 7} for i in range(down)]
    calls = []

    def get(url):
        calls.append(url)
        if 'stocks/industry?' in url:
            return {'groups': groups, 'totalCount': str(len(groups))}
        if 'stocks/industry/' in url:
            return {'stocks': [{'itemCode': c} for c in ('267260', '001440', '278470')], 'totalCount': '3'}
        raise AssertionError(url)
    return get, calls


class IndustryGroups(unittest.TestCase):
    def by_code(self):
        return {s['code']: s for market, rows in NOON_STOCKS.items() for s in (N.stock_row(noon_getter()(f'{N.M}stocks/marketValue/{market}?page=1&pageSize=100')['stocks'][i], market) for i in range(len(rows)))}

    def test_noon_keeps_ten_each_side_and_fetches_only_those(self):
        get, calls = many_groups_getter()
        rows = N.group_rows(get, 'industry', self.by_code(), N.INDUSTRIES)
        self.assertEqual((N.INDUSTRIES, len(rows['up']), len(rows['down'])), (10, 10, 3))
        self.assertEqual([r['name'] for r in rows['up'][:2]], ['오른업종00', '오른업종01'])
        self.assertEqual([r['d1'] for r in rows['down']], [-3.0, -2.0, -1.0])           # 가장 많이 내린 것부터
        self.assertEqual(sum('stocks/industry/' in url for url in calls), 13)      # 고른 13개 업종의 구성 종목만 읽는다
        self.assertEqual([l[1] for l in rows['up'][0]['leaders']], ['HD현대일렉트릭', '대한전선'])
        self.assertEqual([l[1] for l in rows['down'][0]['leaders']], ['에이피알'])
        self.assertNotIn('codes', rows['up'][0])

    def test_close_keeps_every_industry_with_members(self):
        get, calls = many_groups_getter()
        rows = N.group_rows(get, 'industry', self.by_code(), None, keep_codes=True)
        self.assertEqual((len(rows['up']), len(rows['down'])), (12, 3))
        self.assertTrue(all(r['codes'] == ['267260', '001440', '278470'] for r in rows['up'] + rows['down']))

    def test_close_draft_ranks_all_industries_by_the_exchange_close_and_keeps_ten(self):
        snap = close_snapshot()
        codes = {'a': ['267260', '001440', '222220'], 'b': ['005930', '000660', '456010'], 'c': ['278470', '333330', '196170']}
        many = [{'name': f'업종{i:02d}', 'd1': 9.0, 'codes': codes['a' if i % 2 else 'b']} for i in range(12)] + [{'name': '화장품류', 'd1': 5.0, 'codes': codes['c']}]
        snap['groups']['industry'] = {'up': many, 'down': []}
        snap['groups']['theme'] = {'up': [{'name': f'테마{i}', 'd1': 3.0, 'codes': codes['a']} for i in range(7)], 'down': []}
        d = N.build_draft('2026-12-03', snap, edition='close', scan=close_scan(), stocks_data=close_stocks_data())
        industry = d['groups']['industry']
        self.assertEqual(len(industry['up']), N.INDUSTRIES)
        self.assertEqual(len(industry['all']), 13)                               # 전체 보기에는 모든 업종이 들어간다
        self.assertEqual(industry['all'][-1]['name'], '화장품류')
        self.assertTrue(all('codes' not in g and 'leaders' in g for g in industry['all']))
        self.assertTrue(all(l[2] < 0 for l in industry['all'][-1]['leaders']))     # 내린 업종의 대표 종목은 내린 종목
        self.assertEqual([g['d1'] for g in industry['up']], sorted((g['d1'] for g in industry['up']), reverse=True))
        self.assertEqual([g['name'] for g in industry['down']], ['화장품류'])      # 네이버 값으로는 오른 업종이었지만 종가로는 내렸다
        self.assertLess(industry['down'][0]['d1'], 0)
        self.assertEqual(len(d['groups']['theme']['up']), N.GROUPS)
        self.assertIn('시가총액 가중', d['groups']['basis'])
        self.assertIn('단순 평균', d['groups']['theme_basis'])
        self.assertIn('대분류(10개)', d['sectors']['basis'])

    def test_flat_industries_are_kept_when_everything_is_requested(self):
        get, _ = many_groups_getter(up=2, down=1)
        inner = get
        def with_flat(url):
            data = inner(url)
            if 'stocks/industry?' in url:
                data = {'groups': data['groups'] + [{'no': 300, 'name': '보합업종', 'totalCount': 6, 'changeRate': '0.00', 'riseCount': 3, 'fallCount': 3}], 'totalCount': '4'}
            return data
        rows = N.group_rows(with_flat, 'industry', self.by_code(), None)
        self.assertEqual([r['name'] for r in rows['flat']], ['보합업종'])
        self.assertEqual(rows['flat'][0]['leaders'], [])
        self.assertNotIn('flat', N.group_rows(with_flat, 'industry', self.by_code(), 10))   # 개수를 정해 받을 때는 상승·하락만

    def test_draft_gives_top_bottom_and_the_full_ranking(self):
        snap = noon_snapshot()
        snap['groups']['industry'] = {'up': [{'name': f'오른{i:02d}', 'd1': 20.0 - i, 'up': 5, 'down': 1, 'count': 6, 'leaders': []} for i in range(13)],
                                      'down': [{'name': f'내린{i:02d}', 'd1': -5.0 + i, 'up': 1, 'down': 5, 'count': 6, 'leaders': []} for i in range(4)],
                                      'flat': [{'name': '보합', 'd1': 0.0, 'up': 3, 'down': 3, 'count': 6, 'leaders': []}]}
        g = N.build_draft('2026-12-03', snap)['groups']['industry']
        self.assertEqual((len(g['up']), len(g['down']), len(g['all'])), (10, 4, 18))
        self.assertEqual([r['name'] for r in g['all'][:10]], [r['name'] for r in g['up']])
        self.assertEqual([r['d1'] for r in g['all']], sorted((r['d1'] for r in g['all']), reverse=True))
        self.assertEqual(g['all'][13]['name'], '보합')                       # 오른 13개 다음, 내린 것들 앞
        self.assertEqual([r['name'] for r in g['down']], ['내린00', '내린01', '내린02', '내린03'])   # 가장 많이 내린 것부터
        self.assertEqual(g['all'][-1]['name'], '내린00')

    def test_real_noon_collection_keeps_every_industry(self):
        snap = noon_snapshot()
        self.assertEqual(set(snap['groups']['industry']), {'up', 'down', 'flat'})
        self.assertEqual(set(snap['groups']['theme']), {'up', 'down'})
        d = N.build_draft('2026-12-03', snap)
        self.assertEqual([r['name'] for r in d['groups']['industry']['all']], ['전기장비', '화장품'])
        self.assertIn('전체 보기', d['groups']['basis'])

    def test_noon_draft_explains_both_lists(self):
        d = N.build_draft('2026-12-03', noon_snapshot())
        self.assertIn('등락률은 네이버 증권 집계', d['groups']['basis'])
        self.assertIn('테마 분류', d['groups']['theme_basis'])
        self.assertLessEqual(len(d['groups']['industry']['up']), N.INDUSTRIES)

    def test_fallback_without_exchange_files_trims_to_the_display_size(self):
        snap = close_snapshot()
        snap['groups']['industry'] = {'up': [{'name': f'업종{i:02d}', 'd1': 20.0 - i, 'codes': ['267260'], 'leaders': []} for i in range(14)], 'down': []}
        d = N.build_draft('2026-12-03', snap, edition='close', scan=close_scan('20261202'), stocks_data=close_stocks_data('20261202'))
        self.assertEqual(len(d['groups']['industry']['up']), N.INDUSTRIES)
        self.assertEqual(len(d['groups']['industry']['all']), 14)
        self.assertTrue(all('codes' not in g for g in d['groups']['industry']['all']))


if __name__ == '__main__':
    unittest.main()


# ---- 모닝 브리핑: 미국 증시 맵 ----
from brief_tools import brief_map as M   # noqa: E402


def webp_bytes(width=1600, height=744, size=60_000):
    """머리글만 맞는 WebP(VP8X) 바이트. 크기 검사에 쓰는 가로·세로와 전체 길이만 진짜다."""
    body = b'VP8X' + (10).to_bytes(4, 'little') + bytes(4) + (width - 1).to_bytes(3, 'little') + (height - 1).to_bytes(3, 'little')
    body += bytes(size - 12 - len(body))
    return b'RIFF' + (len(body) + 4).to_bytes(4, 'little') + b'WEBP' + body


def capture(raw=None, **changes):
    import base64
    raw = webp_bytes() if raw is None else raw
    data = {'schema': 1, 'kind': 'finviz-map', 'url': 'https://finviz.com/map?t=sec', 'title': 'S&P 500 Map', 'captured_at': '2026-12-01T21:58Z',
            'width': 1600, 'height': 744, 'data': 'data:image/webp;base64,' + base64.b64encode(raw).decode(), 'pad': 'A' * 50}
    data.update(changes)
    return data


class IntradayFlow(unittest.TestCase):
    """핵심 수치의 장중 흐름 그래프: 1분 단위 지수 값 → 개장부터 기준 시각까지의 선."""

    def test_minute_rows_keep_only_that_day_up_to_the_collection_time(self):
        items = [{'localDateTime': '20261203090100', 'currentPrice': '5,604.99', 'highPrice': 5614.26, 'lowPrice': 5604.99},   # 글자로 와도 읽는다
                 {'localDateTime': '20261203090000', 'currentPrice': 5607.8, 'highPrice': 5620.07, 'lowPrice': 5607.8},
                 {'localDateTime': '20261202152900', 'currentPrice': 5331.1, 'highPrice': 5331.1, 'lowPrice': 5331.1},        # 어제 줄
                 {'localDateTime': '20261203090200', 'currentPrice': None, 'highPrice': 5604.8, 'lowPrice': 5599.07},          # 값이 빈 줄
                 {'localDateTime': '20261203090300', 'currentPrice': 5605.34, 'highPrice': 5608.46, 'lowPrice': 5599.33},      # 수집 시각 뒤
                 {'localDateTime': 'x', 'currentPrice': 1, 'highPrice': 1, 'lowPrice': 1}]
        self.assertEqual(N.minute_bars(items, '2026-12-03', '09:02'), [['09:00', 5607.8, 5620.07, 5607.8], ['09:01', 5604.99, 5614.26, 5604.99]])
        self.assertEqual(N.minute_bars({'message': 'error'}, '2026-12-03', '09:02'), [])

    def test_noon_snapshot_keeps_minutes_up_to_the_collection_time(self):
        bars = noon_snapshot()['intraday']
        self.assertEqual((bars['kospi'][0][0], bars['kospi'][-1][0], len(bars['kospi']), len(bars['kosdaq'])), ('09:00', '11:40', 161, 161))   # 11:41 줄은 버린다

    def test_line_runs_from_the_open_to_the_headline_value(self):
        draft = N.build_draft('2026-12-03', noon_snapshot())
        kospi, kosdaq = draft['intraday']['rows']
        self.assertEqual((kospi['id'], kospi['name'], kospi['from'], kospi['to'], len(kospi['values'])), ('kospi', '코스피', '09:00', '11:40', 161))
        self.assertEqual((kospi['values'][0], kospi['values'][-1]), (5349.86, 5400.0))        # 첫 값은 시가, 마지막 값은 핵심 수치의 지수 값
        self.assertEqual(kospi['values'][1], round(5349.86 + (5400.0 - 5349.86) / 160, 2))     # 09:00 줄의 마지막 값이 09:01 의 값
        self.assertEqual((kospi['prev'], kospi['value'], kospi['change'], kospi['pct'], kospi['open_pct']), (5348.86, 5400.0, 51.14, 0.96, 0.02))
        self.assertEqual(kospi['high'], {'value': 5405.0, 'pct': 1.05, 'time': '10:30'})
        self.assertEqual(kospi['low'], {'value': 5347.86, 'pct': -0.02, 'time': '09:05'})
        self.assertEqual((kosdaq['id'], kosdaq['values'][0], kosdaq['values'][-1]), ('kosdaq', 733.2, 740.0))
        self.assertIn('11:40까지', draft['intraday']['basis'])
        self.assertIn('1분 단위', draft['sources'][0]['what'])
        self.assertEqual(draft['unverified'], [])
        hint = draft['_hints']['지수 장중 흐름(30분 간격, 괄호는 전일 종가 대비)']['코스피']
        self.assertTrue(hint.startswith('09:00 5,349.86(+0.02%) → 09:30 '))
        self.assertIn('→ 11:40 5,400.00(+0.96%) · 고가 5,405.00(+1.05%, 10:30) · 저가 5,347.86(-0.02%, 09:05) · 전일 종가 5,348.86', hint)

    def test_close_line_stops_at_the_regular_close(self):
        snap = close_snapshot()
        self.assertEqual(snap['intraday']['kospi'][-1][0], '15:32')                          # 수집 파일에는 받은 대로 둔다
        d = N.build_draft('2026-12-03', snap, edition='close', scan=close_scan(), stocks_data=close_stocks_data())
        kospi = d['intraday']['rows'][0]
        self.assertEqual((kospi['from'], kospi['to'], len(kospi['values']), kospi['values'][-1]), ('09:00', '15:30', 391, 5400.0))
        self.assertIn('정규장 마감까지', d['intraday']['basis'])
        self.assertEqual(d['unverified'], [])

    def test_late_open_day_runs_to_its_own_last_minute(self):
        snap = close_snapshot()
        for key, (value, change) in (('kospi', (5400.0, 51.14)), ('kosdaq', (740.0, 7.8))):   # 한 시간 늦게 열고 닫은 날
            items = minute_items('2026-12-03', 10 * 60, 16 * 60 + 30, 16 * 60 + 30, value - change + 1, value, value + 5, value - change - 1, '11:30', '10:05')
            snap['intraday'][key] = N.minute_bars(items, '2026-12-03', '23:59')
        kospi = N.intraday_rows(snap)[0]
        self.assertEqual((kospi['from'], kospi['to'], len(kospi['values']), kospi['high']['time']), ('10:00', '16:30', 391, '11:30'))

    def test_missing_minutes_drop_the_chart_and_say_so(self):
        snap = noon_snapshot(broken=('chart/domestic',))
        self.assertEqual(snap['intraday'], {'kospi': [], 'kosdaq': []})
        self.assertTrue(any(e.startswith('코스피 1분 단위 값') for e in snap['errors']))
        draft = N.build_draft('2026-12-03', snap)
        self.assertNotIn('intraday', draft)
        self.assertNotIn('1분 단위', draft['sources'][0]['what'])
        self.assertEqual(draft['unverified'], ['지수 장중 흐름 그래프: 코스피·코스닥 모두 1분 단위 값을 얻지 못해 넣지 않았습니다.'])
        self.assertFalse(any(key.startswith('지수 장중 흐름') for key in draft['_hints']))
        old = noon_snapshot()
        del old['intraday']                                                                  # 1분 단위 값을 받기 전에 만든 수집 파일
        self.assertNotIn('intraday', N.build_draft('2026-12-03', old))
        one = noon_snapshot()
        one['intraday']['kosdaq'] = one['intraday']['kosdaq'][:5]                            # 너무 적다
        draft = N.build_draft('2026-12-03', one)
        self.assertEqual([r['id'] for r in draft['intraday']['rows']], ['kospi'])
        self.assertEqual(draft['unverified'], ['지수 장중 흐름 그래프: 코스닥은 1분 단위 값을 얻지 못해 넣지 않았습니다.'])

    def test_doubtful_minutes_are_not_drawn(self):
        def rows(change):
            snap = noon_snapshot()
            change(snap['intraday']['kospi'])
            return [r['id'] for r in N.intraday_rows(snap)]
        self.assertEqual(rows(lambda bars: None), ['kospi', 'kosdaq'])
        self.assertEqual(rows(lambda bars: bars[50].__setitem__(1, 5500.0)), ['kosdaq'])     # 지수 고가보다 높은 값
        self.assertEqual(rows(lambda bars: bars[50].__setitem__(1, 5300.0)), ['kosdaq'])     # 지수 저가보다 낮은 값
        self.assertEqual(rows(lambda bars: bars.__delitem__(slice(60, 70))), ['kosdaq'])     # 10분이 비었다
        self.assertEqual(rows(lambda bars: bars.__delitem__(slice(-10, None))), ['kosdaq'])  # 끝 10분이 없다

    def test_short_gaps_stay_empty_and_unmatched_extremes_get_no_time(self):
        snap = noon_snapshot()
        del snap['intraday']['kospi'][60:62]                                                 # 10:00, 10:01 줄이 없다
        snap['intraday']['kospi'][30][2] = 5399.0                                            # 지수 고가(5,405)가 찍힌 줄이 없다
        for bar in snap['intraday']['kospi']:
            bar[2] = min(bar[2], 5400.0)
        kospi = N.intraday_rows(snap)[0]
        self.assertEqual(len(kospi['values']), 161)
        self.assertEqual((kospi['values'][61], kospi['values'][62]), (None, None))           # 10:01, 10:02 의 값
        self.assertIsNotNone(kospi['values'][63])
        self.assertEqual(kospi['high'], {'value': 5405.0, 'pct': 1.05})
        self.assertEqual(kospi['low']['time'], '09:05')

    def test_an_extreme_being_set_right_now_is_timed_at_the_collection_time(self):
        snap = noon_snapshot()                                                               # 수집하는 순간 저가를 새로 쓰는 중: 1분 단위 값에는 아직 없다
        snap['indices']['kosdaq'].update({'value': 731.2, 'change': -1.0, 'pct': -0.14})    # 지수 저가(731.2)가 곧 지금 값
        for bar in snap['intraday']['kosdaq']:
            bar[1], bar[3] = max(bar[1] - 8.0, 731.5), max(bar[3] - 8.0, 731.5)
        kosdaq = N.intraday_rows(snap)[1]
        self.assertEqual(kosdaq['low'], {'value': 731.2, 'pct': -0.14, 'time': '11:40'})
        self.assertEqual(kosdaq['values'][-1], 731.2)

    def test_drafts_with_the_chart_pass_the_writing_rules(self):
        for edition, snap, extra in (('noon', noon_snapshot(), {}), ('close', close_snapshot(), {'scan': close_scan(), 'stocks_data': close_stocks_data()})):
            draft = N.build_draft('2026-12-03', snap, edition=edition, **extra)
            self.assertEqual(len(draft['intraday']['rows']), 2)
            with tempfile.TemporaryDirectory() as folder:   # 글 칸이 빈 초안이라 다른 문제는 나오지만, 그래프 자료에는 문제가 없어야 한다
                B.dump(Path(folder) / 'draft.json', B.strip_private(draft))
                result = subprocess.run(['node', str(ROOT / 'brief_tools' / 'check.js'), str(Path(folder) / 'draft.json')], capture_output=True, text=True)
            self.assertIn('문제', result.stdout)
            self.assertNotIn('장중 흐름', result.stdout + result.stderr, edition)


class MarketMap(unittest.TestCase):
    def brief(self):
        return {'report_date': '2026-12-02', 'us_trade_date': '2026-12-01', 'sources': [{'name': '네이버 증권 해외 시세', 'what': '', 'url': ''}]}

    def test_saved_tool_result_is_unwrapped(self):
        # 브라우저 도구는 [{type, text}] 로 저장하고, text 는 JSON 글을 한 번 더 싼 뒤 꼬리말을 붙인다.
        inner = json.dumps(capture())
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'result.txt'
            path.write_text(json.dumps([{'type': 'text', 'text': json.dumps(inner) + '\n\n(captured at origin https://finviz.com)'}, {'type': 'text', 'text': 'Tab Context: ...'}]), encoding='utf-8')
            self.assertEqual(M.read_result(path)['width'], 1600)
            path.write_text(inner, encoding='utf-8')
            self.assertEqual(M.read_result(path)['kind'], 'finviz-map')
            path.write_text(json.dumps([{'type': 'text', 'text': 'no map here'}]), encoding='utf-8')
            with self.assertRaisesRegex(ValueError, '찾지 못했습니다'):
                M.read_result(path)

    def test_webp_header_gives_the_size_and_catches_a_cut_file(self):
        self.assertEqual(M.webp_size(webp_bytes(1600, 744)), (1600, 744))
        lossy = b'RIFF' + (40).to_bytes(4, 'little') + b'WEBPVP8 ' + bytes(10) + (1200).to_bytes(2, 'little') + (560).to_bytes(2, 'little') + bytes(20)
        self.assertEqual(M.webp_size(lossy), (1200, 560))
        with self.assertRaisesRegex(ValueError, '잘렸습니다'):
            M.webp_size(webp_bytes()[:5000])
        with self.assertRaisesRegex(ValueError, 'WebP 그림이 아닙니다'):
            M.webp_size(b'\x89PNG' + bytes(60))

    def test_the_map_of_a_session_stays_until_the_next_open(self):
        opens, closes = M.session_window('2026-12-04')                      # 금요일 → 다음 월요일 개장 전까지
        self.assertEqual((opens.isoformat(), closes.isoformat()), ('2026-12-04T16:15:00-05:00', '2026-12-07T09:25:00-05:00'))
        inside = lambda text: opens <= M.captured_time(text) < closes
        self.assertTrue(inside('2026-12-04T21:52Z'))                        # 한국 토요일 06:52
        self.assertFalse(inside('2026-12-04T20:59Z'))                       # 아직 장중
        self.assertFalse(inside('2026-12-07T14:30Z'))                       # 다음 장이 열린 뒤

    def test_attach_writes_the_image_and_fills_the_map_field(self):
        with tempfile.TemporaryDirectory() as folder:
            brief = self.brief()
            added = M.attach(capture(), brief, root=folder)
            self.assertEqual(added, {'image': 'briefs/maps/2026-12-02.webp', 'width': 1600, 'height': 744, 'name': 'S&P 500', 'source': 'FINVIZ',
                                     'link': 'https://finviz.com/map.ashx?t=sec', 'trade_date': '2026-12-01', 'captured': '2026-12-02 06:58'})
            self.assertEqual((Path(folder) / added['image']).read_bytes(), webp_bytes())
            self.assertEqual(brief['sources'][-1], {'name': 'FINVIZ', 'what': 'S&P 500 지도 그림(12/1 종가 기준, 브라우저 화면 캡처)', 'url': 'https://finviz.com/map.ashx?t=sec'})
            M.attach(capture(), brief, root=folder)                         # 다시 붙여도 출처는 한 줄
            self.assertEqual([s['name'] for s in brief['sources']].count('FINVIZ'), 1)

    def test_attached_map_passes_the_writing_rules(self):
        with tempfile.TemporaryDirectory() as folder:
            brief = json.loads(json.dumps(SAMPLE))
            M.attach(capture(), brief, root=folder)
            Path(folder, 'check.json').write_text(json.dumps(brief), encoding='utf-8')
            node = 'const L=require(process.argv[1]);const {mapFile}=require(process.argv[2]);const b=JSON.parse(require("fs").readFileSync(process.argv[3],"utf8"));console.log(JSON.stringify([...L.validate(b),...mapFile(b,process.argv[4])]))'
            import subprocess
            out = subprocess.run(['node', '-e', node, str(ROOT / 'brief_logic.js'), str(ROOT / 'brief_tools' / 'check.js'), str(Path(folder, 'check.json')), folder], capture_output=True, text=True)
            self.assertEqual(json.loads(out.stdout), [], out.stderr)

    def test_anything_doubtful_is_refused_and_nothing_is_written(self):
        cases = [
            (capture(error='no map canvas'), '그림을 읽지 못했습니다'),
            (capture(url='https://example.com/map?t=sec'), 'FINVIZ 지도 화면에서 캡처한 것이 아닙니다'),
            (capture(url='https://finviz.com/screener'), 'FINVIZ 지도 화면에서 캡처한 것이 아닙니다'),
            (capture(url='https://finviz.com/map?t=geo'), '준비되지 않은 지도 종류'),
            (capture(captured_at='2026-12-01T20:30Z'), '장 마감 뒤'),                  # 장중에 찍은 것
            (capture(captured_at='2026-12-02T15:00Z'), '장 마감 뒤'),                  # 다음 장이 열린 뒤
            (capture(captured_at=''), '캡처 시각이 없습니다'),
            (capture(data='data:image/png;base64,AAAA'), '그림 자료가 없습니다'),
            (capture(raw=webp_bytes(800, 372), width=800, height=372), '너무 작습니다'),
            (capture(raw=webp_bytes(size=5000)), '파일 크기'),
            (capture(width=1601), '적힌 값과 다릅니다'),
            (capture(raw=webp_bytes()[:20000]), '잘렸습니다'),
        ]
        for result, word in cases:
            with tempfile.TemporaryDirectory() as folder:
                brief = self.brief()
                with self.assertRaisesRegex(ValueError, word):
                    M.attach(result, brief, root=folder)
                self.assertNotIn('map', brief)
                self.assertFalse((Path(folder) / 'briefs').exists())

    def test_all_stocks_map_is_named_as_such(self):
        with tempfile.TemporaryDirectory() as folder:
            added = M.attach(capture(url='https://finviz.com/map?t=sec_all'), self.brief(), root=folder)
            self.assertEqual((added['name'], added['link']), ('미국 상장주 전체', 'https://finviz.com/map.ashx?t=sec_all'))

    def test_real_capture_snippet_is_one_expression_that_reads_only_the_canvas(self):
        source = (ROOT / 'brief_tools' / 'map_capture.js').read_text(encoding='utf-8')
        self.assertIn("toDataURL('image/webp'", source)
        self.assertIn("kind: 'finviz-map'", source)
        for forbidden in ('fetch(', 'XMLHttpRequest', 'document.cookie', 'localStorage', '.click('):
            self.assertNotIn(forbidden, source)

    def test_repl_capture_script_copies_only_the_canvas_into_a_top_layer(self):
        source = (ROOT / 'brief_tools' / 'map_capture_repl.js').read_text(encoding='utf-8')
        self.assertEqual(source.count('// ===='), 4)                      # 열기 · 준비 · 찍기 · 정리
        for needed in ("kind: 'finviz-map'", "toDataURL('image/png')", 'showModal()', 'background:#ff00ff', 'MAP_META', 'mapTab.zoom(', 'setViewportSize(null)', 'mapTab.close()'):
            self.assertIn(needed, source)
        for forbidden in ('fetch(', 'XMLHttpRequest', 'document.cookie', 'localStorage', '.click('):
            self.assertNotIn(forbidden, source)


try:
    from PIL import Image as _Image
except ImportError:   # 그림 시험은 Pillow 가 있을 때만 돈다
    _Image = None


def map_picture(folder, size=(1378, 648), box=(8, 8, 1368, 636), name='shot.png'):
    """브라우저 도구가 찍어 준 그림 흉내: 자홍색 바탕 위에 지도(얼룩덜룩한 사각형)를 올린다."""
    import random
    rng = random.Random(7)
    width, height = box[2] - box[0], box[3] - box[1]
    small = _Image.new('RGB', (width // 4 + 1, height // 4 + 1))
    small.putdata([(rng.randrange(30, 250), rng.randrange(30, 250), rng.randrange(20, 90)) for _ in range(small.width * small.height)])   # 파랑이 낮아 바탕색과 겹치지 않는다
    picture = _Image.new('RGB', size, (255, 0, 255))
    picture.paste(small.resize((small.width * 4, small.height * 4), _Image.NEAREST).crop((0, 0, width, height)), box[:2])
    path = Path(folder) / name
    picture.save(path)
    return path


def map_meta(**changes):
    meta = {'schema': 1, 'kind': 'finviz-map', 'url': 'https://finviz.com/map?t=sec', 'title': 'S&P 500 Map', 'captured_at': '2026-12-01T21:58Z',
            'width': 1360, 'height': 628, 'view': 1600, 'margin': 8}
    meta.update(changes)
    return meta


@unittest.skipUnless(_Image, 'Pillow 가 없어 그림 시험을 건너뜁니다')
class MarketMapPicture(unittest.TestCase):
    """browser_repl 이 찍어 준 그림(자홍색 바탕 위의 지도)을 받아 붙이는 길."""

    def brief(self):
        return {'report_date': '2026-12-02', 'us_trade_date': '2026-12-01', 'sources': []}

    def test_picture_is_cut_to_the_map_and_attached_like_any_capture(self):
        with tempfile.TemporaryDirectory() as folder:
            result = M.picture_result(map_picture(folder), map_meta())
            self.assertEqual((result['width'], result['height']), (1358, 626))       # 바탕색과 섞일 수 있는 테두리 한 줄씩은 버린다
            self.assertTrue(result['data'].startswith('data:image/webp;base64,'))
            brief = self.brief()
            added = M.attach(result, brief, root=folder)
            self.assertEqual((added['width'], added['height'], added['captured']), (1358, 626, '2026-12-02 06:58'))
            written = _Image.open(Path(folder) / added['image'])
            self.assertEqual(written.size, (1358, 626))
            corner = written.convert('RGB').getpixel((0, 0))
            self.assertFalse(corner[0] > 180 and corner[1] < 80 and corner[2] > 180, corner)   # 바탕색이 남지 않는다

    def test_a_larger_picture_is_shrunk_to_the_page_width(self):
        with tempfile.TemporaryDirectory() as folder:
            path = map_picture(folder, size=(2756, 1296), box=(16, 16, 2736, 1272))           # 화면 배율이 2배인 컴퓨터
            result = M.picture_result(path, map_meta())
            self.assertEqual(result['width'], 1600)
            self.assertAlmostEqual(result['height'] / result['width'], 628 / 1360, places=2)

    def test_doubtful_pictures_are_refused(self):
        with tempfile.TemporaryDirectory() as folder:
            cases = [
                (map_picture(folder, name='a.png'), {'kind': 'something-else'}, '지도 정보'),
                (map_picture(folder, name='b.png'), map_meta(width=None), '가로세로가 없습니다'),
                (map_picture(folder, size=(1360, 640), box=(0, 6, 1360, 634), name='c.png'), map_meta(), '가장자리에서 잘렸습니다'),
                (map_picture(folder, box=(8, 8, 1368, 400), name='d.png'), map_meta(), '비율이 지도와 다릅니다'),          # 아래가 다른 것에 가려진 그림
                (map_picture(folder, box=(8, 8, 9, 9), name='e.png'), map_meta(), '비율이 지도와 다릅니다'),
            ]
            for path, meta, word in cases:
                with self.assertRaisesRegex(ValueError, word):
                    M.picture_result(path, meta)
            blank = Path(folder) / 'blank.png'
            _Image.new('RGB', (800, 400), (255, 0, 255)).save(blank)
            with self.assertRaisesRegex(ValueError, '지도가 없습니다'):
                M.picture_result(blank, map_meta())
            # 화면에서 캡처하지 못했다고 알려 온 경우는 그대로 넘겨 attach 가 이유를 알린다
            failed = M.picture_result(blank, map_meta(error='no map canvas'))
            with self.assertRaisesRegex(ValueError, '그림을 읽지 못했습니다'):
                M.attach(failed, self.brief(), root=folder)

    def test_meta_is_read_from_the_printed_line_or_a_file(self):
        line = 'MAP_META ' + json.dumps(map_meta())
        self.assertEqual(M.read_meta(line)['width'], 1360)
        self.assertEqual(M.read_meta(json.dumps(map_meta()))['kind'], 'finviz-map')
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder) / 'meta.txt'
            path.write_text(line, encoding='utf-8')
            self.assertEqual(M.read_meta(str(path))['height'], 628)
        with self.assertRaisesRegex(ValueError, '읽지 못했습니다'):
            M.read_meta('MAP_META nothing here')

    def test_command_line_takes_either_a_result_file_or_a_picture_with_meta(self):
        with tempfile.TemporaryDirectory() as folder:
            brief = Path(folder) / 'brief.json'
            brief.write_text(json.dumps(self.brief()), encoding='utf-8')
            picture = map_picture(folder)
            for argv in (['attach', '--brief', str(brief)], ['attach', '--picture', str(picture), '--brief', str(brief)],
                         ['attach', '--result', 'x.json', '--picture', str(picture), '--meta', '{}', '--brief', str(brief)]):
                with self.assertRaises(SystemExit), mock.patch('sys.stderr'):
                    M.main(argv)
            with mock.patch.object(M, 'ROOT', Path(folder)), mock.patch('builtins.print') as shown:
                self.assertEqual(M.main(['attach', '--picture', str(picture), '--meta', json.dumps(map_meta()), '--brief', str(brief)]), 0)
            self.assertIn('1358x626', shown.call_args[0][0])
            saved = json.loads(brief.read_text(encoding='utf-8'))
            self.assertEqual(saved['map']['image'], 'briefs/maps/2026-12-02.webp')
            self.assertTrue((Path(folder) / saved['map']['image']).is_file())
