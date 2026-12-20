#!/usr/bin/env python3
"""Offline tests for the operator backup-check client and forced remote command.

All paths and subprocess/network seams are redirected to synthetic data. These
tests must never contact SSH, AWS, or an operator configuration directory.
Fixtures are retained below the private work directory for auditability.
"""

import datetime as dt
from contextlib import ExitStack, contextmanager
import hashlib
import importlib.util
import io
import json
import os
from pathlib import Path
import stat
import sys
import tempfile
from types import SimpleNamespace
import unittest
from contextlib import redirect_stderr, redirect_stdout
from unittest import mock


SCRIPT_DIR = Path(__file__).resolve().parents[1]
CLIENT_PATH = SCRIPT_DIR / "backup-check-client.py"
REMOTE_PATH = SCRIPT_DIR / "backup-check-remote.py"
POLICY_PATH = SCRIPT_DIR.parent / "backup-check-policy.json"
GRANT_ID = "LIFE-MP-BACKUP-RO-20261220-01"
SECRET_SENTINEL = "synthetic-sensitive-output-4ad9"
def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def new_fixture_dir():
    # mkdtemp is intentional: fixtures remain available for review and no
    # cleanup routine can remove user data.
    return Path(tempfile.mkdtemp(prefix="backup-check-test-"))


