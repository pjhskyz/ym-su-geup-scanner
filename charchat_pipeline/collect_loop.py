"""티즈·탑툰챗 자체 수집을 한 작업 안에서 30분마다(매시 정각 · 30분) 되풀이한다.

왜: GitHub 예약 실행(cron)은 서버가 붐비면 자주 건너뛰어, 30분마다 걸어도 실제로는 3시간쯤에 한 번만 돌았다
(2026-12-21 기준 02:07 · 05:33 · 08:47). 그래서 작업 하나가 약 5시간 30분 동안 살아 있으면서 직접 시간을 맞춰 수집한다.
워크플로의 concurrency 설정 때문에 다음 예약 실행은 대기열에서 기다리다가 이 작업이 끝나면 바로 이어 달린다.

한 번 수집 = teaz_collect.py(원자료) → teaz_market.py(모회사 일봉, 매시간 · 55분 안에 받았으면 건너뜀) → teaz_build.py(view.json) → charchat-data 에 올리기
사용: python charchat_pipeline/collect_loop.py --data data/teaz --hours 5.5
       python charchat_pipeline/collect_loop.py --data data/teaz --once      한 번만
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import subprocess
import sys
import time
from pathlib import Path

KST = dt.timezone(dt.timedelta(hours=9))
SLOTS = (0, 30)            # 매시 정각 · 30분 — 작업 안에서 시간을 맞추므로 GitHub 예약 혼잡과 무관하다
FRESH_MIN = 20             # 마지막 스냅샷이 이보다 새로우면 시작하자마자 다시 받지 않는다
HERE = Path(__file__).resolve().parent


def now() -> dt.datetime:
    return dt.datetime.now(KST)


def next_slot(t: dt.datetime) -> dt.datetime:
    base = t.replace(second=0, microsecond=0)
    for h in (0, 1):
        for m in SLOTS:
            c = base.replace(minute=0) + dt.timedelta(hours=h, minutes=m)
            if c > t:
                return c
    raise AssertionError("unreachable")


def last_snapshot(data_dir: Path) -> dt.datetime | None:
    try:
        t = json.loads((data_dir / "latest.json").read_text(encoding="utf-8")).get("t")
        return dt.datetime.fromisoformat(t) if t else None
    except (FileNotFoundError, json.JSONDecodeError, ValueError):
        return None


def run(args: list[str], cwd: Path | None = None) -> int:
    print("$", " ".join(args), flush=True)
    return subprocess.run(args, cwd=cwd).returncode


def publish(repo: Path) -> bool:
    """data 폴더(charchat-data 브랜치)의 teaz/ 변경을 올린다."""
    run(["git", "add", "teaz"], cwd=repo)
    if subprocess.run(["git", "diff", "--cached", "--quiet"], cwd=repo).returncode == 0:
        print("변경 없음", flush=True)
        return True
    msg = "data: 티즈·탑툰챗 스냅샷 " + now().strftime("%Y-%m-%d %H:%M") + " KST"
    run(["git", "commit", "-q", "-m", msg], cwd=repo)
    for _ in range(3):
        if run(["git", "pull", "--rebase", "-q", "origin", "charchat-data"], cwd=repo) == 0 and \
           run(["git", "push", "-q", "origin", "HEAD:charchat-data"], cwd=repo) == 0:
            return True
        time.sleep(5)
    return False


def once(data_dir: Path, repo: Path | None) -> int:
    """한 번 수집. 반환: teaz_collect 종료 코드(0 정상 · 1 일부 실패 · 2 전부 실패), 올리기 실패면 3."""
    py = sys.executable
    code = run([py, "-u", str(HERE / "teaz_collect.py"), "--data", str(data_dir)])
    if code == 2:
        print("::error::티즈·탑툰챗 전부 수집 실패 — 이번 회차 건너뜀", flush=True)
        return 2
    if run([py, "-u", str(HERE / "teaz_market.py"), "--data", str(data_dir), "--min-age", "55"]) != 0:
        print("::warning::모회사 일봉 일부 실패 — 직전 값 유지", flush=True)
    if run([py, "-u", str(HERE / "teaz_build.py"), "--data", str(data_dir)]) != 0:
        print("::error::view.json 만들기 실패", flush=True)
        return 2
    if repo is not None and not publish(repo):
        print("::error::charchat-data 에 올리기 실패", flush=True)
        return 3
    if code:
        print(f"::warning::수집 일부 실패(종료 코드 {code}) — 받은 것은 저장함", flush=True)
    return code


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True, help="charchat-data 브랜치 체크아웃 안의 teaz/ 폴더")
    ap.add_argument("--hours", type=float, default=5.5, help="이 시간 동안 되풀이(GitHub 작업 한도 6시간보다 짧게)")
    ap.add_argument("--once", action="store_true")
    ap.add_argument("--no-publish", action="store_true", help="올리지 않음(시험용)")
    a = ap.parse_args(argv)
    data_dir = Path(a.data).resolve()
    repo = None if a.no_publish else data_dir.parent
    if a.once:
        return 0 if once(data_dir, repo) in (0, 1) else 1

    deadline = now() + dt.timedelta(hours=a.hours)
    results = []
    last = last_snapshot(data_dir)
    when = now() if not last or (now() - last).total_seconds() > FRESH_MIN * 60 else next_slot(now())
    while when <= deadline:
        wait = (when - now()).total_seconds()
        if wait > 0:
            print(f"다음 수집 {when:%H:%M} KST ({wait / 60:.0f}분 뒤)", flush=True)
            time.sleep(wait)
        print(f"--- 수집 {now():%Y-%m-%d %H:%M:%S} KST", flush=True)
        results.append(once(data_dir, repo))
        when = next_slot(now())
    ok = sum(1 for r in results if r in (0, 1))
    print(f"끝 — {len(results)}회 중 {ok}회 저장", flush=True)
    # 절반 넘게 실패했을 때만 작업을 빨간색으로 표시한다(한두 번 끊김은 경고로 충분)
    return 0 if results and ok * 2 >= len(results) else 1


if __name__ == "__main__":
    sys.exit(main())
