"""Refresh official TPEx monthly index OHLC without an API key."""
import argparse
import datetime as dt
import json
import re
import time
import urllib.parse
import urllib.request
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

EARLIEST = '2025-04-01'
URL = 'https://www.tpex.org.tw/www/zh-tw/indexInfo/inx'
FIELDS = ('日期', '開市', '最高', '最低', '收市')
TAIPEI = ZoneInfo('Asia/Taipei')

def month_rows(payload, month, cutoff):
    if payload.get('stat') != 'ok' or payload.get('date', '')[:6] != month.replace('-', ''):
        raise ValueError(f'{month}: unexpected report')
    table, = payload['tables']
    if not table['title'].startswith('櫃買指數') or table['totalCount'] != len(table['data']):
        raise ValueError(f'{month}: unexpected table')
    positions = [table['fields'].index(field) for field in FIELDS]
    out = {}
    for row in table['data']:
        raw, *vals = [row[i] for i in positions]
        day = dt.date.fromisoformat(raw.replace('/', '-')).isoformat()
        if day[:7] != month or day in out:
            raise ValueError(f'{month}: mismatched or duplicate date')
        if day > cutoff:
            continue
        if not all(re.fullmatch(r'\d+(?:\.\d+)?', v.replace(',', '')) for v in vals):
            raise ValueError(f'{day}: invalid price')
        o, h, l, c = map(lambda v: Decimal(v.replace(',', '')), vals)
        if not 0 < l <= min(o, c) <= max(o, c) <= h:
            raise ValueError(f'{day}: invalid OHLC')
        out[day] = [day, *map(float, (o, h, l, c)), None]
    return out

def get_month(month, cutoff):
    query = urllib.parse.urlencode({'date': month.replace('-', '/') + '/01', 'response': 'json'})
    for attempt in range(3):
        try:
            req = urllib.request.Request(URL + '?' + query, headers={'Accept': 'application/json', 'User-Agent': 'taiwan-kline-lab index archive'})
            with urllib.request.urlopen(req, timeout=15) as response:
                return month_rows(json.load(response), month, cutoff)
        except (OSError, KeyError, ValueError):
            if attempt == 2:
                raise
            time.sleep(1.5 * (attempt + 1))

def previous(month):
    return (dt.date.fromisoformat(month + '-01') - dt.timedelta(days=1)).strftime('%Y-%m')

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('output', type=Path)
    ap.add_argument('--bootstrap', action='store_true')
    args = ap.parse_args()
    now = dt.datetime.now(TAIPEI)
    cutoff = (now.date() - dt.timedelta(days=now.time() < dt.time(14, 30))).isoformat()
    month = cutoff[:7]
    months = [month, previous(month)]
    if args.bootstrap:
        while months[-1] > EARLIEST[:7]:
            months.append(previous(months[-1]))
        combined = {}
    else:
        old = json.loads(args.output.read_text())
        if old.get('schema') != 1 or old.get('source') != 'TPEx' or old.get('start') != EARLIEST:
            raise ValueError('Unexpected existing archive')
        combined = {r[0]: r for r in old['rows']}
        if combined:
            oldest_to_refresh = max(max(combined)[:7], EARLIEST[:7])
            while months[-1] > oldest_to_refresh:
                months.append(previous(months[-1]))
    for month in reversed(months):
        fresh = get_month(month, cutoff)
        if month < cutoff[:7] and not fresh:
            raise ValueError(f'{month}: empty completed month')
        combined.update(fresh)
        print(month, len(fresh), flush=True)
        time.sleep(.45)
    content = {'schema': 1, 'source': 'TPEx', 'start': EARLIEST, 'rows': [combined[d] for d in sorted(combined) if EARLIEST <= d <= cutoff]}
    if not content['rows']:
        raise ValueError('No index data')
    args.output.write_text(json.dumps(content, separators=(',', ':')) + '\n')

if __name__ == '__main__':
    main()
