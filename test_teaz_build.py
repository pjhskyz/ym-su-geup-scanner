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


class MultiTest(unittest.TestCase):
    def test_rooms_are_shown_apart(self):
        with tempfile.TemporaryDirectory() as tmp:
            d, t0 = Path(tmp), dt.datetime(2026, 12, 29, 14, 0, tzinfo=KST)
            for h in range(0, 60):
                s = snap(t0 + dt.timedelta(hours=h), [100], [1000 + h])
                if h == 0:
                    C.merge(d, s)                                   # 단체방을 세기 전 스냅샷
                    self.assertIsNone(B.build(d)["data"]["multi"])
                    continue
                s["svc"][C.MULTI] = {"chars": {"5": {"name": "방", "count": 5000 + 10 * h, "views": 90000, "likes": 5, "created_at": "2026-09-26T12:00:00Z", "genre": "drama", "official": False}}, "hidden": ["5"], "gone": {}}
                C.merge(d, s)
            v = B.build(d)["data"]
            self.assertEqual(v["services"]["toptoon"]["latest"]["count"], 1059)      # 캐릭터 합계에는 넣지 않는다
            self.assertNotIn(C.MULTI, v["regions"])
            m = v["multi"]
            self.assertEqual((m["latest"]["count"], m["latest"]["n_chars"], m["growth"]["d24"], m["chars"][0]["name"]), (5590, 1, 240, "방"))
            self.assertEqual([(r["date"], r["d"], r["partial"]) for r in m["daily"]], [("2026-12-30", 240, False), ("2026-12-31", 240, False), ("2027-01-01", 10, True)][:len(m["daily"])])


