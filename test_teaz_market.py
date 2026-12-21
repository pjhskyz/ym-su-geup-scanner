import datetime as dt
import json
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent / "charchat_pipeline"))
import collect_loop as L  # noqa: E402
import teaz_build as B  # noqa: E402
import teaz_market as M  # noqa: E402

KST = M.KST
SISE = """[['날짜', '시가', '고가', '저가', '종가', '거래량', '외국인소진율'],
["20261217", 4000, 4100, 3950, 3885, 120000, 1.1],
["20261218", 3900, 4200, 3900, 4165, 340000, 1.2],
["20261219", 0, 0, 0, 0, 0, 0],
["20261221", 4200, 4400, 4150, 4300, 210000, 1.3]
]"""


class ParseTest(unittest.TestCase):
    def test_parse_sise(self):
        px = M.parse_sise(SISE)
        self.assertEqual([p["t"] for p in px], ["2026-12-17", "2026-12-18", "2026-12-21"])  # 종가 0 인 칸 제외
        self.assertEqual(px[-1]["v"], 4300.0)

    def test_parse_empty(self):
        self.assertEqual(M.parse_sise(""), [])


class RefreshTest(unittest.TestCase):
    def test_refresh_codes_and_failure_keeps_old(self):
        with tempfile.TemporaryDirectory() as tmp:
            d = Path(tmp)
            (d / "hts_static.json").write_text(json.dumps({"market": {"companies": {"teaz": {"code": "020120"}, "toptoon": {"code": "134580"}}}}))
            (d / "market_px.json").write_text(json.dumps({"companies": {"toptoon": {"code": "134580", "price": 2650.0, "px": [{"t": "2026-12-18", "v": 2650.0}]}}}))
            seen = []

            def fetch(url):
                seen.append(url)
                if "134580" in url:
                    raise RuntimeError("HTTP 500")
                return SISE
            r = M.refresh(d, fetch, dt.datetime(2026, 12, 21, 11, 0, tzinfo=KST))
            self.assertEqual(r["companies"]["teaz"]["price"], 4300.0)
            self.assertEqual(r["companies"]["teaz"]["prev_close"], 4165.0)
            self.assertEqual(r["companies"]["toptoon"]["price"], 2650.0)  # 실패 → 직전 값 유지
            self.assertEqual(r["failed"][0]["code"], "134580")
            self.assertTrue(any("020120" in u and "endTime=20261221" in u for u in seen))
            self.assertTrue(M.fresh(d, 60, dt.datetime(2026, 12, 21, 11, 30, tzinfo=KST)))
            self.assertFalse(M.fresh(d, 60, dt.datetime(2026, 12, 21, 12, 30, tzinfo=KST)))


class OverlayTest(unittest.TestCase):
    def market(self):
        return {"companies": {"teaz": {"code": "020120", "price": 4165.0, "px": [{"t": "2026-12-17", "v": 3885.0}, {"t": "2026-12-18", "v": 4165.0}],
                                       "quote": {"mcap_eok": 1544.0, "per": 21.36, "eps": 195.0, "pbr": 0.73, "fwd_per": None, "fwd_eps": None, "prev_close": 3885.0}},
                              "toptoon": {"code": "134580", "price": 2650.0, "px": [{"t": "2026-12-18", "v": 2650.0}],
                                          "quote": {"mcap_eok": 1306.0, "per": 64.63, "eps": None, "pbr": 3.41}}}}

    def test_newer_own_prices_replace_and_rescale(self):
        own = {"companies": {"teaz": {"code": "020120", "price": 4300.0, "prev_close": 4165.0, "px": M.parse_sise(SISE)},
                             "toptoon": {"code": "134580", "price": 2915.0, "prev_close": 2650.0, "px": [{"t": "2026-12-18", "v": 2650.0}, {"t": "2026-12-21", "v": 2915.0}]}}}
        m, used = B.overlay_market(self.market(), own)
        self.assertTrue(used)
        t = m["companies"]["teaz"]
        self.assertEqual(t["price"], 4300.0)
        self.assertEqual(t["px"][-1], {"t": "2026-12-21", "v": 4300.0})
        self.assertEqual(t["quote"]["prev_close"], 4165.0)
        self.assertEqual(t["quote"]["mcap_eok"], round(1544 * 4300 / 4165))
        self.assertEqual(t["quote"]["per"], round(4300 / 195, 2))       # EPS 로 다시 계산
        self.assertEqual(t["quote"]["pbr"], round(0.73 * 4300 / 4165, 2))
        tt = m["companies"]["toptoon"]["quote"]
        self.assertEqual(tt["per"], round(64.63 * 1.1, 2))                # EPS 없으면 주가 비율
        self.assertEqual(m["companies"]["teaz"]["px_src"], "self")

    def test_older_own_prices_ignored(self):
        own = {"companies": {"teaz": {"price": 3885.0, "prev_close": 3800.0, "px": [{"t": "2026-12-17", "v": 3885.0}]}}}
        base = self.market()
        m, used = B.overlay_market(base, own)
        self.assertFalse(used)
        self.assertEqual(m, base)

    def test_no_hts_market_at_all(self):
        own = {"companies": {"teaz": {"code": "020120", "price": 4300.0, "prev_close": 4165.0, "px": M.parse_sise(SISE)}}}
        m, used = B.overlay_market(None, own)
        self.assertTrue(used)
        self.assertEqual(m["companies"]["teaz"]["price"], 4300.0)


class LoopTest(unittest.TestCase):
    def test_next_slot(self):
        t = dt.datetime(2026, 12, 21, 11, 20, 5, tzinfo=KST)
        self.assertEqual(L.next_slot(t), t.replace(minute=30, second=0))
        self.assertEqual(L.next_slot(t.replace(minute=30, second=0)), t.replace(hour=12, minute=0, second=0))
        self.assertEqual(L.next_slot(t.replace(minute=50)), t.replace(hour=12, minute=0, second=0))
        self.assertEqual(L.next_slot(t.replace(hour=23, minute=40)), dt.datetime(2026, 12, 22, 0, 0, tzinfo=KST))
        self.assertEqual(L.next_slot(t.replace(minute=0, second=0)), t.replace(minute=30, second=0))
        self.assertEqual(L.next_slot(t.replace(minute=59, second=59)), t.replace(hour=12, minute=0, second=0))

if __name__ == "__main__":
    unittest.main()
