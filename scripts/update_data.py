"""Fetch public CSI observations. Preserve provenance, missing values and old data.

The indicator file has about 20 trading days; accumulating it does NOT magically
provide a ten-year distribution. No third-party valuation series are spliced in.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from io import BytesIO
import json
import math
from pathlib import Path
import re
import time
from urllib.request import Request, urlopen

import xlrd
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / "web/data/valuations.json"
BASE = "https://oss-ch.csindex.com.cn/static/html/csindex/public/uploads/"
FUNDS = [
    {"etf": "513820", "fundName": "汇添富中证港股通高股息投资ETF", "shortName": "港股红利", "indexCode": "930914", "indexName": "中证港股通高股息投资指数", "market": "港股", "currency": "HKD", "constituents": 30, "fundUrl": "https://www.99fund.com/main/products/pofund/513820/fundinfo.shtml", "note": "观察港元版 930914；人民币版本为 930915。ETF 业绩基准按估值汇率调整。"},
    {"etf": "159307", "fundName": "博时中证红利低波动100ETF", "shortName": "红利低波100", "indexCode": "930955", "indexName": "中证红利低波动100指数", "market": "A股", "currency": "CNY", "constituents": 100, "fundUrl": "https://fund.eastmoney.com/159307.html", "note": "跟踪中证红利低波动100指数；以股息率和波动率共同加权。"},
]


def number(value):
    if value is None or str(value).strip() in ("", "--", "-", "N/A"):
        return None
    result = float(str(value).rstrip("%"))
    if not math.isfinite(result) or result < 0:
        return None
    return result


def iso_date(value):
    text = str(value).strip().removesuffix(".0")
    return datetime.strptime(text, "%Y%m%d").date().isoformat()


def fetch(url):
    for attempt in range(3):
        try:
            request = Request(url, headers={"User-Agent": "ManageMyMoney/1.0 (public index data)", "Referer": "https://www.csindex.com.cn/"})
            with urlopen(request, timeout=25) as response:
                content = response.read(8_000_001)
            if len(content) > 8_000_000:
                raise ValueError("Response exceeds size limit")
            return content
        except Exception:
            if attempt == 2:
                raise
            time.sleep(attempt + 1)


def parse_indicators(content, expected_code):
    book = xlrd.open_workbook(file_contents=content)
    sheet = book.sheet_by_index(0)
    headers = [str(cell.value) for cell in sheet.row(0)]
    required = ["日期", "指数代码", "市盈率1", "市盈率2", "股息率1", "股息率2"]
    columns = {}
    for label in required:
        matches = [i for i, header in enumerate(headers) if header.startswith(label)]
        if len(matches) != 1:
            raise ValueError(f"Unexpected CSI header: {label}")
        columns[label] = matches[0]
    rows = []
    for i in range(1, sheet.nrows):
        row = sheet.row_values(i)
        if not any(str(value).strip() for value in row):
            continue
        code = str(row[columns["指数代码"]]).removesuffix(".0")
        if code != expected_code:
            raise ValueError(f"Index mismatch: {code} != {expected_code}")
        date = iso_date(row[columns["日期"]])
        if date > datetime.now(timezone.utc).date().isoformat():
            raise ValueError("Future observation rejected")
        values = {key: number(row[columns[label]]) for key, label in [("pe1", "市盈率1"), ("pe2", "市盈率2"), ("dy1", "股息率1"), ("dy2", "股息率2")]}
        if all(value is None for value in values.values()):
            raise ValueError("Empty valuation row")
        rows.append({"date": date, **values})
    if not rows:
        raise ValueError("CSI returned no observations")
    return merge_rows([], rows)


def parse_factsheet(content, expected_code):
    page = PdfReader(BytesIO(content)).pages[0].extract_text(extraction_mode="layout")
    if not re.search(r"指数代码\s+" + re.escape(expected_code) + r"\b", page):
        raise ValueError("Factsheet index mismatch")
    # The first date is the report date; later dates are inception/base dates.
    date_match = re.search(r"(20\d{2})年(\d{1,2})月(\d{1,2})日", page)
    if not date_match:
        raise ValueError("Factsheet report date not found")
    report_date = datetime(*map(int, date_match.groups())).date().isoformat()
    if report_date > datetime.now(timezone.utc).date().isoformat():
        raise ValueError("Future factsheet rejected")
    values = {}
    for key, label in [("pe", "滚动市盈率"), ("pb", "市净率"), ("dy", "股息率")]:
        match = re.search(label + r"[ \t]+(--|(?:\d*\.)?\d+%?)[ \t]*(?:\n|$)", page)
        if not match:
            raise ValueError(f"Factsheet field missing: {label}")
        values[key] = number(match.group(1))
    return {"date": report_date, **values}


def merge_rows(old, new):
    by_date = {row["date"]: row for row in old}
    for row in new:
        by_date[row["date"]] = row
    return [by_date[date] for date in sorted(by_date)]


def update_fund(fund, previous, fixture_dir=None):
    code = fund["indexCode"]
    indicator_url = BASE + f"file/autofile/indicator/{code}indicator.xls"
    factsheet_url = BASE + f"indices/detail/files/zh_CN/{code}factsheet.pdf"
    result = {**fund, "source": "中证指数有限公司", "seriesId": "csi-indicator-v1", "sourceUrl": indicator_url, "factsheetUrl": factsheet_url, "indexUrl": f"https://www.csindex.com.cn/#/indices/family/detail?indexCode={code}", "history": previous.get("history", []), "factsheet": previous.get("factsheet"), "lastSuccessAt": previous.get("lastSuccessAt"), "errors": []}
    now = datetime.now(timezone.utc).isoformat()
    result['lastAttemptAt'] = now
    result['factsheetLastSuccessAt'] = previous.get('factsheetLastSuccessAt')
    if previous.get('indexHub'):
        result['indexHub'] = previous['indexHub']
    if previous.get('distributions'):
        result['distributions'] = previous['distributions']
    try:
        content = (fixture_dir / f"csi{code}.xls").read_bytes() if fixture_dir else fetch(indicator_url)
        result["history"] = merge_rows(result["history"], parse_indicators(content, code))
        result["lastSuccessAt"] = now
        result["status"] = "ok"
    except Exception as error:
        result["status"] = "stale" if result["history"] else "unavailable"
        result["errors"].append(f"日度数据更新失败：{type(error).__name__}: {error}")
    try:
        content = (fixture_dir / f"{code}factsheet.pdf").read_bytes() if fixture_dir else fetch(factsheet_url)
        fact = parse_factsheet(content, code)
        if not result["factsheet"] or fact["date"] >= result["factsheet"]["date"]:
            result["factsheet"] = fact
        result["factsheetStatus"] = "ok"
        result["factsheetLastSuccessAt"] = now
    except Exception as error:
        result["factsheetStatus"] = "stale" if result["factsheet"] else "unavailable"
        result["errors"].append(f"月度数据更新失败：{type(error).__name__}: {error}")
    return result


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--fixture-dir", type=Path, help="Replay downloaded official files for offline verification")
    parser.add_argument("--output", type=Path, default=OUTPUT)
    args = parser.parse_args()
    old = json.loads(args.output.read_text()) if args.output.exists() else {"funds": []}
    old_funds = {fund["etf"]: fund for fund in old["funds"]}
    with ThreadPoolExecutor(max_workers=2) as pool:
        funds = list(pool.map(lambda fund: update_fund(fund, old_funds.get(fund["etf"], {}), args.fixture_dir), FUNDS))
    result = {"schemaVersion": 1, "generatedAt": datetime.now(timezone.utc).isoformat(), "funds": funds}
    args.output.parent.mkdir(parents=True, exist_ok=True)
    temp = args.output.with_suffix(".tmp")
    temp.write_text(json.dumps(result, ensure_ascii=False, indent=2, allow_nan=False) + "\n")
    temp.replace(args.output)
    for fund in funds:
        print(f'{fund["etf"]} {fund["status"]}: {len(fund["history"])} observations; monthly={fund["factsheetStatus"]}')
        for error in fund["errors"]:
            print(error)
    return 1 if any(fund["status"] != "ok" or fund["factsheetStatus"] != "ok" for fund in funds) else 0


if __name__ == "__main__":
    raise SystemExit(main())

