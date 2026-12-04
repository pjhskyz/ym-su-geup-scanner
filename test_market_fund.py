import json
import unittest

import market_fund as MF

DATES = ['20261123', '20261124', '20261125', '20261126', '20261127']
PREV = {  # 협회 값이 11/25까지 들어 있는 이전 파일
    'dates': ['20261120'] + DATES[:3],
    'dep': [82.98, 85.34, 82.05, 83.51], 'mt': [25.96, 25.94, 25.88, 25.41], 'mk': [20.1, 20.06, 20.02, 19.68], 'mq': [5.86, 5.89, 5.86, 5.73],
    'rt': [0.61, 0.6, 0.58, 0.6], 'rk': [0.52, 0.51, 0.5, 0.51], 'rq': [1.5, 1.52, 1.5, 1.54],
}
NAVER = {'20261124': (82.05, 25.46), '20261125': (83.51, 25.0), '20261126': (85.1, 24.65), '20261127': (86.15, 24.59)}
CAPS = {'k': {d: 4000e12 for d in DATES}, 'q': {d: 400e12 for d in DATES}}


class NaverRows(unittest.TestCase):
    def test_amounts_are_in_hundred_millions_and_become_trillions(self):
        rows = MF.naver_rows({'content': [{'bizdate': '20261202', 'customerDeposit': '917153', 'creditLoan': '241023'},
                                          {'bizdate': '합계', 'customerDeposit': '1', 'creditLoan': '1'}, {'bizdate': '20261201', 'customerDeposit': '', 'creditLoan': None}]})
        self.assertEqual(rows, {'20261202': (91.72, 24.1)})

    def test_pages_are_read_only_until_the_needed_day_is_covered(self):
        calls = []
        def get(url):
            calls.append(url)
            page = int(url.split('startIdx=')[1].split('&')[0])
            days = [['20261202', '20261201'], ['20261130', '20261127'], ['20261126', '20261125']][page]
            return json.dumps({'content': [{'bizdate': d, 'customerDeposit': '900000', 'creditLoan': '240000'} for d in days]})
        got = MF.fetch_naver(need_from='20261128', get=get)
        self.assertEqual((len(calls), min(got), max(got)), (2, '20261127', '20261202'))
        calls.clear()
        self.assertEqual(len(MF.fetch_naver(get=get)), 2)                       # 기준 날짜가 없으면 첫 쪽만
        self.assertEqual(len(calls), 1)


def portal_page(rows, total=None, code='00'):
    return json.dumps({'response': {'header': {'resultCode': code, 'resultMsg': 'NORMAL SERVICE.' if code == '00' else 'SERVICE ERROR'},
                                    'body': {'numOfRows': 1000, 'pageNo': 1, 'totalCount': len(rows) if total is None else total, 'items': {'item': rows}}}})


