"""Folder creation time is distinct from modified and Unix metadata-change time."""

from pathlib import Path
from types import SimpleNamespace
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import browser_dates


class BrowserCreationDateTests(unittest.TestCase):
    def path(self, **fields):
        return Mock(stat=Mock(return_value=SimpleNamespace(**fields)))

    def test_macos_birthtime_seconds_work_without_nanosecond_field(self):
        path = self.path(st_birthtime=1730000000.25, st_mtime=1800000000, st_ctime=1900000000)
        with patch.object(browser_dates.sys, "platform", "darwin"):
            self.assertEqual(browser_dates.path_creation_time(path), 1730000000.25)

    def test_windows_311_uses_creation_ctime_when_birthtime_is_not_exposed(self):
        path = self.path(st_ctime=1730000000.5, st_mtime=1800000000)
        with patch.object(browser_dates.sys, "platform", "win32"):
            self.assertEqual(browser_dates.path_creation_time(path), 1730000000.5)
        path = self.path(st_birthtime=1720000000, st_ctime=1730000000)
        with patch.object(browser_dates.sys, "platform", "win32"):
            self.assertEqual(browser_dates.path_creation_time(path), 1720000000)

    def test_unix_ctime_and_unavailable_or_invalid_birthtime_are_not_creation(self):
        for fields in ({"st_ctime": 1900000000}, {"st_birthtime": float("nan")},
                       {"st_birthtime": 0}, {"st_birthtime": None}):
            with self.subTest(fields=fields), patch.object(browser_dates.sys, "platform", "linux"):
                self.assertIsNone(browser_dates.path_creation_time(self.path(**fields)))
        path = Mock(stat=Mock(side_effect=PermissionError("not readable")))
        self.assertIsNone(browser_dates.path_creation_time(path))

    def test_browse_and_recursive_listing_expose_folder_creation_without_replacing_modified(self):
        import server
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            folder = root / "20260113"
            folder.mkdir()
            sample = root / "Sample.D"
            sample.mkdir()
            (root / "notes.txt").write_text("reference")
            with patch.object(server, "path_creation_time", return_value=100.5):
                listing = server.browse_folder(str(root), include_state=False)
                items = {item["name"]: item for item in listing["items"]}
                self.assertEqual(items[folder.name]["created"], 100.5)
                self.assertEqual(items[folder.name]["modified"], folder.stat().st_mtime)
                self.assertNotIn("created", items[sample.name])
                self.assertNotIn("created", items["notes.txt"])
                indexed = {item["name"]: item for item in server._build_browser_search_index(root)}
                self.assertEqual(indexed[folder.name]["created"], 100.5)
                self.assertEqual(indexed[folder.name]["modified"], folder.stat().st_mtime)
                self.assertNotIn("created", indexed[sample.name])


if __name__ == "__main__":
    unittest.main()
