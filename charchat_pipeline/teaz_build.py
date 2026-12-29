"""charchat-data 브랜치의 원자료(teaz_collect.py)로 화면용 view.json 을 만든다.

view.json 은 HTS-Web /api/teaz 와 같은 모양이라 teaz.js 가 그대로 그린다({ok, asof, source, data:{services, regions, compare, ...}}).
  - 합계 이력: 자체 수집 이전은 hts_seed.json(HTS 가 쌓은 이력), 이후는 series.json(30분 스냅샷). 로그인하지 않은 목록에 없어 놓친 값은 toptoon_fill.json 으로 채운다
  - 캐릭터별 24h · MoM: recent.json(최근 30시간) · daily.json(날짜별 첫 스냅샷)
  - 수익 모델 가정·모회사 시장 자료·서비스 정보: hts_static.json(HTS 가 열릴 때마다 갱신된 마지막 값)
  - 모회사 주가 · 시총 · PER · PBR: market_px.json(teaz_market.py 가 네이버 일봉을 직접 받음)이 더 새로우면 그 값
HTS 에만 있는 실시간 랭킹은 만들지 않는다(화면은 대신 전체 캐릭터 표를 보인다).
사용: python charchat_pipeline/teaz_build.py --data <charchat-data/teaz> [--now 2026-12-20T21:00:00+09:00]
"""
from __future__ import annotations

import argparse
import bisect
import datetime as dt
import json
import math
from collections import defaultdict
from pathlib import Path

KST = dt.timezone(dt.timedelta(hours=9))
SERVICES = ["teaz", "toptoon", "toptoon_jp", "toptoon_na", "toptoon_tw", "toptoon_multi"]
SOURCE = "api.myteaz.io · chat.toptoon.com(.jp · global · .net) 공개 API — 자체 수집(GitHub Actions 30분)"
# HTS 자료가 한 번도 없을 때 쓰는 서비스 정보
META_DEFAULT = {
    "teaz": {"label": "티즈", "en": "Teaz", "operator": "(주)레진엔터테인먼트", "metric": "메시지", "metric_note": "message_count — 대화방별 메시지 누적",
             "launch": "2026-10-19T10:00:00+09:00", "parent": {"code": "020120", "name": "키다리스튜디오"}},
    "toptoon": {"label": "탑툰챗", "en": "Toptoon Chat", "operator": "(주)탑코미디어", "metric": "채팅", "metric_note": "chatCount — 캐릭터 채팅 누적",
                "launch": "2026-03-17T00:00:00+09:00", "parent": {"code": "134580", "name": "엔키AX"}},
    "toptoon_jp": {"label": "탑툰챗 JP", "metric": "채팅", "launch": "2026-05-27T00:00:00+09:00"},
    "toptoon_na": {"label": "탑툰챗 NA", "metric": "채팅", "launch": "2026-07-31T00:00:00+09:00"},
    "toptoon_tw": {"label": "탑툰챗 TW", "metric": "채팅", "launch": "2026-05-27T00:00:00+09:00"},
    "toptoon_multi": {"label": "탑툰챗 단체방", "metric": "채팅", "launch": "2026-08-30T21:00:00+09:00"},   # 여러 캐릭터 대화 — 캐릭터 합계에 넣지 않는다
}
EXTRA_IDS = Path(__file__).resolve().parent / "toptoon_extra_ids.json"
FILL = Path(__file__).resolve().parent / "toptoon_fill.json"      # 로그인하지 않은 목록에 없어 놓친 값을 HTS 기록으로 채운 것
INTERVALS_MAX = 3000
DIP_HOURS = 4              # 합계가 줄었다가 이 시간 안에 돌아오면 목록 누락으로 본다
MIDNIGHT_HOURS = 6         # 자정 앞뒤 점이 이 간격 안이면 자정 값을 시간 비율로 나눠 구한다
EST_MAX_DAYS = 4           # 집계가 빠진 구간이 이보다 길면 날짜별로 나누지 않고 빈칸으로 둔다
SHAPE_DAYS, SHAPE_MIN = 14, 5   # 하루 안 시간대별 증가 비중은 빠지기 전 14일로 구하고, 쓸 수 있는 날이 5일이 안 되면 시간 비율로 나눈다
NEW_DAYS = 14              # 공개된 지 이 날수 안에 더한 캐릭터는 '새로 나온 캐릭터'로 본다(teaz_collect.py 와 같은 값)
FULL_SERIES_DAYS = 14
KEEP_RATIO = 0.8           # 누적 합계가 직전 정상값의 이 비율 밑이면 캐릭터가 통째로 빠진 스냅샷으로 보고 그리지 않는다


def load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def ts(s: str | None) -> dt.datetime | None:
    if not s:
        return None
    try:
        t = dt.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
    except ValueError:
        return None
    return t if t.tzinfo else t.replace(tzinfo=KST)