class Portal(unittest.TestCase):
    FUND = [{'basDt': '20261202', 'invrDpsgAmt': '91715279661977', 'brkTrdUcolMny': '838940553712'}, {'basDt': '20261201', 'invrDpsgAmt': '89395651488015'}]
    CREDIT = [{'basDt': '20261202', 'crdTrFingWhl': '24510704722057', 'crdTrFingScrs': '18783031692713', 'crdTrFingKosdaq': '5727673029344', 'crdTrLndrWhl': '33603670624'},
              {'basDt': '20261201', 'crdTrFingWhl': '24537574385799', 'crdTrFingScrs': '18919177833494', 'crdTrFingKosdaq': '5618396552305'}]

    def getter(self, calls):
        def get(url):
            calls.append(url)
            return portal_page(self.FUND if MF.OP_FUND in url else self.CREDIT)
        return get

    def test_won_amounts_become_trillions_in_the_same_shape_as_the_old_source(self):
        calls = []
        got = MF.fetch_portal('abc+def==', '20231101', '20261204', get=self.getter(calls))
        self.assertEqual(got, {'dep': {'20261202': 91.72, '20261201': 89.4}, 'mar': {'20261202': (24.51, 18.78, 5.73), '20261201': (24.54, 18.92, 5.62)}})
        self.assertEqual(len(calls), 2)
        for url in calls:                                # 날짜 범위와 한 번만 인코딩된 인증키
            self.assertIn('beginBasDt=20231101&endBasDt=20261204', url)
            self.assertIn('serviceKey=abc%2Bdef%3D%3D', url)
        self.assertEqual(MF.normalize_key(' abc%2Bdef%3D%3D '), 'abc+def==')

    def test_more_rows_than_one_page_are_read_page_by_page(self):
        pages = {1: self.FUND[:1], 2: self.FUND[1:]}
        def get(url):
            if MF.OP_CREDIT in url:
                return portal_page(self.CREDIT)
            page = int(url.split('pageNo=')[1].split('&')[0])
            return portal_page(pages[page], total=2)
        self.assertEqual(sorted(MF.fetch_portal('k', '20261201', '20261203', get=get, rows=1)['dep']), ['20261201', '20261202'])

    def test_a_single_row_comes_as_an_object_not_a_list(self):
        text = json.dumps({'response': {'header': {'resultCode': '00'}, 'body': {'totalCount': 1, 'items': {'item': self.FUND[0]}}}})
        self.assertEqual(MF.portal_items(text), ([self.FUND[0]], 1))
        empty = json.dumps({'response': {'header': {'resultCode': '00'}, 'body': {'totalCount': 0, 'items': ''}}})
        self.assertEqual(MF.portal_items(empty), ([], 0))

    def test_errors_are_reported_without_the_key(self):
        with self.assertRaisesRegex(ValueError, 'API 오류 99'):
            MF.portal_items(portal_page([], code='99'))
        xml = '<OpenAPI_ServiceResponse><cmmMsgHeader><errMsg>SERVICE ERROR</errMsg><returnAuthMsg>SERVICE_KEY_IS_NOT_REGISTERED_ERROR</returnAuthMsg></cmmMsgHeader></OpenAPI_ServiceResponse>'
        with self.assertRaisesRegex(ValueError, '응답을 읽지 못했습니다\\(SERVICE'):
            MF.portal_items(xml)
        def boom(url):
            raise OSError('cannot reach ' + url)
        with self.assertRaises(ValueError) as caught:
            MF.fetch_portal('SECRETKEY123', '20261201', '20261203', get=boom)
        self.assertNotIn('SECRETKEY123', str(caught.exception))
        self.assertIn('OSError', str(caught.exception))

    def test_official_values_replace_stored_ones_and_fill_the_gap(self):
        # 협회 사이트가 막혀 있던 동안 비어 있던 날이 포털 값으로 채워지고, 점선(네이버)은 생기지 않는다.
        kofia = {'dep': {'20261125': 83.51, '20261126': 85.1, '20261127': 86.15}, 'mar': {'20261125': (25.41, 19.68, 5.73), '20261126': (25.04, 19.32, 5.72), '20261127': (24.99, 19.32, 5.67)}}
        out = MF.merge(DATES, PREV, kofia, None, CAPS)
        self.assertEqual(out['mt'], [25.94, 25.88, 25.41, 25.04, 24.99])
        self.assertEqual(out['mk'][-2:], [19.32, 19.32])
        self.assertNotIn('mn', out)
        self.assertEqual(out['kofia_to'], '20261127')


