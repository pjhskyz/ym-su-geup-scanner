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
        self.kr_list, self.detail, self.lookups = None, {}, []      # 탑툰챗 KR 목록과 개별 조회(없으면 404)
        self.rooms = {}                                             # 단체방 개별 조회 {id: 채팅 수 또는 오류} — 로그인하지 않으면 목록은 늘 비어 있다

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
        if url.startswith("https://chat.toptoon.com/api/content?"):
            return {"success": True, "data": {"items": [], "total": 0, "page": 1, "limit": 50, "totalPages": 0}}
        if url.startswith("https://chat.toptoon.com/api/content/"):
            i = url.rsplit("/", 1)[1]
            r = self.rooms.get(i)
            if r is None:
                raise C.NotFound("HTTP 404")
            if isinstance(r, Exception):
                raise r
            return {"success": True, "data": {"id": int(i), "title": f"단체방{i}", "chatCount": r, "viewCount": 100, "likeCount": 2, "genre": "drama",
                                              "conversationType": "multi", "isLicensed": False, "safeThumbnail": "https://s/r.jpg", "hashtags": ["원작B", "c"]}}
        if url.startswith("https://chat.toptoon.com/api/characters/"):
            self.lookups.append(url.rsplit("/", 1)[1])
            r = self.detail.get(url.rsplit("/", 1)[1])
            if r is None:
                raise C.NotFound("HTTP 404")
            if isinstance(r, Exception):
                raise r
            return {"success": True, "data": r}
        if url.startswith("https://chat.toptoon.com/api/characters") and self.kr_list is not None:
            return {"success": True, "data": {"data": self.kr_list, "pagination": {"page": 1, "totalPages": 1}}}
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


class MultiRoomTest(unittest.TestCase):
    """단체방 — 목록이 비어 있어도 적어 둔 방을 하나씩 조회해, 캐릭터 합계와 섞지 않고 따로 센다."""
    T = dt.datetime(2026, 12, 29, 14, 0, tzinfo=KST)

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.extra, C.EXTRA_IDS = C.EXTRA_IDS, self.d / "extra.json"
        self.ids({"5": "2026-09-26T12:00:00Z", "6": "2026-08-30T12:00:00Z"})

    def tearDown(self):
        C.EXTRA_IDS = self.extra
        self.tmp.cleanup()

    def ids(self, rooms):
        C.EXTRA_IDS.write_text(json.dumps({C.MULTI: rooms}))

    def step(self, rooms, minutes=0):
        web = FakeWeb([1])
        web.rooms = rooms
        snap = C.collect(C.load(self.d / "latest.json", None), web, self.T + dt.timedelta(minutes=minutes), known=C.known_toptoon(self.d))
        C.merge(self.d, snap)
        return snap, C.load(self.d / "series.json", {})

    def test_counted_apart_from_characters(self):
        # 단체방을 세기 전에 쌓인 자료(칸이 하나 적다)에 이어 붙는다
        old = [s for s in C.SERVICES if s != C.MULTI]
        C.dump(self.d / "series.json", {"cols": old, "rows": [["2026-12-29T13:30:00+09:00", 1, 2, 3, 4, 5]]})
        snap, series = self.step({"5": 1000, "6": 2000})
        self.assertEqual(series["cols"], old + [C.MULTI])
        self.assertEqual(series["rows"][0], ["2026-12-29T13:30:00+09:00", 1, 2, 3, 4, 5, None])
        self.assertEqual(series["rows"][1][-1], 3000)
        self.assertNotIn("단체방5", [c["name"] for c in snap["svc"]["toptoon"]["chars"].values()])
        room = snap["svc"][C.MULTI]["chars"]["5"]
        self.assertEqual((room["name"], room["count"], room["start_at"], room["created_at"], room["work"]), ("단체방5", 1000, "2026-09-26T12:00:00Z", "2026-09-26T12:00:00Z", "원작B"))
        self.assertEqual(C.load(self.d / "events.json", None), [])

    def test_new_room_and_failures(self):
        self.step({"5": 1000, "6": 2000})
        self.ids({"5": "2026-09-26T12:00:00Z", "6": "2026-08-30T12:00:00Z", "7": "2026-12-29T03:00:00Z"})
        snap, series = self.step({"5": C.FetchError("HTTP 500"), "6": 2010, "7": 50}, 30)          # 5 는 잠깐 실패 — 직전 값
        self.assertEqual(series["rows"][-1][-1], 1000 + 2010 + 50)
        self.assertEqual(C.load(self.d / "added.json", {}), {C.MULTI: {"7": [snap["t"], 50]}})
        self.assertEqual([(e["kind"], e["svc"], e["id"]) for e in C.load(self.d / "events.json", [])], [("new", C.MULTI, "7")])
        snap, series = self.step({}, 60)                                                            # 모두 404 — 합계를 0 으로 적지 않는다
        self.assertIn(C.MULTI, snap["errors"])
        self.assertIsNone(series["rows"][-1][-1])
        self.assertIsNotNone(series["rows"][-1][2])                                                 # 캐릭터 집계에는 영향이 없다

    def test_skipped_without_ids(self):
        self.ids({})
        snap, _ = self.step({"5": 1})
        self.assertNotIn(C.MULTI, snap["svc"])
        self.assertNotIn(C.MULTI, snap["errors"])
        self.assertNotIn(C.MULTI, C.summary(snap))