def iso(t: dt.datetime) -> str:
    return t.astimezone(KST).replace(microsecond=0).isoformat()


def kday(t: dt.datetime) -> str:
    return t.astimezone(KST).date().isoformat()


def rnd(x, d=2):
    return None if x is None or (isinstance(x, float) and not math.isfinite(x)) else round(x, d)


def value_at(points: list[tuple[dt.datetime, float]], when: dt.datetime, slack_h: float = 3):
    """when 이전(포함) 가장 가까운 점. slack_h 시간보다 멀면 None."""
    best = None
    for t, v in points:
        if t <= when:
            best = (t, v)
        else:
            break
    if best and (when - best[0]).total_seconds() <= slack_h * 3600:
        return best
    return None


def base_at(points, when: dt.datetime, slack_h: float = 36, gaps=(), added=None):
    """when 시점의 합계. 한 시간 안쪽에 점이 있으면 그 값, 없으면 앞뒤 점 사이를 시간 비율로 나눈 값(오래된 이력은 하루 한 점뿐이라).
    앞쪽 점만 있으면 그 점을 쓰고, slack_h 시간보다 멀면 None. 반환: (시각, 값)
    집계가 빠진 구간(gaps) 안이면 앞 정상값에 그때까지의 추정 증가를 더한다 — 구간 끝에서 손으로 더한 캐릭터의 누적이 섞이지 않게 뒤 점과 잇지 않는다."""
    for g0, g1 in gaps:
        if g0 < when and (not g1 or when < g1):
            curve = gap_curve(points, g0, g1, added) if g1 else None
            return (when, round(dict(points)[g0] + curve(when))) if curve else value_at(points, when, slack_h)
    a = value_at(points, when, slack_h)
    if not a or (when - a[0]).total_seconds() <= 3600:
        return a
    b = next(((t, v) for t, v in points if t >= when), None)
    if not b or (b[0] - when).total_seconds() > slack_h * 3600:
        return a
    return when, round(a[1] + (b[1] - a[1]) * ((when - a[0]) / (b[0] - a[0])))


# ------------------------------------------------------------------ 합계 시계열
def char_curve(rows, f, v):
    """처음 집계한 시각 f(그때 값 v) 전의 캐릭터 누적값을 돌려주는 함수. 채운 점 사이는 시간 비율로 나누고, 채운 점보다 앞이거나 f 부터는 0(f 부터는 자체 수집 합계에 들어 있다)."""
    pts = [(ts(t), x) for t, x in rows if ts(t) < f] + [(f, v)]

    def at(t):
        if t < pts[0][0] or t >= f:
            return 0
        k = bisect.bisect_right([p for p, _ in pts], t)
        (a, va), (b, vb) = pts[k - 1], pts[k]
        return round(va + (vb - va) * ((t - a) / (b - a)))
    return at


def total_points(svc: str, series: dict, seed: dict, hts=(), curves=()) -> list[tuple[dt.datetime, float]]:
    """hts: 자체 수집에 캐릭터가 빠져 있던 구간의 HTS 합계 [[시각, 값]] — 그 구간은 자체 수집 대신 쓴다. curves: 처음 집계하기 전 값을 채울 캐릭터(char_curve)."""
    cols = series.get("cols") or SERVICES
    ours = []
    if svc in cols:
        i = cols.index(svc) + 1
        ours = [(ts(r[0]), r[i]) for r in series.get("rows", []) if r[i] is not None and ts(r[0])]
        ours = [(t, v + sum(c(t) for c in curves)) for t, v in ours]
    first = ours[0][0] if ours else None
    past = (seed.get("svc") or {}).get(svc) or {}
    old = {ts(x.get("t1")): x.get("v1") for x in past.get("intervals") or []}      # 30분 단위 이력(티즈 · 탑툰챗 KR)
    old.update({ts(p.get("t")): p.get("v") for p in past.get("series") or []})
    old = [(t, v) for t, v in old.items() if t and v is not None and (first is None or t < first)]
    if hts and ours:
        fill = {ts(t): v for t, v in hts}
        a, b = min(fill), max(fill)
        old, ours = [p for p in old if not a <= p[0] <= b], [p for p in ours if not a <= p[0] <= b] + list(fill.items())
    pts = sorted(old + ours, key=lambda p: p[0])
    return pts


