import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "charchat_pipeline"))
import teaz_build as B  # noqa: E402
import teaz_collect as C  # noqa: E402

KST = C.KST
T0 = dt.datetime(2026, 11, 10, 0, 30, tzinfo=KST)


def snap(t, teaz_counts, tt_counts):
    """수집 결과 하나를 직접 만든다(네트워크 없이)."""
    teaz = {f"t{i}": {"name": f"티즈{i}", "count": c, "likes": 10, "created_at": "2026-10-20T00:00:00Z", "genre": "bl",
                      "work": "원작A" if i < 2 else "원작B", "mode": "relationship", "avatar": "https://img/x"} for i, c in enumerate(teaz_counts)}
    tt = {str(i): {"name": f"탑툰{i}", "count": c, "views": c * 30, "likes": 5, "created_at": "2026-11-25T00:00:00Z", "genre": "romance",
                   "work": "작품", "official": i == 0, "avatar": "https://s/x"} for i, c in enumerate(tt_counts)}
    return {"t": C.iso(t), "svc": {"teaz": {"chars": teaz, "hidden": [], "gone": []}, "toptoon": {"chars": tt, "hidden": [], "gone": []}}, "errors": {}}


class BuildTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        d = Path(cls.tmp.name)
        # HTS 이력: 11/01~11/10 00:00 (자체 수집 전) — 하루 1,000씩
        seed_series = [{"t": C.iso(dt.datetime(2026, 11, 1, tzinfo=KST) + dt.timedelta(days=k)), "v": 50000 + 1000 * k} for k in range(10)]
        (d / "hts_seed.json").write_text(json.dumps({"svc": {"teaz": {
            "series": seed_series,
            "intervals": [{"t0": "2026-11-09T00:00:00+09:00", "t1": "2026-11-10T00:00:00+09:00", "v1": 59000, "d": 1000, "per_h": 41.7}],
            "daily": [{"date": "2026-11-05", "d": 1000, "v1": 54000}, {"date": "2026-11-10", "d": 999999, "v1": 0}]}}}))
        (d / "hts_static.json").write_text(json.dumps({"pricing": {"teaz": {"unit": "냥"}}, "market": {"companies": {}}, "tax": 0.22,
                                                       "meta": {"teaz": {"label": "티즈", "metric": "메시지", "launch": "2026-10-19T10:00:00+09:00"}}}))
        # 자체 수집: 11/10 00:30 부터 6시간마다 35일 — t0 은 시간당 10, t1 은 시간당 5, t2 는 고정. 탑툰 둘.
        t = T0
        cls.last = None
        while t <= T0 + dt.timedelta(days=35):
            h = (t - T0).total_seconds() / 3600
            C.merge(d, snap(t, [30000 + int(10 * h), 29000 + int(5 * h), 100], [1000 + int(h), 500]))
            cls.last = t
            t += dt.timedelta(hours=6)
        cls.view = B.build(d)
        cls.s = cls.view["data"]["services"]["teaz"]

    @classmethod
    def tearDownClass(cls):
        cls.tmp.cleanup()

    def test_shape_like_hts(self):
        v = self.view
        self.assertTrue(v["ok"])
        self.assertEqual(set(v["data"]["services"]), {"teaz", "toptoon"})
        self.assertEqual(v["data"]["source_kind"], "self")
        self.assertEqual(v["data"]["pricing"], {"teaz": {"unit": "냥"}})
        for k in ("meta", "latest", "growth", "lifetime", "series", "intervals", "daily", "chars", "top5", "concentration", "by_work", "by_genre", "new30", "timeline"):
            self.assertIn(k, self.s)

    def test_totals_and_growth(self):
        s, h = self.s, 35 * 24
        self.assertEqual(s["latest"]["count"], 30000 + 10 * h + 29000 + 5 * h + 100)
        self.assertEqual(s["growth"]["d24"], 15 * 24)                                   # 시간당 15 × 24
        self.assertEqual(s["growth"]["rate_recent"], 15.0)
        self.assertEqual(s["growth"]["mom"], 15 * 24 * 30)
        self.assertEqual(s["growth"]["first_t"], "2026-11-01T00:00:00+09:00")          # HTS 이력부터
        self.assertEqual(s["series"][0]["v"], 50000)

    def test_chars(self):
        c0 = next(c for c in self.s["chars"] if c["id"] == "t0")
        self.assertEqual(c0["d24"], 240)
        self.assertEqual(c0["mom"], 10 * 24 * 30 - 10 * 0.5 * 0)                       # 30일 전 날짜 첫 스냅샷 대비
        self.assertEqual(self.s["chars"][0]["id"], "t0")                               # 많은 순
        self.assertAlmostEqual(sum(c["share"] for c in self.s["chars"]), 100, delta=0.05)
        self.assertEqual(self.s["by_work"][0]["key"], "원작A")
        tt = self.view["data"]["services"]["toptoon"]
        self.assertEqual(tt["latest"]["n_official"], 1)
        self.assertEqual({r["key"] for r in tt["by_kind"]}, {"원작 IP", "탑툰챗 오리지널"})
        self.assertAlmostEqual(tt["chars"][0]["conv"], 3.33, places=2)

    def test_daily_and_intervals(self):
        days = {r["date"]: r for r in self.s["daily"]}
        self.assertEqual(days["2026-11-05"]["d"], 1000)                                 # 자체 수집 전 날짜는 HTS 기록
        self.assertNotEqual(days["2026-11-10"]["d"], 999999)                            # 자체 수집 첫날부터는 우리 값
        self.assertEqual(days["2026-11-20"]["d"], 15 * 24)
        iv = self.s["intervals"]
        self.assertEqual(iv[0]["t1"], C.iso(self.last))                                 # 최신이 앞
        self.assertEqual(iv[0]["per_h"], 15.0)
        self.assertEqual(iv[-1]["t1"], "2026-11-10T00:00:00+09:00")                    # 끝은 HTS 구간

    def test_compare(self):
        rows = self.view["data"]["compare"]["rows"]
        self.assertEqual(rows["teaz"]["n_chars"], 3)
        self.assertIsNotNone(rows["teaz"]["mom_pct"])
        self.assertEqual(self.s["lifetime"]["dplus"], (self.last.date() - dt.date(2026, 10, 19)).days)


if __name__ == "__main__":
    unittest.main()
