#!/usr/bin/env python3
"""Run the single explicitly activated, read-only backup check."""

from __future__ import annotations

import datetime as dt
import base64
import hashlib
import json
import os
from pathlib import Path
import re
import selectors
import signal
import stat
import subprocess
import sys
import time


def _operator_path(path: Path) -> Path:
    """Map logical operator paths to physical macOS locations without resolving aliases."""
    if sys.platform != "darwin":
        return path
    parts = path.parts
    if len(parts) >= 2 and parts[0] == "/" and parts[1] in {"etc", "var"}:
        return Path("/private", *parts[1:])
    return path


GRANT_ID = "LIFE-MP-BACKUP-RO-20261220-01"
HOST = "34.139.21.224"
SSH_USER = "life-mp-backup-check"
REMOTE_COMMAND = "life-mp-backup-check-v1"
POLICY_PATH = Path(__file__).resolve().parents[1] / "backup-check-policy.json"
LOGICAL_APPROVAL_PATH = Path("/etc/life-mp/backup-check-approval.json")
LOGICAL_KNOWN_HOSTS_PATH = Path("/etc/life-mp/backup-check-known_hosts")
LOGICAL_IDENTITY_PATH = Path("/etc/life-mp/backup-check_id_ed25519")
LOGICAL_RECEIPT_DIRECTORY = Path("/var/lib/life-mp/backup-check")
APPROVAL_PATH = _operator_path(LOGICAL_APPROVAL_PATH)
KNOWN_HOSTS_PATH = _operator_path(LOGICAL_KNOWN_HOSTS_PATH)
IDENTITY_PATH = _operator_path(LOGICAL_IDENTITY_PATH)
RECEIPT_DIRECTORY = _operator_path(LOGICAL_RECEIPT_DIRECTORY)
RECEIPT_NAME = "attempt." + GRANT_ID
REMOTE_SCRIPT_PATH = Path(__file__).resolve().with_name("backup-check-remote.py")
VERIFIER_PATH = Path(__file__).resolve().with_name("verify-backups.py")
DEPLOYMENT_POLICY_PATH = Path(__file__).resolve().parents[1] / "deployment-policy.json"
PINNED_REMOTE_SHA256 = "60b31a066296193bbedc8ea7c47a23edeb4a3085aa9385b182f1c2c2d30a442a"
PINNED_VERIFIER_SHA256 = "3f7c97c472bb8044ef2c947bf1a6f5f3c63dad69248bbea7c950b5d3dd2e6a4c"
PINNED_SCOPE_SHA256 = "17b3922fe00914d27f04f7491ccc77a8c2daf910fde03e316e784c47cb06d825"
PINNED_DEPLOYMENT_POLICY_SHA256 = "d91662ef3517f13d695aa3bbebd802e808fdc2287bf54b71991388cfa1361378"
POLICY_SCHEMA = "life-mp.backup-check-client-policy/v1"
APPROVAL_SCHEMA = "life-mp.backup-check-operator-approval/v1"
MAX_APPROVAL_BYTES = 8192
MAX_REMOTE_BYTES = 4096
MAX_ATTEMPT_AGE = 1800
MAX_DEADLINE = 120
HEX_SHA256 = re.compile(r"[0-9a-f]{64}\Z")
DATE = re.compile(r"\d{4}-\d{2}-\d{2}\Z")


class ClientError(Exception):
    """Safe, user-facing failure with no untrusted text."""

    def __init__(self, reason: str):
        super().__init__(reason)
        self.reason = reason


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError as exc:
        raise ClientError("pinned file unavailable") from exc
    return digest.hexdigest()


def _client_sha256() -> str:
    return _sha256(Path(__file__).resolve())


def _expected_policy() -> dict:
    return {
        "schema": POLICY_SCHEMA,
        "grant_id": GRANT_ID,
        "grant_state": "inactive_pending_route",
        "host": HOST,
        "user": SSH_USER,
        "remote_command": REMOTE_COMMAND,
        "remote_script": {"path": "infra/scripts/backup-check-remote.py", "sha256": PINNED_REMOTE_SHA256},
        "verifier": {"path": "infra/scripts/verify-backups.py", "sha256": PINNED_VERIFIER_SHA256},
        "scope_sha256": PINNED_SCOPE_SHA256,
        "deployment_policy_sha256": PINNED_DEPLOYMENT_POLICY_SHA256,
        "attempt": {"count": 1, "expires_after_seconds": MAX_ATTEMPT_AGE, "deadline_seconds": MAX_DEADLINE},
        "operator_files": {
            "approval": str(LOGICAL_APPROVAL_PATH),
            "known_hosts": str(LOGICAL_KNOWN_HOSTS_PATH),
            "identity": str(LOGICAL_IDENTITY_PATH),
            "receipt_directory": str(LOGICAL_RECEIPT_DIRECTORY),
        },
        "client_sha256": _client_sha256(),
    }


