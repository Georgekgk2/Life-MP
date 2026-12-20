#!/usr/bin/env python3
"""Offline synthetic tests for the recurring read-only backup check."""

import importlib.util
import io
from pathlib import Path
import unittest
from unittest import mock
from contextlib import redirect_stderr, redirect_stdout


SCRIPT = Path(__file__).resolve().parents[1] / "check-backups-daily.py"
SPEC = importlib.util.spec_from_file_location("check_backups_daily", SCRIPT)
CHECK = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(CHECK)


class DailyBackupCheckTests(unittest.TestCase):
    def setUp(self):
        self.remote = mock.Mock()
        self.remote._verifier_hash.return_value = CHECK.VERIFIER_SHA256
        self.remote._read_protected_json.return_value = {
            "release_path": "/var/backups/life-mp/demo-a1b2c3d",
        }
        self.remote.due_daily_name.return_value = "life-mp-2026-12-20.dump.gpg"
        self.remote._remaining_seconds.return_value = 90
        self.remote._run_verifier.return_value = {"status": "ok", "size_bytes": 100}
        self.remote._load_endpoint.return_value = "https://" + "b" * 32 + ".r2.cloudflarestorage.com"
        self.remote._stream_object_to_verifier.return_value = {
            "status": "ok", "backup_date_utc": "2026-12-20", "size_bytes": 120,
        }
        self.remote.RELEASE_PATH = "/var/backups/life-mp/demo-34ed8c1"

    def test_success_checks_release_then_one_fixed_daily_object(self):
        result = CHECK.run(self.remote)
        self.assertEqual(result, {
            "status": "ok", "date": "2026-12-20", "release_bytes": 100, "daily_bytes": 120,
        })
        self.remote._run_verifier.assert_called_once_with(
            ["release", "/var/backups/life-mp/demo-a1b2c3d"], 90
        )
        self.remote._read_protected_json.assert_called_once_with(CHECK.RELEASE_DESCRIPTOR_PATH)
        self.remote._stream_object_to_verifier.assert_called_once_with(
            "db-backups/life-mp-2026-12-20.dump.gpg",
            self.remote._load_endpoint.return_value,
            "life-mp-2026-12-20.dump.gpg",
            mock.ANY,
        )
        self.assertEqual(self.remote._check_date_boundary.call_count, 3)

    def test_release_failure_stops_before_endpoint_or_r2_access(self):
        self.remote._run_verifier.side_effect = CHECK.DailyCheckError("synthetic")
        with self.assertRaises(CHECK.DailyCheckError):
            CHECK.run(self.remote)
        self.remote._load_endpoint.assert_not_called()
        self.remote._stream_object_to_verifier.assert_not_called()

    def test_invalid_daily_date_or_size_fails_closed(self):
        self.remote._stream_object_to_verifier.return_value = {
            "status": "ok", "backup_date_utc": "2026-12-19", "size_bytes": 120,
        }
        with self.assertRaises(CHECK.DailyCheckError):
            CHECK.run(self.remote)
        self.remote = mock.Mock()
        self.remote.due_daily_name.return_value = "life-mp-2026-12-20.dump.gpg"
        self.remote._remaining_seconds.return_value = 90
        self.remote._run_verifier.return_value = {"status": "ok", "size_bytes": 0}
        self.remote._load_endpoint.return_value = "endpoint"
        self.remote._stream_object_to_verifier.return_value = {
            "status": "ok", "backup_date_utc": "2026-12-20", "size_bytes": 120,
        }
        with self.assertRaises(CHECK.DailyCheckError):
            CHECK.run(self.remote)

    def test_verifier_hash_mismatch_fails_before_backup_read(self):
        self.remote._verifier_hash.return_value = "0" * 64
        with self.assertRaises(CHECK.DailyCheckError):
            CHECK.run(self.remote)
        self.remote._run_verifier.assert_not_called()

    def test_installed_remote_helper_matches_the_fixed_hash(self):
        helper = CHECK._load_remote_helper()
        self.assertEqual(helper.VERIFIER_SHA256, CHECK.VERIFIER_SHA256)
        self.assertEqual(helper.AWS_PROFILE, "life-mp-backup-readonly")

    def test_release_descriptor_rejects_unbounded_paths(self):
        self.remote._read_protected_json.return_value = {
            "release_path": "/var/backups/life-mp/../../etc",
        }
        with self.assertRaises(CHECK.DailyCheckError):
            CHECK.run(self.remote)
        self.remote._run_verifier.assert_not_called()
        self.remote._stream_object_to_verifier.assert_not_called()

    def test_date_boundary_failure_stops_later_read(self):
        self.remote._check_date_boundary.side_effect = [None, CHECK.DailyCheckError("synthetic")]
        with self.assertRaises(CHECK.DailyCheckError):
            CHECK.run(self.remote)
        self.remote._load_endpoint.assert_not_called()
        self.remote._stream_object_to_verifier.assert_not_called()

    def test_main_reports_only_sanitized_failure(self):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with mock.patch.object(CHECK, "run", side_effect=CHECK.DailyCheckError("synthetic-secret")), \
             redirect_stdout(stdout), redirect_stderr(stderr):
            result = CHECK.main()
        self.assertEqual(result, 1)
        self.assertEqual(stdout.getvalue(), "")
        self.assertEqual(stderr.getvalue(), "backup check failed\n")
        self.assertNotIn("synthetic-secret", stderr.getvalue())


if __name__ == "__main__":
    unittest.main(verbosity=2)
