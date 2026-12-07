import importlib.util
from pathlib import Path
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("update_data", Path(__file__).resolve().parents[1] / "scripts/update_data.py")
data = importlib.util.module_from_spec(spec)
spec.loader.exec_module(data)


class DataTests(unittest.TestCase):
    def test_missing_is_not_zero(self):
        self.assertIsNone(data.number("--"))
        self.assertIsNone(data.number(float("nan")))
        self.assertEqual(data.number("0%"), 0)

    def test_merge_corrects_duplicate_date_and_retains_history(self):
        rows = data.merge_rows([{"date": "2026-11-01", "dy1": 5}, {"date": "2026-11-02", "dy1": 4}], [{"date": "2026-11-02", "dy1": 6}])
        self.assertEqual(len(rows), 2)
        self.assertEqual(rows[-1]["dy1"], 6)

    def test_failed_provider_preserves_last_good_data(self):
        previous = {"history": [{"date": "2026-11-01", "dy1": 5}], "factsheet": {"date": "2026-10-30", "pb": 0.79}, "lastSuccessAt": "2026-11-01T10:00:00Z"}
        with patch.object(data, "fetch", side_effect=TimeoutError("upstream timeout")):
            result = data.update_fund(data.FUNDS[0], previous)
        self.assertEqual(result["history"], previous["history"])
        self.assertEqual(result["lastSuccessAt"], previous["lastSuccessAt"])
        self.assertEqual(result["status"], "stale")
        self.assertEqual(result["factsheetStatus"], "stale")
        self.assertEqual(len(result["errors"]), 2)

    def test_pdf_values_follow_labels_and_report_date(self):
        from types import SimpleNamespace
        text = "2026年10月30日\n指数代码 930955\n2017年5月26日\n滚动市盈率 9.21\n市净率 .79\n股息率 4.93%\n"
        reader = SimpleNamespace(pages=[SimpleNamespace(extract_text=lambda **kwargs: text)])
        with patch.object(data, "PdfReader", return_value=reader):
            self.assertEqual(data.parse_factsheet(b"", "930955"), {"date":"2026-10-30", "pe":9.21, "pb":0.79, "dy":4.93})
            with self.assertRaises(ValueError):
                data.parse_factsheet(b"", "930914")

class RefreshMetadataTests(unittest.TestCase):
    def test_daily_archive_preserves_independent_fund_distributions(self):
        distributions = {'status':'ok', 'records':[{'cash':.004}], 'lastSuccessAt':'2026-12-04T09:00:00Z'}
        with patch.object(data, 'fetch', side_effect=TimeoutError('timeout')):
            result = data.update_fund(data.FUNDS[0], {'distributions':distributions})
        self.assertEqual(result['distributions'], distributions)

    def test_archive_success_records_both_success_times_and_attempt(self):
        with patch.object(data, 'fetch', return_value=b''), patch.object(data, 'parse_indicators', return_value=[{'date':'2026-12-01','dy1':5.5}]), patch.object(data, 'parse_factsheet', return_value={'date':'2026-10-30','pb':.8}):
            result = data.update_fund(data.FUNDS[0], {})
        self.assertEqual(result['factsheetLastSuccessAt'], result['lastSuccessAt'])
        self.assertEqual(result['lastAttemptAt'], result['lastSuccessAt'])
        self.assertIsNotNone(result['factsheetLastSuccessAt'])

    def test_archive_failure_retains_monthly_success_time(self):
        previous = {'factsheet':{'date':'2026-10-30','pb':.8}, 'factsheetLastSuccessAt':'2026-11-01T00:00:00Z'}
        with patch.object(data, 'fetch', side_effect=TimeoutError('timeout')):
            result = data.update_fund(data.FUNDS[0], previous)
        self.assertEqual(result['factsheetLastSuccessAt'], previous['factsheetLastSuccessAt'])
        self.assertGreater(result['lastAttemptAt'], previous['factsheetLastSuccessAt'])


if __name__ == "__main__":
    unittest.main()
