import datetime as dt
import json
import tempfile
import unittest
from pathlib import Path

import sys
sys.path.insert(0, str(Path(__file__).parent / "charchat_pipeline"))
import teaz_collect as C  # noqa: E402

KST = C.KST


def teaz_item(i, count, likes=1):
    return {"id": f"t{i}", "name": f"티즈{i}", "message_count": count, "like_count": likes, "created_at": "2026-10-01T00:00:00Z",
            "genre": "bl", "source_work_title": "원작", "avatar_url": "https://img/x.webp", "tags": [{"name": "태그"}]}


def tt_item(i, chat, views=100):
    return {"id": i, "name": f"탑툰{i}", "chatCount": chat, "viewCount": views, "likeCount": 3, "createdAt": "2026-03-01T00:00:00Z",
            "genre": "romance", "isOfficial": i % 2 == 0, "safeThumbnail": "https://s/x.jpg", "hashtags": ["원작A", "b"]}


class FakeWeb:
    """공개 API 흉내. teaz 는 커서 2쪽, 탑툰 KR 은 3쪽, JP 는 1쪽, NA 는 실패, TW 는 빈 목록."""
    def __init__(self, teaz_counts, removed=(), hidden_alive=()):
        self.teaz_counts, self.removed, self.hidden_alive = teaz_counts, set(removed), set(hidden_alive)
        self.calls = []

    def __call__(self, url):
        self.calls.append(url)
        if url.startswith(C.TEAZ_API + "/"):
            cid = url.rsplit("/", 1)[1]
            if cid in self.hidden_alive:
                return teaz_item(int(cid[1:]), 999)
            raise C.FetchError("HTTP 404")
        if url.startswith(C.TEAZ_ROOMS) or url.startswith(C.TEAZ_API):
            items = [teaz_item(i, c) for i, c in enumerate(self.teaz_counts) if f"t{i}" not in self.removed | self.hidden_alive]
            if url.startswith(C.TEAZ_ROOMS):
                # 캐릭터마다 자기 방 하나 + t0 의 미션방 하나(메시지 7, 따로 센다)
                items = [{"id": f"r{it['id']}", "play_mode": "relationship", "name": it["name"], "entry_character": dict(it)} for it in items]
                if items and items[0]["entry_character"]["id"] == "t0":
                    items.append({"id": "m0", "play_mode": "mission", "name": "미션", "entry_character": dict(teaz_item(0, 7))})
            else:
                for it in items:
                    it["room_id"] = f"r{it['id']}"
            if "cursor=" in url:
                return {"items": items[2:], "next_cursor": None}
            return {"items": items[:2], "next_cursor": "abc/def="}
        if url.startswith("https://chat.toptoon.com/api/characters"):
            page = int(url.split("page=")[1].split("&")[0])
            return {"success": True, "data": {"data": [tt_item(page * 10 + k, 100 * page + k) for k in range(2)], "pagination": {"page": page, "totalPages": 3}}}
        if url.startswith("https://chat.toptoon.jp"):
            return {"success": True, "data": {"data": [tt_item(1, 50)], "pagination": {"totalPages": 1}}}
        if url.startswith("https://chat.global.toptoon.com"):
            raise C.FetchError("HTTP 403")
        if url.startswith("https://chat.toptoon.net"):
            return {"success": True, "data": {"data": [], "pagination": {"totalPages": 1}}}
        raise AssertionError(url)