def healthy(points):
    """누적값은 줄지 않는다. 직전 정상값보다 20% 넘게 낮은 점(목록 변경으로 캐릭터가 통째로 빠진 스냅샷)을 빼고, 빠진 구간을 함께 돌려준다.
    예: 탑툰챗 KR 2026-12-24 12:00~ (152개 → 15개). 빈 구간은 추정해 채우지 않는다. 반환: (정상 점, [(앞 정상 시각, 뒤 정상 시각 또는 None)])"""
    out, gaps, cut = [], [], False
    for i, (t, v) in enumerate(points):
        # 목록 쪽을 넘기는 사이 순서가 바뀌어 한 회차만 캐릭터가 빠진 점(자정에 잦았다) — 곧 제값으로 돌아오면 뺀다
        if out and v < out[-1][1] and any(v2 >= out[-1][1] for t2, v2 in points[i + 1:i + 9] if t2 - t <= dt.timedelta(hours=DIP_HOURS)):
            continue
        if out and v < out[-1][1] * KEEP_RATIO:
            cut = True
            continue
        if cut:
            gaps.append((out[-1][0], t))
            cut = False
        out.append((t, v))
    if cut:
        gaps.append((out[-1][0], None))
    return out, gaps


def good_days(day_snaps: dict) -> dict:
    """날짜별 캐릭터 스냅샷에서도 캐릭터가 통째로 빠진 날을 뺀다."""
    out, last = {}, None
    for d in sorted(day_snaps):
        v = sum(day_snaps[d]["c"].values())
        if last and v < last * KEEP_RATIO:
            continue
        out[d], last = day_snaps[d], v
    return out


def thin(points, now):
    """최근 FULL_SERIES_DAYS 일은 모두, 그 전은 하루 마지막 점만."""
    cut = now - dt.timedelta(days=FULL_SERIES_DAYS)
    out, last_day = [], {}
    for t, v in points:
        if t >= cut:
            out.append((t, v))
        else:
            last_day[kday(t)] = (t, v)
    return sorted(list(last_day.values()) + out, key=lambda p: p[0])


def step(added, t0, t1):
    """t0 초과 t1 이하에 손으로 더한 캐릭터 때문에 합계가 뛴 만큼. t0 뒤에 새로 나온 캐릭터는 전부 그 사이 늘어난 것이라 빼지 않는다."""
    return sum(v for f, v, _, start in added.values() if t0 < f <= t1 and not (start and start > t0))


def day_shape(points, until, added=None):
    """until 이 있는 날의 앞 SHAPE_DAYS 일로 구한 하루 30분 칸별 증가 비중(합 1). 쓸 수 있는 날이 SHAPE_MIN 일이 안 되면 None(시간 비율로 나눔).
    칸 하나라도 줄었거나(목록 변동 · HTS 와 맞닿는 날) 캐릭터를 손으로 더한 날은 뺀다."""
    times = [t for t, _ in points]

    def at(when):
        k = bisect.bisect_left(times, when)
        if k < len(points) and times[k] == when:
            return points[k][1]
        if not k or k == len(points) or times[k] - times[k - 1] > dt.timedelta(hours=MIDNIGHT_HOURS):
            return None
        (a, va), (b, vb) = points[k - 1], points[k]
        return va + (vb - va) * ((when - a) / (b - a))

    day0, total, n = dt.datetime.fromisoformat(kday(until)).replace(tzinfo=KST), [0.0] * 48, 0
    for i in range(1, SHAPE_DAYS + 1):
        d = day0 - dt.timedelta(days=i)
        v = [at(d + dt.timedelta(minutes=30 * j)) for j in range(49)]
        if None in v or v[48] <= v[0] or any(y < x for x, y in zip(v, v[1:])) or step(added or {}, d, d + dt.timedelta(days=1)):
            continue
        total = [x + (v[j + 1] - v[j]) / (v[48] - v[0]) for j, x in enumerate(total)]
        n += 1
    return [x / n for x in total] if n >= SHAPE_MIN else None


def gap_curve(points, a, b, added=None):
    """집계가 빠진 구간(a → b)에서 a 부터 t 까지 늘어난 양을 돌려주는 함수(추정). 구간 전체의 증가는 앞뒤 누적값의 차이라 확정된 값이고(손으로 더한 캐릭터는 뺀다),
    그 사이 배분만 빠지기 전의 시간대별 비중으로 추정한다. 늘지 않았거나 너무 긴 구간이면 None."""
    at = dict(points)
    net = at[b] - at[a] - step(added or {}, a, b)
    if net <= 0 or b - a > dt.timedelta(days=EST_MAX_DAYS):
        return None
    shape = day_shape(points, a, added) or [1 / 48] * 48

    def share(t):
        total, x = 0.0, a
        while x < t:
            d = dt.datetime.fromisoformat(kday(x)).replace(tzinfo=KST)
            y = min(t, d + dt.timedelta(days=1))
            p, q = (x - d).total_seconds() / 1800, (y - d).total_seconds() / 1800
            total += sum(w * max(0.0, min(q, k + 1) - max(p, k)) for k, w in enumerate(shape))
            x = y
        return total

    whole = share(b)
    return (lambda t: net * share(t) / whole) if whole > 0 else None


