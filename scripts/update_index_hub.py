"""Backfill a separate Index Hub series using the installed official API client.
Never stores credentials. Each request is cached locally and pagination is explicit.
"""
import argparse
from datetime import date, datetime, timedelta, timezone
import json
import math
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]
CODES = ['930914', '930955']

def fetch_history(client, metric, cache):
    merged = {code: {} for code in CODES}
    active, end, page = CODES[:], date.today().isoformat(), 0
    while active:
        output = cache / f'{metric}-{page}.json'
        query = {'indexCodes': ','.join(active), 'beginDate': '2005-01-01', 'endDate': end}
        run = subprocess.run([sys.executable, str(client), '--method', 'GET', '--path',
            f'/skill/v3/index/{metric}/history', '--query', json.dumps(query), '--compact', '--output', str(output)],
            env={**os.environ, 'INDEX_HUB_TURN_ID': 'manage-my-money-backfill'}, capture_output=True, text=True)
        if run.returncode:
            raise RuntimeError(f'{metric}: official API client failed; check local credentials and connectivity')
        body = json.loads(output.read_text())
        groups = {g['trdCode']: g for g in body['data']}
        pending, boundaries = [], []
        for code in active:
            if code not in groups:
                raise ValueError(f'Missing index {code}')
            group = groups[code]
            rows = group['items']
            merged[code].update({row['trdDt']: row for row in rows})
            if group.get('truncated'):
                if not rows:
                    raise ValueError('Empty truncated response')
                pending.append(code)
                boundaries.append(min(row['trdDt'] for row in rows))
        if not pending:
            break
        next_end = (date.fromisoformat(max(boundaries)) - timedelta(days=1)).isoformat()
        if next_end >= end:
            raise ValueError('Pagination did not advance')
        active, end, page = pending, next_end, page + 1
        if page > 30:
            raise ValueError('Unexpected pagination depth')
    return {code: [rows[k] for k in sorted(rows)] for code, rows in merged.items()}

def number(value):
    if value is None:
        return None
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not math.isfinite(value) or value < 0:
        raise ValueError('Invalid valuation value')
    return value

def combine(dividends, valuations):
    combined = {}
    for code in CODES:
        rows = {}
        for source, fields in [(dividends, {'dividendYield': 'dyh'}), (valuations, {'pETtm': 'peh', 'pBLf': 'pbh'})]:
            if not source.get(code):
                raise ValueError(f'No history for {code}')
            seen = set()
            for raw in source[code]:
                day = raw['trdDt']
                if date.fromisoformat(day).isoformat() != day or day > date.today().isoformat() or day in seen:
                    raise ValueError('Invalid or duplicate observation date')
                seen.add(day)
                row = rows.setdefault(day, {'date': day, 'dyh': None, 'peh': None, 'pbh': None})
                row.update({dest: number(raw.get(src)) for src, dest in fields.items()})
        combined[code] = [rows[k] for k in sorted(rows)]
    return combined

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--client', type=Path, default=Path.home()/'.codex/skills/index-query/scripts/api_client.py')
    parser.add_argument('--from-cache', type=Path, help='Read previously fetched hub-dividend-ratio-all.json and hub-valuation-all.json')
    parser.add_argument('--output', type=Path, default=ROOT/'web/data/valuations.json')
    args = parser.parse_args()
    if args.from_cache:
        dy, val = [json.loads((args.from_cache/f'hub-{metric}-all.json').read_text()) for metric in ['dividend-ratio', 'valuation']]
    else:
        with tempfile.TemporaryDirectory(prefix='index-hub-') as folder:
            dy, val = [fetch_history(args.client, metric, Path(folder)) for metric in ['dividend-ratio', 'valuation']]
    histories = combine(dy, val)
    data = json.loads(args.output.read_text())
    now = datetime.now(timezone.utc).isoformat()
    for fund in data['funds']:
        code = fund['indexCode']
        old = {row['date']: row for row in fund.get('indexHub', {}).get('history', [])}
        old.update({row['date']: row for row in histories[code]})
        history = [old[k] for k in sorted(old)]
        fund['indexHub'] = {'seriesId': 'efunds-index-hub-v3', 'source': '易方达指数直通车',
            'sourceUrl': 'https://www.etf.com.cn', 'lastSuccessAt': now, 'lastAttemptAt': now,
            'status': 'ok', 'history': history}
        print(f"{fund['etf']}: {len(history)} days, {history[0]['date']} to {history[-1]['date']}")
    data['generatedAt'] = now
    temp = args.output.with_suffix('.tmp')
    temp.write_text(json.dumps(data, ensure_ascii=False, indent=2, allow_nan=False)+'\n')
    temp.replace(args.output)

if __name__ == '__main__':
    main()
