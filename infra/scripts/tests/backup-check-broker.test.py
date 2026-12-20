#!/usr/bin/env python3
"""Offline tests for the single-use backup-check session broker.

All protected paths and endpoint processes are synthetic. Fixtures are retained
under tempfile's configured directory for review; this suite never contacts SSH
or a real endpoint and never reads operator configuration.
"""

import hashlib
import importlib.util
import json
import multiprocessing
import os
from pathlib import Path
import stat
import subprocess
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest import mock


SCRIPT_DIR = Path(__file__).resolve().parents[1]
BROKER_PATH = SCRIPT_DIR / "backup-check-broker.py"
REMOTE_PATH = SCRIPT_DIR / "backup-check-remote.py"
REMOTE_SHA = "60b31a066296193bbedc8ea7c47a23edeb4a3085aa9385b182f1c2c2d30a442a"
SCOPE_SHA = "17b3922fe00914d27f04f7491ccc77a8c2daf910fde03e316e784c47cb06d825"
GRANT_ID = "LIFE-MP-BACKUP-RO-20261220-01"
ACTIVATION = 1797768000  # 2026-12-20 12:00:00 UTC
NOW = ACTIVATION + 30
SECRET_SENTINEL = "synthetic-helper-private-output-71c2"


def load_module(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def new_fixture_dir():
    # Fixtures remain available for review; no cleanup can remove user data.
    return Path(tempfile.mkdtemp(prefix="backup-check-broker-test-"))


def _stat_with_identity(path, info, *, uid=0, gid=None):
    return SimpleNamespace(
        st_mode=info.st_mode,
        st_uid=uid,
        st_gid=os.getgid() if gid is None else gid,
        st_nlink=info.st_nlink,
        st_size=info.st_size,
        st_ino=info.st_ino,
        st_dev=info.st_dev,
    )


def _claim_state_in_child(state_path, barrier, result_queue):
    broker = load_module("backup_check_broker_contender", BROKER_PATH)
    broker.STATE_PATH = str(state_path)
    broker.STATE_GROUP = "synthetic-backup-check-group"
    broker._protected_parent_chain = lambda _path: None
    group_patcher = mock.patch.object(
        broker.grp, "getgrnam", return_value=SimpleNamespace(gr_gid=os.getgid())
    )
    group_patcher.start()
    real_lstat = os.lstat
    real_fstat = os.fstat

    def fake_lstat(path):
        info = real_lstat(path)
        return _stat_with_identity(path, info) if os.fspath(path) == str(state_path) else info

    def fake_fstat(fd):
        info = real_fstat(fd)
        return _stat_with_identity(state_path, info) if info.st_ino == real_lstat(state_path).st_ino else info

    broker.os.lstat = fake_lstat
    broker.os.fstat = fake_fstat
    barrier.wait(timeout=10)
    try:
        fd = broker._consume_state()
    except broker.BrokerError:
        result_queue.put("denied")
    else:
        os.close(fd)
        result_queue.put("admitted")


class BackupCheckBrokerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not BROKER_PATH.is_file():
            raise RuntimeError("backup-check broker source is required for offline tests")
        cls.broker = load_module("backup_check_broker_test", BROKER_PATH)

    def setUp(self):
        self.root = new_fixture_dir()
        self.broker = load_module("backup_check_broker_fixture", BROKER_PATH)
        self.original_sha256 = self.broker._sha256
        self.original_read_protected_file = self.broker._read_protected_file
        self.state = self.root / "spent"
        self.state.touch(mode=0o660)
        os.chmod(self.state, 0o660)
        self.approval_path = self.root / "approval.json"
        self.approval_path.write_text(json.dumps(self._approval()), encoding="ascii")
        self.helper = self.root / "endpoint.py"
        self.helper.write_text(
            "import json, os, sys\n"
            "assert os.environ.get('SSH_ORIGINAL_COMMAND') == 'life-mp-backup-check-v1'\n"
            "request = sys.stdin.buffer.read()\n"
            f"assert request == {self._request()!r}\n"
            "print(json.dumps({'status':'ok','date':'2026-12-20','release_bytes':10,'daily_bytes':20}, separators=(',', ':')))\n",
            encoding="ascii",
        )

    def _request(self):
        return f"{GRANT_ID} {ACTIVATION} {REMOTE_SHA}\n".encode("ascii")

    def _approval(self, **changes):
        value = {
            "grant_id": GRANT_ID,
            "activated_at_unix": ACTIVATION,
            "remote_sha256": REMOTE_SHA,
            "broker_sha256": "a" * 64,
            "scope_sha256": SCOPE_SHA,
        }
        value.update(changes)
        return value

    def _stat_patches(self):
        broker = self.broker
        real_lstat, real_fstat = os.lstat, os.fstat
        group_gid = os.getgid()

        def fake_lstat(path):
            info = real_lstat(path)
            if os.fspath(path) == str(self.state):
                return _stat_with_identity(path, info, gid=group_gid)
            return info

        def fake_fstat(fd):
            info = real_fstat(fd)
            if info.st_ino == real_lstat(self.state).st_ino:
                return _stat_with_identity(self.state, info, gid=group_gid)
            return info

        return mock.patch.object(broker.os, "lstat", side_effect=fake_lstat), mock.patch.object(
            broker.os, "fstat", side_effect=fake_fstat
        )

    def _configure_run(self, *, request=None, remote_sha=REMOTE_SHA, helper_runner=None, approval=None):
        broker = self.broker
        broker.APPROVAL_PATH = str(self.approval_path)
        broker.STATE_PATH = str(self.state)
        broker.HELPER_PATH = str(self.helper)
        broker.PYTHON_PATH = sys.executable
        broker.STATE_GROUP = "synthetic-backup-check-group"
        broker._protected_parent_chain = lambda _path: None
        group_patcher = mock.patch.object(
            broker.grp, "getgrnam", return_value=SimpleNamespace(gr_gid=os.getgid())
        )
        group_patcher.start()
        self.addCleanup(group_patcher.stop)
        broker._validate_runtime_identity = lambda: None
        broker._read_request = lambda: (self._request() if request is None else request,
                                        ACTIVATION, remote_sha)
        broker._read_protected_file = lambda path, *, limit: (
            json.dumps(self._approval() if approval is None else approval).encode("ascii")
            if path == str(self.approval_path) else Path(path).read_bytes()
        )
        broker._run_helper = helper_runner or broker._run_helper
        time_patcher = mock.patch.object(broker.time, "time", return_value=NOW)
        time_patcher.start()
        self.addCleanup(time_patcher.stop)
        broker._sha256 = lambda path: (
            "a" * 64 if path == broker.__file__ else
            REMOTE_SHA if Path(path).is_file() else (_ for _ in ()).throw(broker.BrokerError("endpoint unavailable"))
        )
        return broker

    def test_success_runs_synthetic_endpoint_and_returns_sanitized_result(self):
        self._configure_run()
        lstat_patch, fstat_patch = self._stat_patches()
        output = []
        real_write = os.write

        def capture_output(fd, data):
            if fd == 1:
                output.append(data)
                return len(data)
            return real_write(fd, data)

        with mock.patch.object(self.broker, "_protected_parent_chain"), lstat_patch, fstat_patch, \
             mock.patch.object(self.broker.os, "write", side_effect=capture_output):
            result = self.broker.run()
        self.assertEqual(result, 0)
        self.assertEqual(json.loads(b"".join(output)), {
            "status": "ok", "date": "2026-12-20", "release_bytes": 10, "daily_bytes": 20,
        })
        self.assertEqual(self.state.read_bytes(), self.broker.CONSUMED_MARKER)

    def test_state_inode_admits_only_one_of_two_simultaneous_processes(self):
        context = multiprocessing.get_context("fork")
        barrier = context.Barrier(2)
        results = context.Queue()
        processes = [context.Process(target=_claim_state_in_child, args=(self.state, barrier, results))
                     for _ in range(2)]
        for process in processes:
            process.start()
        outcomes = [results.get(timeout=15) for _ in processes]
        for process in processes:
            process.join(timeout=15)
            self.assertEqual(process.exitcode, 0)
        self.assertCountEqual(outcomes, ["admitted", "denied"])
        self.assertEqual(self.state.read_bytes(), self.broker.CONSUMED_MARKER)

    def test_failed_endpoint_consumes_state_before_a_replay_is_rejected(self):
        calls = []

        def fail_helper(_request, _timeout):
            calls.append("called")
            raise self.broker.BrokerError(SECRET_SENTINEL)

        self._configure_run(helper_runner=fail_helper)
        lstat_patch, fstat_patch = self._stat_patches()
        with mock.patch.object(self.broker, "_protected_parent_chain"), lstat_patch, fstat_patch:
            with self.assertRaises(self.broker.BrokerError):
                self.broker.run()
            with self.assertRaises(self.broker.BrokerError):
                self.broker.run()
        self.assertEqual(calls, ["called"])
        self.assertEqual(self.state.read_bytes(), self.broker.CONSUMED_MARKER)

    def test_stale_and_future_activations_are_rejected(self):
        for activation, now in ((NOW - self.broker.WINDOW_SECONDS, NOW), (NOW + 1, NOW)):
            with self.subTest(activation=activation):
                with self.assertRaises(self.broker.BrokerError):
                    self.broker._validate_activation(
                        activation, self._approval(activated_at_unix=activation), now
                    )

    def test_activation_is_rejected_when_utc_backup_date_crosses_0230(self):
        before_due = 1797733740  # 2026-12-20 02:29:00 UTC
        at_due = before_due + 60
        with self.assertRaises(self.broker.BrokerError):
            self.broker._validate_activation(before_due, self._approval(activated_at_unix=before_due), at_due)

    def test_request_rejects_unpinned_endpoint_hash_before_consuming_state(self):
        self._configure_run(remote_sha="0" * 64)
        with self.assertRaises(self.broker.BrokerError):
            self.broker.run()
        self.assertEqual(self.state.read_bytes(), b"")

    def test_approval_rejects_tampered_grant_id_and_pinned_hash(self):
        for changes in ({"grant_id": "other"}, {"remote_sha256": "0" * 64},
                        {"scope_sha256": "0" * 64}, {"broker_sha256": "not-a-hash"}):
            with self.subTest(changes=changes):
                self.broker._read_protected_file = lambda _path, *, limit, changes=changes: json.dumps(
                    self._approval(**changes)
                ).encode("ascii")
                with self.assertRaises(self.broker.BrokerError):
                    self.broker._read_approval()

    def test_request_and_command_reject_wrong_values(self):
        for raw in (b"wrong-command\n", self._request().replace(REMOTE_SHA.encode(), b"0" * 64)):
            with self.subTest(raw=raw):
                stream = SimpleNamespace(fileno=lambda: 91)
                with mock.patch.object(self.broker.sys, "stdin", stream), \
                     mock.patch.object(self.broker.os, "read", side_effect=[raw, b""]), \
                     mock.patch.object(self.broker.select, "select", return_value=([91], [], [])):
                    if raw.startswith(b"wrong-command"):
                        with self.assertRaises(self.broker.BrokerError):
                            self.broker._read_request()
                    else:
                        self.assertEqual(self.broker._read_request()[2], "0" * 64)
        with mock.patch.dict(os.environ, {"SSH_ORIGINAL_COMMAND": "other"}), \
             mock.patch.object(self.broker.sys, "argv", [str(BROKER_PATH)]):
            with self.assertRaises(self.broker.BrokerError):
                self.broker._validate_runtime_identity()

    def test_main_never_prints_untrusted_helper_error(self):
        writes = []
        self._configure_run(helper_runner=lambda _request, _timeout: (_ for _ in ()).throw(
            self.broker.BrokerError(SECRET_SENTINEL)
        ))
        lstat_patch, fstat_patch = self._stat_patches()
        real_write = os.write

        def capture_user_output(fd, data):
            if fd in (1, 2):
                writes.append(data)
                return len(data)
            return real_write(fd, data)

        with mock.patch.object(self.broker, "_protected_parent_chain"), lstat_patch, fstat_patch, \
             mock.patch.object(self.broker.os, "write", side_effect=capture_user_output):
            self.assertEqual(self.broker.main(), 1)
        self.assertEqual(b"".join(writes), b"backup check failed\n")
        self.assertNotIn(SECRET_SENTINEL.encode(), b"".join(writes))

    def test_state_rejects_nonempty_preprovisioned_file(self):
        self.state.write_text("tampered", encoding="ascii")
        self.broker.STATE_PATH = str(self.state)
        self.broker.STATE_GROUP = "synthetic-backup-check-group"
        self.broker._protected_parent_chain = lambda _path: None
        group_patcher = mock.patch.object(
            self.broker.grp, "getgrnam", return_value=SimpleNamespace(gr_gid=os.getgid())
        )
        group_patcher.start()
        self.addCleanup(group_patcher.stop)
        with self.assertRaises(self.broker.BrokerError):
            self.broker._consume_state()

    def test_state_rejects_wrong_permissions(self):
        os.chmod(self.state, 0o644)
        self.broker.STATE_PATH = str(self.state)
        self.broker.STATE_GROUP = "synthetic-backup-check-group"
        self.broker._protected_parent_chain = lambda _path: None
        group_patcher = mock.patch.object(
            self.broker.grp, "getgrnam", return_value=SimpleNamespace(gr_gid=os.getgid())
        )
        group_patcher.start()
        self.addCleanup(group_patcher.stop)
        with self.assertRaises(self.broker.BrokerError):
            self.broker._consume_state()

    def test_state_remains_consumed_when_fsync_fails(self):
        self.broker.STATE_PATH = str(self.state)
        self.broker.STATE_GROUP = "synthetic-backup-check-group"
        self.broker._protected_parent_chain = lambda _path: None
        group_patcher = mock.patch.object(
            self.broker.grp, "getgrnam", return_value=SimpleNamespace(gr_gid=os.getgid())
        )
        group_patcher.start()
        self.addCleanup(group_patcher.stop)
        lstat_patch, fstat_patch = self._stat_patches()
        with lstat_patch, fstat_patch, mock.patch.object(self.broker.os, "fsync", side_effect=OSError("synthetic")):
            with self.assertRaises(self.broker.BrokerError):
                self.broker._consume_state()
        self.assertEqual(self.state.read_bytes(), self.broker.CONSUMED_MARKER)

    def test_missing_endpoint_fails_before_state_is_consumed(self):
        broker = self._configure_run()
        self.broker.HELPER_PATH = str(self.root / "absent-endpoint.py")
        def read_fixture_or_protected(path, *, limit):
            if path == str(self.approval_path):
                return json.dumps(self._approval()).encode("ascii")
            return self.original_read_protected_file(path, limit=limit)

        broker._read_protected_file = read_fixture_or_protected
        broker._sha256 = self.original_sha256
        with self.assertRaises(self.broker.BrokerError):
            self.broker._validate_helper()
        self.assertEqual(self.state.read_bytes(), b"")

    def test_helper_timeout_is_reported_as_sanitized_failure(self):
        with mock.patch.object(self.broker.subprocess, "run", side_effect=subprocess.TimeoutExpired("synthetic", 1)):
            with self.assertRaises(self.broker.BrokerError):
                self.broker._run_helper(self._request(), 1)

    def test_helper_result_rejects_extra_fields_boolean_sizes_and_wrong_date(self):
        payloads = (
            {"status": "ok", "date": "2026-12-20", "release_bytes": 10, "daily_bytes": 20,
             "private": SECRET_SENTINEL},
            {"status": "ok", "date": "2026-12-20", "release_bytes": True, "daily_bytes": 20},
            {"status": "ok", "date": "2026-12-19", "release_bytes": 10, "daily_bytes": 20},
        )
        for payload in payloads:
            with self.subTest(payload=payload):
                raw = (json.dumps(payload, separators=(",", ":")) + "\n").encode("ascii")
                with self.assertRaises(self.broker.BrokerError):
                    self.broker._validate_result(raw, self.broker._due_date(NOW))

    def test_committed_endpoint_source_matches_pinned_digest_when_present(self):
        if REMOTE_PATH.exists():
            self.assertEqual(hashlib.sha256(REMOTE_PATH.read_bytes()).hexdigest(), REMOTE_SHA)


if __name__ == "__main__":
    unittest.main(verbosity=2)
