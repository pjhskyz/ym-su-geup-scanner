import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import build_charchat_data as B


def ranking_html(platform, period, rows, decoy=True, kind="items"):
    """모아봄 랭킹 페이지처럼 JSON을 스크립트 문자열(\\")에 넣은 HTML을 만든다."""
    def obj(r):
        return json.dumps({"sourceContentId": "s", "authorLabel": r[2], "dailyDelta": r[1], "href": "/c#platform=x",
                           "platformIds": [platform], "rank": r[0], "rankDelta": 0, "title": r[3]}, ensure_ascii=False)
    payload = (f'["$","$L88","chat:{platform}:{kind}",{{"allHref":"/rankings?type=chat","period":"{period}",'
               f'"rows":[' + ",".join(obj(r) for r in rows) + ']}]')
    head = ""
    if decoy:  # 랭킹 목록 앞에 같은 키를 가진 다른 카드가 있어도 목록만 읽어야 한다.
        head = '{"dailyDelta":999999,"rank":1,"title":"카드"}'
    return "<script>self.__next_f.push([1,\"" + (head + payload).replace('"', '\\"') + "\"])</script>"


WEEK_HTML = (
    '<div aria-label="11월 5주차 · 11.30~12.6 · 대화수 +1,484.8만 · 전주 대비 +48.9만"></div>'
    '<div aria-label="12월 1주차 · 12.7~12.13 · 대화수 +1,488.6만"></div>'
    '<div aria-label="9월 4주차 · 9.28~10.4 · 대화수 +178.3만"></div>'
    '<div aria-label="최근 4주 · 11.16~11.22  +31.3만"></div>'
    '<script>"weekStart\\":\\"2026-11-30\\",\\"weekEnd\\":\\"2026-12-06\\"},{\\"weekStart\\":\\"2026-12-07\\"</script>'
)


class ParseRanking(unittest.TestCase):
    def test_sums_ranked_rows_and_counts_nulls(self):
        html = ranking_html("whif", "2026-12-16", [(1, 69953, "a", "정성찬"), (2, 57547, "b", "둘"), (3, None, "c", "셋"), (4, 100, "d", "넷")])
        rec = B.parse_ranking(html, "whif")
        self.assertEqual(rec["period"], "2026-12-16")
        self.assertEqual(rec["sum"], 69953 + 57547 + 100)
        self.assertEqual((rec["n"], rec["nulls"]), (4, 1))
        self.assertEqual([t["title"] for t in rec["top"]], ["정성찬", "둘", "셋"])

    def test_characters_list_name(self):
        html = ranking_html("wrtn_crack", "2026-12-16", [(1, 3, "a", "x"), (2, None, "b", "y")], kind="characters")
        rec = B.parse_ranking(html, "wrtn_crack")
        self.assertEqual((rec["sum"], rec["n"], rec["nulls"]), (3, 2, 1))

    def test_duplicate_rank_counts_once(self):
        html = ranking_html("zeta", "2026-12-16", [(1, 10, "a", "x"), (1, 10, "a", "x"), (2, 5, "b", "y")])
        rec = B.parse_ranking(html, "zeta")
        self.assertEqual((rec["sum"], rec["n"]), (15, 2))

    def test_missing_list_returns_none(self):
        self.assertIsNone(B.parse_ranking("<html>없음</html>", "whif"))
        self.assertIsNone(B.parse_ranking(ranking_html("zeta", "2026-12-16", [(1, 1, "a", "x")]), "whif"))


class ParseWeekly(unittest.TestCase):
    def test_reads_week_bars_with_year(self):
        weeks = dict(B.parse_weekly(WEEK_HTML, dt.date(2026, 12, 17)))
        self.assertEqual(weeks["2026-11-30"], 14848000)
        self.assertEqual(weeks["2026-12-07"], 14886000)
        self.assertEqual(weeks["2026-09-28"], 1783000)  # 주 목록에 없으면 해를 추정
        self.assertEqual(len(weeks), 3)  # 작품 카드의 '최근 4주' 라벨은 읽지 않는다

    def test_year_rollover(self):
        weeks = dict(B.parse_weekly('<i aria-label="12월 4주차 · 12.28~1.3 · 대화수 +10만"></i>', dt.date(2027, 1, 5)))
        self.assertIn("2026-12-28", weeks)


class Collect(unittest.TestCase):
    def test_failure_keeps_existing_values(self):
        data = B.empty_data()
        data["daily"]["2026-12-15"] = {"whif": {"sum": 1, "n": 1, "nulls": 0, "top": []}}

        def fake(path):
            if path == "/rankings/whif":
                return ranking_html("whif", "2026-12-16", [(1, 7, "a", "x")])
            raise RuntimeError("blocked")

        with mock.patch.object(B, "fetch", side_effect=fake):
            status = B.collect(data, dt.datetime(2026, 12, 17, 10, tzinfo=B.KST), pause=0)
        self.assertEqual(data["daily"]["2026-12-15"]["whif"]["sum"], 1)
        self.assertEqual(data["daily"]["2026-12-16"]["whif"]["sum"], 7)
        self.assertNotIn("zeta", data["daily"]["2026-12-16"])
        self.assertTrue(status["daily"]["zeta"].startswith("실패"))

    def test_all_fail_leaves_file_untouched(self):
        with tempfile.TemporaryDirectory() as d:
            out = Path(d) / "c.json"
            out.write_text('{"daily":{"2026-12-15":{}},"weekly":{}}', encoding="utf-8")
            with mock.patch.object(B, "fetch", side_effect=RuntimeError("x")), mock.patch.object(B.time, "sleep"):
                self.assertEqual(B.main(["--out", str(out)]), 1)
            self.assertEqual(out.read_text(encoding="utf-8"), '{"daily":{"2026-12-15":{}},"weekly":{}}')

    def test_rerun_same_day_overwrites(self):
        data = B.empty_data()
        B.merge_daily(data, "whif", {"period": "2026-12-16", "sum": 1, "n": 1, "nulls": 0, "top": []})
        B.merge_daily(data, "whif", {"period": "2026-12-16", "sum": 2, "n": 1, "nulls": 0, "top": []})
        self.assertEqual(data["daily"]["2026-12-16"]["whif"]["sum"], 2)


if __name__ == "__main__":
    unittest.main()
