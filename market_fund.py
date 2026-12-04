#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""증시자금(투자자예탁금·신용융자잔고) 자료 합치기 — build_market.py 가 쓴다.

주 자료는 금융투자협회 통계다. 받아 오는 길은 둘이다.
  가) 공공데이터포털 오픈API "금융위원회_금융투자협회종합통계정보"(인증키 DATA_GO_KR_KEY) — fetch_portal
  나) 협회 통계 사이트 freesis — build_market.py 의 kofia_series (2026-11-27부터 GitHub 서버에서 접속이 안 된다)
두 길의 값은 같다(예탁금·신용거래융자 전체/유가증권/코스닥, 겹치는 날을 대조해 확인).

둘 다 안 되는 날에도 화면이 비지 않도록:
  1) 이미 저장해 둔 값은 그대로 이어 간다(조회 실패로 과거 값까지 지우지 않는다).
  2) 투자자예탁금의 빈 날은 네이버 증권 '증시자금동향'으로 메운다. 협회 값과 같다.
  3) 신용융자잔고는 네이버 값의 기준이 다르다(전체 합계만 있고 협회 값보다 낮다).
     그래서 협회 값(mt·mk·mq)에 섞지 않고 따로(mn) 실어, 화면에서 점선으로 구분해 그린다.
외부 라이브러리 없이 돌아가게 해 두었다(시험하기 쉽게).
"""
from __future__ import annotations
import json
import re
import urllib.parse
import urllib.request

NAVER_URL = "https://stock.naver.com/api/domestic/market/trendDeposit?startIdx={page}&pageSize={size}"
NAVER_HDR = {
    "User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
    "Referer": "https://stock.naver.com/market/stock/kr/deposit",
    "Accept": "application/json",
}
KEEP = ("dep", "mt", "mk", "mq", "rt", "rk", "rq", "mn", "rn")   # 날짜별로 이어 가는 값들

PORTAL_URL = "https://apis.data.go.kr/1160100/service/GetKofiaStatisticsInfoService/"
OP_FUND = "getSecuritiesMarketTotalCapitalInfo"      # 증시자금 추이: invrDpsgAmt(투자자예탁금, 원)
OP_CREDIT = "getGrantingOfCreditBalanceInfo"         # 신용공여 잔고 추이: crdTrFingWhl/Scrs/Kosdaq(신용거래융자 전체/유가증권/코스닥, 원)


def _get(url: str, headers: dict | None = None) -> str:
    request = urllib.request.Request(url, headers=NAVER_HDR if headers is None else headers)
    with urllib.request.urlopen(request, timeout=25) as response:
        return response.read().decode("utf-8", "replace")


def normalize_key(key: str) -> str:
    """포털의 Encoding 키(%2B 등 포함)가 들어와도 한 번만 인코딩되도록 원문으로 되돌린다."""
    key = (key or "").strip()
    return urllib.parse.unquote(key) if "%" in key else key


def _won(text):
    """원 단위 글자 → 조 원(소수 둘째 자리)."""
    try:
        return round(int(str(text).replace(",", "")) / 1e12, 2)
    except (TypeError, ValueError):
        return None


def portal_items(text: str) -> tuple:
    """포털 응답(JSON) → (행 목록, 전체 건수). 오류 응답이면 이유를 적어 알린다."""
    try:
        body = json.loads(text)["response"]
    except (ValueError, KeyError, TypeError):
        reason = re.search(r"<(?:returnAuthMsg|errMsg|returnReasonCode)>([^<]+)<", text or "")
        raise ValueError("응답을 읽지 못했습니다" + (f"({reason.group(1)})" if reason else ""))
    header = body.get("header") or {}
    if str(header.get("resultCode")) != "00":
        raise ValueError(f"API 오류 {header.get('resultCode')}: {header.get('resultMsg')}")
    inner = body.get("body") or {}
    items = (inner.get("items") or {}).get("item") or []
    return (items if isinstance(items, list) else [items]), int(inner.get("totalCount") or 0)


def fetch_portal(key: str, begin: str, end_before: str, get=None, rows: int = 1000, pages: int = 6) -> dict:
    """공공데이터포털에서 협회 통계를 받는다. begin 이상 end_before 미만(YYYYMMDD).

    돌려주는 값: {"dep": {날짜: 예탁금 조}, "mar": {날짜: (전체, 코스피, 코스닥) 조}} — kofia_series 와 같은 모양.
    """
    get = get or (lambda url: _get(url, {"Accept": "application/json"}))

    def all_rows(op):
        out, page = [], 1
        while page <= pages:
            query = urllib.parse.urlencode({"serviceKey": key, "resultType": "json", "numOfRows": rows, "pageNo": page,
                                            "beginBasDt": begin, "endBasDt": end_before})
            try:
                items, total = portal_items(get(PORTAL_URL + op + "?" + query))
            except ValueError:
                raise
            except Exception as error:                   # 주소(인증키 포함)가 오류 글에 섞이지 않게 종류만 적는다
                raise ValueError(f"요청 실패({type(error).__name__})") from None
            out += items
            if not items or len(out) >= total:
                break
            page += 1
        return out

    dep, mar = {}, {}
    for row in all_rows(OP_FUND):
        day, value = str(row.get("basDt") or ""), _won(row.get("invrDpsgAmt"))
        if re.fullmatch(r"\d{8}", day) and value is not None:
            dep[day] = value
    for row in all_rows(OP_CREDIT):
        day, total = str(row.get("basDt") or ""), _won(row.get("crdTrFingWhl"))
        if re.fullmatch(r"\d{8}", day) and total is not None:
            mar[day] = (total, _won(row.get("crdTrFingScrs")), _won(row.get("crdTrFingKosdaq")))
    return {"dep": dep, "mar": mar}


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