def _load_policy() -> dict:
    try:
        raw = POLICY_PATH.read_bytes()
        policy = json.loads(raw.decode("ascii"), object_pairs_hook=_unique_object)
    except (OSError, UnicodeDecodeError, ValueError) as exc:
        raise ClientError("policy unavailable or invalid") from exc
    if not isinstance(policy, dict) or not _strict_equal(policy, _expected_policy()):
        raise ClientError("policy does not match the pinned scope")
    if _sha256(REMOTE_SCRIPT_PATH) != PINNED_REMOTE_SHA256:
        raise ClientError("remote helper hash mismatch")
    if _sha256(VERIFIER_PATH) != PINNED_VERIFIER_SHA256:
        raise ClientError("verifier hash mismatch")
    if _sha256(DEPLOYMENT_POLICY_PATH) != PINNED_DEPLOYMENT_POLICY_SHA256:
        raise ClientError("deployment policy hash mismatch")
    return policy


def _read_root_file(path: Path, *, exact_mode: int | None = None, max_bytes: int = MAX_APPROVAL_BYTES,
                    nonwritable: bool = True) -> bytes:
    try:
        before = path.lstat()
        if not stat.S_ISREG(before.st_mode) or before.st_uid != 0 or before.st_mode & 0o022:
            raise ClientError("operator file is not safely provisioned")
        if nonwritable and before.st_mode & 0o222:
            raise ClientError("operator file is writable")
        if exact_mode is not None and stat.S_IMODE(before.st_mode) != exact_mode:
            raise ClientError("operator file permissions are invalid")
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
        fd = os.open(path, flags)
        with os.fdopen(fd, "rb") as stream:
            after = os.fstat(stream.fileno())
            if not stat.S_ISREG(after.st_mode) or after.st_uid != 0 or stat.S_IMODE(after.st_mode) != stat.S_IMODE(before.st_mode):
                raise ClientError("operator file changed while opening")
            data = stream.read(max_bytes + 1)
    except ClientError:
        raise
    except OSError as exc:
        raise ClientError("operator file unavailable") from exc
    if len(data) > max_bytes:
        raise ClientError("operator file is too large")
    return data


def _strict_equal(actual, expected) -> bool:
    if type(actual) is not type(expected):
        return False
    if isinstance(expected, dict):
        return actual.keys() == expected.keys() and all(_strict_equal(actual[key], value) for key, value in expected.items())
    if isinstance(expected, list):
        return len(actual) == len(expected) and all(_strict_equal(a, b) for a, b in zip(actual, expected))
    return actual == expected


def _validate_parent_chain(path: Path) -> None:
    absolute = path.absolute()
    current = Path(absolute.anchor)
    for component in absolute.parts[1:-1]:
        current /= component
        try:
            info = current.lstat()
        except OSError as exc:
            raise ClientError("operator path parent unavailable") from exc
        if not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise ClientError("operator path parent is unsafe")


def _read_approval(policy: dict) -> dict:
    _validate_parent_chain(APPROVAL_PATH)
    raw = _read_root_file(APPROVAL_PATH)
    try:
        approval = json.loads(raw.decode("ascii"), object_pairs_hook=_unique_object)
    except (UnicodeDecodeError, ValueError) as exc:
        raise ClientError("operator approval is invalid") from exc
    expected = {
        "schema": APPROVAL_SCHEMA,
        "grant_id": GRANT_ID,
        "client_sha256": _client_sha256(),
        "remote_sha256": policy["remote_script"]["sha256"],
        "verifier_sha256": policy["verifier"]["sha256"],
        "scope_sha256": policy["scope_sha256"],
    }
    if not isinstance(approval, dict) or set(approval) != set(expected) | {"activated_at_unix"}:
        raise ClientError("operator approval is invalid")
    activated_at = approval.get("activated_at_unix")
    if isinstance(activated_at, bool) or not isinstance(activated_at, int) or activated_at <= 0:
        raise ClientError("operator approval timestamp is invalid")
    if any(approval.get(key) != value for key, value in expected.items()):
        raise ClientError("operator approval does not match pinned scope")
    now = int(time.time())
    if activated_at > now or now - activated_at >= MAX_ATTEMPT_AGE:
        raise ClientError("operator approval is outside its active window")
    return approval


