"""티즈·탑툰챗 모회사(키다리스튜디오 · 엔키AX) 일별 주가를 네이버 증권에서 직접 받아 market_px.json 에 저장한다.

HTS-Web [8000] 이 멈춰도 '모회사 주가 1년' 그래프 · 현재가 · 시가총액 · PER · PBR 이 계속 갱신되도록 한다.
teaz_build.py 가 hts_static.json 의 시장 자료 위에 이 값을 덮어쓴다(더 새로운 쪽).
  주가    https://api.finance.naver.com/siseJson.naver (일봉 · 장중에는 오늘 칸이 현재가) — build_alert_data.py 와 같은 자료
  시총·PER·PBR  HTS 가 마지막으로 준 값을 주가 비율로 다시 계산한다(주식 수 · EPS · BPS 는 분기마다만 바뀐다)
컨센서스 · DART 실적 · 수익 모델 가정은 분기 단위 자료라 HTS 가 마지막으로 준 값을 그대로 쓴다.

사용:
  python charchat_pipeline/teaz_market.py --data <charchat-data/teaz>              받아서 저장
  python charchat_pipeline/teaz_market.py --data <폴더> --min-age 60                60분 안에 받았으면 건너뜀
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

KST = dt.timezone(dt.timedelta(hours=9))
UA = "Mozilla/5.0 (compatible; YMResearchScanner/1.0; +https://ymresearch-scanner.netlify.app)"
SISE = "https://api.finance.naver.com/siseJson.naver?symbol={code}&requestType=1&startTime={start}&endTime={end}&timeframe=day"
# HTS 자료가 한 번도 없을 때 쓰는 모회사 종목코드
DEFAULT_CODES = {"teaz": "020120", "toptoon": "134580"}
PX_POINTS = 260          # HTS 와 같이 약 1년(거래일 260일)
LOOKBACK_DAYS = 400
ROW = re.compile(r'\["(\d{8})",\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)')


def http_text(url: str, tries: int = 3, timeout: int = 20) -> str:
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": "https://finance.naver.com/"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.read().decode("euc-kr", errors="replace")
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            last = type(e).__name__ + ": " + str(e)[:80]
        time.sleep(2 * (i + 1))
    raise RuntimeError(last or "unknown")


def parse_sise(text: str) -> list[dict]:
    """siseJson 응답 → [{t:'YYYY-MM-DD', v:종가}] (날짜순, 종가 0 인 칸 제외)."""
    out = {}
    for m in ROW.finditer(text or ""):
        v = float(m.group(2))
        if v > 0:
            d = m.group(1)
            out[f"{d[:4]}-{d[4:6]}-{d[6:]}"] = v
    return [{"t": t, "v": out[t]} for t in sorted(out)]


def load(path: Path, default):
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, json.JSONDecodeError):
        return default


def codes(data_dir: Path) -> dict:
    """모회사 종목코드 — HTS 가 준 시장 자료 · 서비스 정보에 있으면 그것, 없으면 기본값."""
    static = load(data_dir / "hts_static.json", {})
    out = dict(DEFAULT_CODES)
    for svc, m in ((static.get("meta") or {})).items():
        code = ((m or {}).get("parent") or {}).get("code")
        if code and svc in out:
            out[svc] = code
    for svc, co in (((static.get("market") or {}).get("companies")) or {}).items():
        if (co or {}).get("code"):
            out[svc] = co["code"]
    return out


def refresh(data_dir: Path, fetch=http_text, now: dt.datetime | None = None) -> dict:
    now = now or dt.datetime.now(KST)
    path = data_dir / "market_px.json"
    old = load(path, {"companies": {}})
    out = {"built": now.astimezone(KST).replace(microsecond=0).isoformat(), "source": "네이버 증권 일봉(siseJson)",
           "companies": dict(old.get("companies") or {}), "failed": []}
    start = (now - dt.timedelta(days=LOOKBACK_DAYS)).strftime("%Y%m%d")
    end = now.strftime("%Y%m%d")
    for svc, code in codes(data_dir).items():
        try:
            px = parse_sise(fetch(SISE.format(code=code, start=start, end=end)))
            if len(px) < 2:
                raise RuntimeError("일봉 없음")
        except Exception as e:  # noqa: BLE001 — 한 종목이 실패해도 나머지는 저장
            out["failed"].append({"service": svc, "code": code, "error": str(e)[:120]})
            continue
        px = px[-PX_POINTS:]
        out["companies"][svc] = {"code": code, "px": px, "price": px[-1]["v"], "prev_close": px[-2]["v"], "last_date": px[-1]["t"]}
    data_dir.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")
    return out


def fresh(data_dir: Path, minutes: float, now: dt.datetime | None = None) -> bool:
    built = (load(data_dir / "market_px.json", {}) or {}).get("built")
    if not built:
        return False
    try:
        t = dt.datetime.fromisoformat(built)
    except ValueError:
        return False
    return ((now or dt.datetime.now(KST)) - t).total_seconds() < minutes * 60


def main(argv=None) -> int:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--data", required=True)
    ap.add_argument("--min-age", type=float, default=0, help="이 분 안에 받은 적 있으면 건너뜀")
    a = ap.parse_args(argv)
    d = Path(a.data)
    if a.min_age and fresh(d, a.min_age):
        print(f"모회사 주가: {a.min_age:g}분 안에 받음 — 건너뜀")
        return 0
    r = refresh(d)
    ok = [f"{svc} {c['code']} {c['price']:,.0f} ({c['last_date']})" for svc, c in r["companies"].items()]
    print("모회사 주가:", " / ".join(ok) or "없음", ("· 실패 " + ", ".join(f"{f['code']} {f['error']}" for f in r["failed"])) if r["failed"] else "")
    return 1 if r["failed"] else 0


if __name__ == "__main__":
    sys.exit(main())