class GapTest(unittest.TestCase):
    """캐릭터가 통째로 빠진 스냅샷(탑툰챗 KR 2026-12-24 12:00~)은 누적에서 빈칸으로 두고, 그 사이 늘어난 양은 날짜별로 나눠 추정으로 표시한다."""
    D = dt.datetime(2026, 12, 23, 0, 0, tzinfo=KST)

    def build(self, resume):
        """시간당 100씩 늘다가 24일 12:00 부터 전연령 1개(5건)만 보이고, resume 시각부터 다시 모두 보인다."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        d = Path(tmp.name)
        full = lambda h: [50000 + 100 * h, 40000, 5]
        rows, daily, recent, h = [], {}, [], 0
        end = self.D + dt.timedelta(days=6)
        t = self.D
        while t <= end:
            bad = dt.datetime(2026, 12, 24, 12, 0, tzinfo=KST) <= t < resume
            c = {"2": 5} if bad else {str(i): v for i, v in enumerate(full(h))}
            rows.append([C.iso(t), None, sum(c.values()), None, None, None])
            daily.setdefault(t.date().isoformat(), {"t": C.iso(t), "c": c})
            recent = recent[-29:] + [{"t": C.iso(t), "svc": {"toptoon": c}}]
            t, h = t + dt.timedelta(hours=1), h + 1
        chars = {k: {"name": f"탑툰{k}", "count": v, "views": 10, "likes": 1, "created_at": "2026-03-01T00:00:00Z", "genre": "romance", "work": "작품", "official": True}
                 for k, v in c.items()}
        ev = [{"kind": "hidden", "svc": "toptoon", "id": str(i), "name": f"탑툰{i}", "ts": "2026-12-24T12:00:00+09:00"} for i in range(9)]
        ev.append({"kind": "gone", "svc": "toptoon", "id": "0", "name": "탑툰0", "ts": "2026-12-23T00:00:00+09:00"})
        for name, obj in (("series", {"cols": C.SERVICES, "rows": rows}), ("daily", {"toptoon": daily}), ("recent", recent), ("events", ev),
                          ("latest", {"t": C.iso(end), "errors": {}, "svc": {"toptoon": {"t": C.iso(end), "chars": chars, "hidden": []}}})):
            (d / f"{name}.json").write_text(json.dumps(obj))
        return B.build(d)["data"]["services"]["toptoon"]

    def test_gap_is_blank_in_total_and_split_by_day(self):
        s = self.build(dt.datetime(2026, 12, 27, 6, 0, tzinfo=KST))
        self.assertEqual(s["gaps"], [{"t0": "2026-12-24T11:00:00+09:00", "t1": "2026-12-27T06:00:00+09:00", "d": 6700}])
        self.assertFalse(s["incomplete"])
        self.assertTrue(all(p["v"] > 80000 for p in s["series"]))
        self.assertTrue(all(i["d"] == 100 for i in s["intervals"]))
        day = {r["date"]: r for r in s["daily"]}
        self.assertEqual(sorted(day), [f"2026-12-{d}" for d in range(24, 30)])
        got = [(day[f"2026-12-{d}"]["d"], day[f"2026-12-{d}"]["est"], day[f"2026-12-{d}"]["partial"], day[f"2026-12-{d}"]["gap"]) for d in range(24, 28)]
        self.assertEqual(got, [(2400, 1300, False, True), (2400, 2400, False, True), (2400, 2400, False, True), (2400, 600, False, True)])   # 24일 11시 → 27일 6시만 추정
        self.assertEqual([(day[f"2026-12-{d}"]["v1"], day[f"2026-12-{d}"].get("v1_est")) for d in (24, 25, 26, 27)],
                         [(94805, True), (97205, True), (99605, True), (102005, None)])                 # 27일 0시까지의 합계는 추정, 그 뒤는 실제
        self.assertEqual((day["2026-12-28"]["d"], day["2026-12-28"]["partial"]), (2400, False))
        self.assertNotIn("gap", day["2026-12-28"])
        self.assertNotIn("est", day["2026-12-28"])
        self.assertEqual(s["growth"]["d24"], 2400)

    def test_gap_is_split_by_usual_hours(self):
        """하루 증가가 모두 저녁(18~24시)에 몰리는 서비스 — 빠진 낮에는 0, 빠진 저녁에 몰아서 나누고 합은 실제 증가와 같다. 손으로 더한 캐릭터는 증가로 치지 않는다."""
        t0 = self.D - dt.timedelta(days=10)
        v = lambda t: 50000 + 1200 * (t - t0).days + max(0, t.hour - 18) * 200
        a, b = self.D + dt.timedelta(hours=12), self.D + dt.timedelta(days=2, hours=21)
        ts = [t0 + dt.timedelta(hours=h) for h in range(24 * 14)]
        added = {"x": (b, 7000, False, None)}
        pts = [(t, v(t) + (7000 if t >= b else 0)) for t in ts if t <= a or t >= b]
        self.assertEqual(list(B.split_gap(pts, a, b, added).values()), [1200, 1200, 600])
        rows = {r["date"]: r for r in B.daily_rows(pts, [], ts[0], None, ts[-1], [(a, b)], added)}
        self.assertEqual([(rows[f"2026-12-{d}"]["d"], rows[f"2026-12-{d}"]["est"], rows[f"2026-12-{d}"]["partial"]) for d in (23, 24, 25)],
                         [(1200, 1200, False), (1200, 1200, False), (1200, 600, False)])

    def test_30_day_base_inside_gap(self):
        """30일 전이 빠진 구간이면 그때까지의 추정 증가만 더한다 — 구간 끝에서 손으로 더한 7,000 은 섞이지 않는다."""
        t = lambda h: self.D + dt.timedelta(hours=h)
        pts = [(t(0), 1000), (t(10), 1100), (t(60), 8600), (t(70), 8700)]
        gaps, added = [(t(10), t(60))], {"x": (t(60), 7000, False, None)}
        self.assertEqual(B.base_at(pts, t(20), gaps=gaps, added=added), (t(20), 1200))
        self.assertEqual(B.base_at(pts, t(50), gaps=gaps, added=added), (t(50), 1500))               # 앞 점에서 36시간이 넘어도 비지 않는다
        self.assertEqual(B.base_at(pts, t(10), gaps=gaps, added=added), (t(10), 1100))
        self.assertEqual(B.base_at(pts, t(60), gaps=gaps, added=added), (t(60), 8600))
        far = [(t(0), 1000), (t(10), 1100), (t(130), 9000)]                                          # 나눌 수 없는 긴 구간은 앞 점(36시간 안)만 쓴다
        self.assertEqual(B.base_at(far, t(30), gaps=[(t(10), t(130))]), (t(10), 1100))
        self.assertIsNone(B.base_at(far, t(60), gaps=[(t(10), t(130))]))

    def test_gap_too_long_is_not_split(self):
        s = self.build(self.D + dt.timedelta(days=6))                                                # 4일 넘게 빠졌고, 마지막 스냅샷이 다시 집계한 첫 점
        self.assertIsNone(s["gaps"][0]["d"])
        self.assertTrue(s["daily"][0]["partial"])
        self.assertNotIn("est", s["daily"][0])
        self.assertEqual([r["date"] for r in s["daily"]], ["2026-12-24"])
        self.assertFalse(s["incomplete"])

    def test_events_are_grouped(self):
        s = self.build(dt.datetime(2026, 12, 27, 6, 0, tzinfo=KST))
        self.assertEqual(s["events"], [{"kind": "hidden", "name": "탑툰0 외 8개", "ts": "2026-12-24T12:00:00+09:00"}])   # 살아 있는 캐릭터의 '사라짐'은 뺀다

    def test_still_broken_is_marked(self):
        s = self.build(dt.datetime(2027, 1, 1, tzinfo=KST))
        self.assertTrue(s["incomplete"])
        self.assertEqual(s["gaps"][-1]["t1"], None)
        self.assertIsNone(s["growth"]["mom"])
        self.assertNotIn("d24", s["growth"])

    def test_seam_between_hts_and_own_is_not_a_daily_loss(self):
        t = lambda h: self.D + dt.timedelta(hours=h)
        pts = [(t(-1), 1000), (t(20), 1200), (t(20.5), 900), (t(23), 950)]                          # 전날 끝 · HTS 끝 · 자체 수집 시작(세는 캐릭터가 적음) · 그날 끝
        rows = B.daily_rows(pts, [], t(20.5), None, t(23))
        self.assertEqual([(r["date"], r["d"]) for r in rows], [("2026-12-23", 250)])

    def added_case(self, in_hts=(), start_b="2026-05-01T00:00:00Z"):
        """캐릭터 a(시간당 10)를 32일 세다가 마지막 날 낮 12시에 누적 5,000짜리 b(시간당 1)를 손으로 더했다."""
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        d, t0 = Path(tmp.name), dt.datetime(2026, 11, 20, 0, 0, tzinfo=KST)
        old, B.EXTRA_IDS = B.EXTRA_IDS, d / "extra.json"
        self.addCleanup(setattr, B, "EXTRA_IDS", old)
        B.EXTRA_IDS.write_text(json.dumps({"counted_by_hts": {"toptoon": list(in_hts)}}))
        f, end = dt.datetime(2026, 12, 21, 12, 0, tzinfo=KST), dt.datetime(2026, 12, 21, 20, 0, tzinfo=KST)
        rows, daily, recent, h, t = [], {}, [], 0, t0
        while t <= end:
            c = {"a": 10000 + 10 * h}
            if t >= f:
                c["b"] = 5000 + int((t - f).total_seconds() // 3600)
            rows.append([C.iso(t), None, sum(c.values()), None, None, None])
            daily.setdefault(t.date().isoformat(), {"t": C.iso(t), "c": c})
            recent = recent[-29:] + [{"t": C.iso(t), "svc": {"toptoon": c}}]
            t, h = t + dt.timedelta(hours=1), h + 1
        chars = {k: {"name": k, "count": v, "views": 1, "likes": 1, "created_at": "2026-05-01T00:00:00Z", "start_at": start_b if k == "b" else None, "official": True} for k, v in c.items()}
        for name, obj in (("series", {"cols": C.SERVICES, "rows": rows}), ("daily", {"toptoon": daily}), ("recent", recent), ("added", {"toptoon": {"b": [C.iso(f), 5000]}}),
                          ("latest", {"t": C.iso(end), "errors": {}, "svc": {"toptoon": {"t": C.iso(end), "chars": chars, "hidden": ["b"]}}})):
            (d / f"{name}.json").write_text(json.dumps(obj))
        return B.build(d)["data"]["services"]["toptoon"]

    def test_added_characters_count_in_total_but_not_as_growth(self):
        s = self.added_case()
        self.assertEqual(s["latest"]["count"], 10000 + 10 * (31 * 24 + 20) + 5008)               # 합계에는 들어간다
        g = s["growth"]
        self.assertEqual((g["d24"], g["mom"], g["mom_excl"]), (240, 7200, 1))                    # 증가는 a 끼리만
        self.assertEqual(g["mom_pct"], round(7200 / (10000 + 10 * 44) * 100, 1))
        self.assertEqual(g["rate_recent"], 11.0)                                                 # 더한 뒤로는 b 도 함께 센다
        self.assertEqual(s["daily"][-1]["d"], 10 * 20 + 8)                                       # 5,000 은 그날 증가가 아니다
        self.assertTrue(all(i["d"] in (10, 11) for i in s["intervals"]))
        self.assertEqual(s["added"], [{"t": "2026-12-21T12:00:00+09:00", "n": 1, "count": 5000}])

    def test_newly_released_character_counts_as_30day_growth(self):
        """12/18 에 나온 캐릭터를 12/21 에 더했다 — 30일 증가에는 들어가고, 더한 날 하루·24시간 증가로는 치지 않는다."""
        s = self.added_case(start_b="2026-12-18T03:00:00Z")
        g = s["growth"]
        self.assertEqual((g["mom"], g.get("mom_excl")), (7200 + 5008, None))
        self.assertEqual(g["d24"], 240)
        self.assertEqual(s["daily"][-1]["d"], 10 * 20 + 8)
        self.assertTrue(all(i["d"] in (10, 11) for i in s["intervals"]))
        self.assertEqual(s["added"], [])                                                         # 화면 안내는 오래전부터 있던 캐릭터만

    def test_character_released_today_counts_as_today(self):
        s = self.added_case(start_b="2026-12-21T01:00:00Z")                                      # 그날 오전 10시 공개
        self.assertEqual(s["daily"][-1]["d"], 10 * 20 + 5008)
        self.assertEqual(s["growth"]["d24"], 240 + 5008)

    def test_added_character_already_in_hts_total(self):
        self.assertEqual(self.added_case(in_hts=["b"])["added"], [])                             # 화면 안내에는 넣지 않는다

    def fill_case(self, fill):
        old, B.FILL = B.FILL, Path(tempfile.mkdtemp()) / "fill.json"
        self.addCleanup(setattr, B, "FILL", old)
        B.FILL.write_text(json.dumps(fill))

    def test_missed_character_is_filled_before_first_count(self):
        """12/21 10시에 나온 b 를 12시(5,000)에야 셌다 — 그 앞 값을 채우면 합계가 뛰지 않고 공개된 뒤 늘어난 만큼이 증가로 잡힌다."""
        self.fill_case({"chars": {"toptoon": {"b": [["2026-12-21T10:00:00+09:00", 0], ["2026-12-21T11:00:00+09:00", 3000]]}}})
        s = self.added_case(start_b="2026-12-21T01:00:00Z")
        v = {p["t"][5:13]: p["v"] for p in s["series"]}
        a = lambda h: 10000 + 10 * (31 * 24 + h)
        self.assertEqual([v[f"12-21T{h}"] - a(int(h)) for h in ("09", "10", "11", "12", "13")], [0, 0, 3000, 5000, 5001])
        self.assertEqual([i["d"] for i in s["intervals"] if i["t1"][5:13] in ("12-21T11", "12-21T12")], [2010, 3010])
        self.assertEqual((s["daily"][-1]["d"], s["growth"]["d24"], s["added"]), (10 * 20 + 5008, 240 + 5008, []))

    def test_fill_is_not_used_until_character_is_counted(self):
        """채울 값이 있어도 아직 집계하지 않은 캐릭터면 합계에 넣지 않는다(넣었다가 줄어드는 것을 막는다)."""
        self.fill_case({"chars": {"toptoon": {"zz": [["2026-12-21T10:00:00+09:00", 0], ["2026-12-21T11:00:00+09:00", 3000]]}}})
        self.assertEqual(self.added_case()["daily"][-1]["d"], 10 * 20 + 8)

    def test_hts_total_replaces_own_where_character_was_missed(self):
        """자체 수집에 캐릭터 하나가 빠져 있던 구간은 HTS 합계를 쓴다 — 맞닿는 곳에서 줄지 않고, 구간 밖은 그대로다."""
        t = lambda h: C.iso(self.D + dt.timedelta(hours=h))
        series = {"cols": ["toptoon"], "rows": [[t(1), 900], [t(2), 910], [t(3), 920], [t(9), 2000]]}
        seed = {"svc": {"toptoon": {"series": [{"t": t(0), "v": 1000}, {"t": t(1), "v": 1010}]}}}
        hts = [[t(0), 1000], [t(1), 1010], [t(2), 1021], [t(3), 1033]]
        got = [((x - self.D).total_seconds() / 3600, v) for x, v in B.total_points("toptoon", series, seed, hts)]
        self.assertEqual(got, [(0, 1000), (1, 1010), (2, 1021), (3, 1033), (9, 2000)])
        self.assertEqual([v for _, v in B.total_points("toptoon", series, seed)], [1000, 900, 910, 920, 2000])

    def test_fill_file(self):
        """채운 자료는 시각 순이고 누적값이라 줄지 않는다."""
        d = json.loads(B.FILL.read_text(encoding="utf-8"))
        for rows in list(d["hts_total"].values()) + list(d["chars"]["toptoon"].values()):
            self.assertTrue(all(B.ts(a[0]) < B.ts(b[0]) and a[1] <= b[1] for a, b in zip(rows, rows[1:])))

    def test_day_is_cut_at_midnight(self):
        """0시 점이 있으면 그 값, 없으면 앞뒤 점을 시간 비율로 나눈 값으로 하루를 끊는다."""
        t = lambda h: self.D + dt.timedelta(hours=h)
        pts = [(t(0), 1000), (t(23.5), 1470), (t(24), 1480), (t(47), 1940), (t(49), 1980), (t(60), 2200)]
        rows = B.daily_rows(pts, [], t(0), None, t(60))
        self.assertEqual([(r["date"][-2:], r["d"], r["partial"]) for r in rows], [("24", 480, False), ("25", 240, True)])

    def test_one_round_listing_miss_is_dropped(self):
        t = lambda h: self.D + dt.timedelta(hours=h)
        pts, gaps = B.healthy([(t(0), 1000), (t(0.5), 950), (t(1), 1010), (t(1.5), 1020), (t(2), 990)])
        self.assertEqual(([v for _, v in pts], gaps), ([1000, 1010, 1020, 990], []))             # 돌아온 것은 빼고, 아직 모르는 마지막 점은 둔다

    def test_base_30_days_ago_between_daily_points(self):
        t = lambda h: self.D + dt.timedelta(hours=h)
        pts = [(t(0), 1000), (t(24), 1240), (t(48), 1500)]
        self.assertEqual(B.base_at(pts, t(12)), (t(12), 1120))
        self.assertEqual(B.base_at(pts, t(24.5)), (t(24), 1240))
        self.assertIsNone(B.base_at(pts, t(100)))

    def test_small_dips_are_kept(self):
        t = [self.D + dt.timedelta(hours=k) for k in range(4)]
        pts, gaps = B.healthy([(t[0], 1000), (t[1], 980), (t[2], 990), (t[3], 850)])
        self.assertEqual((len(pts), gaps), (4, []))


if __name__ == "__main__":
    unittest.main()
