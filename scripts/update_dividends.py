"""Fetch full distribution history using the installed official ETF skill client."""
import argparse
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[1]

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--client', type=Path, default=Path.home()/'.codex/skills/etf-fund-query/scripts/api_client.py')
    parser.add_argument('--from-cache', type=Path, help='Directory with official responses and metadata.json')
    parser.add_argument('--output', type=Path, default=ROOT/'web/data/valuations.json')
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix='etf-dividends-') as folder:
        cache = args.from_cache or Path(folder)
        if not args.from_cache:
            now = datetime.now(timezone.utc)
            end = now.astimezone(timezone(timedelta(hours=8))).date()
            begin = end-timedelta(days=499)
            env = {**os.environ, 'INDEX_HUB_TURN_ID': 'money-dividends-'+now.isoformat()}
            calls = [
                ('detail', 'GET', 'etf/detail', {'fundCodes':'513820,159307'}),
                ('dividends', 'POST', 'etf/dividends', {'fundCodes':['513820','159307'], 'endDate':end.isoformat()}),
            ] + [(f'price-{code}', 'POST', 'quote/etf/kline', {'symbol':code,'candlePeriod':'DAY','dateRange':f'{begin:%Y%m%d}~{end:%Y%m%d}','candleModel':'ORIGINAL','needFillKLine':0}) for code in ['513820','159307']]
            for name, method, path, params in calls:
                if name == 'dividends':
                    # Include the latest announced registration, keeping prices bounded by today.
                    details = json.loads((cache/'detail.json').read_text())['data']['data']
                    dates = [date.fromisoformat(row['currBonusDt']) for row in details
                             if row['trdCode'] in params['fundCodes'] and row.get('currBonusDt')]
                    params['endDate'] = max([end, *dates]).isoformat()
                result = subprocess.run([sys.executable,str(args.client),'--method',method,'--path','/skill/v3/'+path,'--query' if method=='GET' else '--body',json.dumps(params),'--compact','--output',str(cache/(name+'.json'))],env=env,capture_output=True,text=True)
                if result.returncode:
                    raise RuntimeError(f'{name}: official client failed; check local authorization and connectivity')
            (cache/'metadata.json').write_text(json.dumps({'fetchedAt':now.isoformat(),'begin':begin.isoformat(),'end':end.isoformat()}))
        subprocess.run(['node',str(ROOT/'scripts/import_dividends.mjs'),str(cache),str(args.output)],check=True)

if __name__ == '__main__':
    main()