def split_gap(points, a, b, added=None):
    """집계가 빠진 구간의 증가를 날짜별로 나눈 추정(gap_curve). 반환: {날짜: 증가}(합 = 구간 증가). 나눌 수 없으면 {}."""
    curve = gap_curve(points, a, b, added)
    t, done, out = a, 0, {}
    while curve and t < b:          # 누적으로 반올림해 합이 구간 증가와 똑같게 한다
        day = kday(t)
        t = min(b, dt.datetime.fromisoformat(day).replace(tzinfo=KST) + dt.timedelta(days=1))
        out[day] = round(curve(t)) - done
        done += out[day]
    return out


def intervals(points, seed_iv, first_ours, gaps=(), added=None):
    iv, cut = [], {a for a, _ in gaps}
    for (t0, v0), (t1, v1) in zip(points, points[1:]):
        if first_ours and t1 <= first_ours or t0 in cut:   # 집계가 빠진 구간의 증가량은 만들지 않는다
            continue
        h = (t1 - t0).total_seconds() / 3600
        if h <= 0:
            continue
        d = v1 - v0 - step(added or {}, t0, t1)
        iv.append({"t0": iso(t0), "t1": iso(t1), "v1": v1, "d": d, "per_h": rnd(d / h, 1)})
    iv.reverse()
    old = [x for x in seed_iv or [] if not first_ours or (ts(x.get("t1")) and ts(x.get("t1")) <= first_ours)]
    return (iv + old)[:INTERVALS_MAX]


def daily_rows(points, seed_daily, first_ours, launch, now, gaps=(), added=None):
    """KST 날짜별 증가 = 다음 날 0시 값 − 그날 0시 값(HTS 와 같은 기준). 0시 점이 없으면 앞뒤 점으로 나눠 구하고, 그럴 수 없으면 그날 마지막 값.
    자체 수집 첫날 이전 날짜는 HTS 기록을 쓴다.
    집계가 빠진 구간(gaps)에 늘어난 만큼은 split_gap 으로 날짜별로 나눠 더하고, 그날은 gap 과 추정분 est 를 적는다(d 는 est 를 포함).
    나눌 수 없으면(아직 빠져 있거나 너무 긴 구간) 그만큼은 빼고 gap·partial 로 표시한다."""
    by_day = {}
    for t, v in points:
        by_day[kday(t)] = (t, v)
    days, at = sorted(by_day), dict(points)
    times = [t for t, _ in points]
    for day in days:                            # 그날 마감 = 다음 날 0시 값
        k = bisect.bisect_right(times, by_day[day][0])
        if k == len(points):
            continue
        (a, va), (b, vb) = by_day[day], points[k]
        m = dt.datetime.fromisoformat(day).replace(tzinfo=KST) + dt.timedelta(days=1)
        if b - a <= dt.timedelta(hours=MIDNIGHT_HOURS) and a not in {g for g, _ in gaps} and not step(added or {}, a, b):
            by_day[day] = (m, vb) if b == m else (m, round(va + (vb - va) * ((m - a) / (b - a))))
    rows = {}
    for r in seed_daily or []:
        if r.get("date") and (not first_ours or r["date"] < kday(first_ours)):
            rows[r["date"]] = {k: r.get(k) for k in ("date", "d", "v1", "partial", "launch_day")}
    # HTS 이력과 자체 수집이 맞닿는 곳(같은 시각)의 차이는 세는 캐릭터가 다른 것이지 하루 증가가 아니다(탑툰챗 KR 약 −1.3만)
    old = [t for t, _ in points if first_ours and t < first_ours]
    seam = (old[-1], first_ours) if old and first_ours in at and (first_ours - old[-1]).total_seconds() < 3600 else None
    today = kday(now)
    launch_day = kday(launch) if launch else None
    for i, day in enumerate(days):
        if first_ours and day < kday(first_ours):
            continue
        if not i:
            continue
        (tp, prev), (t1, v1) = by_day[days[i - 1]], by_day[day]
        inside = [(a, b) for a, b in gaps if b and a >= tp and b <= t1]
        lost = sum(at[b] - at[a] for a, b in inside + ([seam] if seam and tp <= seam[0] and seam[1] <= t1 else []))
        # 손으로 더한 캐릭터의 기존 누적은 그날 늘어난 것이 아니다(빈 구간 끝에서 더한 것은 위에서 이미 뺐다)
        lost += step(added or {}, tp, t1) - sum(step(added or {}, a, b) for a, b in inside)
        if any(b == t1 for _, b in inside):      # 다시 집계한 첫 점뿐이라 그날 증가를 아직 잴 수 없다
            continue
        gap = bool(inside) or any(a == t1 for a, _ in gaps)
        rows[day] = {"date": day, "d": v1 - prev - lost, "v1": v1, "partial": day == today or gap, "launch_day": day == launch_day}
        if gap:
            rows[day]["gap"] = True
    for a, b in gaps:
        if not b or first_ours and a < first_ours:
            continue
        acc = at[a]
        for day, d in split_gap(points, a, b, added).items():
            acc += d
            r = rows.setdefault(day, {"date": day, "d": 0, "v1": at[b] if day == kday(b) else acc, "launch_day": day == launch_day, "gap": True})
            r.update({"d": r["d"] + d, "est": r.get("est", 0) + d, "partial": day == today})
            if day != kday(b):      # 그날 0시에 집계가 빠져 있었다 — 합계도 추정이다
                r.update({"v1": acc, "v1_est": True})
    out = [rows[d] for d in sorted(rows)]
    return out


