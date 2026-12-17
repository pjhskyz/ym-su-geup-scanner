#!/usr/bin/env python3
"""시장경보 달력 자료(alert_data.json)를 만든다.

원천
- KIND 시장경보 지정내역(https://kind.krx.co.kr/investwarn/investattentwarnrisky.do)
  투자주의(menuIndex 1) · 투자경고(2) · 투자위험(3). 화면의 '검색'과 같은 POST 요청을 쓴다.
- 종가: 이 저장소의 stocks_data.json(build_market.py 가 매 거래일 16시대에 갱신, KRX 정규장 종가).

계산(투자경고 표준 해제요건 — KRX 시장감시규정 시행세칙)
- 지정일을 1일째로 세어 10거래일째가 첫 판단일(T). 그 뒤로는 요건을 채울 때까지 매 거래일 다시 판단.
- 세 요건을 모두 채우면 다음 거래일에 해제(해제일에는 1일간 투자주의로 재지정).
  ① T 종가 < T-5 종가 × 1.6  ② T 종가 < T-15 종가 × 2  ③ T 종가가 최근 15일(T 포함) 종가 중 최고가가 아님
- 해제 가능 상한가 = 세 기준 각각에서 '미만'을 만족하는 가장 높은 호가(호가단위 반영)의 최솟값.
  ③은 직전 14거래일 최고 종가보다 1호가 낮은 가격이다(같은 종가는 해석이 갈려 '보합'으로 따로 표시).
- 아직 오지 않은 날의 종가는 기준일 종가로 가정한다.
- 일부 종목(시가총액 상위 등)은 지정 공시에 다른 해제요건이 적힐 수 있다. 최종 판단은 KRX 공시로 확인.
- 투자위험은 첫 판단일(10거래일째)만 표시하고 가격 기준은 계산하지 않는다.

실행: python build_alert_data.py   (KIND 접속 실패 시 기존 alert_data.json 을 그대로 두고 1로 끝낸다)
맥미니: python build_alert_data.py --compact /home/claude/alert_collect.json   (크롬 수집본을 alert_raw.json 에 합쳐 계산)
시험: python build_alert_data.py --rows rows.json --asof 2026-12-11 --out /tmp/a.json
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import os
import re
import sys
import time

OUT_PATH = "alert_data.json"
RAW_PATH = "alert_raw.json"          # KIND 원자료 누적본(맥미니 크롬 수집은 최근분만 보내므로 여기에 합친다)
STK_PATH = "stocks_data.json"
KIND_BASE = "https://kind.krx.co.kr"
KIND_MAIN = KIND_BASE + "/investwarn/investattentwarnrisky.do?method=investattentwarnriskyMain"
KIND_POST = KIND_BASE + "/investwarn/investattentwarnrisky.do"
# kind: (menuIndex, forward, orderMode)
MENUS = {
    "attention": ("1", "invstcautnisu_sub", "4"),
    "warning": ("2", "invstwarnisu_sub", "3"),
    "risk": ("3", "invstriskisu_sub", "3"),
}
LOOKBACK = {"attention": 75, "warning": 150, "risk": 150}   # 달력 앞쪽으로 보여 줄 기간(일)
FIRST_JUDGE_DAY = 10
UP5, UP15, HIGH_WIN = 1.6, 2.0, 15
MARKETS = {"유가증권": "KOSPI", "코스닥": "KOSDAQ", "코넥스": "KONEX"}
KST = dt.timezone(dt.timedelta(hours=9))


def log(*a):
    print(*a, file=sys.stderr, flush=True)


# ---------------------------------------------------------------- 호가·달력
def tick(price: float) -> int:
    """KRX 주식 호가단위(2023-01-25 이후 유가·코스닥 공통)."""
    if price < 2000: return 1
    if price < 5000: return 5
    if price < 20000: return 10
    if price < 50000: return 50
    if price < 200000: return 100
    if price < 500000: return 500
    return 1000


def below(x: float) -> int:
    """x 보다 '작은' 가장 높은 호가."""
    top = math.ceil(x - 1e-9) - 1          # x 미만의 가장 큰 정수
    if top < 1:
        return 0
    t = tick(top)
    return top // t * t


def krx_holidays(years) -> dict:
    out = {}
    try:
        import holidays  # pip install holidays
        for d, n in holidays.KR(years=list(years)).items():
            out[d.isoformat()] = n
    except Exception as e:  # 라이브러리가 없으면 연말 휴장만 넣는다(과거는 실제 거래일을 쓰므로 영향 적음)
        log(f"· holidays 라이브러리 없음({e}) — 미래 휴장일이 빠질 수 있음")
    for y in years:
        out[f"{y}-12-31"] = "연말 휴장"
    return out


def build_calendar(actual_days: list[str], start: str, end: str, hol: dict) -> list[str]:
    """실제 거래일(stocks_data.json 날짜) + 그 밖 구간은 평일−휴장일로 채운 거래일 목록."""
    have = sorted(set(actual_days))
    lo, hi = (have[0], have[-1]) if have else ("9999", "0000")
    out, d = [], dt.date.fromisoformat(start)
    stop = dt.date.fromisoformat(end)
    while d <= stop:
        s = d.isoformat()
        if lo <= s <= hi:
            if s in have:
                out.append(s)
        elif d.weekday() < 5 and s not in hol:
            out.append(s)
        d += dt.timedelta(days=1)
    return out


# ---------------------------------------------------------------- 종가
def iso(yyyymmdd: str) -> str:
    return f"{yyyymmdd[:4]}-{yyyymmdd[4:6]}-{yyyymmdd[6:8]}"


def load_prices(path: str = STK_PATH):
    with open(path, encoding="utf-8") as f:
        p = json.load(f)
    dates = [iso(d) for d in p.get("dates", [])]
    names = p.get("names", {})
    closes = {}
    for code, arr in p.get("c", {}).items():
        try:
            closes[code] = arr[3]
        except Exception:
            continue
    return dates, names, closes


def naver_closes(code: str, start: str, end: str) -> dict:
    """스캐너 종목 목록에 없는 종목(신규상장·코넥스 등)의 일별 종가 — 네이버 증권 차트 자료."""
    import requests
    url = ("https://api.finance.naver.com/siseJson.naver?symbol=%s&requestType=1&startTime=%s&endTime=%s&timeframe=day"
           % (code, start.replace("-", ""), end.replace("-", "")))
    r = requests.get(url, timeout=15, headers={"User-Agent": "Mozilla/5.0"})
    r.raise_for_status()
    out = {}
    for m in re.finditer(r'\["(\d{8})",\s*[\d.]+,\s*[\d.]+,\s*[\d.]+,\s*([\d.]+)', r.text):
        c = int(float(m.group(2)))
        if c:
            out[iso(m.group(1))] = c
    return out


def norm(name: str) -> str:
    return re.sub(r"\s+", "", name or "").upper()


# ---------------------------------------------------------------- KIND
def kind_session():
    import requests
    s = requests.Session()
    s.headers.update({
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36",
        "Referer": KIND_MAIN,
        "Accept-Language": "ko-KR,ko;q=0.9",
    })
    s.get(KIND_MAIN, timeout=20)
    return s


def kind_fetch(s, kind: str, start: str, end: str) -> str:
    menu, fwd, order = MENUS[kind]
    data = {
        "method": "investattentwarnriskySub", "currentPageSize": "3000", "pageIndex": "1",
        "orderMode": order, "orderStat": "D", "searchCodeType": "", "searchCorpName": "",
        "repIsuSrtCd": "", "menuIndex": menu, "forward": fwd, "searchFromDate": end,
        "marketType": "", "searchCorpNameTmp": "", "etsIsuSrtCd": "", "startDate": start, "endDate": end,
    }
    last = None
    for i in range(3):
        try:
            r = s.post(KIND_POST, data=data, timeout=30,
                       headers={"X-Requested-With": "XMLHttpRequest",
                                "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8"})
            r.raise_for_status()
            r.encoding = r.encoding if r.encoding and r.encoding.lower() != "iso-8859-1" else "utf-8"
            if "<table" not in r.text:
                raise RuntimeError("목록 표가 없는 응답")
            return r.text
        except Exception as e:
            last = e
            time.sleep(3 * (i + 1))
    raise RuntimeError(f"KIND {kind} 조회 실패: {last}")


def parse_rows(html: str, kind: str) -> list[list[str]]:
    """표 한 줄 → [종목명, (유형), 공시일, 지정일, (해제일), 시장, KIND회사코드]. 화면 열 순서를 따른다."""
    from bs4 import BeautifulSoup
    soup = BeautifulSoup(html, "html.parser")
    out = []
    for tr in soup.select("tbody tr"):
        tds = tr.find_all("td")
        if len(tds) < 4:
            continue
        name_td = tds[1]
        name = (name_td.get("title") or name_td.get_text(" ", strip=True)).strip()
        img = name_td.find("img")
        mkt = (img.get("alt") or "").strip() if img else ""
        a = name_td.find("a")
        m = re.search(r"\d{5,6}", (a.get("onclick") or "") if a else "")
        cells = [td.get_text(" ", strip=True) for td in tds]
        out.append([name] + cells[2:] + [mkt, m.group(0) if m else ""])
    return out


# ---------------------------------------------------------------- 원자료 합치기
MK_NAME = {"P": "유가증권", "Q": "코스닥", "X": "코넥스"}


def from_compact(c: dict):
    """맥미니 크롬 수집본(alert_pipeline/browser_collect.js) → (원자료, 기간 시작일)."""
    if c.get("v") != 1:
        raise RuntimeError("수집본 형식(v) 다름")
    wr = lambda rows: [[r[0], r[1], r[2], r[3] or "-", MK_NAME.get(r[4], r[4]), r[5]] for r in rows]
    types = c.get("t", [])
    att = []
    for d, n, m, idx in c.get("a", []):
        for i in str(idx).split("."):
            if i != "":
                att.append([n, types[int(i)], "", d, MK_NAME.get(m, m), ""])
    raw = {"warning": wr(c.get("w", [])), "risk": wr(c.get("r", [])), "attention": att}
    return raw, {"warning": c["ws"], "risk": c["ws"], "attention": c["as"]}


def merge_raw(old: dict, new: dict, starts: dict, today: str) -> dict:
    """기간 안은 새 자료로 바꾸고, 기간 전에 끝난 기록은 누적본에서 이어 쓴다."""
    out = {}
    for kind in ("warning", "risk", "attention"):
        s = starts[kind]
        if kind == "attention":
            keep = [r for r in old.get(kind, []) if r[3] < s]
        else:
            keys = {(r[0], r[2]) for r in new[kind]}
            # 기간 전에 지정되고 기간 전에 해제까지 끝난 것만 남긴다(진행 중이던 것은 새 자료에 다시 나온다).
            keep = [r for r in old.get(kind, []) if (r[0], r[2]) not in keys and r[2] < s
                    and re.match(r"\d{4}-\d{2}-\d{2}$", r[3] or "") and r[3] < s]
        out[kind] = keep + new[kind]
    lim = {k: (dt.date.fromisoformat(today) - dt.timedelta(days=LOOKBACK[k])).isoformat() for k in LOOKBACK}
    out["attention"] = [r for r in out["attention"] if r[3] >= lim["attention"]]
    for k in ("warning", "risk"):
        out[k] = [r for r in out[k] if not re.match(r"\d{4}-\d{2}-\d{2}$", r[3] or "") or r[3] >= lim[k]]
    return out


def raw_from_data(d: dict) -> dict:
    """누적본이 없을 때: 이미 게시된 alert_data.json 으로 원자료를 되살린다(KIND 회사코드는 비어 있음)."""
    inv = {v: k for k, v in MARKETS.items()}
    raw = {"warning": [], "risk": [], "attention": []}
    for a in d.get("alerts", []):
        raw["risk" if a.get("lv") == "위험" else "warning"].append(
            [a["n"], a.get("disc", ""), a["d"], a.get("rel") or "-", inv.get(a.get("m"), a.get("m") or ""), ""])
    for a in d.get("attention", []):
        for t in a.get("t") or [""]:
            raw["attention"].append([a["n"], t, a.get("disc", ""), a["d"], inv.get(a.get("m"), a.get("m") or ""), ""])
    return raw


def load_raw(path: str, data_path: str) -> dict:
    raw = load_json(path, None)
    if raw:
        return raw
    d = load_json(data_path, None)
    return raw_from_data(d) if d else {}


def load_json(path, default):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return default


def save_json(path, obj):
    tmp = path + ".tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        json.dump(obj, f, ensure_ascii=False, separators=(",", ":"))
    os.replace(tmp, path)


# ---------------------------------------------------------------- 계산
class Prices:
    def __init__(self, dates, closes, asof):
        self.dates = [d for d in dates if d <= asof]
        self.closes = closes
        self.asof = asof
        self.idx = {d: i for i, d in enumerate(dates)}

    def series(self, code):
        arr = self.closes.get(code)
        if not arr:
            return None
        return {d: arr[self.idx[d]] for d in self.dates if self.idx[d] < len(arr) and arr[self.idx[d]]}

    @staticmethod
    def at(ser: dict, day: str, last_close: int):
        """해당 거래일 종가. 기준일 뒤는 기준일 종가로 가정(assumed=True). 거래 없는 날은 직전 종가."""
        if day > max(ser):
            return last_close, True
        if day in ser:
            return ser[day], False
        prev = [d for d in ser if d <= day]
        return (ser[max(prev)], False) if prev else (None, False)


def judge(cal: list[str], ser: dict | None, j_day: str):
    """판단일 j_day 의 해제 가능 상한가와 각 기준."""
    if not ser:
        return None
    i = cal.index(j_day)
    if i < HIGH_WIN:
        return None
    last_day = max(ser)
    last = ser[last_day]
    c5, a5 = Prices.at(ser, cal[i - 5], last)
    c15, a15 = Prices.at(ser, cal[i - 15], last)
    window = cal[i - (HIGH_WIN - 1):i]
    vals = [(Prices.at(ser, d, last), d) for d in window]
    hi_val = max(v[0][0] for v in vals if v[0][0])
    hi_day = max((d for (c, a), d in vals if c == hi_val and not a), default=last_day)
    if c5 is None or c15 is None:
        return None
    l5, l15, lh = below(c5 * UP5), below(c15 * UP15), below(hi_val)
    allowed = min(l5, l15, lh)
    binding = "t5" if allowed == l5 else "t15" if allowed == l15 else "high"
    if last <= allowed:
        status = "ok"
    elif last == hi_val and last <= min(l5, l15):
        status = "tie"      # 직전 최고 종가와 같으면 해제 — 해석이 갈림. 1호가 내리면 확실.
    else:
        status = "drop"
    return {
        "last": last, "last_day": last_day, "allowed": allowed, "binding": binding, "status": status,
        "margin": round((allowed / last - 1) * 100, 2) if last else None,
        "t5": {"d": cal[i - 5], "c": c5, "lim": l5, "assumed": a5},
        "t15": {"d": cal[i - 15], "c": c15, "lim": l15, "assumed": a15},
        "high": {"d": hi_day, "c": hi_val, "lim": lh},
    }


def build(raw: dict, dates: list[str], names: dict, closes: dict, asof: str, today: str, sim: bool = False) -> dict:
    by_name = {norm(n): c for c, n in names.items()}
    years = range(int(dates[0][:4]) - 1 if dates else 2025, int(today[:4]) + 2)
    hol = krx_holidays(years)
    start = (dt.date.fromisoformat(today) - dt.timedelta(days=max(LOOKBACK.values()) + 60)).isoformat()
    end = (dt.date.fromisoformat(today) + dt.timedelta(days=150)).isoformat()
    cal = build_calendar([d for d in dates if d <= asof], start, end, hol)
    # 기준일 뒤 실제 거래일은 아직 모르므로 생성 달력을 쓴다(위 build_calendar 가 실제 구간 밖을 생성).
    prices = Prices(dates, closes, asof)
    code_of = lambda n: by_name.get(norm(n))

    def nxt(day: str, n: int = 1):
        """day 이후 n번째 거래일(day 가 휴장일이면 그 다음 거래일을 1번째로 본다)."""
        later = [d for d in cal if d > day]
        return later[n - 1] if len(later) >= n else None

    def on_or_after(day: str):
        return next((d for d in cal if d >= day), None)

    known_until = nxt(asof)
    extra = {}
    # KIND 경고·위험 목록은 다가올 해제일을 비워 둔다. 저녁에 투자주의 목록에 '투자경고 지정해제'(해제일 날짜)로 먼저 올라온다.
    rel_notice = {}
    for r in raw.get("attention", []):
        n, typ, _disc, d = (r + [""] * 4)[:4]
        m = re.match(r"투자(경고|위험) 지정해제", typ or "")
        if m and re.match(r"\d{4}-\d{2}-\d{2}$", d or "") and not (sim and d > known_until):
            rel_notice.setdefault((norm(n), m.group(1)), []).append(d)
    alerts = []
    for kind in ("warning", "risk"):
        for r in raw.get(kind, []):
            name, disc, desig, rel, mkt, kcode = (r + [""] * 6)[:6]
            if not re.match(r"\d{4}-\d{2}-\d{2}$", desig or ""):
                continue
            rel = rel if re.match(r"\d{4}-\d{2}-\d{2}$", rel or "") else None
            lv = "위험" if kind == "risk" else "경고"
            if not rel:
                cand = sorted(d for d in rel_notice.get((norm(name), lv), []) if d > desig)
                rel = cand[0] if cand else None
            if sim and (desig > known_until):
                continue                                  # 시험: 기준일 뒤에 나온 지정은 모르는 것으로
            if sim and rel and rel > known_until:
                rel = None
            code = code_of(name)
            px_src = None
            if not code and not sim and not rel and re.fullmatch(r"\d{5}", kcode or ""):
                # KIND 회사코드(5자리)+0 = 보통주 종목코드. 스캐너 목록에 없으면 네이버 종가로 계산한다.
                guess = kcode + "0"
                try:
                    ser = naver_closes(guess, (dt.date.fromisoformat(asof) - dt.timedelta(days=60)).isoformat(), asof)
                    if ser:
                        code, px_src = guess, "naver"
                        extra[guess] = ser
                except Exception as e:
                    log(f"· {name}({guess}) 네이버 종가 실패: {e}")
            d0 = on_or_after(desig)
            first = None
            if d0 in cal:
                k = cal.index(d0) + FIRST_JUDGE_DAY - 1
                first = cal[k] if k < len(cal) else None
            item = {"lv": "위험" if kind == "risk" else "경고", "n": name, "c": code, **({"src": px_src} if px_src else {}),
                    "m": MARKETS.get(mkt, mkt), "disc": disc, "d": desig, "rel": rel, "first": first}
            # 해제일이 정해진 종목은 실제 판단일(해제 전 거래일)을 함께 적는다.
            if rel:
                prev = [d for d in cal if d < rel]
                item["judged"] = prev[-1] if prev else None
            elif first:
                j = first if first > asof else nxt(asof)
                if j and j < first:
                    j = first
                item["judge"] = j
                item["exp_rel"] = nxt(j) if j else None
                item["late"] = bool(j and j > first)     # 첫 판단일을 넘겨 연장 중
                if kind == "warning" and j:
                    ser = extra.get(code) or (prices.series(code) if code else None)
                    res = judge(cal, ser, j) if ser else None
                    if res:
                        if res["last_day"] < asof:
                            res["stale"] = True          # 거래정지 등으로 기준일 종가 없음
                        item["calc"] = res
            alerts.append(item)

    # 같은 종목·같은 단계가 다시 지정되면(재지정) 예전 줄은 진행 중에서 뺀다.
    latest = {}
    for a in alerts:
        if not a["rel"]:
            k = (a["n"], a["lv"])
            latest[k] = max(latest.get(k, ""), a["d"])
    for a in alerts:
        if not a["rel"] and a["d"] < latest[(a["n"], a["lv"])]:
            a["sup"] = True
            for k in ("judge", "exp_rel", "late", "calc"):
                a.pop(k, None)
    # 투자위험으로 올라가면 KIND 는 같은 날짜로 투자경고를 '해제'한다 → 해제·판단 충족이 아니라 격상으로 표시.
    risk_days = {(a["n"], a["d"]) for a in alerts if a["lv"] == "위험"}
    for a in alerts:
        if a["lv"] == "경고" and a["rel"] and (a["n"], a["rel"]) in risk_days:
            a["up"] = True
            a.pop("judged", None)
    attention = {}
    for r in raw.get("attention", []):
        name, typ, disc, desig, mkt, kcode = (r + [""] * 6)[:6]
        if not re.match(r"\d{4}-\d{2}-\d{2}$", desig or ""):
            continue
        if sim and desig > known_until:
            continue
        key = (desig, name)
        a = attention.setdefault(key, {"d": desig, "n": name, "c": code_of(name), "m": MARKETS.get(mkt, mkt), "disc": disc, "t": []})
        if typ and typ not in a["t"]:
            a["t"].append(typ)

    cal_lo = min([a["d"] for a in alerts] + [a["d"] for a in attention.values()] + [asof])
    return {
        "updated": dt.datetime.now(KST).strftime("%Y-%m-%d %H:%M"),
        "asof": asof,
        "today": today,
        "rule": {"first_day": FIRST_JUDGE_DAY, "up5": UP5, "up15": UP15, "high_window": HIGH_WIN},
        "trading_days": [d for d in cal if d >= cal_lo],
        "holidays": {d: n for d, n in hol.items() if cal_lo <= d <= end},
        "alerts": sorted(alerts, key=lambda a: (a["d"], a["n"]), reverse=True),
        "attention": sorted(attention.values(), key=lambda a: (a["d"], a["n"]), reverse=True),
    }


def fetch_all(today: str) -> dict:
    s = kind_session()
    raw = {}
    for kind in ("warning", "risk", "attention"):
        start = (dt.date.fromisoformat(today) - dt.timedelta(days=LOOKBACK[kind])).isoformat()
        until = (dt.date.fromisoformat(today) + dt.timedelta(days=7)).isoformat()   # 저녁 공시는 다음 거래일 날짜로 올라온다
        html = kind_fetch(s, kind, start, until)
        raw[kind] = parse_rows(html, kind)
        log(f"· KIND {kind}: {len(raw[kind])}줄")
        time.sleep(1.5)
    if not raw["warning"] and not raw["attention"]:
        raise RuntimeError("KIND 응답에 종목이 하나도 없음")
    return raw


def main(argv=None) -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rows", help="KIND 대신 쓸 원자료 JSON({warning,risk,attention: [[...]]}) — 시험용")
    ap.add_argument("--compact", help="맥미니 크롬 수집본(alert_pipeline/browser_collect.js 결과) — alert_raw.json 에 합쳐 계산")
    ap.add_argument("--raw", default=RAW_PATH, help="원자료 누적본 경로")
    ap.add_argument("--asof", help="가격 기준일(YYYY-MM-DD) — 시험용. 기본: stocks_data.json 마지막 날")
    ap.add_argument("--today", help="오늘(YYYY-MM-DD) — 시험용")
    ap.add_argument("--out", default=OUT_PATH)
    a = ap.parse_args(argv)

    dates, names, closes = load_prices()
    asof = a.asof or dates[-1]
    today = a.today or dt.datetime.now(KST).date().isoformat()
    try:
        if a.rows:
            with open(a.rows, encoding="utf-8") as f:
                raw = json.load(f)
        elif a.compact:
            with open(a.compact, encoding="utf-8") as f:
                new, starts = from_compact(json.load(f))
            if not new["warning"] and not new["attention"]:
                raise RuntimeError("수집본에 종목이 하나도 없음")
            raw = merge_raw(load_raw(a.raw, a.out), new, starts, today)
        else:
            raw = fetch_all(today)
            starts = {k: (dt.date.fromisoformat(today) - dt.timedelta(days=LOOKBACK[k])).isoformat() for k in LOOKBACK}
            raw = merge_raw(load_raw(a.raw, a.out), raw, starts, today)
    except Exception as e:
        log(f"✗ {e} — 기존 {a.out} 유지")
        return 1
    out = build(raw, dates, names, closes, asof, today, sim=bool(a.asof))
    if not a.rows:
        save_json(a.raw, {"updated": out["updated"], **{k: raw[k] for k in ("warning", "risk", "attention")}})
    save_json(a.out, out)
    act = [x for x in out["alerts"] if not x["rel"] and not x.get("sup")]
    log(f"✓ {a.out}: 경보 {len(out['alerts'])}건(진행 중 {len(act)}) · 투자주의 {len(out['attention'])}건 · 가격 기준 {asof}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
