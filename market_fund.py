#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""증시자금(투자자예탁금·신용융자잔고) 자료 합치기 — build_market.py 가 쓴다.

주 자료는 금융투자협회(freesis)다. 협회 조회가 안 되는 날에도 화면이 비지 않도록:
  1) 이미 저장해 둔 값은 그대로 이어 간다(조회 실패로 과거 값까지 지우지 않는다).
  2) 투자자예탁금의 빈 날은 네이버 증권 '증시자금동향'으로 메운다. 두 곳의 값은 같다.
  3) 신용융자잔고는 네이버 값의 기준이 다르다(전체 합계만 있고 협회 값보다 낮다).
     그래서 협회 값(mt·mk·mq)에 섞지 않고 따로(mn) 실어, 화면에서 점선으로 구분해 그린다.
외부 라이브러리 없이 돌아가게 해 두었다(시험하기 쉽게).
"""
from __future__ import annotations
import json
import re
import urllib.request

NAVER_URL = "https://stock.naver.com/api/domestic/market/trendDeposit?startIdx={page}&pageSize={size}"
NAVER_HDR = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Referer": "https://stock.naver.com/market/stock/kr/deposit",
    "Accept": "application/json",
}
KEEP = ("dep", "mt", "mk", "mq", "rt", "rk", "rq", "mn", "rn")   # 날짜별로 이어 가는 값들


def _get(url: str) -> str:
    request = urllib.request.Request(url, headers=NAVER_HDR)
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.read().decode("utf-8", "replace")


def _jo(text):
    """억원 단위 글자 → 조 원(소수 둘째 자리). 숫자가 아니면 None."""
    try:
        return round(int(str(text).replace(",", "")) / 1e4, 2)
    except (TypeError, ValueError):
        return None


def naver_rows(payload) -> dict:
    """네이버 응답 → {날짜: (예탁금 조, 신용잔고 조)}."""
    rows = payload.get("content") if isinstance(payload, dict) else payload
    out = {}
    for row in rows or []:
        day = str(row.get("bizdate") or "")
        if not re.fullmatch(r"\d{8}", day):
            continue
        dep, credit = _jo(row.get("customerDeposit")), _jo(row.get("creditLoan"))
        if dep is not None or credit is not None:
            out[day] = (dep, credit)
    return out


def fetch_naver(need_from: str | None = None, pages: int = 8, size: int = 100, get=_get) -> dict:
    """최근 날짜부터 받아 온다. need_from(YYYYMMDD)보다 앞선 날짜가 나오면 멈춘다."""
    out = {}
    for page in range(pages):
        rows = naver_rows(json.loads(get(NAVER_URL.format(page=page, size=size))))
        if not rows:
            break
        out.update(rows)
        if need_from is None or min(rows) <= need_from:
            break
    return out


def stored(prev_fund: dict) -> dict:
    """이전 파일의 값들을 {항목: {날짜: 값}} 으로. 비어 있는 날은 넣지 않는다."""
    dates = (prev_fund or {}).get("dates") or []
    out = {}
    for key in KEEP:
        series = (prev_fund or {}).get(key) or []
        out[key] = {d: v for d, v in zip(dates, series) if v is not None}
    return out


def kofia_through(prev_fund: dict, maps: dict) -> str | None:
    """협회 값이 들어 있는 마지막 날짜. 적어 둔 값이 없으면 코스피·코스닥으로 나뉜 값(협회에만 있음)의 마지막 날."""
    noted = (prev_fund or {}).get("kofia_to")
    if noted:
        return noted
    split = set(maps["mk"]) | set(maps["mq"]) | set(maps["mt"])
    return max(split) if split else None


def merge(dates: list, prev_fund: dict, kofia: dict | None, naver: dict | None, caps: dict | None = None) -> dict:
    """화면에 실을 값들을 만든다. 돌려주는 값은 fund 에 덧붙일 칸들(없으면 빈 dict).

    kofia: {"dep": {날짜: 조}, "mar": {날짜: (전체, 코스피, 코스닥)}} 또는 None(조회 실패)
    naver: {날짜: (예탁금 조, 신용잔고 조)} 또는 None
    caps : {"k": {날짜: 코스피 시가총액 원}, "q": {날짜: 코스닥 시가총액 원}}
    """
    maps = stored(prev_fund)
    through = kofia_through(prev_fund, maps)
    if kofia:
        maps["dep"].update({d: v for d, v in kofia.get("dep", {}).items() if v is not None})
        for day, (total, kospi, kosdaq) in kofia.get("mar", {}).items():
            for key, value in (("mt", total), ("mk", kospi), ("mq", kosdaq)):
                if value is not None:
                    maps[key][day] = value
        got = [d for d in list(kofia.get("dep", {})) + list(kofia.get("mar", {}))]
        if got:
            through = max([through] + got) if through else max(got)
    naver = naver or {}
    for day, (dep, _credit) in naver.items():          # 예탁금: 협회·저장 값이 없는 날만 네이버로
        if dep is not None and day not in maps["dep"]:
            maps["dep"][day] = dep

    # 신용잔고(네이버 기준)는 협회 값이 끊긴 뒤의 날짜에만 싣는다. 끊기기 직전 하루는 겹쳐 실어 두 기준의 차이를 보이게 한다.
    credit = {d: v for d, v in maps["mn"].items()}
    credit.update({d: c for d, (_dep, c) in naver.items() if c is not None})
    if through:
        credit = {d: v for d, v in credit.items() if d >= through}
    if not any(d > (through or "") for d in credit):    # 협회 값이 끝까지 있으면 실을 것이 없다
        credit = {}
    maps["mn"] = credit

    k_cap, q_cap = (caps or {}).get("k") or {}, (caps or {}).get("q") or {}

    def ratio(amount, cap):
        return round(amount * 1e12 / cap * 100, 2) if amount is not None and cap else None

    def ratios(key, amounts, cap_of):
        kept = maps[key]                                 # 시가총액을 모르는 날은 저장해 둔 비율을 그대로 쓴다
        return [ratio(amounts.get(d), cap_of(d)) if cap_of(d) else (kept.get(d) if amounts.get(d) is not None else None) for d in dates]

    total_cap = lambda d: (k_cap.get(d, 0) + q_cap.get(d, 0)) or None   # noqa: E731
    out = {key: [maps[key].get(d) for d in dates] for key in ("dep", "mt", "mk", "mq")}
    out["rt"] = ratios("rt", maps["mt"], total_cap)
    out["rk"] = ratios("rk", maps["mk"], lambda d: k_cap.get(d))
    out["rq"] = ratios("rq", maps["mq"], lambda d: q_cap.get(d))
    if credit:
        out["mn"] = [credit.get(d) for d in dates]
        out["rn"] = ratios("rn", credit, total_cap)
    if not any(v is not None for key in ("dep", "mt", "mn") for v in out.get(key, [])):
        return {}
    if through:
        out["kofia_to"] = through
    return out
