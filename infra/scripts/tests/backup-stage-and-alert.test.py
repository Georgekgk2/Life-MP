#!/usr/bin/env python3
"""Synthetic tests for private staging and failure alert delivery."""

import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import stat
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock


SCRIPT_DIR = Path(__file__).resolve().parents[1]


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError("module unavailable")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def new_dir(prefix):
    # Keep synthetic fixtures for review; never clean user paths from this test.
    return Path(tempfile.mkdtemp(prefix=prefix))


STAGE = load_module("backup_stage_test", SCRIPT_DIR / "stage-backups-for-check.py")
ALERT = load_module("backup_alert_test", SCRIPT_DIR / "notify-backup-check-failure.py")


class BackupStageTests(unittest.TestCase):
    def setUp(self):
        self.root = new_dir("life-mp-stage-test-")
        self.source = self.root / "source"
        self.source.mkdir(mode=0o700)
        os.chmod(self.source, 0o755)
        release = self.source / "demo-a1b2c3d"
        daily = self.source / "daily"
        release.mkdir(mode=0o700)
        daily.mkdir(mode=0o700)
        for name in STAGE.RELEASE_FILES:
            (release / name).write_bytes((name + " synthetic\n").encode())
            os.chmod(release / name, 0o600)
        self.due = "life-mp-2026-12-20.dump.gpg"
        (daily / self.due).write_bytes(b"synthetic encrypted bytes")
        os.chmod(daily / self.due, 0o600)
        self.descriptor = self.root / "release.json"
        self.descriptor.write_text(json.dumps({"release_path": "/var/backups/life-mp/demo-a1b2c3d"}), encoding="ascii")
        os.chmod(self.descriptor, 0o644)
        self.stage_root = self.root / "stage"
        self.stage_root.mkdir(mode=0o700)

    def run_stage(self):
        STAGE.stage(source_root=self.source, descriptor_path=self.descriptor,
                    staging_root=self.stage_root, uid=os.getuid(), gid=os.getgid(),
                    now=dt.datetime(2026, 12, 20, 3, 30, tzinfo=dt.timezone.utc))

    def test_stages_only_selected_release_and_due_daily_file_at_exact_modes(self):
        self.run_stage()
        release = self.stage_root / "inputs" / "demo-a1b2c3d"
        daily = self.stage_root / "inputs" / "daily"
        self.assertEqual({path.name for path in release.iterdir()}, set(STAGE.RELEASE_FILES))
        self.assertEqual({path.name for path in daily.iterdir()}, {self.due})
        self.assertEqual(stat.S_IMODE(release.stat().st_mode), 0o700)
        self.assertEqual(stat.S_IMODE(daily.stat().st_mode), 0o700)
        self.assertTrue(all(stat.S_IMODE(path.stat().st_mode) == 0o600 for path in release.iterdir()))
        self.assertEqual(stat.S_IMODE((daily / self.due).stat().st_mode), 0o600)
        self.assertEqual((daily / self.due).read_bytes(), b"synthetic encrypted bytes")
        self.assertEqual(stat.S_IMODE((self.stage_root / "inputs").stat().st_mode), 0o755)

    def test_rejects_invalid_descriptor_and_unsafe_source_modes(self):
        self.descriptor.write_text(json.dumps({"release_path": "/var/backups/life-mp/../../etc"}), encoding="ascii")
        with self.assertRaises(STAGE.StageError):
            self.run_stage()
        self.descriptor.write_text(json.dumps({"release_path": "/var/backups/life-mp/demo-a1b2c3d"}), encoding="ascii")
        os.chmod(self.source / "demo-a1b2c3d" / "database.dump", 0o644)
        with self.assertRaises(STAGE.StageError):
            self.run_stage()

    def test_rejects_symlinked_backup_input(self):
        daily_file = self.source / "daily" / self.due
        moved = daily_file.with_name(self.due + ".saved")
        daily_file.rename(moved)
        daily_file.symlink_to(self.root / "missing")
        with self.assertRaises(STAGE.StageError):
            self.run_stage()


