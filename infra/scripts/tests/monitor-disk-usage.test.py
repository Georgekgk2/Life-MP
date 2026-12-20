#!/usr/bin/env python3
"""Offline transition, state, credential and retry tests for disk monitoring."""

import importlib.util
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock


SCRIPT = Path(__file__).resolve().parents[1] / "monitor-disk-usage.py"
spec = importlib.util.spec_from_file_location("disk_monitor", SCRIPT)
MONITOR = importlib.util.module_from_spec(spec)
spec.loader.exec_module(MONITOR)


class Response:
    status = 200

    def __init__(self):
        self.closed = False

    def read(self, _limit):
        return b'{"id":"12345678-1234-1234-1234-123456789abc"}'

    def close(self):
        self.closed = True


class Opener:
    def __init__(self, failures=0):
        self.calls = 0
        self.failures = failures
        self.requests = []

    def open(self, request, timeout):
        self.calls += 1
        self.requests.append(request)
        if self.calls <= self.failures:
            raise OSError("synthetic offline failure")
        return Response()


class DiskMonitorTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="life-mp-disk-monitor-")
        self.state = Path(self.temp.name) / "state.json"
        self.creds = {"api_key": "re_test_only", "from": "alerts@example.test", "to": "ops@example.test"}

    def tearDown(self):
        self.temp.cleanup()

    def test_thresholds_and_recovery(self):
        self.assertEqual([MONITOR.alert_level(p) for p in (0, 84, 85, 89, 90, 94, 95, 100)],
                         [0, 0, 85, 85, 90, 90, 95, 95])
        self.assertIn("відновлено", MONITOR.message(0, 84, 85)[0])
        self.assertIn("знизилося", MONITOR.message(90, 91, 95)[0])

    def test_reads_only_validated_root_df_percent(self):
        result = SimpleNamespace(stdout="Use%\n89%\n")
        with mock.patch.object(MONITOR.subprocess, "run", return_value=result) as run:
            self.assertEqual(MONITOR.read_usage(), 89)
        self.assertEqual(run.call_args.args[0], ["/usr/bin/df", "--output=pcent", "/"])
        with mock.patch.object(MONITOR.subprocess, "run", return_value=SimpleNamespace(stdout="bad\n")):
            with self.assertRaises(MONITOR.MonitorError):
                MONITOR.read_usage()

    def test_sends_once_per_changed_level_and_recovery(self):
        opener = Opener()
        self.assertIn("level=0%", MONITOR.run(84, self.state, self.creds, opener=opener))
        self.assertEqual(opener.calls, 0)
        MONITOR.run(85, self.state, self.creds, opener=opener)
        MONITOR.run(87, self.state, self.creds, opener=opener)
        MONITOR.run(90, self.state, self.creds, opener=opener)
        MONITOR.run(96, self.state, self.creds, opener=opener)
        MONITOR.run(70, self.state, self.creds, opener=opener)
        self.assertEqual(opener.calls, 4)
        self.assertEqual(MONITOR.read_state(self.state)["level"], 0)
        bodies = [json.loads(req.data.decode("utf-8")) for req in opener.requests]
        self.assertEqual([b["subject"] for b in bodies], [
            "Life-MP: диск заповнено на 85% (поріг 85%)",
            "Life-MP: диск заповнено на 90% (поріг 90%)",
            "Life-MP: диск заповнено на 96% (поріг 95%)",
            "Life-MP: місце на диску відновлено",
        ])
        self.assertTrue(all(req.full_url == MONITOR.RESEND_URL for req in opener.requests))
        self.assertTrue(all(req.get_header("Authorization") == "Bearer re_test_only" for req in opener.requests))

    def test_failed_delivery_does_not_advance_state_and_retries(self):
        opener = Opener(failures=3)
        with mock.patch.object(MONITOR.time, "sleep"):
            with self.assertRaises(MONITOR.MonitorError):
                MONITOR.run(95, self.state, self.creds, opener=opener)
        self.assertEqual(opener.calls, 3)
        self.assertEqual(MONITOR.read_state(self.state)["level"], 0)
        self.assertEqual(MONITOR.read_state(self.state)["pending"]["level"], 95)
        retry = Opener()
        MONITOR.run(95, self.state, self.creds, opener=retry)
        self.assertEqual(retry.calls, 1)
        self.assertEqual(MONITOR.read_state(self.state)["level"], 95)
        self.assertEqual(opener.requests[0].get_header("Idempotency-key"),
                         retry.requests[0].get_header("Idempotency-key"))

    def test_accepted_email_with_failed_state_commit_reuses_pending_key(self):
        opener = Opener()
        real_write_state = MONITOR.write_state
        calls = 0

        def fail_after_accept(path, level, pending=None):
            nonlocal calls
            calls += 1
            if calls == 1:
                return real_write_state(path, level, pending)
            raise OSError("synthetic state commit failure")

        with mock.patch.object(MONITOR, "write_state", side_effect=fail_after_accept):
            with self.assertRaises(OSError):
                MONITOR.run(89, self.state, self.creds, opener=opener)
        self.assertEqual(MONITOR.read_state(self.state)["level"], 0)
        self.assertIsNotNone(MONITOR.read_state(self.state)["pending"])

        resumed = Opener()
        MONITOR.run(89, self.state, self.creds, opener=resumed)
        self.assertEqual(opener.requests[0].get_header("Idempotency-key"),
                         resumed.requests[0].get_header("Idempotency-key"))
        self.assertEqual(MONITOR.read_state(self.state), {"level": 85, "pending": None})

    def test_pending_alert_is_superseded_when_usage_changes_band(self):
        failed = Opener(failures=3)
        with mock.patch.object(MONITOR.time, "sleep"):
            with self.assertRaises(MONITOR.MonitorError):
                MONITOR.run(89, self.state, self.creds, opener=failed)
        latest = Opener()
        MONITOR.run(96, self.state, self.creds, opener=latest)
        body = json.loads(latest.requests[0].data.decode("utf-8"))
        self.assertIn("96%", body["subject"])
        self.assertEqual(MONITOR.read_state(self.state)["level"], 95)
        self.assertNotEqual(failed.requests[0].get_header("Idempotency-key"),
                            latest.requests[0].get_header("Idempotency-key"))

    def test_state_rejects_symlink_or_permissive_file(self):
        target = Path(self.temp.name) / "target"
        target.write_text('{"level":85}\n', encoding="ascii")
        os.chmod(target, 0o600)
        self.state.symlink_to(target)
        with self.assertRaises(MONITOR.MonitorError):
            MONITOR.read_state(self.state)
        permissive = Path(self.temp.name) / "permissive.json"
        permissive.write_text('{"level":85}\n', encoding="ascii")
        os.chmod(permissive, 0o640)
        with self.assertRaises(MONITOR.MonitorError):
            MONITOR.read_state(permissive)

    def test_systemd_credential_acl_mode_is_accepted_only_at_exact_unit_path(self):
        # Systemd LoadCredential mounts can expose source ACL access with mode
        # 0440. The accepted path must match this service's credential dir.
        credential = Path(self.temp.name) / "resend.json"
        credential.write_text(json.dumps(self.creds), encoding="utf-8")
        os.chmod(credential, 0o440)
        actual_info = credential.lstat()
        with mock.patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(credential.parent)}):
            with self.assertRaises(MONITOR.MonitorError):
                MONITOR.read_credentials(credential)

        trusted = Path("/run/credentials/life-mp-disk-monitor.service/resend.json")
        info = SimpleNamespace(st_mode=stat.S_IFREG | 0o440, st_uid=0, st_gid=0,
                               st_size=actual_info.st_size, st_nlink=1,
                               st_ino=actual_info.st_ino, st_dev=actual_info.st_dev)
        directory_info = SimpleNamespace(st_mode=stat.S_IFDIR | 0o550, st_uid=0, st_gid=0)
        with mock.patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(trusted.parent)}), \
                mock.patch.object(Path, "lstat", autospec=True,
                                  side_effect=lambda path: directory_info if str(path) == str(trusted.parent) else info), \
                mock.patch.object(MONITOR.os, "statvfs", return_value=SimpleNamespace(
                    f_flag=getattr(MONITOR.os, "ST_RDONLY", 1))), \
                mock.patch.object(MONITOR.os, "getxattr", return_value=b"acl", create=True), \
                mock.patch.object(MONITOR.os, "access", return_value=True), \
                mock.patch.object(MONITOR.os, "open", return_value=os.open(credential, os.O_RDONLY)), \
                mock.patch.object(MONITOR.os, "fstat", return_value=info):
            result = MONITOR.read_credentials(trusted)
            self.assertEqual(result, self.creds)

        bad_creds = dict(self.creds, to=["a@example.test"])
        bad_credential = Path(self.temp.name) / "bad-resend.json"
        with mock.patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(credential.parent)}):
            bad_credential.write_text(json.dumps(bad_creds), encoding="utf-8")
            os.chmod(bad_credential, 0o600)
            with self.assertRaises(MONITOR.MonitorError):
                MONITOR.read_credentials(bad_credential)


if __name__ == "__main__":
    unittest.main(verbosity=2)