def _validate_secure_transport_files() -> None:
    _validate_parent_chain(KNOWN_HOSTS_PATH)
    _validate_parent_chain(IDENTITY_PATH)
    known_hosts = _read_root_file(KNOWN_HOSTS_PATH, max_bytes=65536)
    entries = []
    try:
        for line in known_hosts.decode("ascii").splitlines():
            if not line or line.startswith("#"):
                continue
            fields = line.split()
            if len(fields) != 3 or fields[0] != HOST:
                raise ClientError("known-hosts file contains an unexpected entry")
            key = base64.b64decode(fields[2], validate=True)
            if not re.fullmatch(r"[A-Za-z0-9@._+-]+", fields[1]) or not key:
                raise ClientError("known-hosts pin is invalid")
            entries.append((fields[1], key))
    except (UnicodeDecodeError, ValueError) as exc:
        raise ClientError("known-hosts pin is invalid") from exc
    if len(entries) != 1:
        raise ClientError("known-hosts pin is missing or ambiguous")
    try:
        identity = IDENTITY_PATH.lstat()
    except OSError as exc:
        raise ClientError("SSH identity unavailable") from exc
    if not stat.S_ISREG(identity.st_mode) or identity.st_uid != os.geteuid() or stat.S_IMODE(identity.st_mode) != 0o600:
        raise ClientError("SSH identity permissions are invalid")


def _receipt_directory_is_safe(path: Path) -> None:
    _validate_parent_chain(path)
    try:
        info = path.lstat()
    except OSError as exc:
        raise ClientError("pre-provisioned receipt directory unavailable") from exc
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
        raise ClientError("pre-provisioned receipt directory is unsafe")


def _consume_attempt(approval: dict) -> Path:
    _receipt_directory_is_safe(RECEIPT_DIRECTORY)
    receipt = RECEIPT_DIRECTORY / RECEIPT_NAME
    payload = json.dumps({"grant_id": GRANT_ID, "activated_at_unix": approval["activated_at_unix"]}, separators=(",", ":")).encode("ascii") + b"\n"
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(receipt, flags, 0o600)
        with os.fdopen(fd, "wb") as stream:
            stream.write(payload)
            stream.flush()
            os.fsync(stream.fileno())
    except FileExistsError as exc:
        raise ClientError("single attempt already consumed") from exc
    except OSError as exc:
        raise ClientError("single attempt could not be consumed") from exc
    return receipt


def _expected_backup_date(when: dt.datetime) -> str:
    utc = when.astimezone(dt.timezone.utc)
    due = utc.date()
    if (utc.hour, utc.minute, utc.second) < (2, 30, 0):
        due -= dt.timedelta(days=1)
    return due.isoformat()


def _parse_remote_result(data: bytes, expected_date: str) -> dict:
    if len(data) > MAX_REMOTE_BYTES or not data.endswith(b"\n") or data.count(b"\n") != 1:
        raise ClientError("remote result is invalid")
    try:
        result = json.loads(data.decode("ascii"), object_pairs_hook=_unique_object)
    except (UnicodeDecodeError, ValueError) as exc:
        raise ClientError("remote result is invalid") from exc
    if not isinstance(result, dict) or set(result) != {"status", "date", "release_bytes", "daily_bytes"}:
        raise ClientError("remote result is invalid")
    if result["status"] != "ok" or not isinstance(result["date"], str) or not DATE.fullmatch(result["date"]):
        raise ClientError("remote verification failed")
    try:
        dt.date.fromisoformat(result["date"])
    except ValueError as exc:
        raise ClientError("remote result is invalid") from exc
    if result["date"] != expected_date:
        raise ClientError("remote backup date is not current")
    for key in ("release_bytes", "daily_bytes"):
        if isinstance(result[key], bool) or not isinstance(result[key], int) or result[key] <= 0:
            raise ClientError("remote result is invalid")
    return result


def _unique_object(pairs: list[tuple[str, object]]) -> dict:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate JSON key")
        result[key] = value
    return result


