import json
import tempfile
import unittest
from pathlib import Path

from brief_tools import build_brief as B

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


if __name__ == '__main__':
    unittest.main()