class CollectTest(unittest.TestCase):
    def test_collect_pages_and_errors(self):
        web = FakeWeb([10, 20, 30, 40])
        snap = C.collect(None, web, dt.datetime(2026, 12, 20, 10, 0, tzinfo=KST))
        self.assertEqual(len(snap["svc"]["teaz"]["chars"]), 5)                 # 캐릭터방 4 + 미션방 1
        self.assertEqual(snap["svc"]["teaz"]["chars"]["m0"]["mode"], "mission")
        self.assertEqual(snap["svc"]["teaz"]["chars"]["m0"]["count"], 7)
        self.assertEqual(snap["svc"]["teaz"]["chars"]["t0"]["count"], 10)
        self.assertIn("cursor=abc%2Fdef%3D", " ".join(web.calls))       # 커서는 주소용으로 감싼다
        self.assertEqual(C.total(snap["svc"]["teaz"]), 107)
        self.assertEqual(len(snap["svc"]["toptoon"]["chars"]), 6)        # 3쪽 모두
        self.assertEqual(snap["svc"]["toptoon"]["chars"]["10"]["work"], "원작A")
        self.assertEqual(snap["errors"]["toptoon_na"], "HTTP 403")
        self.assertIn("toptoon_tw", snap["errors"])                      # 빈 목록은 실패로
        self.assertIn("toptoon_jp: ok 캐릭터 1", C.summary(snap))

    def test_merge_series_recent_daily_events(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            t0 = dt.datetime(2026, 12, 20, 0, 10, tzinfo=KST)
            C.merge(d, C.collect(None, FakeWeb([10, 20, 30, 40]), t0))
            # 다음 스냅샷: t3 은 목록에서 빠졌지만 상세로 살아 있음(숨김), t2 는 사라짐, t4 신규
            prev = json.loads((d / "latest.json").read_text())
            web = FakeWeb([11, 22, 30, 41, 5], removed={"t2"}, hidden_alive={"t3"})
            t1 = t0 + dt.timedelta(minutes=30)
            C.merge(d, C.collect(prev, web, t1))
            latest = json.loads((d / "latest.json").read_text())
            self.assertEqual(latest["svc"]["teaz"]["hidden"], ["t3"])
            self.assertEqual(latest["svc"]["teaz"]["chars"]["t3"]["count"], 999)
            self.assertNotIn("t2", latest["svc"]["teaz"]["chars"])
            kinds = {(e["kind"], e["id"]) for e in json.loads((d / "events.json").read_text())}
            self.assertEqual(kinds, {("new", "t4"), ("hidden", "t3"), ("gone", "t2")})
            series = json.loads((d / "series.json").read_text())
            self.assertEqual(len(series["rows"]), 2)
            self.assertEqual(series["rows"][1][series["cols"].index("teaz") + 1], 11 + 22 + 999 + 5 + 7)   # t2 사라짐, t3 은 상세값 999
            self.assertIsNone(series["rows"][1][series["cols"].index("toptoon_na") + 1])   # 실패한 서비스는 빈 칸
            # 같은 날 두 번째 스냅샷은 daily 를 바꾸지 않는다
            daily = json.loads((d / "daily.json").read_text())
            self.assertEqual(daily["teaz"]["2026-12-20"]["c"]["t0"], 10)
            # 30시간 지난 recent 는 지운다
            t2 = t0 + dt.timedelta(hours=30, minutes=10)   # t0 은 30시간 넘음, t1 은 안 넘음
            C.merge(d, C.collect(json.loads((d / "latest.json").read_text()), FakeWeb([12, 23, 30, 42, 6], removed={"t2"}, hidden_alive={"t3"}), t2))
            recent = json.loads((d / "recent.json").read_text())
            self.assertEqual([r["t"] for r in recent], [C.iso(t1), C.iso(t2)])
            self.assertIn("2026-12-21", json.loads((d / "daily.json").read_text())["teaz"])

    def test_failed_service_keeps_previous_latest(self):
        with tempfile.TemporaryDirectory() as d:
            d = Path(d)
            t0 = dt.datetime(2026, 12, 20, 9, 0, tzinfo=KST)
            C.merge(d, C.collect(None, FakeWeb([1, 2]), t0))

            def broken(url):
                if url.startswith(C.TEAZ_API):
                    raise C.FetchError("HTTP 500")
                return FakeWeb([1, 2])(url)
            snap = C.collect(json.loads((d / "latest.json").read_text()), broken, t0 + dt.timedelta(minutes=30))
            C.merge(d, snap)
            latest = json.loads((d / "latest.json").read_text())
            self.assertEqual(latest["svc"]["teaz"]["t"], C.iso(t0))
            self.assertEqual(latest["errors"]["teaz"], "HTTP 500")


if __name__ == "__main__":
    unittest.main()