class Merge(unittest.TestCase):
    def test_when_the_association_answers_its_values_are_used_and_nothing_else_is_added(self):
        kofia = {'dep': {d: 80.0 + i for i, d in enumerate(DATES)}, 'mar': {d: (25.0, 20.0, 5.0) for d in DATES}}
        out = MF.merge(DATES, PREV, kofia, None, CAPS)
        self.assertEqual(out['dep'], [80.0, 81.0, 82.0, 83.0, 84.0])
        self.assertEqual((out['mt'], out['mk'], out['mq']), ([25.0] * 5, [20.0] * 5, [5.0] * 5))
        self.assertEqual(out['rt'][0], round(25.0e12 / 4400e12 * 100, 2))
        self.assertEqual((out['rk'][0], out['rq'][0]), (0.5, 1.25))
        self.assertNotIn('mn', out)
        self.assertEqual(out['kofia_to'], '20261127')

    def test_when_it_fails_history_stays_and_deposits_continue_from_naver(self):
        out = MF.merge(DATES, PREV, None, NAVER, CAPS)
        self.assertEqual(out['dep'], [85.34, 82.05, 83.51, 85.1, 86.15])           # 저장분 + 네이버로 이어 붙임
        self.assertEqual(out['mt'], [25.94, 25.88, 25.41, None, None])            # 신용은 섞지 않는다
        self.assertEqual(out['mk'][-2:], [None, None])
        self.assertEqual(out['mn'], [None, None, 25.0, 24.65, 24.59])             # 끊기기 직전 하루를 겹쳐 싣는다
        self.assertEqual(out['rn'][2:], [round(v * 1e12 / 4400e12 * 100, 2) for v in (25.0, 24.65, 24.59)])
        self.assertEqual(out['rt'][3:], [None, None])
        self.assertEqual(out['kofia_to'], '20261125')

    def test_stored_deposit_is_not_replaced_by_naver(self):
        naver = dict(NAVER, **{'20261125': (99.99, 25.0)})
        self.assertEqual(MF.merge(DATES, PREV, None, naver, CAPS)['dep'][2], 83.51)

    def test_next_day_carries_on_from_the_file_written_the_day_before(self):
        first = dict(MF.merge(DATES, PREV, None, NAVER, CAPS), dates=DATES)
        later = DATES[1:] + ['20261130']
        out = MF.merge(later, first, None, {'20261130': (87.68, 24.36)}, {'k': {d: 4000e12 for d in later}, 'q': {d: 400e12 for d in later}})
        self.assertEqual(out['dep'], [82.05, 83.51, 85.1, 86.15, 87.68])
        self.assertEqual(out['mn'], [None, 25.0, 24.65, 24.59, 24.36])
        self.assertEqual(out['kofia_to'], '20261125')
        # 네이버까지 실패한 날에도 어제까지의 값은 남는다
        kept = MF.merge(later, first, None, None, None)
        self.assertEqual((kept['dep'], kept['mn']), ([82.05, 83.51, 85.1, 86.15, None], [None, 25.0, 24.65, 24.59, None]))

    def test_when_the_association_comes_back_its_values_fill_the_gap_and_the_dashed_line_goes(self):
        first = dict(MF.merge(DATES, PREV, None, NAVER, CAPS), dates=DATES)
        kofia = {'dep': {d: v for d, v in zip(DATES, [85.34, 82.05, 83.51, 85.1, 86.15])}, 'mar': {d: (25.5, 19.8, 5.7) for d in DATES}}
        out = MF.merge(DATES, first, kofia, None, CAPS)
        self.assertEqual(out['mt'], [25.5] * 5)
        self.assertNotIn('mn', out)
        self.assertNotIn('rn', out)
        self.assertEqual(out['kofia_to'], '20261127')

    def test_ratios_without_market_caps_keep_the_stored_ones(self):
        out = MF.merge(DATES, PREV, None, NAVER, None)
        self.assertEqual(out['rt'], [0.6, 0.58, 0.6, None, None])
        self.assertEqual(out['rk'][:3], [0.51, 0.5, 0.51])
        self.assertEqual(out['rn'], [None] * 5)

    def test_nothing_known_gives_nothing(self):
        self.assertEqual(MF.merge(DATES, {}, None, None, CAPS), {})
        self.assertEqual(MF.merge(DATES, {'dates': DATES, 'vk': [1] * 5}, None, {}, CAPS), {})

    def test_without_any_association_history_naver_alone_is_shown_as_naver(self):
        out = MF.merge(DATES, {}, None, NAVER, CAPS)
        self.assertEqual(out['dep'], [None, 82.05, 83.51, 85.1, 86.15])
        self.assertEqual(out['mt'], [None] * 5)
        self.assertEqual(out['mn'], [None, 25.46, 25.0, 24.65, 24.59])
        self.assertNotIn('kofia_to', out)

    def test_published_file_still_carries_the_deposit_and_margin_history(self):
        # 조회 실패로 예탁금·신용 값이 통째로 사라졌던 일이 되풀이되지 않게 본다.
        with open('market_data.json', encoding='utf-8') as f:
            fund = json.load(f)['fund']
        for key in ('dep', 'mt'):
            self.assertEqual(len(fund[key]), len(fund['dates']))
            self.assertGreater(sum(v is not None for v in fund[key]), 500, key)

if __name__ == '__main__':
    unittest.main()
