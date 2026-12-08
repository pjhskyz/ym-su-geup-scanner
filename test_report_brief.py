import copy
import json
import tempfile
import unittest
from pathlib import Path

from brief_tools import report_brief as R

TEXT = '동사는 반도체 제조공정에 쓰이는 가스 배관 부품을 만드는 업체이며 글로벌 장비사로 거래선을 넓히고 있다. 내년에는 북미 고객사 공급이 시작될 예정이다.'


def feed():
    return {'collected_at': '2026-12-08T13:30+09:00', 'report_day': '2026-12-08', 'failed': [], 'items': [
        {'id': 'company-1', 'type': 'company', 'name': '가나다', 'code': '000001', 'category': '', 'broker': '갑증권', 'date': '2026-12-08', 'title': '좋아진다',
         'link': 'https://m.stock.naver.com/research/company/1', 'opinion': 'Buy', 'target': 12000.0, 'price': 10000.0, 'pdf': 'https://stock.pstatic.net/a.pdf', 'text': TEXT},
        {'id': 'industry-2', 'type': 'industry', 'name': '기타', 'code': '', 'category': '기타', 'broker': '을증권', 'date': '2026-12-08', 'title': '[전력] 송전망이 모자라다',
         'link': 'https://m.stock.naver.com/research/industry/2', 'opinion': '', 'target': None, 'price': None, 'pdf': '', 'text': '짧다'},
        {'id': 'company-3', 'type': 'company', 'name': '라마바', 'code': '000002', 'category': '', 'broker': '병증권', 'date': '2026-12-07', 'title': '어제 것',
         'link': 'https://m.stock.naver.com/research/company/3', 'opinion': '없음', 'target': None, 'price': 5000.0, 'pdf': '', 'text': TEXT}]}


def filled(root):
    draft = R.build_draft(feed(), '2026-12-08', root)
    draft['title'] = '기업 1건 · 산업 1건'
    for line in draft['summary']:
        line['text'] = '오늘 리포트는 두 건입니다.'
    item = draft['items'][0]
    item['one_line'] = '해외 고객이 늘어 성장이 이어진다고 봤습니다.'
    item['points'] = ['가스 배관 부품을 만드는 회사입니다.', '내년부터 북미 쪽 납품이 시작됩니다.']
    return draft


class ReportBriefTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def test_plain_strips_html(self):
        self.assertEqual(R.plain('<p><strong>가&amp;나</strong></p><p><br>다  라</p>'), '가&나\n다 라')

    def test_feed_roundtrip_through_log_lines(self):
        data = {'items': [{'text': '가나다' * 900}]}
        log = '\n'.join('collect\tstep\t2026-12-08T04:00:00Z ' + line for line in R.encode_feed(data))
        self.assertEqual(R.decode_feed(log), data)
        with self.assertRaises(ValueError):
            R.decode_feed('\n'.join(log.splitlines()[1:]))

    def test_draft_takes_today_only_on_first_day_and_names_industry(self):
        draft = R.build_draft(feed(), '2026-12-08', self.root)
        self.assertEqual([i['id'] for i in draft['items']], ['company-1', 'industry-2'])
        company, industry = draft['items']
        self.assertEqual((company['upside'], company['status'], company['no']), (20.0, 'summarized', 1))
        self.assertEqual((industry['name'], industry['status']), ('전력', 'unread'))
        self.assertTrue(industry['unread_reason'])

    def test_opinion_placeholder_becomes_blank(self):
        self.assertEqual(R.opinion_of('없음'), '')
        self.assertEqual(R.opinion_of(' Buy '), 'Buy')

    def test_publish_writes_clean_file_and_index_then_skips_published_ids(self):
        target = R.publish(filled(self.root), self.root)
        saved = json.loads(target.read_text(encoding='utf-8'))
        self.assertEqual(saved['stats'], {'total': 2, 'company': 1, 'industry': 1, 'detailed': 1, 'unread': 1})
        self.assertNotIn('_text', saved['items'][0])
        self.assertNotIn('_hints', saved)
        index = json.loads((self.root / 'briefs' / 'reports' / 'index.json').read_text(encoding='utf-8'))
        self.assertEqual(index['items'][0]['total'], 2)
        later = feed()
        later['items'].append(dict(later['items'][0], id='company-9', date='2026-12-09', title='다음 날'))
        next_day = R.build_draft(later, '2026-12-09', self.root)
        self.assertEqual([i['id'] for i in next_day['items']], ['company-9'])   # 올린 것과 직전 브리핑 이전 날짜 것은 빠진다

    def test_validate_catches_copying_and_missing_text(self):
        brief = filled(self.root)
        self.assertEqual(R.validate(brief), [])
        copied = copy.deepcopy(brief)
        copied['items'][0]['points'][0] = '동사는 반도체 제조공정에 쓰이는 가스 배관 부품을 만드는 업체이며'
        self.assertTrue(any('그대로 옮긴' in p for p in R.validate(copied)))
        empty = copy.deepcopy(brief)
        empty['items'][0]['one_line'] = ''
        self.assertTrue(any('한 줄 요약' in p for p in R.validate(empty)))
        unread = copy.deepcopy(brief)
        unread['items'][1]['one_line'] = '본문 없이 쓴 글'
        self.assertTrue(any('요약을 쓰지 않습니다' in p for p in R.validate(unread)))

    def test_validate_catches_changed_numbers_and_own_opinion(self):
        brief = filled(self.root)
        brief['items'][0]['upside'] = 35.0
        brief['items'][0]['points'][1] = '지금 매수 추천합니다.'
        problems = R.validate(brief)
        self.assertTrue(any('괴리율' in p for p in problems))
        self.assertTrue(any('매수·매도 의견' in p for p in problems))
        with self.assertRaises(ValueError):
            R.publish(brief, self.root)
        self.assertFalse((self.root / 'briefs' / 'reports').exists())


if __name__ == '__main__':
    unittest.main()
