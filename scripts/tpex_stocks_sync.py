"""Maintain TPEx historical OHLCV for the research page."""
import concurrent.futures
import datetime as dt
import json
import os
import re
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path
from zoneinfo import ZoneInfo

ROOT = Path(__file__).resolve().parents[1]
STORE = ROOT / "otc"
HOST = "https://www.tpex.org.tw/www/zh-tw/afterTrading/"
CODE = re.compile(r"(?:[1-9]\d{3}|00[0-9A-Z]{2,6})\Z")
NUM = re.compile(r"\d+(?:\.\d+)?\Z")

def fetch(endpoint, **params):
    q = urllib.parse.urlencode({**params, "response": "json"})
    url = HOST + endpoint + "?" + q
    retries = [url, url + "&_=" + str(int(time.time()))]
    if endpoint == "otc":
        date = dt.date.fromisoformat(params["date"].replace("/", "-"))
        roc = f"{date.year-1911}/{date.month:02d}/{date.day:02d}"
        legacy = "https://www.tpex.org.tw/web/stock/aftertrading/otc_quotes_no1430/stk_wn1430_result.php?"
        retries.append(legacy + urllib.parse.urlencode({"d":roc,"l":"zh-tw","o":"json","s":"0","se":"EW"}))
    for i,target in enumerate(retries):
        try:
            req = urllib.request.Request(target, headers={"User-Agent":"Mozilla/5.0", "Accept":"application/json"})
            with urllib.request.urlopen(req, timeout=20) as result:
                if result.status != 200:
                    raise ValueError("Unexpected HTTP response")
                payload = json.loads(result.read(5_000_000))
                if endpoint == "otc" and (payload.get("stat") != "ok" or payload.get("date") != params["date"].replace("/","")):
                    raise ValueError("Report date or status mismatch")
                return payload
        except (OSError, ValueError, TimeoutError) as err:
            if i == len(retries)-1:
                raise
            print(f"{endpoint}: retry after {err}",flush=True)
            time.sleep(2*(i+1))

def clean(v):
    return str(v).strip().replace(",", "")

def bar(day, o, h, l, c, v):
    o,h,l,c,v = map(clean, (o,h,l,c,v))
    if not all(NUM.fullmatch(n) for n in (o,h,l,c)) or not v.isdecimal():
        return None
    o,h,l,c = map(float, (o,h,l,c))
    if not (0 < l <= min(o,c) <= max(o,c) <= h):
        return None
    return [day,o,h,l,c,int(v)]

def daily(day):
    root = fetch("otc", date=day.replace("-","/"), type="EW")
    if root["stat"] != "ok" or root["date"] != day.replace("-",""):
        raise ValueError("Report date or status mismatch")
    t = root["tables"][0]
    if len(t["data"]) != t["totalCount"] or len(t["data"]) < 300:
        raise ValueError("Empty or incomplete closing report")
    ix = [list(map(str.strip,t["fields"])).index(key) for key in ("代號","名稱","開盤","最高","最低","收盤","成交股數")]
    items = {}
    for row in t["data"]:
        code,name,o,h,l,c,v = [row[i] for i in ix]
        code = str(code).strip()
        if code != "3293" and CODE.fullmatch(code):
            candle = bar(day,o,h,l,c,v)
            if candle:
                items[code] = (str(name).strip(),candle)
    if len(items) < 250:
        raise ValueError("Too few eligible closing quotes")
    return items

def ensure_3293(today):
    p = STORE / "3293.json"
    prev = json.loads(p.read_text())
    j = fetch("tradingStock", code="3293",date=today.strftime("%Y/%m/01"))
    if j["stat"] != "ok" or j["code"] != "3293" or j["flagField"] != "張數" or j["date"][:6] != today.strftime("%Y%m"):
        raise ValueError("Wrong monthly stock report")
    t = j["tables"][0]
    ix = [list(map(str.strip,t["fields"])).index(key) for key in ("日 期","開盤","最高","最低","收盤","成交張數")]
    rows = {r[0]:r for r in prev["rows"]}
    for row in t["data"]:
        roc,*quote = [row[i] for i in ix]
        y,m,d = roc.split("/")
        day = dt.date(int(y)+1911,int(m),int(d)).isoformat()
        if day <= today.isoformat():
            item = bar(day,*quote)
            if item: rows[day] = item
    prev["rows"] = [rows[key] for key in sorted(rows)]
    write(p,prev)

def write(p,data):
    formatted = json.dumps(data,ensure_ascii=False,separators=(",",":"))+"\n"
    if p.exists() and p.read_text()==formatted:
        return
    with tempfile.NamedTemporaryFile(mode="w",dir=p.parent,encoding="utf-8",delete=False) as f:
        f.write(formatted); temp=f.name
    os.replace(temp,p)

def main():
    STORE.mkdir(exist_ok=True)
    now = dt.datetime.now(ZoneInfo("Asia/Taipei"))
    today = now.date()
    calendar = json.loads((ROOT/"tpex.json").read_text())
    if calendar.get("source")!="TPEx":
        raise ValueError("Unexpected trading calendar")
    earliest = (today-dt.timedelta(days=190)).isoformat()
    days = sorted({r[0] for r in calendar["rows"] if earliest <= r[0] <= today.isoformat()}, reverse=True)
    manifest = STORE/"covered.json"
    done = set(json.loads(manifest.read_text())["days"]) if manifest.exists() else set()
    all_stocks = {}
    new_days = []
    required_pending = [day for day in days if day not in done]
    pending = list(required_pending)
    # The index archive may not have been refreshed yet. Accept today's report
    # only if the official report validates its date, status and full row count.
    if today.weekday() < 5 and now.time() >= dt.time(15,30) and today.isoformat() not in done and today.isoformat() not in pending:
        pending.insert(0,today.isoformat())
    limit = 150 if os.environ.get("TPEX_BACKFILL")=="1" else 35
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as workers:
        jobs = {workers.submit(daily,day):day for day in pending[:limit]}
        for job in concurrent.futures.as_completed(jobs):
            day = jobs[job]
            try: values=job.result()
            except Exception as e:
                print(f"{day}: unavailable ({e})",flush=True)
                continue
            new_days.append(day)
            for code,(name,candle) in values.items():
                all_stocks.setdefault(code,[]).append((name,candle))
    for code,entries in all_stocks.items():
        p=STORE/(code+".json")
        prev=json.loads(p.read_text()) if p.exists() else {}
        current={r[0]:r for r in prev.get("rows",[]) if r[0]>=earliest}
        current.update((r[0],r) for _,r in entries)
        latest=max(entries,key=lambda x:x[1][0])[0]
        old_latest=prev.get("rows",[[None]])[-1][0]
        if old_latest and old_latest>max(r[0] for _,r in entries):
            latest=prev["name"]
        write(p,{"schema":1,"source":"TPEx","code":code,"name":latest,"unit":"股",
                 "rows":[current[d] for d in sorted(current)]})
    try: ensure_3293(today)
    except Exception as e: print(f"3293: monthly refresh unavailable ({e})",flush=True)
    write(manifest,{"days":sorted({d for d in done if d>=earliest}|set(new_days))})
    print(f"Added {len(new_days)} dates across {len(all_stocks)} symbols")
    if required_pending and not new_days: raise SystemExit("No pending trading day could be synced")

if __name__=="__main__":
    main()
