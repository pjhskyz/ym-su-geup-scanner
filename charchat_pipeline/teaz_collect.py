"""티즈·탑툰챗 캐릭터별 누적 대화 지표를 공개 API 에서 받아 원자료 저장소(charchat-data 브랜치)에 쌓는다.

GitHub Actions(.github/workflows/charchat-collect.yml)가 30분마다 실행한다. 로그인·쿠키 없이 열리는 공개 API 만 쓴다.
  티즈    https://api.myteaz.io/chat/rooms                 (커서 페이지, 대화방마다 entry_character.message_count)
          https://api.myteaz.io/chat/characters            (원작 제목·작가 보충)
          https://api.myteaz.io/chat/characters/{id}       (목록에서 빠진 캐릭터 확인 — 살아 있으면 계속 집계)
          메시지는 대화방 단위로 센다. 일반 캐릭터방(relationship)은 캐릭터 id, 미션방(mission)은 방 id 로 저장한다
          (같은 캐릭터라도 미션방 메시지는 따로 센다 — HTS-Web [8000] 과 같은 단위, 합계가 홈 카드 숫자와 맞는다).
  탑툰챗  https://chat.toptoon.com/api/characters?page=N    (KR · 캐릭터별 chatCount · viewCount · likeCount)
          chat.toptoon.jp · chat.global.toptoon.com · chat.toptoon.net 같은 경로 (JP · NA · TW)

저장 형식(DATA 폴더, 모두 JSON):
  latest.json  마지막 스냅샷의 캐릭터별 값과 정보(이름·원작·장르·등록일·썸네일)
  series.json  스냅샷마다 서비스별 합계 {cols, rows:[[시각, 값...]]}
  recent.json  최근 30시간 스냅샷의 캐릭터별 누적값(24시간 증가 계산용)
  daily.json   KST 날짜마다 그날 첫 스냅샷의 캐릭터별 누적값(일간·MoM 계산용)
  events.json  새로 생긴 · 목록에서 숨겨진 · 사라진 캐릭터
  hts_static.json  HTS-Web [8000] 의 수익 모델 가정(pricing)·모회사 시장 자료(market)·서비스 정보(meta) — HTS 가 열릴 때마다 갱신
  hts_seed.json    자체 수집 시작 전 HTS 가 쌓은 합계 이력(series·intervals·daily) — 한 번만 받아 고정
사용:
  python charchat_pipeline/teaz_collect.py --data <폴더>          받아서 합치기
  python charchat_pipeline/teaz_collect.py --data <폴더> --dry    받기만 하고 요약 출력
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

KST = dt.timezone(dt.timedelta(hours=9))
UA = "Mozilla/5.0 (compatible; YMResearchScanner/1.0; +https://ymresearch-scanner.netlify.app)"
TEAZ_API = "https://api.myteaz.io/chat/characters"
TEAZ_ROOMS = "https://api.myteaz.io/chat/rooms"
TOPTOON_HOSTS = {
    "toptoon": "https://chat.toptoon.com",
    "toptoon_jp": "https://chat.toptoon.jp",
    "toptoon_na": "https://chat.global.toptoon.com",
    "toptoon_tw": "https://chat.toptoon.net",
}
SERVICES = ["teaz"] + list(TOPTOON_HOSTS)
HTS_API = "https://hts-web.duckdns.org/api/teaz"
RECENT_HOURS = 30
EVENTS_MAX = 300


class FetchError(RuntimeError):
    pass


def http_json(url: str, tries: int = 3, timeout: int = 25):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "application/json"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return json.loads(r.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            last = f"HTTP {e.code}"
            if e.code == 404:
                raise FetchError(last) from e
        except (urllib.error.URLError, TimeoutError, json.JSONDecodeError, ConnectionError) as e:
            last = type(e).__name__ + ": " + str(e)[:80]
        time.sleep(2 * (i + 1))
    raise FetchError(last or "unknown")


def now_kst() -> dt.datetime:
    return dt.datetime.now(KST).replace(microsecond=0)


def iso(t: dt.datetime) -> str:
    return t.astimezone(KST).isoformat()


def num(v):
    try:
        x = float(v)
    except (TypeError, ValueError):
        return None
    return int(x) if x == int(x) else x


# ------------------------------------------------------------------ 받기
def teaz_char(it: dict, mode: str = "relationship", room: dict | None = None) -> dict:
    tags = it.get("tags") or []
    return {
        "name": (room or {}).get("name") if mode == "mission" and (room or {}).get("name") else it.get("name"),
        "char": it.get("name") if mode == "mission" else None,
        "mode": mode,
        "count": num(it.get("message_count")),
        "likes": num(it.get("like_count")),
        "created_at": it.get("created_at"),
        "genre": it.get("genre"),
        "work": it.get("source_work_title"),
        "author": it.get("author_name"),
        "avatar": it.get("avatar_url"),
        "is_adult": bool(it.get("is_adult")),
    }


def pages(fetch, base: str):
    cursor, n = None, 0
    while True:
        j = fetch(base + ("?cursor=" + urllib.parse.quote(cursor, safe="") if cursor else ""))
        yield from j.get("items") or []
        cursor = j.get("next_cursor")
        n += 1
        if not cursor or n >= 60:
            return


def fetch_teaz(fetch=http_json, known_ids=()) -> dict:
    # 원작 제목·작가는 캐릭터 목록에만 있다
    info = {it["id"]: it for it in pages(fetch, TEAZ_API) if it.get("id")}
    chars = {}
    for room in pages(fetch, TEAZ_ROOMS):
        ec = room.get("entry_character") or {}
        if not ec.get("id") or num(ec.get("message_count")) is None:
            continue
        mode = room.get("play_mode") or "relationship"
        base = dict(info.get(ec["id"], {}), **{k: v for k, v in ec.items() if v is not None})
        # 캐릭터의 자기 방(캐릭터 목록의 room_id)이면 캐릭터 id, 다른 캐릭터의 미션방이면 방 id 로 센다
        own = mode == "relationship" or (info.get(ec["id"]) or {}).get("room_id") == room.get("id")
        key = ec["id"] if own else room.get("id")
        if key:
            chars[key] = teaz_char(base, "relationship" if own else "mission", room)
    if not chars:
        raise FetchError("티즈 대화방 목록이 비어 있음")
    hidden, gone = [], []
    # 목록에서 빠진 캐릭터 — 상세 API 로 살아 있으면 계속 집계(목록 숨김), 404 면 사라짐
    for cid in known_ids:
        if cid in chars:
            continue
        if (known_ids.get(cid) if isinstance(known_ids, dict) else None) == "mission":  # 미션방 — 방 상세에는 메시지 수가 없다. 사라진 것으로 본다
            gone.append(cid)
            continue
        try:
            it = fetch(f"{TEAZ_API}/{urllib.parse.quote(cid)}")
            it = it.get("item", it) if isinstance(it, dict) else {}
            if num(it.get("message_count")) is not None:
                chars[cid] = teaz_char(it)
                hidden.append(cid)
            else:
                gone.append(cid)
        except FetchError:
            gone.append(cid)
    return {"chars": chars, "hidden": hidden, "gone": gone}


def toptoon_char(it: dict) -> dict:
    # hashtags 는 [{hashtag, sortOrder}] — 첫 해시태그가 원작·시나리오 제목
    raw = sorted((t for t in it.get("hashtags") or [] if t), key=lambda t: t.get("sortOrder", 0) if isinstance(t, dict) else 0)
    tags = [t.get("hashtag") if isinstance(t, dict) else t for t in raw]
    return {
        "name": it.get("name"),
        "count": num(it.get("chatCount")),
        "views": num(it.get("viewCount")),
        "likes": num(it.get("likeCount")),
        "created_at": it.get("createdAt"),
        "start_at": it.get("startAt"),
        "genre": it.get("genre"),
        "work": tags[0] if tags else None,
        "official": bool(it.get("isOfficial")),
        "avatar": it.get("safeThumbnail"),  # 성인 콘텐츠 — 안전 썸네일만, 소개 문구는 받지 않는다
    }


def fetch_toptoon(host: str, fetch=http_json) -> dict:
    chars, page, pages = {}, 1, 1
    while page <= pages and page <= 40:
        j = fetch(f"{host}/api/characters?page={page}&limit=50")
        data = (j or {}).get("data") or {}
        for it in data.get("data") or []:
            if it.get("id") is not None and num(it.get("chatCount")) is not None:
                chars[str(it["id"])] = toptoon_char(it)
        pages = int(((data.get("pagination") or {}).get("totalPages")) or 1)
        page += 1
    if not chars:
        raise FetchError("목록이 비어 있음")
    return {"chars": chars, "hidden": [], "gone": []}


def collect(prev_latest: dict | None, fetch=http_json, t: dt.datetime | None = None) -> dict:
    t = t or now_kst()
    snap = {"t": iso(t), "svc": {}, "errors": {}}
    prev = (prev_latest or {}).get("svc") or {}
    try:
        snap["svc"]["teaz"] = fetch_teaz(fetch, known_ids={k: v.get("mode", "relationship") for k, v in (((prev.get("teaz") or {}).get("chars")) or {}).items()})
    except FetchError as e:
        snap["errors"]["teaz"] = str(e)
    for svc, host in TOPTOON_HOSTS.items():
        try:
            snap["svc"][svc] = fetch_toptoon(host, fetch)
        except FetchError as e:
            snap["errors"][svc] = str(e)
    return snap


# ------------------------------------------------------------------ 합치기
def load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def dump(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def total(svc_snap: dict | None):
    if not svc_snap:
        return None
    vals = [c["count"] for c in svc_snap["chars"].values() if c.get("count") is not None]
    return sum(vals) if vals else None


def merge(data_dir: Path, snap: dict) -> dict:
    """스냅샷 하나를 저장 파일들에 합친다. 실패한 서비스는 직전 값을 그대로 두고 합계 칸을 비운다."""
    data_dir.mkdir(parents=True, exist_ok=True)
    t = dt.datetime.fromisoformat(snap["t"])
    latest = load(data_dir / "latest.json", {"t": None, "svc": {}, "errors": {}})
    series = load(data_dir / "series.json", {"cols": SERVICES, "rows": []})
    recent = load(data_dir / "recent.json", [])
    daily = load(data_dir / "daily.json", {})
    events = load(data_dir / "events.json", [])

    # 새로 생긴 · 숨겨진 · 사라진 캐릭터
    for svc, s in snap["svc"].items():
        before = ((latest.get("svc") or {}).get(svc) or {}).get("chars") or {}
        before_hidden = set(((latest.get("svc") or {}).get(svc) or {}).get("hidden") or [])
        if before:
            for cid in s["chars"]:
                if cid not in before:
                    events.insert(0, {"kind": "new", "svc": svc, "id": cid, "name": s["chars"][cid].get("name"), "ts": snap["t"]})
            for cid in s.get("hidden", []):
                if cid not in before_hidden:
                    events.insert(0, {"kind": "hidden", "svc": svc, "id": cid, "name": s["chars"][cid].get("name"), "ts": snap["t"]})
            for cid in set(before) - set(s["chars"]):
                events.insert(0, {"kind": "gone", "svc": svc, "id": cid, "name": before[cid].get("name"), "ts": snap["t"]})
    del events[EVENTS_MAX:]

    # latest — 성공한 서비스만 바꾼다
    latest.setdefault("svc", {})
    for svc, s in snap["svc"].items():
        latest["svc"][svc] = {"t": snap["t"], "chars": s["chars"], "hidden": s.get("hidden", [])}
    latest["t"] = snap["t"]
    latest["errors"] = snap["errors"]

    # series — 같은 시각이 이미 있으면 덮어쓴다
    cols = series.get("cols") or SERVICES
    row = [snap["t"]] + [total(snap["svc"].get(c)) for c in cols]
    rows = [r for r in series.get("rows", []) if r[0] != snap["t"]]
    rows.append(row)
    rows.sort(key=lambda r: r[0])
    series = {"cols": cols, "rows": rows}

    # recent — 최근 30시간 캐릭터별 누적값
    cut = t - dt.timedelta(hours=RECENT_HOURS)
    counts = {svc: {cid: c["count"] for cid, c in s["chars"].items()} for svc, s in snap["svc"].items()}
    recent = [r for r in recent if dt.datetime.fromisoformat(r["t"]) >= cut and r["t"] != snap["t"]]
    recent.append({"t": snap["t"], "svc": counts})
    recent.sort(key=lambda r: r["t"])

    # daily — KST 날짜의 첫 스냅샷만
    day = t.astimezone(KST).date().isoformat()
    for svc, c in counts.items():
        d = daily.setdefault(svc, {})
        if day not in d:
            d[day] = {"t": snap["t"], "c": c}

    dump(data_dir / "latest.json", latest)
    dump(data_dir / "series.json", series)
    dump(data_dir / "recent.json", recent)
    dump(data_dir / "daily.json", daily)
    dump(data_dir / "events.json", events)
    return {svc: total(s) for svc, s in snap["svc"].items()}


def save_hts(data_dir: Path, fetch=http_json) -> str:
    """HTS-Web 자료에서 우리가 직접 못 만드는 것(수익 모델 가정·모회사 시장 자료·서비스 정보)과
    자체 수집 이전 이력을 받아 둔다. HTS 가 꺼져 있으면 직전 파일을 그대로 쓴다."""
    try:
        j = fetch(HTS_API, tries=2, timeout=40)
    except (FetchError, TypeError):
        try:
            j = fetch(HTS_API)
        except FetchError as e:
            return f"HTS 실패 {e}"
    if not j or not j.get("ok") or not j.get("data"):
        return "HTS 자료 형식 오류"
    d = j["data"]
    svcs = dict(d.get("services") or {})
    svcs.update(d.get("regions") or {})
    static = {
        "pricing": d.get("pricing"), "market": d.get("market"), "market_asof": d.get("market_asof"), "tax": d.get("tax"),
        "compare_caveat": (d.get("compare") or {}).get("caveat"),
        "meta": {k: (v or {}).get("meta") for k, v in svcs.items()},
        "first_snapshot": {k: (v or {}).get("first_snapshot") for k, v in svcs.items()},
    }
    path = data_dir / "hts_static.json"
    old = load(path, {})
    msg = "HTS 정적 자료 그대로"
    if {k: v for k, v in old.items() if k != "asof"} != static:
        dump(path, dict(static, asof=j.get("asof")))
        msg = "HTS 정적 자료 갱신"
    seed = data_dir / "hts_seed.json"
    if not seed.exists():
        dump(seed, {"asof": j.get("asof"), "svc": {k: {"series": (v or {}).get("series") or [], "intervals": (v or {}).get("intervals") or [],
                                                         "daily": (v or {}).get("daily") or []} for k, v in svcs.items()}})
        msg += " · HTS 이력 저장"
    return msg


def summary(snap: dict) -> str:
    parts = []
    for svc in SERVICES:
        s = snap["svc"].get(svc)
        if s:
            parts.append(f"{svc}: ok 캐릭터 {len(s['chars'])} 합계 {total(s):,}" + (f" 숨김 {len(s['hidden'])}" if s.get("hidden") else ""))
        else:
            parts.append(f"{svc}: 실패 {snap['errors'].get(svc)}")
    return " / ".join(parts)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True, help="원자료 폴더 (charchat-data 브랜치의 teaz/)")
    ap.add_argument("--dry", action="store_true", help="받기만 하고 저장하지 않는다")
    a = ap.parse_args(argv)
    data_dir = Path(a.data)
    snap = collect(load(data_dir / "latest.json", None))
    print(summary(snap))
    if not snap["svc"]:
        print("모든 서비스 수집 실패", file=sys.stderr)
        return 2
    if not a.dry:
        merge(data_dir, snap)
        print(save_hts(data_dir))
    # 티즈나 탑툰챗 KR 이 실패하면 경고 종료(작업 기록에 빨간 표시) — 받은 것은 이미 저장했다
    return 1 if ("teaz" in snap["errors"] or "toptoon" in snap["errors"]) else 0


if __name__ == "__main__":
    sys.exit(main())
