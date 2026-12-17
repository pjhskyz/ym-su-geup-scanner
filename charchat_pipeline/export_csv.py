#!/usr/bin/env python3
"""charchat_data.json → Claude 대시보드용 CSV 두 개(일간 랭킹 합계, 주간 전체).

  python charchat_pipeline/export_csv.py <출력 폴더>

daily_top100.csv: date, 플랫폼 ID 열(일간 랭킹 합계, 빠진 날은 빈칸)
weekly_platform.csv: week_start, 플랫폼 ID 열(주간 대화수 증가, 없으면 빈칸)
"""
import csv
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def main(argv):
    out = Path(argv[1]) if len(argv) > 1 else Path.cwd()
    out.mkdir(parents=True, exist_ok=True)
    data = json.loads((ROOT / "charchat_data.json").read_text(encoding="utf-8"))
    ids = [p["id"] for p in data["platforms"]]
    with open(out / "daily_top100.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["date", *ids])
        for day in sorted(data["daily"]):
            rec = data["daily"][day]
            w.writerow([day, *[rec[p]["sum"] if p in rec and rec[p].get("sum") is not None else "" for p in ids]])
    with open(out / "weekly_platform.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(["week_start", *ids])
        for week in sorted(data["weekly"]):
            rec = data["weekly"][week]
            w.writerow([week, *[rec.get(p, "") for p in ids]])
    print(f"{out / 'daily_top100.csv'} ({len(data['daily'])}일), {out / 'weekly_platform.csv'} ({len(data['weekly'])}주)")


if __name__ == "__main__":
    main(sys.argv)