class ToptoonHiddenTest(unittest.TestCase):
    """2026-12-24 12:00 — KR 목록이 로그인하지 않으면 전연령만 주도록 바뀌어 성인 캐릭터 152개가 모두 목록에서 사라진 일."""
    T = dt.datetime(2026, 12, 24, 11, 30, tzinfo=KST)

    def web(self, listed, detail=()):
        w = FakeWeb([1])
        w.kr_list = [tt_item(i, c) for i, c in listed]
        w.detail = {str(i): (c if isinstance(c, Exception) else tt_item(i, c)) for i, c in detail}
        return w

    def step(self, d, web, t):
        snap = C.collect(C.load(d / "latest.json", None), web, t, known=C.known_toptoon(d))
        C.merge(d, snap)
        return snap, json.loads((d / "latest.json").read_text()), json.loads((d / "series.json").read_text())

    def kr(self, series):
        i = series["cols"].index("toptoon") + 1
        return [r[i] for r in series["rows"]]

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.d = Path(self.tmp.name)
        self.extra, C.EXTRA_IDS = C.EXTRA_IDS, self.d / "extra.json"
        self.old = [(i, 1000 * i) for i in range(1, 11)]                 # 성인 10개, 합계 55,000

    def tearDown(self):
        C.EXTRA_IDS = self.extra
        self.tmp.cleanup()

    def test_hidden_characters_stay_in_total(self):
        self.step(self.d, self.web(self.old), self.T)
        web = self.web([(99, 5)], [(i, c + 10) for i, c in self.old])     # 목록에는 새 전연령 1개뿐
        _, latest, series = self.step(self.d, web, self.T + dt.timedelta(minutes=30))
        self.assertEqual(self.kr(series), [55000, 55100 + 5])
        self.assertEqual(len(latest["svc"]["toptoon"]["hidden"]), 10)

    def test_recovers_after_characters_were_already_lost(self):
        """고치기 전 코드가 남긴 상태(최신 스냅샷에 전연령 1개뿐, 152개는 '사라짐')에서 되살린다."""
        self.step(self.d, self.web(self.old), self.T)
        late = self.T + dt.timedelta(minutes=30)
        latest = json.loads((self.d / "latest.json").read_text())
        latest["svc"]["toptoon"]["chars"] = {"99": C.toptoon_char(tt_item(99, 5))}
        C.dump(self.d / "latest.json", latest)
        C.dump(self.d / "events.json", [{"kind": "gone", "svc": "toptoon", "id": str(i), "name": f"탑툰{i}", "ts": C.iso(late)} for i, _ in self.old])
        (self.d / "extra.json").write_text(json.dumps({"toptoon": ["500"]}))      # 우리가 본 적 없는 캐릭터도 손으로 더할 수 있다
        web = self.web([(99, 6)], [(i, c + 50) for i, c in self.old] + [(500, 700)])
        for k in (2, 3, 4):
            _, latest, series = self.step(self.d, web, self.T + dt.timedelta(hours=k))
            self.assertEqual(self.kr(series)[-1], 55500 + 700 + 6)
        ev = [e for e in json.loads((self.d / "events.json").read_text()) if e["svc"] == "toptoon"]
        self.assertEqual({(e["kind"], e["ts"]) for e in ev}, {("hidden", C.iso(late))})   # '사라짐'은 '목록 숨김'으로 고치고, 새 캐릭터로 적지 않는다
        self.assertEqual(len(ev), 10)
        added = json.loads((self.d / "added.json").read_text())
        self.assertEqual(added, {"toptoon": {"500": [C.iso(self.T + dt.timedelta(hours=2)), 700]}})   # 처음 센 시각과 값만, 되살린 10개는 아니다

    def test_newly_released_added_character_is_logged_as_new(self):
        self.step(self.d, self.web(self.old), self.T)
        (self.d / "extra.json").write_text(json.dumps({"toptoon": ["500", "600"]}))
        web = self.web(self.old, [(500, 700), (600, 80)])
        web.detail["600"]["startAt"] = "2026-12-22T03:00:00Z"                 # 이틀 전 공개. 500 은 3월에 나온 것
        for k in (1, 2, 3):
            self.step(self.d, web, self.T + dt.timedelta(minutes=30 * k))
        ev = [(e["kind"], e["id"], e["ts"]) for e in json.loads((self.d / "events.json").read_text()) if e["svc"] == "toptoon"]
        self.assertEqual(ev, [("new", "600", C.iso(self.T + dt.timedelta(minutes=30)))])
        self.assertEqual(set(json.loads((self.d / "added.json").read_text())["toptoon"]), {"500", "600"})

    def test_gone_is_counted_out_and_not_asked_again_within_a_day(self):
        self.step(self.d, self.web(self.old), self.T)
        web = self.web(self.old[1:])                                         # 1번이 정말 삭제됨(404)
        _, latest, series = self.step(self.d, web, self.T + dt.timedelta(minutes=30))
        self.assertEqual(self.kr(series)[-1], 54000)
        self.assertEqual(web.lookups, ["1"])
        web = self.web(self.old[1:])
        self.step(self.d, web, self.T + dt.timedelta(hours=1))
        self.assertEqual(web.lookups, [])
        web = self.web(self.old[1:])
        self.step(self.d, web, self.T + dt.timedelta(hours=26))
        self.assertEqual(web.lookups, ["1"])

    def test_temporary_failure_keeps_last_value(self):
        self.step(self.d, self.web(self.old), self.T)
        web = self.web([(99, 5)], [(i, C.FetchError("HTTP 502") if i == 10 else c + 10) for i, c in self.old])
        _, latest, series = self.step(self.d, web, self.T + dt.timedelta(minutes=30))
        self.assertEqual(self.kr(series)[-1], 45000 + 90 + 10000 + 5)        # 10번은 직전 값 그대로

    def test_many_failures_leave_blank(self):
        self.step(self.d, self.web(self.old), self.T)
        web = self.web([(99, 5)], [(i, C.FetchError("HTTP 403")) for i, c in self.old])
        snap, latest, series = self.step(self.d, web, self.T + dt.timedelta(minutes=30))
        self.assertEqual(self.kr(series), [55000, None])
        self.assertIn("조회 실패", snap["errors"]["toptoon"])
        self.assertEqual(len(web.lookups), 4)                                # 막힌 듯하면 더 두드리지 않는다
        self.assertEqual(len(latest["svc"]["toptoon"]["chars"]), 10)         # 화면은 직전 스냅샷

    def test_sudden_drop_is_not_saved(self):
        self.step(self.d, self.web(self.old), self.T)
        snap, latest, series = self.step(self.d, self.web([(99, 5)]), self.T + dt.timedelta(minutes=30))   # 개별 조회까지 모두 404
        self.assertEqual(self.kr(series), [55000, None])
        self.assertIn("저장하지 않음", snap["errors"]["toptoon"])
        self.assertEqual(len(latest["svc"]["toptoon"]["chars"]), 10)

    def test_one_round_paging_miss_is_not_an_event(self):
        self.step(self.d, self.web(self.old), self.T)
        self.step(self.d, self.web(self.old[1:], self.old[:1]), self.T + dt.timedelta(minutes=30))
        _, latest, series = self.step(self.d, self.web(self.old), self.T + dt.timedelta(hours=1))
        self.assertEqual(self.kr(series), [55000] * 3)
        self.assertEqual([e for e in json.loads((self.d / "events.json").read_text()) if e["svc"] == "toptoon"], [])


if __name__ == "__main__":
    unittest.main()