class BackupAlertTests(unittest.TestCase):
    CREDENTIALS = {"api_key": "synthetic-key", "from": "backup@example.test", "to": "owner@example.test"}

    def test_sends_fixed_ukrainian_failure_message_directly_to_resend(self):
        response = mock.Mock(status=202, read=mock.Mock(return_value=b'{"id":"9d9e6d61-2a90-4da1-87e9-1cb4f680442a"}'))
        opener = mock.Mock()
        opener.open.return_value = response
        ALERT.send(self.CREDENTIALS, opener=opener)
        request = opener.open.call_args.args[0]
        body = json.loads(request.data)
        self.assertEqual(request.full_url, "https://api.resend.com/emails")
        self.assertEqual(body["to"], [self.CREDENTIALS["to"]])
        self.assertEqual(body["subject"], ALERT.FAILURE_SUBJECT)
        self.assertEqual(body["text"], ALERT.FAILURE_MESSAGE)
        self.assertNotEqual(body["text"], ALERT.TEST_MESSAGE)
        self.assertEqual(request.get_header("Authorization"), "Bearer synthetic-key")
        self.assertEqual(request.get_header("User-agent"), "life-mp-backup-check-alert/1")
        self.assertEqual(request.get_method(), "POST")
        self.assertEqual(opener.open.call_args.kwargs["timeout"], ALERT.TIMEOUT_SECONDS)
        response.close.assert_called_once_with()

    def test_test_message_is_distinct_and_returns_only_sanitized_provider_id(self):
        response = mock.Mock(status=200, read=mock.Mock(return_value=b'{"id":"9d9e6d61-2a90-4da1-87e9-1cb4f680442a"}'))
        opener = mock.Mock()
        opener.open.return_value = response
        provider_id = ALERT.send(self.CREDENTIALS, test=True, opener=opener)
        body = json.loads(opener.open.call_args.args[0].data)
        self.assertEqual(provider_id, "9d9e6d61-2a90-4da1-87e9-1cb4f680442a")
        self.assertEqual(body["subject"], ALERT.TEST_SUBJECT)
        self.assertEqual(body["text"], ALERT.TEST_MESSAGE)
        self.assertNotEqual(body["text"], ALERT.FAILURE_MESSAGE)

    def test_test_acceptance_rejects_unsanitized_provider_id(self):
        for provider_body in (b'{"id":"id with space"}', b'{"id":"secret\nvalue"}', b"not-json"):
            opener = mock.Mock()
            opener.open.return_value = mock.Mock(status=200, read=mock.Mock(return_value=provider_body), close=mock.Mock())
            with self.subTest(provider_body=provider_body), self.assertRaises(ALERT.NotifyError):
                ALERT.send(self.CREDENTIALS, test=True, opener=opener)

    def test_non_2xx_delivery_fails_without_echoing_response(self):
        opener = mock.Mock()
        opener.open.return_value = SimpleNamespace(status=503, read=mock.Mock(return_value=b"private response"), close=mock.Mock())
        with self.assertRaises(ALERT.NotifyError):
            ALERT.send(self.CREDENTIALS, opener=opener)

    def test_credential_file_requires_private_regular_file(self):
        root = new_dir("life-mp-alert-test-")
        credential = root / "resend.json"
        credential.write_text(json.dumps(self.CREDENTIALS), encoding="ascii")
        os.chmod(credential, 0o600)
        self.assertEqual(ALERT._read_credentials(credential), self.CREDENTIALS)
        os.chmod(credential, 0o644)
        with self.assertRaises(ALERT.NotifyError):
            ALERT._read_credentials(credential)

    def test_systemd_acl_credential_is_accepted_only_through_the_trusted_reader(self):
        root = new_dir("life-mp-systemd-credential-test-")
        credential = root / "resend.json"
        credential.write_text(json.dumps(self.CREDENTIALS), encoding="ascii")
        os.chmod(credential, 0o440)
        original_lstat = Path.lstat
        opened_info = credential.lstat()
        systemd_info = SimpleNamespace(st_mode=opened_info.st_mode, st_uid=0, st_gid=0,
                                       st_size=opened_info.st_size, st_ino=opened_info.st_ino,
                                       st_dev=opened_info.st_dev)
        with mock.patch.object(ALERT, "_is_trusted_systemd_credential", return_value=True), \
                mock.patch.object(Path, "lstat", autospec=True,
                                  side_effect=lambda path: systemd_info if path == credential else original_lstat(path)), \
                mock.patch.object(ALERT.os, "fstat", return_value=systemd_info):
            self.assertEqual(ALERT._read_credentials(credential), self.CREDENTIALS)
        with mock.patch.object(ALERT, "_is_trusted_systemd_credential", return_value=False):
            with self.assertRaises(ALERT.NotifyError):
                ALERT._read_credentials(credential)

    def test_systemd_credential_trust_requires_approved_mount_and_environment(self):
        credential = Path("/run/credentials/life-mp-mailtest.service/resend.json")
        directory_info = SimpleNamespace(st_mode=stat.S_IFDIR | 0o550, st_uid=0, st_gid=0)
        file_info = SimpleNamespace(st_mode=stat.S_IFREG | 0o440, st_uid=0, st_gid=0, st_size=100)
        readonly = SimpleNamespace(f_flag=getattr(ALERT.os, "ST_RDONLY", 1))
        with mock.patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(credential.parent)}), \
                mock.patch.object(Path, "lstat", autospec=True,
                                  side_effect=lambda path: directory_info if str(path) == str(credential.parent) else file_info), \
                mock.patch.object(ALERT.os, "statvfs", return_value=readonly), \
                mock.patch.object(ALERT.os, "getxattr", return_value=b"acl", create=True), \
                mock.patch.object(ALERT.os, "access", return_value=True):
            self.assertTrue(ALERT._is_trusted_systemd_credential(credential))
            self.assertFalse(ALERT._is_trusted_systemd_credential(Path("/tmp/resend.json")))
        with mock.patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": "/tmp"}):
            self.assertFalse(ALERT._is_trusted_systemd_credential(credential))
        with mock.patch.dict(os.environ, {"CREDENTIALS_DIRECTORY": str(credential.parent)}), \
                mock.patch.object(Path, "lstat", autospec=True,
                                  side_effect=lambda path: directory_info if str(path) == str(credential.parent) else file_info), \
                mock.patch.object(ALERT.os, "statvfs", return_value=SimpleNamespace(f_flag=0)), \
                mock.patch.object(ALERT.os, "getxattr", return_value=b"acl", create=True), \
                mock.patch.object(ALERT.os, "access", return_value=True):
            self.assertFalse(ALERT._is_trusted_systemd_credential(credential))

    def test_redirect_handler_refuses_redirects(self):
        self.assertIsNone(ALERT.NoRedirect().redirect_request(None, None, 302, "Found", {}, "https://elsewhere.test"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