def _run_ssh(policy: dict, approval: dict, deadline_seconds: int) -> bytes:
    activation = approval["activated_at_unix"]
    request = f"{GRANT_ID} {activation} {policy['remote_script']['sha256']}\n".encode("ascii")
    target = f"{SSH_USER}@{HOST}"
    argv = [
        "/usr/bin/ssh", "-F", "/dev/null", "-T", "-p", "22",
        "-o", "BatchMode=yes", "-o", "IdentitiesOnly=yes", "-i", str(IDENTITY_PATH),
        "-o", "IdentityAgent=none", "-o", "StrictHostKeyChecking=yes", "-o", "UpdateHostKeys=no",
        "-o", f"UserKnownHostsFile={KNOWN_HOSTS_PATH}", "-o", "GlobalKnownHostsFile=/dev/null",
        "-o", "ForwardAgent=no", "-o", "ClearAllForwardings=yes", "-o", "PermitLocalCommand=no",
        "-o", "ProxyCommand=none", "-o", "ProxyJump=none", "-o", "ControlMaster=no",
        "-o", "ControlPath=none", "-o", "ControlPersist=no", "-o", "RequestTTY=no",
        "-o", "ConnectTimeout=15", "-o", "ServerAliveInterval=5", "-o", "ServerAliveCountMax=3",
        target, REMOTE_COMMAND,
    ]
    try:
        process = subprocess.Popen(argv, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                                   env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"}, close_fds=True,
                                   start_new_session=True)
    except OSError as exc:
        raise ClientError("SSH transport unavailable") from exc
    assert process.stdin and process.stdout and process.stderr
    selector = selectors.DefaultSelector()
    output = bytearray()
    remaining = memoryview(request)
    try:
        os.set_blocking(process.stdin.fileno(), False)
        os.set_blocking(process.stdout.fileno(), False)
        os.set_blocking(process.stderr.fileno(), False)
        selector.register(process.stdin, selectors.EVENT_WRITE, "stdin")
        selector.register(process.stdout, selectors.EVENT_READ, "stdout")
        selector.register(process.stderr, selectors.EVENT_READ, "stderr")
        deadline = time.monotonic() + deadline_seconds
        while selector.get_map():
            timeout = deadline - time.monotonic()
            if timeout <= 0:
                raise ClientError("remote check timed out")
            for key, _ in selector.select(timeout):
                if key.data == "stdin":
                    if not remaining:
                        selector.unregister(key.fileobj)
                        key.fileobj.close()
                        continue
                    try:
                        written = os.write(key.fileobj.fileno(), remaining)
                        remaining = remaining[written:]
                    except BrokenPipeError:
                        selector.unregister(key.fileobj)
                        key.fileobj.close()
                else:
                    try:
                        chunk = os.read(key.fileobj.fileno(), 8192)
                    except OSError:
                        chunk = b""
                    if not chunk:
                        selector.unregister(key.fileobj)
                        key.fileobj.close()
                    elif key.data == "stdout":
                        output.extend(chunk)
                        if len(output) > MAX_REMOTE_BYTES:
                            raise ClientError("remote result is too large")
        wait_left = max(0.0, deadline - time.monotonic())
        try:
            status = process.wait(timeout=wait_left)
        except subprocess.TimeoutExpired as exc:
            raise ClientError("remote check timed out") from exc
        if status != 0:
            raise ClientError("remote check failed")
        return bytes(output)
    except ClientError:
        _terminate_process(process)
        raise
    finally:
        selector.close()
        _terminate_process(process)
        for stream in (process.stdin, process.stdout, process.stderr):
            try:
                stream.close()
            except OSError:
                pass


def _emit(status: str, reason: str, result: dict | None = None) -> int:
    payload = {"status": status, "reason": reason}
    if result is not None:
        payload.update({"date": result["date"], "release_bytes": result["release_bytes"], "daily_bytes": result["daily_bytes"]})
    print(json.dumps(payload, separators=(",", ":")))
    return 0 if status == "ok" else 1


def _terminate_process(process: subprocess.Popen) -> None:
    if process.poll() is None:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except OSError:
            pass
        process.wait()


def main(argv: list[str] | None = None) -> int:
    arguments = sys.argv[1:] if argv is None else argv
    if arguments == ["--check-policy"]:
        try:
            _load_policy()
        except ClientError as exc:
            return _emit("failed", exc.reason)
        return _emit("ok", "policy_valid")
    if arguments:
        return _emit("failed", "invalid_arguments")
    try:
        policy = _load_policy()
        approval = _read_approval(policy)
        _validate_secure_transport_files()
        activation_time = dt.datetime.fromtimestamp(approval["activated_at_unix"], dt.timezone.utc)
        expected_at_activation = _expected_backup_date(activation_time)
        remaining_activation = MAX_ATTEMPT_AGE - (int(time.time()) - approval["activated_at_unix"])
        deadline = min(MAX_DEADLINE, remaining_activation)
        if deadline <= 0:
            raise ClientError("operator approval expired")
        if _expected_backup_date(dt.datetime.now(dt.timezone.utc)) != expected_at_activation:
            raise ClientError("backup due date changed before check")
        _consume_attempt(approval)
        raw = _run_ssh(policy, approval, deadline)
        completed = dt.datetime.now(dt.timezone.utc)
        if int(completed.timestamp()) - approval["activated_at_unix"] >= MAX_ATTEMPT_AGE:
            raise ClientError("operator approval expired during check")
        expected_at_completion = _expected_backup_date(completed)
        if expected_at_activation != expected_at_completion:
            raise ClientError("backup due date changed during check")
        result = _parse_remote_result(raw, expected_at_completion)
    except ClientError as exc:
        return _emit("failed", exc.reason)
    except (OSError, ValueError, OverflowError):
        return _emit("failed", "operational_error")
    return _emit("ok", "verified", result)


if __name__ == "__main__":
    raise SystemExit(main())