def event_rows(events, alive):
    """화면 칩. 지금 살아 있는 캐릭터의 '사라짐'은 목록 오류였으므로 빼고, 같은 시각 같은 종류가 여럿이면 하나로 묶는다."""
    groups = {}
    for e in events:
        if e["kind"] == "gone" and e.get("id") in alive:
            continue
        groups.setdefault((e["ts"], e["kind"]), []).append(e.get("name"))
    out = []
    for (t, kind), names in groups.items():
        if len(names) > 3:
            names = [f"{names[0]} 외 {len(names) - 1}개"]
        out += [{"kind": kind, "name": x, "ts": t} for x in names]
    return out


# ------------------------------------------------------------------ 서비스 하나
def build_service(svc, latest_svc, points, seed, static_meta, recent, daily_snaps, events, now, first_seen_day, gaps=(), added=None):
    meta = dict(META_DEFAULT.get(svc, {}), **(static_meta or {}))
    launch = ts(meta.get("launch"))
    chars_raw = (latest_svc or {}).get("chars") or {}
    asof = ts((latest_svc or {}).get("t")) or (points[-1][0] if points else now)
    hidden = set((latest_svc or {}).get("hidden") or [])
    toptoon = svc.startswith("toptoon")

    total = sum(c["count"] for c in chars_raw.values() if c.get("count") is not None)
    likes = sum(c.get("likes") or 0 for c in chars_raw.values())
    views = sum(c.get("views") or 0 for c in chars_raw.values()) if toptoon else None

    # 캐릭터별 24h(최근 30시간 스냅샷) · MoM(30일 전 날짜의 첫 스냅샷) · 추적 후(처음 본 날)
    rec = [(ts(r["t"]), (r.get("svc") or {}).get(svc) or {}) for r in recent]
    rec = [(t, c) for t, c in rec if t]
    base24 = None
    for t, c in rec:
        if t <= asof - dt.timedelta(hours=24) and c:
            base24 = (t, c)
    day_snaps = good_days(daily_snaps.get(svc) or {})
    mom_day = max((d for d in day_snaps if d <= kday(asof - dt.timedelta(days=30))), default=None)
    first_day = min(day_snaps) if day_snaps else None
    prev_snap = next((c for t, c in reversed(rec) if t < asof and c), None)

    chars, anomalies = [], []
    for cid, c in chars_raw.items():
        cnt = c.get("count")
        if cnt is None:
            continue
        created = ts(c.get("created_at"))
        start = max([x for x in (launch, created) if x] or [asof])
        days = max(1.0, (asof - start).total_seconds() / 86400)
        days_created = max(1.0, (asof - created).total_seconds() / 86400) if created else None
        d24 = cnt - base24[1][cid] if base24 and cid in base24[1] else None
        mom = cnt - day_snaps[mom_day]["c"][cid] if mom_day and cid in day_snaps[mom_day]["c"] else None
        sf = None
        for d in sorted(day_snaps):
            if cid in day_snaps[d]["c"]:
                sf = cnt - day_snaps[d]["c"][cid]
                break
        if prev_snap and cid in prev_snap and cnt < prev_snap[cid]:
            anomalies.append({"id": cid, "name": c.get("name"), "from": prev_snap[cid], "to": cnt})
        chars.append({
            "id": cid, "name": c.get("name"), "work": (c["work"].get("hashtag") if isinstance(c.get("work"), dict) else c.get("work")), "genre": c.get("genre"), "avatar": c.get("avatar"),
            "official": c.get("official", True), "mode": c.get("mode"), "created_at": c.get("created_at"), "hidden": cid in hidden,
            "count": cnt, "likes": c.get("likes"), "views": c.get("views"),
            "d24": d24, "mom": mom, "since_first": sf,
            "days": rnd(days, 1), "per_day": rnd(cnt / days, 1), "per_day_created": rnd(cnt / days_created, 1) if days_created else None,
            "share": rnd(cnt / total * 100, 2) if total else None,
            "conv": rnd(cnt / c["views"] * 100, 2) if toptoon and c.get("views") else None,
            "per_like": rnd(cnt / c["likes"], 1) if c.get("likes") else None,
        })
    chars.sort(key=lambda x: -x["count"])

    def group(keyf):
        g = defaultdict(lambda: {"n": 0, "count": 0})
        for c in chars:
            k = keyf(c) or "미분류"
            g[k]["n"] += 1
            g[k]["count"] += c["count"]
        rows = [{"key": k, "n": v["n"], "count": v["count"], "share": rnd(v["count"] / total * 100, 2) if total else None,
                 "per_char": rnd(v["count"] / v["n"], 0)} for k, v in g.items()]
        rows.sort(key=lambda r: -r["count"])
        if len(rows) > 12:  # 위 11개 + 기타
            rest = rows[11:]
            c, nn = sum(r["count"] for r in rest), sum(r["n"] for r in rest)
            rows = rows[:11] + [{"key": f"기타 {len(rest)}개", "n": nn, "count": c, "share": rnd(c / total * 100, 2) if total else None, "per_char": rnd(c / nn, 0)}]
        return rows

    new30 = [c for c in chars if ts(c["created_at"]) and ts(c["created_at"]) >= asof - dt.timedelta(days=30)]
    timeline = sorted([c for c in chars if c["created_at"]], key=lambda c: c["created_at"], reverse=True)[:20]
    shares = [c["share"] or 0 for c in chars]

    # 합계 성장
    first_ours = None
    cols_pts = points
    g = {}
    latest_v = total if total else (points[-1][1] if points else None)
    added = added or {}

    def same(base_t):
        """base_t 의 합계와 견줄 지금 합계 — base_t 때 이미 있었는데 세지 못한 캐릭터를 빼고 비교한다(base_t 뒤에 나온 캐릭터는 증가로 센다)."""
        return latest_v - sum(chars_raw[c]["count"] for c in late(base_t))

    def late(base_t):
        return [c for c, (f, _, in_hts, start) in added.items() if c in chars_raw and f > base_t and not (start and start > base_t) and not (in_hts and first_seen_day and base_t < first_seen_day)]

    if points:
        t0, v0 = points[0]
        span_h = (asof - t0).total_seconds() / 3600
        g["first_t"], g["since_first"], g["span_h"] = iso(t0), same(t0) - v0, rnd(span_h, 1)
        g["rate_all"] = rnd((same(t0) - v0) / span_h, 1) if span_h > 0 else None
        b = value_at(points, asof - dt.timedelta(hours=24), 3)
        g["d24"] = same(b[0]) - b[1] if b else None
        r = value_at(points, asof - dt.timedelta(hours=3), 6)
        if r and asof > r[0]:
            g["rate_recent"] = rnd((same(r[0]) - r[1]) / ((asof - r[0]).total_seconds() / 3600), 1)
            g["rate_recent_from"] = iso(r[0])
        m = base_at(points, asof - dt.timedelta(days=30), gaps=gaps, added=added)
        if m and m[1]:
            g["mom"], g["mom_pct"], g["mom_base_t"] = same(m[0]) - m[1], rnd((same(m[0]) / m[1] - 1) * 100, 1), iso(m[0])
            if any(b and a < m[0] < b for a, b in gaps):
                g["mom_base_est"] = True        # 30일 전에 집계가 빠져 있어 그때 합계를 추정했다
            if late(m[0]):
                g["mom_excl"] = len(late(m[0]))
        else:
            g["mom"] = None
            g["mom_days_left"] = max(0, math.ceil(30 - span_h / 24))
    # 마지막 스냅샷 자체가 캐릭터가 빠진 것이면 증가 계산을 하지 않는다
    incomplete = bool(gaps and gaps[-1][1] is None)
    if incomplete:
        g = {k: g.get(k) for k in ("first_t", "span_h")}
        g.update({"mom": None, "mom_days_left": 0})
    lt = {}
    if launch:
        days_launch = max(0.0, (asof - launch).total_seconds() / 86400)
        lt = {"launch": iso(launch), "dplus": (asof.astimezone(KST).date() - launch.astimezone(KST).date()).days,
              "days_launch": rnd(days_launch, 2), "hours_launch": rnd(days_launch * 24, 1),
              "per_day_launch": rnd(latest_v / max(1.0, days_launch), 0) if latest_v is not None else None,
              "per_hour_launch": rnd(latest_v / max(1.0, days_launch * 24), 0) if latest_v is not None else None}
    created = [ts(c["created_at"]) for c in chars if ts(c["created_at"])]
    if created:
        fc = min(created)
        dfc = max(1.0, (asof - fc).total_seconds() / 86400)
        lt.update({"first_char": iso(fc), "days_first_char": rnd(dfc, 1), "per_day_first_char": rnd(latest_v / dfc, 0)})

    ser = thin(points, now)
    fresh = [x for x in added.values() if not x[2] and not (x[3] and x[0] - x[3] < dt.timedelta(days=NEW_DAYS))]   # 나온 지 얼마 안 된 새 캐릭터는 안내하지 않는다
    out = {
        "service": svc, "meta": meta, "asof": iso(asof), "first_snapshot": iso(points[0][0]) if points else None,
        "latest": {"count": latest_v, "likes": likes, "views": views, "n_chars": len(chars), "n_hidden": len(hidden),
                   "n_official": sum(1 for c in chars if c["official"]) if toptoon else len(chars),
                   "per_char": rnd(latest_v / len(chars), 1) if chars and latest_v else None,
                   "per_like": rnd(latest_v / likes, 1) if likes and latest_v else None,
                   "conv": rnd(latest_v / views * 100, 2) if views and latest_v else None},
        "growth": g, "lifetime": lt,
        "series": [{"t": iso(t), "v": v} for t, v in ser],
        "daily": daily_rows(points, ((seed.get("svc") or {}).get(svc) or {}).get("daily"), first_seen_day, launch, now, gaps, added),
        "added": [{"t": iso(f), "n": sum(1 for x in fresh if x[0] == f), "count": sum(x[1] for x in fresh if x[0] == f)} for f in sorted({x[0] for x in fresh})],
        "gaps": [dict({"t0": iso(a), "t1": iso(b) if b else None}, **({"d": sum(split_gap(points, a, b, added).values()) or None} if b else {})) for a, b in gaps], "incomplete": incomplete,
        "chars": chars, "top5": chars[:5],
        "concentration": {"top5_share": rnd(sum(shares[:5]), 1), "hhi": rnd(sum(s * s for s in shares), 0)},
        "by_work": group(lambda c: c["work"]), "by_genre": group(lambda c: c["genre"]),
        "by_kind": group(lambda c: "원작 IP" if c["official"] else "탑툰챗 오리지널") if toptoon else [],
        "new30": new30, "timeline": timeline,
        "events": event_rows([e for e in events if e.get("svc") == svc], chars_raw)[:20],
        "ranking": [], "anomalies": anomalies,
    }
    return out