def sha256_file(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


class BackupCheckTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not CLIENT_PATH.exists() or not REMOTE_PATH.exists():
            raise unittest.SkipTest("backup-check scripts are not present yet")
        cls.client = load_module("backup_check_client_test", CLIENT_PATH)
        cls.remote = load_module("backup_check_remote_test", REMOTE_PATH)

    def setUp(self):
        self.root = new_fixture_dir()
        self.policy = json.loads(POLICY_PATH.read_text(encoding="utf-8"))

    def test_policy_check_accepts_committed_policy_without_operator_files(self):
        # It is important that CI can validate policy without access to /etc
        # or /var/lib operator state.
        output = io.StringIO()
        with mock.patch.object(self.client, "_run_ssh") as ssh, redirect_stdout(output):
            result = self.client.main(["--check-policy"])
        self.assertEqual(result, 0)
        self.assertEqual(json.loads(output.getvalue())["status"], "ok")
        ssh.assert_not_called()

    def test_policy_loader_rejects_tampered_policy_hash(self):
        changed = dict(self.policy)
        changed["scope_sha256"] = "0" * 64
        fixture = self.root / "policy.json"
        fixture.write_text(json.dumps(changed), encoding="utf-8")
        with mock.patch.object(self.client, "POLICY_PATH", fixture):
            with self.assertRaises(self.client.ClientError):
                self.client._load_policy()

    def test_policy_loader_rejects_tampered_script_hash(self):
        changed = json.loads(json.dumps(self.policy))
        changed["remote_script"]["sha256"] = "0" * 64
        fixture = self.root / "policy.json"
        fixture.write_text(json.dumps(changed), encoding="utf-8")
        with mock.patch.object(self.client, "POLICY_PATH", fixture):
            with self.assertRaises(self.client.ClientError):
                self.client._load_policy()

    def test_default_client_denies_without_approval_and_never_starts_ssh(self):
        output = io.StringIO()
        with mock.patch.object(self.client, "_load_policy", return_value=self.policy), \
             mock.patch.object(self.client, "_read_approval", side_effect=self.client.ClientError("inactive")), \
             mock.patch.object(self.client, "_run_ssh") as ssh, redirect_stdout(output):
            result = self.client.main([])
        self.assertNotEqual(result, 0)
        self.assertEqual(json.loads(output.getvalue())["status"], "failed")
        ssh.assert_not_called()

    def test_attempt_receipt_is_single_use(self):
        receipt_dir = self.root / "receipts"
        receipt_dir.mkdir(mode=0o700)
        approval = {"activated_at_unix": 1797775200}
        with mock.patch.object(self.client, "RECEIPT_DIRECTORY", receipt_dir), \
             mock.patch.object(self.client, "RECEIPT_NAME", "attempt.synthetic"), \
             mock.patch.object(self.client, "_receipt_directory_is_safe"):
            first = self.client._consume_attempt(approval)
            with self.assertRaises(self.client.ClientError):
                self.client._consume_attempt(approval)
        self.assertTrue(first.exists())

    def test_client_sanitizes_transport_failure_and_does_not_leak_output(self):
        approval = {"activated_at_unix": int(dt.datetime.now(dt.timezone.utc).timestamp())}
        output = io.StringIO()
        with mock.patch.object(self.client, "_load_policy", return_value=self.policy), \
             mock.patch.object(self.client, "_read_approval", return_value=approval), \
             mock.patch.object(self.client, "_validate_secure_transport_files"), \
             mock.patch.object(self.client, "_consume_attempt"), \
             mock.patch.object(self.client, "_run_ssh", side_effect=self.client.ClientError("SSH transport unavailable")) as ssh, \
             redirect_stdout(output):
            result = self.client.main([])
        self.assertNotEqual(result, 0)
        ssh.assert_called_once()
        self.assertNotIn(SECRET_SENTINEL, output.getvalue())

    def test_client_ssh_transport_uses_fixed_target_and_forced_command(self):
        with mock.patch.object(self.client.subprocess, "Popen", side_effect=OSError(SECRET_SENTINEL)) as popen:
            with self.assertRaises(self.client.ClientError):
                self.client._run_ssh(self.policy, {"activated_at_unix": 1797775200}, 30)
        argv = popen.call_args.args[0]
        self.assertEqual(argv[-2:], ["life-mp-backup-check@34.139.21.224", "life-mp-backup-check-v1"])
        self.assertEqual(argv.count("life-mp-backup-check-v1"), 1)
        self.assertIn("-F", argv)
        self.assertIn("/dev/null", argv)

    def test_darwin_operator_paths_use_private_physical_locations_but_logical_policy(self):
        client = self._client_for_platform("darwin")
        self.assertEqual(client.APPROVAL_PATH, Path("/private/etc/life-mp/backup-check-approval.json"))
        self.assertEqual(client.KNOWN_HOSTS_PATH, Path("/private/etc/life-mp/backup-check-known_hosts"))
        self.assertEqual(client.IDENTITY_PATH, Path("/private/etc/life-mp/backup-check_id_ed25519"))
        self.assertEqual(client.RECEIPT_DIRECTORY, Path("/private/var/lib/life-mp/backup-check"))
        with mock.patch.object(client.sys, "platform", "darwin"):
            self.assertEqual(client._operator_path(Path("/etc/life-mp/backup-check-approval.json")), client.APPROVAL_PATH)
            self.assertEqual(client._operator_path(Path("/var/lib/life-mp/backup-check")), client.RECEIPT_DIRECTORY)
        self.assertEqual(
            client._expected_policy()["operator_files"],
            {
                "approval": "/etc/life-mp/backup-check-approval.json",
                "known_hosts": "/etc/life-mp/backup-check-known_hosts",
                "identity": "/etc/life-mp/backup-check_id_ed25519",
                "receipt_directory": "/var/lib/life-mp/backup-check",
            },
        )

    def test_linux_operator_paths_remain_unprefixed(self):
        client = self._client_for_platform("linux")
        self.assertEqual(client.APPROVAL_PATH, Path("/etc/life-mp/backup-check-approval.json"))
        self.assertEqual(client.KNOWN_HOSTS_PATH, Path("/etc/life-mp/backup-check-known_hosts"))
        self.assertEqual(client.IDENTITY_PATH, Path("/etc/life-mp/backup-check_id_ed25519"))
        self.assertEqual(client.RECEIPT_DIRECTORY, Path("/var/lib/life-mp/backup-check"))
        with mock.patch.object(client.sys, "platform", "linux"):
            self.assertEqual(client._operator_path(Path("/etc/example")), Path("/etc/example"))

    def test_darwin_ssh_arguments_use_physical_identity_and_known_hosts_paths(self):
        client = self._client_for_platform("darwin")
        with mock.patch.object(client.subprocess, "Popen", side_effect=OSError("synthetic")) as popen:
            with self.assertRaises(client.ClientError):
                client._run_ssh(self.policy, {"activated_at_unix": 1797775200}, 30)
        argv = popen.call_args.args[0]
        self.assertEqual(argv[argv.index("-i") + 1], "/private/etc/life-mp/backup-check_id_ed25519")
        self.assertIn("UserKnownHostsFile=/private/etc/life-mp/backup-check-known_hosts", argv)

    def test_darwin_parent_validation_checks_private_directory(self):
        client = self._client_for_platform("darwin")
        seen = []

        def safe_lstat(path):
            seen.append(str(path))
            return SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_uid=0)

        with mock.patch.object(Path, "lstat", safe_lstat):
            client._validate_parent_chain(client.APPROVAL_PATH)
        self.assertEqual(seen[0], "/private")

    def test_darwin_parent_validation_rejects_unsafe_private_directory(self):
        client = self._client_for_platform("darwin")

        def unsafe_lstat(path):
            if str(path) == "/private":
                return SimpleNamespace(st_mode=stat.S_IFDIR | 0o777, st_uid=0)
            return SimpleNamespace(st_mode=stat.S_IFDIR | 0o755, st_uid=0)

        with mock.patch.object(Path, "lstat", unsafe_lstat):
            with self.assertRaises(client.ClientError):
                client._validate_parent_chain(client.APPROVAL_PATH)

    def test_darwin_parent_validation_rejects_symlinked_parent(self):
        client = self._client_for_platform("darwin")

        def symlink_lstat(path):
            mode = stat.S_IFLNK | 0o777 if str(path) == "/private/etc" else stat.S_IFDIR | 0o755
            return SimpleNamespace(st_mode=mode, st_uid=0)

        with mock.patch.object(Path, "lstat", symlink_lstat):
            with self.assertRaises(client.ClientError):
                client._validate_parent_chain(client.APPROVAL_PATH)

    @staticmethod
    def _client_for_platform(platform):
        with mock.patch.object(sys, "platform", platform):
            return load_module("backup_check_client_" + platform + "_test", CLIENT_PATH)

    def test_approval_accepts_valid_current_grant(self):
        now = 1797775201
        approval = self._approval(now)
        with mock.patch.object(self.client, "_validate_parent_chain"), \
             mock.patch.object(self.client, "_read_root_file", return_value=json.dumps(approval).encode()), \
             mock.patch.object(self.client.time, "time", return_value=now):
            parsed = self.client._read_approval(self.policy)
        self.assertEqual(parsed["activated_at_unix"], now)

    def test_approval_rejects_exact_expiry_and_future_activation(self):
        for activated, now in ((1797775200, 1797777000), (1797775202, 1797775201)):
            with self.subTest(activated=activated, now=now):
                approval = self._approval(activated)
                with mock.patch.object(self.client, "_validate_parent_chain"), \
                     mock.patch.object(self.client, "_read_root_file", return_value=json.dumps(approval).encode()), \
                     mock.patch.object(self.client.time, "time", return_value=now):
                    with self.assertRaises(self.client.ClientError):
                        self.client._read_approval(self.policy)

    def test_approval_rejects_wrong_pinned_hash(self):
        approval = self._approval(1797775200)
        approval["remote_sha256"] = "0" * 64
        with mock.patch.object(self.client, "_validate_parent_chain"), \
             mock.patch.object(self.client, "_read_root_file", return_value=json.dumps(approval).encode()), \
             mock.patch.object(self.client.time, "time", return_value=1797775201):
            with self.assertRaises(self.client.ClientError):
                self.client._read_approval(self.policy)

    def _approval(self, activated_at):
        return {
            "schema": self.client.APPROVAL_SCHEMA,
            "grant_id": self.client.GRANT_ID,
            "client_sha256": self.client._client_sha256(),
            "remote_sha256": self.policy["remote_script"]["sha256"],
            "verifier_sha256": self.policy["verifier"]["sha256"],
            "scope_sha256": self.policy["scope_sha256"],
            "activated_at_unix": activated_at,
        }

    def test_remote_result_rejects_extra_fields_wrong_date_bool_and_malformed_json(self):
        valid = {"status": "ok", "date": "2026-12-20", "release_bytes": 10, "daily_bytes": 11}
        invalid_payloads = (
            {**valid, "secret": SECRET_SENTINEL},
            {**valid, "date": "2026-12-19"},
            {**valid, "release_bytes": True},
        )
        for payload in invalid_payloads:
            with self.subTest(payload=payload):
                with self.assertRaises(self.client.ClientError):
                    self.client._parse_remote_result(json.dumps(payload).encode() + b"\n", "2026-12-20")
        with self.assertRaises(self.client.ClientError):
            self.client._parse_remote_result(b"not-json\n", "2026-12-20")

    def test_remote_request_parser_accepts_exact_single_line_request(self):
        request = f"{GRANT_ID} 1797775200 {'a' * 64}\n".encode("ascii")
        parsed = self.remote.parse_request(request)
        self.assertEqual(parsed, (1797775200, "a" * 64))

    def test_remote_request_parser_rejects_replay_or_trailing_bytes(self):
        request = f"{GRANT_ID} 1797775200 {'a' * 64}\nEXTRA".encode("ascii")
        with self.assertRaises(self.remote.CheckError):
            self.remote.parse_request(request)

    def test_remote_request_parser_rejects_non_ascii_and_extra_fields(self):
        for request in (b"\xff\n", f"{GRANT_ID} 1 {'a' * 64} extra\n".encode()):
            with self.subTest(request=request):
                with self.assertRaises(self.remote.CheckError):
                    self.remote.parse_request(request)

    def test_remote_input_rejects_unterminated_request(self):
        class FakeInput:
            def fileno(self):
                return 99

        fake_stdin = mock.Mock()
        fake_stdin.buffer = FakeInput()
        with mock.patch.object(self.remote.sys, "stdin", fake_stdin):
            with mock.patch.object(self.remote.select, "select", return_value=([99], [], [])), \
                 mock.patch.object(self.remote.os, "read", side_effect=[b"x", b""]):
                with self.assertRaises(self.remote.CheckError):
                    self.remote._read_input()

    def test_remote_daily_name_uses_utc_date(self):
        instant = dt.datetime(2026, 12, 20, 23, 59, tzinfo=dt.timezone.utc)
        self.assertEqual(self.remote.due_daily_name(instant), "life-mp-2026-12-20.dump.gpg")

    def test_remote_daily_name_selects_previous_utc_day_before_due_time(self):
        instant = dt.datetime(2026, 12, 20, 2, 29, tzinfo=dt.timezone.utc)
        self.assertEqual(self.remote.due_daily_name(instant), "life-mp-2026-12-19.dump.gpg")

    def test_remote_release_failure_stops_before_daily_get(self):
        with self._remote_run_patches(), \
             mock.patch.object(self.remote, "_run_verifier", side_effect=self.remote.CheckError("synthetic")), \
             mock.patch.object(self.remote, "_stream_object_to_verifier") as get_daily:
            with self.assertRaises(self.remote.CheckError):
                self.remote.run()
        get_daily.assert_not_called()

    def test_remote_success_checks_one_daily_object_without_export(self):
        daily_name = "life-mp-2026-12-20.dump.gpg"
        output = io.StringIO()
        with self._remote_run_patches(), \
             mock.patch.object(self.remote, "_run_verifier", return_value={"status": "ok", "size_bytes": 100}), \
             mock.patch.object(self.remote, "_stream_object_to_verifier", return_value={"status": "ok", "size_bytes": 120}) as get_daily, \
             redirect_stdout(output):
            result = self.remote.run()
        self.assertEqual(result, 0)
        self.assertEqual(json.loads(output.getvalue())["status"], "ok")
        get_daily.assert_called_once()
        self.assertEqual(get_daily.call_args.args[0], "db-backups/" + daily_name)

    def test_remote_failed_get_returns_failure_without_secret_output(self):
        with self._remote_run_patches(), \
             mock.patch.object(self.remote, "_run_verifier", return_value={"status": "ok", "size_bytes": 100}), \
             mock.patch.object(self.remote, "_stream_object_to_verifier", side_effect=self.remote.CheckError(SECRET_SENTINEL)), \
             redirect_stdout(io.StringIO()) as stdout, redirect_stderr(io.StringIO()) as stderr:
            result = self.remote.main()
        self.assertEqual(result, 1)
        self.assertEqual(stdout.getvalue(), "")
        self.assertEqual(stderr.getvalue(), "backup check failed\n")
        self.assertNotIn(SECRET_SENTINEL, stdout.getvalue() + stderr.getvalue())

    def test_remote_get_uses_one_fixed_object_request_and_no_export(self):
        verifier = mock.Mock()
        verifier.communicate.return_value = (b'{"status":"ok","backup_date_utc":"2026-12-20","size_bytes":120}', None)
        verifier.returncode = 0
        verifier.poll.return_value = 0
        aws = mock.Mock()
        aws.wait.return_value = 0
        aws.returncode = 0
        aws.poll.return_value = 0
        with mock.patch.object(self.remote.subprocess, "Popen", side_effect=[verifier, aws]) as popen, \
             mock.patch.object(self.remote, "_check_date_boundary"):
            result = self.remote._stream_object_to_verifier(
                "db-backups/life-mp-2026-12-20.dump.gpg",
                "https://" + "b" * 32 + ".r2.cloudflarestorage.com",
                "life-mp-2026-12-20.dump.gpg",
                self.remote.time.monotonic() + 30,
            )
        self.assertEqual(result["status"], "ok")
        self.assertEqual(popen.call_count, 2)
        aws_args = popen.call_args_list[1].args[0]
        self.assertEqual(aws_args[:3], ["/usr/bin/aws", "s3api", "get-object"])
        self.assertEqual(aws_args[aws_args.index("--key") + 1], "db-backups/life-mp-2026-12-20.dump.gpg")
        self.assertNotIn("sync", aws_args)
        self.assertNotIn("export", aws_args)
        aws_kwargs = popen.call_args_list[1].kwargs
        self.assertEqual(aws_kwargs["env"]["AWS_MAX_ATTEMPTS"], "1")
        self.assertEqual(aws_kwargs["env"]["AWS_PROFILE"], self.remote.AWS_PROFILE)

    def test_remote_get_rejects_nonzero_upstream_even_when_verifier_succeeds(self):
        verifier = mock.Mock()
        verifier.communicate.return_value = (b'{"status":"ok","backup_date_utc":"2026-12-20","size_bytes":120}', None)
        verifier.returncode = 0
        verifier.poll.return_value = 0
        aws = mock.Mock()
        aws.wait.return_value = 1
        aws.returncode = 1
        aws.poll.return_value = 1
        with mock.patch.object(self.remote.subprocess, "Popen", side_effect=[verifier, aws]), \
             mock.patch.object(self.remote, "_check_date_boundary"):
            with self.assertRaises(self.remote.CheckError):
                self.remote._stream_object_to_verifier(
                    "db-backups/life-mp-2026-12-20.dump.gpg",
                    "https://" + "b" * 32 + ".r2.cloudflarestorage.com",
                    "life-mp-2026-12-20.dump.gpg",
                    self.remote.time.monotonic() + 30,
                )

    def test_remote_rejects_expired_activation_before_verification_or_get(self):
        with self._remote_run_patches(), \
             mock.patch.object(self.remote.time, "time", return_value=1797777000), \
             mock.patch.object(self.remote, "_self_sha256") as self_hash, \
             mock.patch.object(self.remote, "_run_verifier") as verifier:
            with self.assertRaises(self.remote.CheckError):
                self.remote.run()
        self_hash.assert_not_called()
        verifier.assert_not_called()

    def test_remote_rejects_utc_date_change_before_get(self):
        with self._remote_run_patches(), \
             mock.patch.object(self.remote, "_check_date_boundary", side_effect=(None, self.remote.CheckError("daily date boundary crossed"))), \
             mock.patch.object(self.remote, "_run_verifier", return_value={"status": "ok", "size_bytes": 100}), \
             mock.patch.object(self.remote, "_stream_object_to_verifier") as get_daily:
            with self.assertRaises(self.remote.CheckError):
                self.remote.run()
        get_daily.assert_not_called()

    @contextmanager
    def _remote_run_patches(self):
        with ExitStack() as stack:
            stack.enter_context(mock.patch.object(sys, "argv", [str(REMOTE_PATH)]))
            stack.enter_context(mock.patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": "life-mp-backup-check-v1"}))
            stack.enter_context(mock.patch.object(self.remote, "_read_input", return_value=f"{GRANT_ID} 1797775200 {'a' * 64}\n".encode()))
            stack.enter_context(mock.patch.object(self.remote, "_consume_grant", return_value=(1797775200, "a" * 64)))
            stack.enter_context(mock.patch.object(self.remote, "_self_sha256", return_value="a" * 64))
            stack.enter_context(mock.patch.object(self.remote, "_verifier_hash", return_value=self.remote.VERIFIER_SHA256))
            stack.enter_context(mock.patch.object(self.remote, "_load_endpoint", return_value="https://" + "b" * 32 + ".r2.cloudflarestorage.com"))
            stack.enter_context(mock.patch.object(self.remote, "_check_date_boundary"))
            stack.enter_context(mock.patch.object(self.remote.time, "time", return_value=1797775201))
            stack.enter_context(mock.patch.object(self.remote, "due_daily_name", return_value="life-mp-2026-12-20.dump.gpg"))
            yield


if __name__ == "__main__":
    unittest.main(verbosity=2)
