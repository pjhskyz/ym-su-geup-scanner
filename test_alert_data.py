"""build_alert_data.py 시험: 호가 반올림, 거래일 달력, 해제 판단 계산, KIND 표 읽기."""
import unittest

import build_alert_data as B


class Tick(unittest.TestCase):
    def test_below_is_strictly_less_and_on_tick(self):
        self.assertEqual(B.below(215000), 214500)     # 20만~50만 500원
        self.assertEqual(B.below(16670 * 2), 33300)   # 33,340 미만 → 50원 단위
        self.assertEqual(B.below(181 * 2), 361)       # 2,000 미만 1원
        self.assertEqual(B.below(4200), 4195)
        self.assertEqual(B.below(20000), 19990)       # 경계: 아래 구간 호가
        self.assertEqual(B.below(3230 * 2), 6450)
        self.assertEqual(B.below(1.6 * 1000), 1599)


class Calendar(unittest.TestCase):
    def test_generated_days_skip_weekend_and_holidays(self):
        hol = {"2026-12-25": "성탄", "2026-12-31": "연말", "2027-01-01": "신정"}
        cal = B.build_calendar(["2026-12-21", "2026-12-22"], "2026-12-21", "2027-01-05", hol)
        self.assertEqual(cal, ["2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-28",
                               "2026-12-29", "2026-12-30", "2027-01-04", "2027-01-05"])

    def test_actual_days_win_inside_their_range(self):
        # 실제 자료 구간 안에서는 자료에 없는 평일(임시 휴장)도 거래일이 아니다.
        cal = B.build_calendar(["2026-06-02", "2026-06-04"], "2026-06-02", "2026-06-04", {})
        self.assertEqual(cal, ["2026-06-02", "2026-06-04"])


def series(days, vals):
    return dict(zip(days, vals))


class Judge(unittest.TestCase):
    def setUp(self):
        self.cal = [f"2026-11-{d:02d}" for d in range(2, 31)]  # 단순화를 위해 매일 거래일
        self.cal = [d for d in self.cal]

    def test_t15_and_high_both_bind(self):
        days = self.cal[:20]
        vals = [100] * 15 + [150, 160, 170, 180, 200]
        ser = series(days, vals)
        j = self.cal[20]                     # 기준일 다음 날 판단 → 판단일 종가는 기준일 종가(200)로 가정
        r = B.judge(self.cal, ser, j)
        self.assertEqual(r["high"]["c"], 200)
        self.assertEqual(r["high"]["lim"], 199)
        self.assertEqual(r["t5"]["c"], 150)            # T-5 = 기준일 4일 전(150)
        self.assertEqual(r["t5"]["lim"], 239)
        self.assertEqual(r["t15"]["c"], 100)
        self.assertEqual(r["t15"]["lim"], 199)          # 정확히 2배는 '100% 이상'이라 1호가 아래
        self.assertEqual(r["allowed"], 199)
        self.assertEqual(r["status"], "drop")           # T-15 기준도 걸려 보합 해석으로 풀리지 않음

    def test_ok_when_last_below_prior_high(self):
        days = self.cal[:20]
        vals = [100] * 14 + [130, 120, 118, 117, 116, 115]
        r = B.judge(self.cal, series(days, vals), self.cal[20])
        self.assertEqual(r["allowed"], 129)
        self.assertEqual(r["status"], "ok")
        self.assertAlmostEqual(r["margin"], round((129 / 115 - 1) * 100, 2))

    def test_tie_when_equal_to_prior_high(self):
        days = self.cal[:20]
        vals = [100] * 15 + [110, 112, 115, 118, 120]
        r = B.judge(self.cal, series(days, vals), self.cal[22])  # 미래 날짜는 120으로 가정
        self.assertEqual(r["high"]["lim"], 119)
        self.assertEqual(r["status"], "tie")


class Parse(unittest.TestCase):
    HTML = """<table class="list"><thead><tr></tr></thead><tbody>
    <tr class="first"><td class="first txc">44</td><td title="깨끗한나라우"><img src="/x/icn_t_yu.gif" alt="유가증권">
    <a id="companysum" href="#viewer" onclick="companysummary_open('00454')" title="깨끗한나라우"> 깨끗한나라우</a>
    <img alt="관리종목"></td><td class="txc">2026-12-16</td><td class="txc">2026-12-17</td><td class="txc">-</td></tr>
    <tr><td>29</td><td title="버넥트"><img alt="코스닥"> 버넥트</td><td>투자경고 지정예고</td><td>2026-12-16</td><td>2026-12-17</td></tr>
    </tbody></table>"""

    def test_rows(self):
        rows = B.parse_rows(self.HTML, "warning")
        self.assertEqual(rows[0], ["깨끗한나라우", "2026-12-16", "2026-12-17", "-", "유가증권", "00454"])
        self.assertEqual(rows[1][:5], ["버넥트", "투자경고 지정예고", "2026-12-16", "2026-12-17", "코스닥"])


class Build(unittest.TestCase):
    def test_first_judge_is_tenth_trading_day_and_release_next_day(self):
        days = ["2026-12-%02d" % d for d in (1, 2, 3, 4, 7, 8, 9, 10, 11, 14)]
        closes = {"000001": [100] * 10}
        raw = {"warning": [["가나", "2026-12-11", "2026-12-14", "-", "코스닥", ""]], "risk": [], "attention": [
            ["가나", "소수지점/계좌", "2026-12-10", "2026-12-11", "코스닥", ""],
            ["가나", "매매관여과다종목", "2026-12-10", "2026-12-11", "코스닥", ""]]}
        out = B.build(raw, days, {"000001": "가나"}, closes, "2026-12-14", "2026-12-14")
        a = out["alerts"][0]
        self.assertEqual(a["first"], "2026-12-28")      # 12/25 성탄절 휴장 건너뜀
        self.assertEqual(a["judge"], "2026-12-28")
        self.assertEqual(a["exp_rel"], "2026-12-29")
        self.assertEqual(out["attention"][0]["t"], ["소수지점/계좌", "매매관여과다종목"])


class Escalation(unittest.TestCase):
    def test_warning_closed_by_risk_is_not_a_release(self):
        days = ["2026-12-%02d" % d for d in (1, 2, 3, 4)]
        raw = {"warning": [["썸", "2026-11-18", "2026-11-19", "2026-12-03", "코스닥", ""]],
               "risk": [["썸", "2026-12-02", "2026-12-03", "-", "코스닥", ""]], "attention": []}
        out = B.build(raw, days, {"000001": "썸"}, {"000001": [100] * 4}, "2026-12-04", "2026-12-04")
        w = [a for a in out["alerts"] if a["lv"] == "경고"][0]
        self.assertTrue(w.get("up"))
        self.assertNotIn("judged", w)


if __name__ == "__main__":
    unittest.main()