def overlay_market(market: dict | None, own: dict | None) -> tuple[dict, bool]:
    """HTS 가 마지막으로 준 모회사 시장 자료 위에 자체 수집 일봉(market_px.json)을 덮는다.
    자체 일봉의 마지막 날짜가 HTS 것보다 같거나 새로우면 주가 · 현재가 · 전일 종가를 바꾸고,
    시가총액 · PBR 은 주가 비율로, PER · 포워드 PER 은 EPS 로(없으면 주가 비율로) 다시 계산한다."""
    m = json.loads(json.dumps(market or {}))
    m.setdefault("companies", {})
    used = False
    for svc, o in ((own or {}).get("companies") or {}).items():
        px = o.get("px") or []
        if not px or not o.get("price"):
            continue
        co = m["companies"].setdefault(svc, {"service": svc, "code": o.get("code")})
        old_px = co.get("px") or []
        if old_px and str(old_px[-1].get("t")) > str(px[-1]["t"]):
            continue
        old_price, price = co.get("price"), float(o["price"])
        co["px"], co["price"] = px, price
        q = co.get("quote")
        if isinstance(q, dict):
            q["prev_close"] = o.get("prev_close")
            r = price / old_price if old_price else None
            if r and q.get("mcap_eok") is not None:
                q["mcap_eok"] = round(q["mcap_eok"] * r, 0)
            if r and q.get("pbr") is not None:
                q["pbr"] = round(q["pbr"] * r, 2)
            for per, eps in (("per", "eps"), ("fwd_per", "fwd_eps")):
                if q.get(eps):
                    q[per] = round(price / q[eps], 2) if q[eps] > 0 else None
                elif r and q.get(per) is not None:
                    q[per] = round(q[per] * r, 2)
        co["px_src"] = "self"
        used = True
    return m, used


