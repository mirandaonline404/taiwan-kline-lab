"""Cache TPEx's open daily institutional share flows by actual trading date.
Source: TPEx daily detail report / government open dataset 11856.
Only public data; no personal API key. Missing reports never become zero.
"""
import argparse
import datetime as dt
import json
import re
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from zoneinfo import ZoneInfo

URL = "https://www.tpex.org.tw/www/zh-tw/insti/dailyTrade"
REFERER = "https://www.tpex.org.tw/zh-tw/mainboard/trading/major-institutional/detail/day.html"
EARLIEST = dt.date(2025, 4, 1)
TPE = ZoneInfo("Asia/Taipei")
FIELDS = ["代號", "名稱"] + ["買進股數", "賣出股數", "買賣超股數"] * 7 + ["三大法人買賣超股數合計"]
CODE = re.compile(r"^[0-9][0-9A-Z]{3,7}$")
NUMBER = re.compile(r"^-?\d+$")
lock = threading.Lock()
last_request = 0.0
blocked = threading.Event()

def number(v):
    s = str(v).replace(",", "").strip()
    if not NUMBER.fullmatch(s):
        raise ValueError("invalid share count")
    return int(s)

def decode(payload, day):
    """First triplet is foreign excluding dealer; fourth is investment trusts.
    Validate all triplets, combined foreign, combined dealer and total before use.
    """
    if payload.get("stat") != "ok" or payload.get("date") != day.replace("-", ""):
        raise ValueError("no exact-day official report")
    table = next((t for t in payload["tables"] if t.get("fields") == FIELDS), None)
    if not table or table.get("title") != "三大法人買賣明細資訊":
        raise ValueError("schema changed")
    expected = dt.date.fromisoformat(day)
    if table.get("date") != f"{expected.year-1911}/{expected:%m/%d}":
        raise ValueError("report date mismatch")
    data = table["data"]
    if not data or table.get("totalCount") != len(data):
        raise ValueError("incomplete TPEx report")
    rows = {}
    for row in data:
        if len(row) != 24:
            raise ValueError("unexpected number of columns")
        code = str(row[0]).strip()
        n = [number(x) for x in row[2:]]
        if any(n[i] < 0 or n[i+1] < 0 or n[i]-n[i+1] != n[i+2] for i in range(0,21,3)):
            raise ValueError("buy/sell/net verification failed")
        if any(n[j]+n[3+j] != n[6+j] or n[12+j]+n[15+j] != n[18+j] for j in range(3)):
            raise ValueError("foreign/dealer total mismatch")
        if n[2]+n[11]+n[20] != n[21]:
            raise ValueError("institution total mismatch")
        if CODE.fullmatch(code):
            if code in rows:
                raise ValueError("duplicate security")
            rows[code] = [n[0], n[1], n[9], n[10]]
    if not rows:
        raise ValueError("no stock rows")
    return {"schema": 1, "source": "TPEx", "date": day, "unit": "shares", "rows": rows}

def write_report(day, data, output):
    output.mkdir(parents=True, exist_ok=True)
    path = output / (day + ".json")
    contents = json.dumps(data, ensure_ascii=False, separators=(",", ":")) + "\n"
    if not path.exists() or path.read_text() != contents:
        path.write_text(contents)
    print(day, len(data["rows"]), flush=True)

def fetch(day):
    global last_request
    if blocked.is_set():
        return None
    with lock:
        time.sleep(max(0, last_request + 1.1 - time.monotonic()))
        last_request = time.monotonic()
    query = urllib.parse.urlencode({"type": "Daily", "sect": "EW", "date": day.replace("-", "/"), "id": "", "response": "json"})
    req = urllib.request.Request(URL+"?"+query, headers={"User-Agent":"taiwan-kline-lab institutional archive", "Referer":REFERER,"Accept":"application/json"})
    try:
        with urllib.request.urlopen(req, timeout=15) as res:
            return decode(json.load(res), day)
    except urllib.error.HTTPError as exc:
        if exc.code in (403,429):
            blocked.set()
        print(day, "HTTP",exc.code,flush=True)
    except (ValueError, OSError, KeyError, TypeError) as exc:
        print(day, str(exc), flush=True)
    return None

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--calendar", type=Path, default=Path("tpex.json"))
    ap.add_argument("--output", type=Path, default=Path("insti/otc"))
    ap.add_argument("--max-missing", type=int, default=500)
    ap.add_argument("--time-budget", type=int, default=1800)
    ap.add_argument("--seed", type=Path, nargs="*")
    args = ap.parse_args()
    if args.seed:
        for path in args.seed:
            payload=json.loads(path.read_text())
            day=dt.datetime.strptime(payload["date"],"%Y%m%d").date().isoformat()
            write_report(day, decode(payload, day), args.output)
        return
    now = dt.datetime.now(TPE)
    cutoff=now.date() if now.hour >= 20 else now.date()-dt.timedelta(days=1)
    cal=json.loads(args.calendar.read_text())
    if cal.get("schema") != 1 or cal.get("source") != "TPEx":
        raise ValueError("invalid official trading calendar")
    sessions={dt.date.fromisoformat(r[0]) for r in cal["rows"]}
    sessions={d.isoformat() for d in sessions if EARLIEST<=d<=cutoff}
    # Today's index archive may have not refreshed yet. Try recent weekdays;
    # official report must match exactly before publishing anything.
    for i in range(5):
        d=cutoff-dt.timedelta(days=i)
        if d.weekday()<5: sessions.add(d.isoformat())
    days=sorted(sessions, reverse=True)
    recent=days[:3]
    missing=[d for d in days if not (args.output/(d+".json")).exists() and d not in recent]
    requested=recent+missing[:args.max_missing]
    start=time.monotonic()
    successes=0
    with ThreadPoolExecutor(max_workers=2) as pool:
        # Two requests at a time with a globally enforced rate limit.
        for i in range(0,len(requested),2):
            if blocked.is_set() or time.monotonic()-start>args.time_budget:
                break
            dates=requested[i:i+2]
            for day,data in zip(dates,pool.map(fetch,dates)):
                if data:
                    write_report(day,data,args.output);successes+=1
    print("published/checked",successes,"of",len(requested),"requested dates",flush=True)
    if not successes:
        raise RuntimeError("No official reports obtained; existing archive preserved")
if __name__ == "__main__":
    main()
