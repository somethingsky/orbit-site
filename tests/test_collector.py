"""Offline checks for the weekly archive. Run from the repository root with
python -B -m unittest discover -s tests -p test_collector.py
"""

import io
import json
import sys
import unittest
from contextlib import redirect_stderr, redirect_stdout
from datetime import datetime, timedelta, timezone
from http.client import IncompleteRead
from pathlib import Path
from tempfile import TemporaryDirectory
from types import SimpleNamespace
from unittest.mock import patch
from urllib.parse import parse_qs, urlsplit

if __name__ == "__main__":
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from ops import collect_satellites as collector


MONDAY = datetime(2026, 12, 7, 0, 17, tzinfo=timezone.utc)
WEEK = timedelta(weeks=1)
IDS = {"STATIONS": 48274, "WEATHER": 43013, "GPS-OPS": 43873}


class WeeklyCollectorTests(unittest.TestCase):
    def setUp(self):
        network = patch.object(collector, "urlopen", side_effect=AssertionError("unexpected HTTP request"))
        network.start()
        self.addCleanup(network.stop)
        temporary = TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        root = Path(temporary.name)
        self.files = SimpleNamespace(catalog=root / "catalog.json", seed=root / "seed.json",
                                     output=root / "archive.json", backfill=False)
        catalog = {group: [{"NORAD_CAT_ID": number}] for group, number in IDS.items()}
        self.files.catalog.write_text(json.dumps(catalog), encoding="utf-8")

    def collect(self, now, *, failures=None, expected=tuple(IDS)):
        requested = []

        def download(url):
            query = parse_qs(urlsplit(url).query)
            self.assertEqual(query["FORMAT"], ["CSV"])
            group, = query["GROUP"]
            requested.append(group)
            if failures and group in failures:
                response = failures[group]
                if isinstance(response, Exception):
                    raise response
                return response
            return ("NORAD_CAT_ID,EPOCH," + ",".join(collector.FIELDS) + "\n"
                    f"{IDS[group]},{now.isoformat()},15.5,0.001,42,23,13,89,0.0001,0,0\n")

        with patch.object(collector, "download", download), redirect_stdout(io.StringIO()), \
                redirect_stderr(io.StringIO()):
            success = collector.collect(self.files, now)
        self.assertEqual(requested, list(expected))
        self.assertEqual(success, not failures)
        return json.loads(self.files.output.read_text(encoding="utf-8"))

    def test_failed_group_keeps_its_history_and_does_not_block_later_groups(self):
        previous = self.collect(MONDAY - WEEK)
        result = self.collect(MONDAY, failures={"STATIONS": OSError("offline")})
        self.assertEqual(result["feeds"]["STATIONS"], previous["feeds"]["STATIONS"])
        self.assertEqual(result["objects"]["48274"], previous["objects"]["48274"])
        for group in ("WEATHER", "GPS-OPS"):
            self.assertEqual(result["feeds"][group]["time"], MONDAY.isoformat())
            self.assertEqual(len(result["objects"][str(IDS[group])]), 2)
        # Even the failed request consumes this group's single weekly attempt.
        self.assertEqual(result["attempts"], dict.fromkeys(IDS, MONDAY.isoformat()))
        again = self.collect(MONDAY + timedelta(days=6), expected=())
        for key in ("objects", "feeds", "attempts"):
            self.assertEqual(again[key], result[key])

    def test_truncated_download_and_unusable_csv_do_not_replace_good_feeds(self):
        previous = self.collect(MONDAY - WEEK)
        result = self.collect(MONDAY, failures={
            "STATIONS": IncompleteRead(b"partial"),
            "WEATHER": "NORAD_CAT_ID,EPOCH\n43013,invalid\n",
        })
        for group in ("STATIONS", "WEATHER"):
            self.assertEqual(result["feeds"][group], previous["feeds"][group])
        self.assertEqual(result["feeds"]["GPS-OPS"]["time"], MONDAY.isoformat())

    def test_monday_boundary_allows_an_earlier_jittered_start_next_week(self):
        self.collect(MONDAY + timedelta(minutes=10))
        self.collect(MONDAY + WEEK - timedelta(minutes=18), expected=())
        result = self.collect(MONDAY + WEEK)
        self.assertEqual(result["attempts"], dict.fromkeys(IDS, (MONDAY + WEEK).isoformat()))

    def test_no_usable_rows_does_not_overwrite_previous_archive(self):
        self.collect(MONDAY)
        original = self.files.output.read_bytes()
        failures = {group: OSError("offline") for group in IDS}
        self.collect(MONDAY + collector.RETENTION + WEEK, failures=failures)
        self.assertEqual(self.files.output.read_bytes(), original)

    def test_two_hour_minimum_also_applies_across_sunday_midnight(self):
        sunday = MONDAY - timedelta(hours=1)
        previous = self.collect(sunday)
        blocked = self.collect(sunday + timedelta(hours=2, seconds=-1), expected=())
        self.assertEqual(blocked["attempts"], previous["attempts"])
        self.collect(sunday + timedelta(hours=2))

    def test_skip_is_per_group_after_interrupted_run(self):
        archive = self.collect(MONDAY)
        del archive["attempts"]["WEATHER"]
        self.files.output.write_text(json.dumps(archive), encoding="utf-8")
        result = self.collect(MONDAY + timedelta(hours=5), expected=("WEATHER",))
        self.assertEqual(len(result["objects"]["43013"]), 2)
        self.assertEqual(len(result["objects"]["48274"]), 1)


if __name__ == "__main__":
    unittest.main()
