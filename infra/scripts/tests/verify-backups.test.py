#!/usr/bin/env python3
"""Black-box tests for verify-backups.py using isolated synthetic backups."""

import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
from unittest import mock


SCRIPT = Path(__file__).resolve().parents[1] / "verify-backups.py"
SECRET_SENTINEL = "synthetic-secret-must-not-be-printed"
SPEC = importlib.util.spec_from_file_location("verify_backups", SCRIPT)
VERIFY_BACKUPS = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(VERIFY_BACKUPS)
def sha256(data):
    return hashlib.sha256(data).hexdigest()


def mode(path):
    return stat.S_IMODE(path.stat().st_mode)


class VerifyBackupsTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp(prefix="life-mp-backups-test-")).resolve()
        self.bin = self.root / "bin"
        self.bin.mkdir(mode=0o700)
        self.restore_input = self.root / "pg_restore.stdin"
        self.restore_args = self.root / "pg_restore.args"
        self._write_pg_restore_stub()

    def tearDown(self):
        pass

    def _write_pg_restore_stub(self, exit_code=0):
        stub = self.bin / "pg_restore"
        stub.write_text(
            f"#!{sys.executable}\n"
            "import pathlib, sys\n"
            f"pathlib.Path({str(self.restore_args)!r}).write_text(' '.join(sys.argv[1:]))\n"
            f"pathlib.Path({str(self.restore_input)!r}).write_bytes(sys.stdin.buffer.read())\n"
            "print('" + SECRET_SENTINEL + "')\n"
            "print('" + SECRET_SENTINEL + "', file=sys.stderr)\n"
            "raise SystemExit(" + str(exit_code) + ")\n",
            encoding="utf-8",
        )
        stub.chmod(0o700)

    def _run(self, *args, stdin=b"", isolated_path=False):
        env = os.environ.copy()
        env["PATH"] = str(self.bin) if isolated_path else f"{self.bin}{os.pathsep}{env.get('PATH', '')}"
        return subprocess.run(
            [sys.executable, "-B", str(SCRIPT), *map(str, args)],
            input=stdin,
            stdout=subprocess.PIPE,
            stderr=subprocess.PIPE,
            env=env,
            check=False,
        )

    def _json(self, result, *, stderr_empty=True):
        if stderr_empty:
            self.assertEqual(result.stderr, b"")
        self.assertNotIn(SECRET_SENTINEL.encode(), result.stdout)
        self.assertNotIn(SECRET_SENTINEL.encode(), result.stderr)
        self.assertNotIn(str(self.root).encode(), result.stderr)
        payload = json.loads(result.stdout)
        self.assertTrue({"mode", "status", "checks"}.issubset(payload))
        if payload.get("reason") is not None:
            self.assertNotIn(SECRET_SENTINEL, payload["reason"])
        self.assertIsInstance(payload["checks"], list)
        self.assertNotIn(str(self.root).encode(), result.stdout)
        return payload

    def _release(self, name="demo-a1b2c3d"):
        directory = self.root / name
        directory.mkdir(mode=0o700)
        (directory / "BACKUP_COMPLETE").write_bytes(b"")
        (directory / "PROMOTION_COMPLETE").write_bytes(b"")
        dump = b"synthetic postgres archive bytes\n"
        (directory / "database.dump").write_bytes(dump)
        (directory / "compose.before.yml").write_text("synthetic metadata\n")
        (directory / "CHECKSUMS.sha256").write_text(
            f"{sha256(dump)}  database.dump\n", encoding="ascii"
        )
        for entry in directory.iterdir():
            entry.chmod(0o600)
        directory.chmod(0o700)
        return directory, dump

    def _daily_path(self, directory):
        now = dt.datetime.now(dt.timezone.utc)
        target = now.date() if (now.hour, now.minute) >= (2, 30) else now.date() - dt.timedelta(days=1)
        return directory / f"life-mp-{target.isoformat()}.dump.gpg"

    def _daily(self):
        directory = self.root / "daily"
        directory.mkdir(mode=0o700)
        ciphertext = b"synthetic encrypted backup\x00payload"
        target = self._daily_path(directory)
        target.write_bytes(ciphertext)
        target.chmod(0o600)
        directory.chmod(0o700)
        return directory, target, ciphertext

    def test_release_accepts_complete_demo_backup_and_checks_dump_from_stdin(self):
        directory, dump = self._release()
        result = self._run("release", directory)
        payload = self._json(result)
        self.assertEqual(result.returncode, 0)
        self.assertEqual((payload["mode"], payload["status"]), ("release", "ok"))
        self.assertEqual(self.restore_args.read_text(), "-l")
        self.assertEqual(self.restore_input.read_bytes(), dump)

    def test_release_rejects_invalid_demo_directory_name(self):
        directory, _ = self._release("demo-invalid")
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result, stderr_empty=False)["status"], "failed")

    def test_release_rejects_missing_promotion_marker(self):
        directory, _ = self._release()
        (directory / "PROMOTION_COMPLETE").rename(directory / "PROMOTION_COMPLETE.saved")
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_rejects_missing_backup_marker(self):
        directory, _ = self._release()
        (directory / "BACKUP_COMPLETE").rename(directory / "BACKUP_COMPLETE.saved")
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_rejects_incorrect_permissions(self):
        directory, _ = self._release()
        (directory / "database.dump").chmod(0o644)
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_rejects_checksum_mismatch(self):
        directory, _ = self._release()
        (directory / "CHECKSUMS.sha256").write_text(f"{'0' * 64}  database.dump\n")
        (directory / "CHECKSUMS.sha256").chmod(0o600)
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_rejects_duplicate_database_checksum_entries(self):
        directory, dump = self._release()
        line = f"{sha256(dump)}  database.dump\n"
        (directory / "CHECKSUMS.sha256").write_text(line + line)
        (directory / "CHECKSUMS.sha256").chmod(0o600)
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_rejects_symlinked_dump(self):
        directory, _ = self._release()
        outside = self.root / "outside.dump"
        outside.write_bytes(b"outside synthetic data")
        (directory / "database.dump").rename(directory / "database.dump.saved")
        (directory / "database.dump").symlink_to(outside)
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_rejects_invalid_archive_when_pg_restore_fails(self):
        self._write_pg_restore_stub(exit_code=1)
        directory, _ = self._release()
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_does_not_mutate_backup_files(self):
        directory, _ = self._release()
        before = {p.name: (p.read_bytes(), mode(p)) for p in directory.iterdir()}
        result = self._run("release", directory)
        self.assertEqual(result.returncode, 0)
        after = {p.name: (p.read_bytes(), mode(p)) for p in directory.iterdir()}
        self.assertEqual(after, before)

    def test_daily_accepts_latest_due_ciphertext_when_r2_stdin_matches(self):
        directory, _, ciphertext = self._daily()
        result = self._run("daily", directory, "--r2-stdin", stdin=ciphertext)
        payload = self._json(result)
        self.assertEqual(result.returncode, 0)
        self.assertEqual((payload["mode"], payload["status"]), ("daily", "ok"))

    def test_daily_rejects_r2_ciphertext_with_different_digest_or_size(self):
        directory, _, ciphertext = self._daily()
        result = self._run("daily", directory, "--r2-stdin", stdin=ciphertext + b"x")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_daily_rejects_missing_latest_due_dump(self):
        directory, target, _ = self._daily()
        target.rename(directory / "life-mp-1900-01-01.dump.gpg")
        result = self._run("daily", directory, "--r2-stdin", stdin=b"x")
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_daily_rejects_symlinked_latest_due_dump(self):
        directory, target, ciphertext = self._daily()
        external = self.root / "external.gpg"
        external.write_bytes(ciphertext)
        target.rename(directory / "latest-dump.saved")
        target.symlink_to(external)
        result = self._run("daily", directory, "--r2-stdin", stdin=ciphertext)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result, stderr_empty=False)["status"], "failed")

    def test_daily_selects_yesterday_before_utc_0230(self):
        instant = dt.datetime(2026, 12, 20, 2, 29, tzinfo=dt.timezone.utc)
        with mock.patch.object(VERIFY_BACKUPS.dt, "datetime") as mocked_datetime:
            mocked_datetime.now.return_value = instant
            self.assertEqual(VERIFY_BACKUPS._expected_daily_name(), "life-mp-2026-12-19.dump.gpg")

    def test_daily_selects_today_at_utc_0230(self):
        instant = dt.datetime(2026, 12, 20, 2, 30, tzinfo=dt.timezone.utc)
        with mock.patch.object(VERIFY_BACKUPS.dt, "datetime") as mocked_datetime:
            mocked_datetime.now.return_value = instant
            self.assertEqual(VERIFY_BACKUPS._expected_daily_name(), "life-mp-2026-12-20.dump.gpg")

    def test_daily_rejects_symlinked_parent_directory(self):
        directory, _, ciphertext = self._daily()
        alias = self.root / "parent-alias"
        alias.symlink_to(self.root, target_is_directory=True)
        result = self._run("daily", alias / "daily", "--r2-stdin", stdin=ciphertext)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_sanitizes_corrupt_manifest_details(self):
        directory, _ = self._release()
        (directory / "CHECKSUMS.sha256").write_text(SECRET_SENTINEL + "\n")
        (directory / "CHECKSUMS.sha256").chmod(0o600)
        result = self._run("release", directory)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_release_fails_closed_when_pg_restore_is_missing(self):
        (self.bin / "pg_restore").rename(self.bin / "pg_restore.saved")
        directory, _ = self._release()
        result = self._run("release", directory, isolated_path=True)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self._json(result)["status"], "failed")

    def test_daily_requires_r2_stdin_flag(self):
        directory, _, ciphertext = self._daily()
        result = self._run("daily", directory, stdin=ciphertext)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(self._json(result, stderr_empty=False)["status"], "failed")


if __name__ == "__main__":
    unittest.main(verbosity=2)