def compare_row(s: dict) -> dict:
    g, lt, L = s["growth"], s["lifetime"], s["latest"]
    return {"mom_pct": g.get("mom_pct"), "d24_pct": rnd(g["d24"] / (L["count"] - g["d24"]) * 100, 2) if g.get("d24") and L["count"] and L["count"] > g["d24"] else None,
            "mom_days_left": g.get("mom_days_left"), "per_day_launch": lt.get("per_day_launch"),
            "per_day_per_char": rnd(lt["per_day_launch"] / L["n_chars"], 1) if lt.get("per_day_launch") and L["n_chars"] else None,
            "n_chars": L["n_chars"], "per_char": L["per_char"], "new30": len(s["new30"]), "top5_share": s["concentration"]["top5_share"], "count": L["count"]}


def build(data_dir: Path, now: dt.datetime | None = None) -> dict:
    latest = load(data_dir / "latest.json", {"svc": {}})
    series = load(data_dir / "series.json", {"cols": SERVICES, "rows": []})
    recent = load(data_dir / "recent.json", [])
    daily_snaps = load(data_dir / "daily.json", {})
    events = load(data_dir / "events.json", [])
    static = load(data_dir / "hts_static.json", {})
    seed = load(data_dir / "hts_seed.json", {})
    now = now or ts(latest.get("t")) or dt.datetime.now(KST)
    cols = series.get("cols") or SERVICES
    in_hts, fill = (load(EXTRA_IDS, {}).get("counted_by_hts")) or {}, load(FILL, {})
    added_all = {}      # {서비스: {id: (처음 센 시각, 그때 값, HTS 합계에 있던 것, 공개 시각)}}
    for svc, rows in load(data_dir / "added.json", {}).items():
        info = ((latest.get("svc") or {}).get(svc) or {}).get("chars") or {}
        added_all[svc] = {c: (ts(f), v, c in (in_hts.get(svc) or []), ts((info.get(c) or {}).get("start_at") or (info.get(c) or {}).get("created_at"))) for c, (f, v) in rows.items()}

    built = {}
    for svc in SERVICES:
        if svc not in (latest.get("svc") or {}):
            continue
        # 놓친 값을 채운 캐릭터는 처음부터(또는 공개 때부터) 센 것과 같으므로 '손으로 더한 캐릭터'에서 뺀다. HTS 합계는 HTS 이력에 이어 붙이는 것이라 이력이 있을 때만 쓴다
        added = added_all.get(svc) or {}
        hts = (fill.get("hts_total") or {}).get(svc) if (seed.get("svc") or {}).get(svc) else None
        curves = {c: char_curve(rows, *added[c][:2]) for c, rows in ((fill.get("chars") or {}).get(svc) or {}).items() if c in added and ts(rows[0][0]) < added[c][0]}
        added_all[svc] = {c: x for c, x in added.items() if c not in curves and not (hts and x[2])}
        for t, cs in [(r["t"], (r.get("svc") or {}).get(svc)) for r in recent] + [(d["t"], d["c"]) for d in (daily_snaps.get(svc) or {}).values()]:
            for c, at in curves.items():
                if cs and c not in cs and at(ts(t)):
                    cs[c] = at(ts(t))
        pts, gaps = healthy(total_points(svc, series, seed, hts or (), curves.values()))
        i = cols.index(svc) + 1 if svc in cols else None
        ours = [ts(r[0]) for r in series.get("rows", []) if i and r[i] is not None]
        first_ours = ours[0] if ours else None
        s = build_service(svc, latest["svc"][svc], pts, seed, (static.get("meta") or {}).get(svc), recent, daily_snaps, events, now, first_ours, gaps, added_all.get(svc))
        s["intervals"] = intervals(pts, ((seed.get("svc") or {}).get(svc) or {}).get("intervals"), first_ours, gaps, added_all.get(svc))
        built[svc] = s

    own_px = load(data_dir / "market_px.json", {})
    market, own_used = overlay_market(static.get("market"), own_px)
    services = {k: built[k] for k in ("teaz", "toptoon") if k in built}
    regions = {k: {f: built[k][f] for f in ("service", "meta", "asof", "latest", "growth", "lifetime", "series", "daily", "top5", "gaps", "incomplete", "added")}
               for k in ("toptoon_jp", "toptoon_na", "toptoon_tw") if k in built}
    # 단체방 — 탑툰챗 KR 합계에 넣지 않고 따로 보인다
    multi = {f: built["toptoon_multi"][f] for f in ("service", "meta", "asof", "latest", "growth", "lifetime", "series", "daily", "chars", "gaps", "incomplete", "added")} if "toptoon_multi" in built else None
    data = {
        "built": iso(now), "source_kind": "self", "img_direct": True,
        "services": services, "regions": regions, "multi": multi,
        "compare": {"caveat": static.get("compare_caveat") or "지표 단위가 다르다 — 티즈 message_count(대화방별 메시지) vs 탑툰챗 chatCount(채팅). 원값 비율로 비교하지 않는다.",
                    "rows": {k: compare_row(v) for k, v in services.items()}},
        "pricing": static.get("pricing") or {}, "tax": static.get("tax", 0.22),
        "market": market, "market_asof": own_px.get("built") if own_used else static.get("market_asof"),
        "market_src": "self" if own_used else "hts",
        "errors": latest.get("errors") or {},
        "hts_static_asof": static.get("asof"),
    }
    return {"ok": True, "asof": latest.get("t"), "source": SOURCE, "data": data}


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", help="기본: <data>/view.json")
    ap.add_argument("--now")
    a = ap.parse_args(argv)
    data_dir = Path(a.data)
    v = build(data_dir, ts(a.now) if a.now else None)
    out = Path(a.out) if a.out else data_dir / "view.json"
    out.write_text(json.dumps(v, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    s = v["data"]["services"]
    print("view.json", out.stat().st_size, "bytes ·", " / ".join(f"{k} {x['latest']['count']:,} ({x['latest']['n_chars']})" for k, x in s.items()))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
