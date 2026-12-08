import copy
import json
import tempfile
import unittest
from pathlib import Path

from brief_tools import report_brief as R

TEXT = '동사는 반도체 제조공정에 쓰이는 가스 배관 부품을 만드는 업체이며 글로벌 장비사로 거래선을 넓히고 있다. 내년에는 북미 고객사 공급이 시작될 예정이다.'


def card(rid, kind, no, name, broker, author, title, opinion, status, status_text, target, body):
    label = {'company': '기업', 'industry': '산업'}[kind]
    return (f'<article class="research-card" tabindex="-1" id="report-fnguide-{rid}"><div class="research-identity"><div class="research-order">'
            f'<span class="research-kind {kind}">{label}</span><span>{no}<!-- -->번</span></div><strong class="research-subject">{name}</strong>'
            f'<div class="research-badges" role="group"><span class="research-badge research-opinion">투자의견<!-- --> <!-- -->{opinion}</span>'
            f'<span class="research-badge research-target-status {status}"><span aria-hidden="true">{status_text[:1]}</span>{status_text[1:]}</span></div><dl class="research-publisher">'
            f'<div><dt class="research-sr-only">증권사</dt><dd>{broker}</dd></div><div><dt class="research-sr-only">발간일</dt><dd><time dateTime="2026-12-08">2026-12-08</time></dd></div>'
            f'<div><dt class="research-sr-only">작성자</dt><dd>{author}</dd></div></dl></div><h2>{title}</h2>'
            f'<div class="research-card-target"><div><span class="research-field-label">목표주가</span><strong>{target}</strong></div></div>{body}</article>')


BODY = ('<p class="research-takeaway">해외 납품이 늘어 실적이 좋아진다는 내용</p><ol><li>첫째 논지는 거래선이 넓어진다는 것이다</li><li>둘째 논지는 내년 북미 공급이다</li></ol>'
        '<table><thead><tr><th>항목</th></tr></thead><tbody><tr><td>목표주가</td><td>1.3만원</td></tr></tbody></table>'
        '<ul class="research-risks"><li>공식 제공 요약 범위의 정리이며 원문은 검토하지 않았습니다.</li></ul>')
