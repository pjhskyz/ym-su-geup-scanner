"""티즈·탑툰챗 캐릭터별 누적 대화 지표를 공개 API 에서 받아 원자료 저장소(charchat-data 브랜치)에 쌓는다.

GitHub Actions(.github/workflows/charchat-collect.yml)가 30분마다 실행한다. 로그인·쿠키 없이 열리는 공개 API 만 쓴다.
  티즈    https://api.myteaz.io/chat/rooms                 (커서 페이지, 대화방마다 entry_character.message_count)
          https://api.myteaz.io/chat/characters            (원작 제목·작가 보충)
          https://api.myteaz.io/chat/characters/{id}       (목록에서 빠진 캐릭터 확인 — 살아 있으면 계속 집계)
          메시지는 대화방 단위로 센다. 일반 캐릭터방(relationship)은 캐릭터 id, 미션방(mission)은 방 id 로 저장한다
          (같은 캐릭터라도 미션방 메시지는 따로 센다 — HTS-Web [8000] 과 같은 단위, 합계가 홈 카드 숫자와 맞는다).
  탑툰챗  https://chat.toptoon.com/api/characters?page=N    (KR · 캐릭터별 chatCount · viewCount · likeCount)
          chat.toptoon.jp · chat.global.toptoon.com · chat.toptoon.net 같은 경로 (JP · NA · TW)
          https://chat.toptoon.com/api/characters/{id}      (목록에서 빠진 캐릭터 확인 — 살아 있으면 계속 집계)
          2026-12-24 12:00 부터 KR 목록은 로그인하지 않으면 전연령 캐릭터만 준다(152개 → 15개). 캐릭터는 그대로 살아 있어
          한 번이라도 본 캐릭터(daily.json) + toptoon_extra_ids.json 은 목록에 없으면 하나씩 조회해 합계에 넣는다.
          목록에 처음부터 안 보이는 새 성인 캐릭터는 알 수 없다 — 로그인해서 확인한 id 를 toptoon_extra_ids.json 에 더한다.
  탑툰챗 단체방(여러 캐릭터 대화)  https://chat.toptoon.com/api/content/{id}
          목록(/api/content)은 로그인해야 보여 toptoon_extra_ids.json 의 toptoon_multi 에 적은 방을 하나씩 조회한다. 캐릭터 합계와 섞지 않고 toptoon_multi 로 따로 센다.

저장 형식(DATA 폴더, 모두 JSON):
  latest.json  마지막 스냅샷의 캐릭터별 값과 정보(이름·원작·장르·등록일·썸네일)
  series.json  스냅샷마다 서비스별 합계 {cols, rows:[[시각, 값...]]}
  recent.json  최근 30시간 스냅샷의 캐릭터별 누적값(24시간 증가 계산용)
  daily.json   KST 날짜마다 그날 첫 스냅샷의 캐릭터별 누적값(일간·MoM 계산용)
  events.json  새로 생긴 · 목록에서 숨겨진 · 사라진 캐릭터
  added.json   손으로 더한 캐릭터(toptoon_extra_ids.json)를 처음 센 시각과 그때 값 {서비스: {id: [시각, 값]}} — 증가율에서 이만큼 뛴 것을 뺀다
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
MULTI = "toptoon_multi"    # 탑툰챗 KR 단체방 — 캐릭터 합계와 따로 센다
SERVICES = ["teaz"] + list(TOPTOON_HOSTS) + [MULTI]
HTS_API = "https://hts-web.duckdns.org/api/teaz"
RECENT_HOURS = 30
EVENTS_MAX = 300
KEEP_RATIO = 0.8           # 누적 합계가 직전의 이 비율 밑으로 한 번에 떨어지면 집계 누락으로 본다(누적값은 줄지 않는다)
LOOKUP_FAIL_MAX = 0.1      # 숨은 캐릭터 조회가 이 비율 넘게 실패하면 그 서비스는 이번 회차 실패로 둔다
NEW_DAYS = 14              # 손으로 더한 캐릭터가 공개된 지 이 날수 안이면 '신규' 로 적는다(더 오래된 것은 그동안 못 보던 캐릭터)
GONE_RECHECK_H = 24        # 404 로 사라진 캐릭터를 다시 확인하는 간격
EXTRA_IDS = Path(__file__).resolve().parent / "toptoon_extra_ids.json"


class FetchError(RuntimeError):
    pass


class NotFound(FetchError):
    """404 — 정말 없는 것. 그 밖의 실패(시간 초과·5xx)와 구분한다."""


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
                raise NotFound(last) from e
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


def multi_room(it: dict, start_at: str | None = None) -> dict:
    """단체방 하나 — 캐릭터와 같은 모양. 제목이 이름이고, 상세 조회에 공개 시각이 없어 적어 둔 것(start_at)을 쓴다."""
    start = it.get("startAt") or start_at
    return dict(toptoon_char(it), name=it.get("title"), official=bool(it.get("isLicensed")), start_at=start, created_at=it.get("createdAt") or start)


def fetch_toptoon(host: str, fetch=http_json, known=(), prev: dict | None = None, t: dt.datetime | None = None, pause: float = 0.0, multi: bool = False) -> dict:
    """목록 전체 + 목록에서 빠진 known 캐릭터를 하나씩 조회. prev = 직전 스냅샷의 이 서비스({chars, gone}).
    multi 면 단체방(known = {id: 공개 시각}) — 로그인하지 않으면 목록이 비어 있는 것이 정상이다."""
    t = t or now_kst()
    api = f"{host}/api/{'content' if multi else 'characters'}"
    make = (lambda it: multi_room(it, known.get(str(it.get("id"))))) if multi else toptoon_char
    chars, page, pages = {}, 1, 1
    while page <= pages and page <= 40:
        j = fetch(f"{api}?page={page}&limit=50")
        data = (j or {}).get("data") or {}
        for it in data.get("items" if multi else "data") or []:
            if it.get("id") is not None and num(it.get("chatCount")) is not None:
                chars[str(it["id"])] = make(it)
        pages = int((data if multi else data.get("pagination") or {}).get("totalPages") or 1)
        page += 1
    if not chars and not multi:
        raise FetchError("목록이 비어 있음")
    before = (prev or {}).get("chars") or {}
    gone = {cid: at for cid, at in ((prev or {}).get("gone") or {}).items() if cid not in chars}
    hidden, failed, asked = [], [], 0
    for cid in sorted(set(known) | set(before)):
        if cid in chars:
            continue
        if cid in gone and t - dt.datetime.fromisoformat(gone[cid]) < dt.timedelta(hours=GONE_RECHECK_H):
            continue
        if asked and pause:
            time.sleep(pause)
        asked += 1
        try:
            it = (fetch(f"{api}/{urllib.parse.quote(str(cid))}") or {}).get("data") or {}
            if num(it.get("chatCount")) is None:
                raise FetchError("형식 오류")
            chars[cid] = make(it)
            hidden.append(cid)
            gone.pop(cid, None)
        except NotFound:
            gone[cid] = iso(t)
        except FetchError:
            failed.append(cid)
            if len(failed) > max(3, LOOKUP_FAIL_MAX * len(known)):   # 막힌 듯하면 나머지를 더 두드리지 않는다
                break
    # 조회가 잠깐 실패한 캐릭터는 직전 값을 쓴다. 직전 값이 없거나 실패가 많으면 합계를 만들지 않는다(모자란 합계를 적지 않는다).
    if failed and (len(failed) > max(3, LOOKUP_FAIL_MAX * asked) or any(cid not in before for cid in failed)):
        raise FetchError(f"목록에서 빠진 캐릭터 조회 실패 {len(failed)}개")
    for cid in failed:
        chars[cid] = before[cid]
        hidden.append(cid)
    if not chars:
        raise FetchError("조회된 단체방이 없음")
    return {"chars": chars, "hidden": hidden, "gone": gone}


def known_toptoon(data_dir: Path) -> dict:
    """탑툰챗 지역별로 지금까지 한 번이라도 집계한 캐릭터 id(날짜별 첫 스냅샷) + 손으로 더한 id."""
    daily, extra = load(data_dir / "daily.json", {}), load(EXTRA_IDS, {})
    known = {svc: {cid for d in (daily.get(svc) or {}).values() for cid in d["c"]} | {str(i) for i in extra.get(svc) or []}
             for svc in TOPTOON_HOSTS}
    known[MULTI] = dict({cid: None for d in (daily.get(MULTI) or {}).values() for cid in d["c"]}, **(extra.get(MULTI) or {}))
    return known


def collect(prev_latest: dict | None, fetch=http_json, t: dt.datetime | None = None, known: dict | None = None, pause: float = 0.0) -> dict:
    t = t or now_kst()
    snap = {"t": iso(t), "svc": {}, "errors": {}}
    prev = (prev_latest or {}).get("svc") or {}
    try:
        snap["svc"]["teaz"] = fetch_teaz(fetch, known_ids={k: v.get("mode", "relationship") for k, v in (((prev.get("teaz") or {}).get("chars")) or {}).items()})
    except FetchError as e:
        snap["errors"]["teaz"] = str(e)
    for svc, host in TOPTOON_HOSTS.items():
        try:
            snap["svc"][svc] = fetch_toptoon(host, fetch, (known or {}).get(svc) or (), prev.get(svc), t, pause)
        except FetchError as e:
            snap["errors"][svc] = str(e)
    if (known or {}).get(MULTI):
        try:
            snap["svc"][MULTI] = fetch_toptoon(TOPTOON_HOSTS["toptoon"], fetch, known[MULTI], prev.get(MULTI), t, pause, multi=True)
        except FetchError as e:
            snap["errors"][MULTI] = str(e)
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


def reject_drops(prev_latest: dict, snap: dict) -> None:
    """누적 합계가 한 번에 크게 줄어든 서비스는 실패로 돌린다 — 목록이 바뀌어 캐릭터가 통째로 빠진 것이지 대화가 줄어든 게 아니다."""
    for svc in list(snap["svc"]):
        old, new = total(((prev_latest or {}).get("svc") or {}).get(svc)), total(snap["svc"][svc])
        if old and (new or 0) < old * KEEP_RATIO:
            snap["errors"][svc] = f"누적 합계가 한 번에 {(1 - (new or 0) / old) * 100:.0f}% 줄어 저장하지 않음(캐릭터 목록 변경 확인 필요)"
            del snap["svc"][svc]


def is_new(c: dict, t: dt.datetime) -> bool:
    try:
        start = dt.datetime.fromisoformat(str(c.get("start_at") or c.get("created_at")).replace("Z", "+00:00"))
    except ValueError:
        return False
    return t - start < dt.timedelta(days=NEW_DAYS)


def merge(data_dir: Path, snap: dict) -> dict:
    """스냅샷 하나를 저장 파일들에 합친다. 실패한 서비스는 직전 값을 그대로 두고 합계 칸을 비운다."""
    data_dir.mkdir(parents=True, exist_ok=True)
    t = dt.datetime.fromisoformat(snap["t"])
    latest = load(data_dir / "latest.json", {"t": None, "svc": {}, "errors": {}})
    series = load(data_dir / "series.json", {"cols": SERVICES, "rows": []})
    recent = load(data_dir / "recent.json", [])
    daily = load(data_dir / "daily.json", {})
    events = load(data_dir / "events.json", [])
    reject_drops(latest, snap)
    extra, added = load(EXTRA_IDS, {}), load(data_dir / "added.json", {})

    # 새로 생긴 · 숨겨진 · 사라진 캐릭터
    for svc, s in snap["svc"].items():
        before = ((latest.get("svc") or {}).get(svc) or {}).get("chars") or {}
        before_hidden = set(((latest.get("svc") or {}).get(svc) or {}).get("hidden") or [])
        if before:
            seen = {cid for d in (daily.get(svc) or {}).values() for cid in d["c"]}
            hidden = s.get("hidden", [])
            for cid in s["chars"]:
                by_hand = cid in (extra.get(svc) or [])
                if cid not in before and cid not in seen and (is_new(s["chars"][cid], t) if by_hand else cid not in hidden):
                    events.insert(0, {"kind": "new", "svc": svc, "id": cid, "name": s["chars"][cid].get("name"), "ts": snap["t"]})
            for cid in extra.get(svc) or []:
                if cid in s["chars"] and cid not in before and cid not in seen and cid not in added.get(svc, {}):
                    added.setdefault(svc, {})[cid] = [snap["t"], s["chars"][cid]["count"]]
            for cid in hidden:
                # 사라졌다고 적어 둔 캐릭터가 살아 있으면 그 기록을 '목록 숨김'으로 고친다
                wrong = next((e for e in events if e["svc"] == svc and e["id"] == cid), None)
                if cid not in before and wrong and wrong["kind"] == "gone":
                    wrong["kind"] = "hidden"
                    continue
                # 탑툰챗 목록은 쪽을 넘기는 사이 순서가 바뀌어 한 회차만 빠지기도 한다 — 두 번 이어서 안 보일 때 적는다
                if svc in SERVICES[1:] and (cid not in before_hidden or cid in (extra.get(svc) or []) or (wrong and wrong["kind"] == "hidden")):
                    continue
                if svc in SERVICES[1:] or cid not in before_hidden:
                    events.insert(0, {"kind": "hidden", "svc": svc, "id": cid, "name": s["chars"][cid].get("name"), "ts": snap["t"]})
            for cid in set(before) - set(s["chars"]):
                events.insert(0, {"kind": "gone", "svc": svc, "id": cid, "name": before[cid].get("name"), "ts": snap["t"]})
    del events[EVENTS_MAX:]

    # latest — 성공한 서비스만 바꾼다
    latest.setdefault("svc", {})
    for svc, s in snap["svc"].items():
        latest["svc"][svc] = {"t": snap["t"], "chars": s["chars"], "hidden": s.get("hidden", [])}
        if isinstance(s.get("gone"), dict) and s["gone"]:
            latest["svc"][svc]["gone"] = s["gone"]
    latest["t"] = snap["t"]
    latest["errors"] = snap["errors"]

    # series — 같은 시각이 이미 있으면 덮어쓴다
    cols = series.get("cols") or SERVICES
    new = [s for s in SERVICES if s not in cols]          # 나중에 추가된 서비스 — 지난 줄은 빈 칸으로 둔다
    cols = cols + new
    row = [snap["t"]] + [total(snap["svc"].get(c)) for c in cols]
    rows = [r + [None] * len(new) for r in series.get("rows", []) if r[0] != snap["t"]]
    rows.append(row)
    rows.sort(key=lambda r: r[0])
    series = {"cols": cols, "rows": rows}

    # recent — 최근 30시간 캐릭터별 누적값
    cut = t - dt.timedelta(hours=RECENT_HOURS)
    counts = {svc: {cid: c["count"] for cid, c in s["chars"].items()} for svc, s in snap["svc"].items()}
    recent = [r for r in recent if dt.datetime.fromisoformat(r["t"]) >= cut and r["t"] != snap["t"]]
    recent.append({"t": snap["t"], "svc": counts})
    recent.sort(key=lambda r: r["t"])

    # daily — KST 날짜의 첫 스냅샷만. 그 스냅샷에서 캐릭터가 통째로 빠져 있었으면 온전한 것으로 바꾼다
    day = t.astimezone(KST).date().isoformat()
    for svc, c in counts.items():
        d = daily.setdefault(svc, {})
        old = d[day]["c"] if day in d else {}
        if day not in d or (len(old) < len(c) * KEEP_RATIO and sum(old.values()) < sum(c.values()) * KEEP_RATIO):
            d[day] = {"t": snap["t"], "c": c}

    dump(data_dir / "latest.json", latest)
    dump(data_dir / "series.json", series)
    dump(data_dir / "recent.json", recent)
    dump(data_dir / "daily.json", daily)
    dump(data_dir / "events.json", events)
    if added:
        dump(data_dir / "added.json", added)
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
        elif svc != MULTI or svc in snap["errors"]:
            parts.append(f"{svc}: 실패 {snap['errors'].get(svc)}")
    return " / ".join(parts)


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True, help="원자료 폴더 (charchat-data 브랜치의 teaz/)")
    ap.add_argument("--dry", action="store_true", help="받기만 하고 저장하지 않는다")
    a = ap.parse_args(argv)
    data_dir = Path(a.data)
    snap = collect(load(data_dir / "latest.json", None), known=known_toptoon(data_dir), pause=0.15)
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
