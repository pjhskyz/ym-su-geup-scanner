#!/usr/bin/env python3
"""리서치 > 캐릭터채팅 대화수 화면용 자료(charchat_data.json)를 만든다.

GitHub 서버에서는 모아봄이 403(Cloudflare)으로 막힌다. 그래서 평소에는 맥미니 크롬에서
charchat_pipeline/browser_collect.js 로 받은 결과를 --merge 로 합친다. 직접 수집(인자 없이 실행)은
모아봄에 접속되는 곳(집·사무실 PC)에서만 동작한다.

원천은 모아봄(moabom.kr)의 캐릭터채팅 플랫폼별 페이지 두 가지다.
- 일간: /rankings/<플랫폼> — 전일 기준 랭킹(최대 100위)에 오른 작품마다의 전일 대화 증가분(dailyDelta).
  로그인 없이도 가장 최근 하루는 열리므로 매일 그날치를 받아 이어 붙인다.
  (지난 날짜는 로그인해야 하고 최근 30일까지만 열린다. 그래서 하루라도 빠지면 다시 채우기 어렵다.)
- 주간: /trends/charchat/<플랫폼> — 한 주 동안 랭킹에 든 작품 전체 기준 '주간 대화수 증가'(0.1만 단위 반올림).

규칙
- 일간 합계 = 랭킹 작품 dailyDelta의 합. 값이 비어 있는(null) 작품은 0으로 더하고 개수(nulls)를 함께 남긴다.
- 같은 날짜를 다시 받으면 덮어쓴다. 받지 못한 플랫폼은 기존 값을 그대로 둔다(0이나 직전 값으로 채우지 않는다).
- 모든 플랫폼이 실패하면 파일을 바꾸지 않고 종료 코드 1로 끝낸다.
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

SCHEMA_VERSION = 1
KST = dt.timezone(dt.timedelta(hours=9))
BASE = "https://moabom.kr"
OUT = Path(__file__).with_name("charchat_data.json")

# (모아봄 플랫폼 ID, 화면 이름). 화면 기본 순서도 이 순서다.
PLATFORMS = (
    ("zeta", "제타"),
    ("whif", "위프"),
    ("wrtn_crack", "크랙"),
    ("babechat", "바베챗"),
    ("caveduck", "케이브덕"),
    ("chatple", "챗플"),
    ("genit", "젠잇"),
    ("lunatalk", "루나톡"),
    ("loveydovey", "러비더비"),
    ("rofan", "로판"),
    ("elyn", "엘린"),
    ("toptoon_chat", "탑툰챗"),
)
HEADERS = {
    "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml",
    "Accept-Language": "ko-KR,ko;q=0.9",
}
TOP_N = 3
ROW_RE = re.compile(r"\{[^{}]*\}")
PERIOD_RE = re.compile(r'"period":"(\d{4}-\d{2}-\d{2})"')
WEEK_LABEL_RE = re.compile(r'aria-label="[^"]*?(\d{1,2})\.(\d{1,2})~[^"]*?대화수 \+([\d,]+(?:\.\d+)?)만')
WEEK_START_RE = re.compile(r'"weekStart":"(\d{4}-\d{2}-\d{2})"')


def fetch(path: str, timeout: int = 20, tries: int = 2) -> str:
    last = None
    for attempt in range(tries):
        try:
            req = urllib.request.Request(BASE + path, headers=HEADERS)
            with urllib.request.urlopen(req, timeout=timeout) as res:
                return res.read().decode("utf-8", "replace")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as exc:  # noqa: PERF203
            last = exc
            time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"{path}: {last}")


def unescape_payload(html: str) -> str:
    """Next.js가 스크립트 문자열에 넣은 JSON(\\")을 읽을 수 있게 푼다."""
    return html.replace('\\"', '"')


def parse_ranking(html: str, platform: str) -> dict | None:
    """랭킹 페이지 → {period, n, nulls, sum, top}. 랭킹 목록을 찾지 못하면 None."""
    text = unescape_payload(html)
    # 목록 이름은 플랫폼마다 다르다(대부분 chat:<id>:items, 크랙은 chat:<id>:characters).
    found = re.search(r'"chat:' + re.escape(platform) + r':[a-z_]+",\{', text)
    if not found:
        return None
    start = found.start()
    seg = text[start:start + 600_000]
    period = PERIOD_RE.search(seg)
    rows_at = seg.find('"rows":[')
    if not period or rows_at < 0:
        return None
    body = seg[rows_at + len('"rows":['):]
    rows, pos = [], 0
    while True:
        m = ROW_RE.match(body, pos)
        if not m:
            break
        try:
            rows.append(json.loads(m.group(0)))
        except json.JSONDecodeError:
            break
        pos = m.end()
        if body[pos:pos + 1] == ",":
            pos += 1
        else:
            break
    by_rank: dict[int, dict] = {}
    for r in rows:
        rank = r.get("rank")
        if isinstance(rank, int) and rank not in by_rank:
            by_rank[rank] = r
    if not by_rank:
        return None
    ranked = [by_rank[k] for k in sorted(by_rank)]
    deltas = [r.get("dailyDelta") for r in ranked]
    return {
        "period": period.group(1),
        "n": len(ranked),
        "nulls": sum(1 for d in deltas if not isinstance(d, (int, float))),
        "sum": int(sum(d for d in deltas if isinstance(d, (int, float)))),
        "top": [
            {"rank": r.get("rank"), "title": r.get("title"), "author": r.get("authorLabel"), "delta": r.get("dailyDelta")}
            for r in ranked[:TOP_N]
        ],
    }


def parse_weekly(html: str, today: dt.date) -> list[tuple[str, int]]:
    """트렌드 페이지 → [(주 시작일, 주간 대화수 증가)]. 표시값이 0.1만 단위라 그 정밀도까지만 맞다."""
    starts = set(WEEK_START_RE.findall(unescape_payload(html)))
    out: dict[str, int] = {}
    for month, day, value in WEEK_LABEL_RE.findall(html):
        m, d = int(month), int(day)
        iso = None
        for s in starts:
            if int(s[5:7]) == m and int(s[8:10]) == d:
                iso = s
                break
        if iso is None:  # 주 목록에 없으면 오늘을 넘지 않는 가장 가까운 해로 본다.
            year = today.year if (m, d) <= (today.month, today.day) else today.year - 1
            iso = f"{year:04d}-{m:02d}-{d:02d}"
        out[iso] = int(round(float(value.replace(",", "")) * 10000))
    return sorted(out.items())


def empty_data() -> dict:
    return {
        "schema": SCHEMA_VERSION,
        "source": "모아봄(moabom.kr) 캐릭터채팅 플랫폼별 랭킹·트렌드",
        "platforms": [{"id": p, "name": n} for p, n in PLATFORMS],
        "daily": {},
        "weekly": {},
        "updated_at": None,
        "last_run": None,
    }


def load(path: Path) -> dict:
    if path.exists():
        data = json.loads(path.read_text(encoding="utf-8"))
        base = empty_data()
        base.update({k: v for k, v in data.items() if k in base})
        base["platforms"] = empty_data()["platforms"]
        return base
    return empty_data()


def merge_daily(data: dict, platform: str, rec: dict) -> None:
    day = data["daily"].setdefault(rec["period"], {})
    day[platform] = {k: rec[k] for k in ("sum", "n", "nulls", "top")}


def merge_weekly(data: dict, platform: str, weeks: list[tuple[str, int]]) -> None:
    for start, value in weeks:
        data["weekly"].setdefault(start, {})[platform] = value


def ordered(data: dict) -> dict:
    data["daily"] = {k: data["daily"][k] for k in sorted(data["daily"])}
    data["weekly"] = {k: data["weekly"][k] for k in sorted(data["weekly"])}
    return data


def collect(data: dict, now: dt.datetime, pause: float = 0.6) -> dict:
    status = {"at": now.isoformat(timespec="seconds"), "daily": {}, "weekly": {}}
    for platform, _name in PLATFORMS:
        try:
            rec = parse_ranking(fetch(f"/rankings/{platform}"), platform)
            if rec is None:
                status["daily"][platform] = "랭킹 목록을 찾지 못함"
            else:
                merge_daily(data, platform, rec)
                status["daily"][platform] = f"ok {rec['period']} n={rec['n']} null={rec['nulls']}"
        except Exception as exc:  # noqa: BLE001 — 한 플랫폼 실패가 나머지를 막지 않게
            status["daily"][platform] = f"실패: {exc}"
        time.sleep(pause)
        try:
            weeks = parse_weekly(fetch(f"/trends/charchat/{platform}"), now.date())
            if weeks:
                merge_weekly(data, platform, weeks)
                status["weekly"][platform] = f"ok {len(weeks)}주"
            else:
                status["weekly"][platform] = "주간 값을 찾지 못함"
        except Exception as exc:  # noqa: BLE001
            status["weekly"][platform] = f"실패: {exc}"
        time.sleep(pause)
    return status


def import_seed(data: dict, seed: dict) -> None:
    """브라우저 수집 결과(charchat_pipeline/browser_collect.js)나 과거 보충 자료를 합친다.
    형식은 {"daily": {날짜: {플랫폼: {sum,n,nulls,top}}}, "weekly": {주 시작일: {플랫폼: 값}}} 이다."""
    for day, platforms in seed.get("daily", {}).items():
        for platform, rec in platforms.items():
            data["daily"].setdefault(day, {})[platform] = rec
    for week, platforms in seed.get("weekly", {}).items():
        for platform, value in platforms.items():
            data["weekly"].setdefault(week, {})[platform] = value


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--out", type=Path, default=OUT)
    ap.add_argument("--merge", "--seed", dest="merge", type=Path,
                    help="브라우저 수집 결과나 보충 자료 JSON을 합치기만 하고 직접 수집하지 않는다")
    args = ap.parse_args(argv)
    now = dt.datetime.now(KST)
    data = load(args.out)
    if args.merge:
        seed = json.loads(args.merge.read_text(encoding="utf-8"))
        import_seed(data, seed)
        data["updated_at"] = now.isoformat(timespec="seconds")
        if seed.get("status"):
            data["last_run"] = {"at": now.isoformat(timespec="seconds"), "via": "browser", "status": seed["status"]}
        args.out.write_text(json.dumps(ordered(data), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"보충 자료 합침: 일간 {len(data['daily'])}일, 주간 {len(data['weekly'])}주")
        return 0
    status = collect(data, now)
    ok_daily = sum(1 for v in status["daily"].values() if v.startswith("ok"))
    ok_weekly = sum(1 for v in status["weekly"].values() if v.startswith("ok"))
    for platform, _ in PLATFORMS:
        print(f"{platform:13s} 일간 {status['daily'].get(platform)} | 주간 {status['weekly'].get(platform)}")
    if ok_daily == 0 and ok_weekly == 0:
        print("모든 플랫폼 수집 실패 — 파일을 바꾸지 않음", file=sys.stderr)
        return 1
    data["last_run"] = status
    data["updated_at"] = now.isoformat(timespec="seconds")
    args.out.write_text(json.dumps(ordered(data), ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    return 0


if __name__ == "__main__":
    sys.exit(main())