PAGE = ('<main><h1>리포트 브리핑</h1><p>전체 조회 2026-12-08 · 조회 <!-- -->12. 08. 07:42 KST</p>'
        + card(11, 'company', 1, '가나다', '갑 투자증권', '홍길동', '좋아진다', 'BUY', 'unlisted_kind', '▲ 목표가 상향', '13,000<!-- -->원', BODY)
        + '<details class="research-pending">' + card(12, 'company', 2, '라마바', '정증권', '리서치센터', '코멘트', '미확인', 'unknown', '변동 미확인', '미확인',
                                                    '<div class="research-unavailable"><strong>본문 확인 불가</strong><p>공식 요약이 없습니다.</p></div>') + '</details>'
        + card(13, 'industry', 1, '화학', '무증권', '김철수', '그래도, 춘절엔 화학', '', 'not_applicable', '목표가 해당 없음', '',
               '<p class="research-takeaway">원가가 내려오고 기대가 낮아진 가운데 설 연휴 전 화학 업종을 다시 본다는 내용</p><ol><li>납사 값이 내린 해에만 계절 강세가 있었다고 짚는다</li><li>기대는 이미 낮다고 본다</li></ol>')
        + '</main>')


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
        self.assertEqual(saved['stats'], {'total': 2, 'company': 1, 'industry': 1, 'detailed': 1, 'unread': 1, 'up': 0, 'down': 0, 'new': 0})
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

    def test_board_page_is_read_into_items(self):
        board = R.parse_board(PAGE)
        self.assertEqual(board['asof'], '07:42')
        first, second, third = board['items']
        self.assertEqual((first['rid'], first['type'], first['name'], first['broker'], first['author'], first['date']), ('11', 'company', '가나다', '갑 투자증권', '홍길동', '2026-12-08'))
        self.assertEqual((first['opinion'], first['target'], first['change']), ('BUY', 13000.0, 'up'))
        self.assertIn('둘째 논지', first['text'])
        self.assertNotIn('공식 제공 요약 범위', first['text'])
        self.assertEqual((second['opinion'], second['target'], second['change'], second['text']), ('', None, '', ''))
        self.assertEqual((third['type'], third['change']), ('industry', ''))
        self.assertEqual(R.change_of('<span class="research-badge research-target-status lower"><span>▼</span> 목표가 하향</span>'), 'down')

    def test_board_that_cannot_be_read_leaves_a_reason(self):
        def refuse(url):
            raise R.urllib.error.HTTPError(url, 403, 'Forbidden', None, None)
        board = R.collect_board('2026-12-08', refuse)
        self.assertEqual((board['items'], board['error']), ([], 'HTTPError403'))

    def test_merge_joins_same_report_and_keeps_the_rest(self):
        data = feed()
        data['board'] = R.parse_board(PAGE)
        draft = R.build_draft(data, '2026-12-08', self.root)
        by_name = {i['name']: i for i in draft['items']}
        self.assertEqual(sorted(by_name), ['가나다', '라마바', '전력', '화학'])
        joined = by_name['가나다']                       # 두 곳에 다 있는 리포트: 방향·작성자는 FnGuide, 금액·주가는 네이버
        self.assertEqual((joined['id'], joined['nid'], joined['src']), ('fn-11', 'company-1', ['fnguide', 'naver']))
        self.assertEqual((joined['author'], joined['change'], joined['target'], joined['upside']), ('홍길동', 'up', 12000.0, 20.0))
        only_fn = by_name['라마바']                      # FnGuide 에만 있고 공식 요약도 없는 리포트
        self.assertEqual((only_fn['status'], only_fn['upside'], only_fn['link']), ('unread', None, 'https://www.fnguide.com/Research/PdfViewer?rptId=12'))
        self.assertEqual(by_name['화학']['status'], 'summarized')
        self.assertEqual(by_name['전력']['src'], ['naver'])
        self.assertTrue(any('FnGuide 목록을 읽지 못해' in u for u in R.build_draft(feed(), '2026-12-08', self.root)['unverified']))

    def test_second_run_on_the_same_day_keeps_written_text_and_marks_new_ones(self):
        R.publish(filled(self.root), self.root)
        later = feed()
        later['collected_at'] = '2026-12-08T18:10+09:00'
        later['board'] = R.parse_board(PAGE)
        draft = R.build_draft(later, '2026-12-08', self.root)
        by_name = {i['name']: i for i in draft['items']}
        self.assertEqual((by_name['가나다']['one_line'], by_name['가나다'].get('_kept'), by_name['가나다']['added']), ('해외 고객이 늘어 성장이 이어진다고 봤습니다.', True, '13:30'))
        self.assertEqual((by_name['화학']['one_line'], by_name['화학']['added']), ('', '18:10'))
        self.assertEqual([e['asof'] for e in draft['editions']], ['13:30', '18:10'])
        again = R.build_draft(later, '2026-12-08', self.root, restart=True)      # 공개 전 고쳐 만들기: 글은 가져오고 회차는 하나
        self.assertEqual(([e['asof'] for e in again['editions']], {i['added'] for i in again['items']}), (['18:10'], {'18:10'}))
        self.assertTrue({i['name']: i for i in again['items']}['가나다'].get('_kept'))
        draft['title'] = '저녁판'
        for line in draft['summary']:
            line['text'] = '저녁에 두 건이 더해졌습니다.'
        by_name['화학'].update(one_line='납사 값이 내린 해에만 설 전후 강세가 나타났다고 짚었습니다.', points=['원가가 내려왔다고 봤습니다.', '기대가 이미 낮다고 봤습니다.'])
        saved = json.loads(R.publish(draft, self.root).read_text(encoding='utf-8'))
        self.assertEqual((saved['stats']['total'], saved['stats']['up'], saved['editions'][-1]), (4, 1, {'asof': '18:10', 'total': 4}))
        next_day = feed()
        next_day['board'] = R.parse_board(PAGE)
        self.assertEqual(R.build_draft(next_day, '2026-12-09', self.root)['items'], [])   # 다음 날에는 어제 실은 것이 다시 들어오지 않는다


if __name__ == '__main__':
    unittest.main()
