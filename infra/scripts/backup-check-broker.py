#!/usr/bin/python3
"""Single-use forced-command broker for the pinned backup-check endpoint.

Provision the approval and empty state file out of band. The only persistent
write performed here is the consumed marker in the pre-provisioned state file.
The endpoint keeps its separate owner-controlled grant FIFO gate.
"""

from __future__ import annotations

import datetime as dt
import fcntl
import grp
import hashlib
import json
import os
from pathlib import Path
import re
import select
import stat
import subprocess
import sys
import time


COMMAND = "life-mp-backup-check-v1"
GRANT_ID = "LIFE-MP-BACKUP-RO-20261220-01"
APPROVAL_PATH = "/etc/life-mp/backup-check-session.json"
STATE_DIRECTORY = "/var/lib/life-mp/backup-check"
STATE_PATH = f"{STATE_DIRECTORY}/{GRANT_ID}.spent"
HELPER_PATH = "/usr/local/lib/life-mp/backup-check-remote.py"
PYTHON_PATH = "/usr/bin/python3"
PINNED_REMOTE_SHA256 = "60b31a066296193bbedc8ea7c47a23edeb4a3085aa9385b182f1c2c2d30a442a"
SCOPE_SHA256 = "17b3922fe00914d27f04f7491ccc77a8c2daf910fde03e316e784c47cb06d825"
STATE_GROUP = "life-mp-backup-check"
WINDOW_SECONDS = 1800
MAX_REQUEST_BYTES = 160
REQUEST_TIMEOUT_SECONDS = 3
MAX_APPROVAL_BYTES = 4096
MAX_RESULT_BYTES = 4096
MAX_HELPER_SECONDS = 120
CONSUMED_MARKER = b"consumed\n"
MAX_BACKUP_SIZE = 1 << 50

_REQUEST_RE = re.compile(
    rb"LIFE-MP-BACKUP-RO-20261220-01 ([1-9][0-9]{0,11}) ([0-9a-f]{64})\n\Z"
)
_SHA_RE = re.compile(r"[0-9a-f]{64}\Z")
_DATE_RE = re.compile(r"[0-9]{4}-[0-9]{2}-[0-9]{2}\Z")


class BrokerError(Exception):
    """A failure that is safe to report without untrusted details."""


def _unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result: dict[str, object] = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate key")
        result[key] = value
    return result


def _protected_parent_chain(path: str) -> None:
    target = Path(path).absolute()
    current = Path(target.anchor)
    for component in target.parts[1:-1]:
        current /= component
        info = current.lstat()
        if (not stat.S_ISDIR(info.st_mode) or stat.S_ISLNK(info.st_mode)
                or info.st_uid != 0 or info.st_mode & 0o022):
            raise BrokerError("protected path unavailable")


def _read_protected_file(path: str, *, limit: int) -> bytes:
    _protected_parent_chain(path)
    try:
        before = os.lstat(path)
        if (not stat.S_ISREG(before.st_mode) or stat.S_ISLNK(before.st_mode)
                or before.st_uid != 0 or before.st_mode & 0o022 or before.st_nlink != 1):
            raise BrokerError("protected file unavailable")
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
        fd = os.open(path, flags)
        with os.fdopen(fd, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if (not stat.S_ISREG(opened.st_mode) or opened.st_ino != before.st_ino
                    or opened.st_dev != before.st_dev or opened.st_uid != 0):
                raise BrokerError("protected file changed")
            data = stream.read(limit + 1)
    except BrokerError:
        raise
    except (OSError, ValueError) as exc:
        raise BrokerError("protected file unavailable") from exc
    if len(data) > limit:
        raise BrokerError("protected file too large")
    return data


def _sha256(path: str) -> str:
    digest = hashlib.sha256()
    try:
        data = _read_protected_file(path, limit=16 * 1024 * 1024)
    except BrokerError:
        raise
    digest.update(data)
    return digest.hexdigest()


def _read_request() -> tuple[bytes, int, str]:
    fd = sys.stdin.fileno()
    deadline = time.monotonic() + REQUEST_TIMEOUT_SECONDS
    raw = bytearray()
    while len(raw) <= MAX_REQUEST_BYTES:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([fd], [], [], remaining)[0]:
            raise BrokerError("request rejected")
        chunk = os.read(fd, 1)
        if not chunk:
            break
        raw.extend(chunk)
    request = bytes(raw)
    if len(request) > MAX_REQUEST_BYTES:
        raise BrokerError("request rejected")
    match = _REQUEST_RE.fullmatch(request)
    if match is None:
        raise BrokerError("request rejected")
    return request, int(match.group(1)), match.group(2).decode("ascii")


def _due_date(timestamp: int) -> dt.date:
    instant = dt.datetime.fromtimestamp(timestamp, dt.timezone.utc)
    due = instant.date()
    if (instant.hour, instant.minute) < (2, 30):
        due -= dt.timedelta(days=1)
    return due


def _read_approval() -> dict[str, object]:
    raw = _read_protected_file(APPROVAL_PATH, limit=MAX_APPROVAL_BYTES)
    try:
        value = json.loads(raw.decode("ascii"), object_pairs_hook=_unique_object)
    except (UnicodeDecodeError, ValueError) as exc:
        raise BrokerError("approval unavailable") from exc
    expected_fields = {"grant_id", "activated_at_unix", "remote_sha256", "broker_sha256", "scope_sha256"}
    if not isinstance(value, dict) or set(value) != expected_fields:
        raise BrokerError("approval unavailable")
    activated = value["activated_at_unix"]
    if isinstance(activated, bool) or not isinstance(activated, int) or activated <= 0:
        raise BrokerError("approval unavailable")
    if (value["grant_id"] != GRANT_ID
            or value["remote_sha256"] != PINNED_REMOTE_SHA256
            or value["scope_sha256"] != SCOPE_SHA256
            or not isinstance(value["broker_sha256"], str)
            or _SHA_RE.fullmatch(value["broker_sha256"]) is None):
        raise BrokerError("approval does not match pinned scope")
    return value


def _validate_activation(activation: int, approval: dict[str, object], now: int) -> None:
    if activation != approval["activated_at_unix"] or activation > now or now - activation >= WINDOW_SECONDS:
        raise BrokerError("activation unavailable")
    try:
        if _due_date(activation) != _due_date(now):
            raise BrokerError("daily date boundary crossed")
    except (OverflowError, OSError, ValueError) as exc:
        raise BrokerError("activation unavailable") from exc


def _validate_runtime_identity() -> None:
    if os.geteuid() == 0 or any(os.isatty(fd) for fd in (0, 1, 2)) or os.environ.get("SSH_TTY"):
        raise BrokerError("request rejected")
    if len(sys.argv) != 1 or os.environ.get("SSH_ORIGINAL_COMMAND") != COMMAND:
        raise BrokerError("request rejected")


def _validate_helper() -> None:
    if _sha256(HELPER_PATH) != PINNED_REMOTE_SHA256:
        raise BrokerError("endpoint unavailable")


def _consume_state() -> int:
    _protected_parent_chain(STATE_PATH)
    try:
        group_gid = grp.getgrnam(STATE_GROUP).gr_gid
        info = os.lstat(STATE_PATH)
        if (not stat.S_ISREG(info.st_mode) or stat.S_ISLNK(info.st_mode)
                or info.st_uid != 0 or info.st_gid != group_gid
                or stat.S_IMODE(info.st_mode) != 0o660 or info.st_nlink != 1 or info.st_size != 0):
            raise BrokerError("single-use state unavailable")
        flags = os.O_RDWR | os.O_APPEND | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
        fd = os.open(STATE_PATH, flags)
        keep_open = False
        try:
            opened = os.fstat(fd)
            if (not stat.S_ISREG(opened.st_mode) or opened.st_ino != info.st_ino
                    or opened.st_dev != info.st_dev or opened.st_uid != 0
                    or opened.st_gid != group_gid or opened.st_size != 0):
                raise BrokerError("single-use state unavailable")
            try:
                fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError as exc:
                raise BrokerError("single-use state unavailable") from exc
            if os.fstat(fd).st_size != 0:
                raise BrokerError("single-use state already consumed")
            written = 0
            while written < len(CONSUMED_MARKER):
                count = os.write(fd, CONSUMED_MARKER[written:])
                if count <= 0:
                    raise BrokerError("single-use state unavailable")
                written += count
            os.fsync(fd)
            keep_open = True
            return fd
        finally:
            if not keep_open:
                os.close(fd)
    except BrokerError:
        raise
    except (OSError, KeyError) as exc:
        raise BrokerError("single-use state unavailable") from exc


def _validate_result(raw: bytes, expected_date: dt.date) -> bytes:
    if len(raw) > MAX_RESULT_BYTES or not raw.endswith(b"\n") or raw.count(b"\n") != 1:
        raise BrokerError("backup check failed")
    try:
        result = json.loads(raw.decode("ascii"), object_pairs_hook=_unique_object)
    except (UnicodeDecodeError, ValueError) as exc:
        raise BrokerError("backup check failed") from exc
    if (not isinstance(result, dict)
            or set(result) != {"status", "date", "release_bytes", "daily_bytes"}
            or result["status"] != "ok"
            or not isinstance(result["date"], str)
            or _DATE_RE.fullmatch(result["date"]) is None):
        raise BrokerError("backup check failed")
    try:
        parsed_date = dt.date.fromisoformat(result["date"])
    except ValueError as exc:
        raise BrokerError("backup check failed") from exc
    if parsed_date != expected_date:
        raise BrokerError("backup check failed")
    for field in ("release_bytes", "daily_bytes"):
        value = result[field]
        if isinstance(value, bool) or not isinstance(value, int) or not (0 < value <= MAX_BACKUP_SIZE):
            raise BrokerError("backup check failed")
    clean = {
        "status": "ok",
        "date": parsed_date.isoformat(),
        "release_bytes": result["release_bytes"],
        "daily_bytes": result["daily_bytes"],
    }
    return (json.dumps(clean, separators=(",", ":")) + "\n").encode("ascii")


def _run_helper(request: bytes, timeout: int) -> bytes:
    try:
        completed = subprocess.run(
            [PYTHON_PATH, "-I", "-B", HELPER_PATH],
            input=request,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
            check=False,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C", "SSH_ORIGINAL_COMMAND": COMMAND},
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise BrokerError("backup check failed") from exc
    if completed.returncode != 0:
        raise BrokerError("backup check failed")
    return completed.stdout


def run() -> int:
    _validate_runtime_identity()
    request, activation, remote_sha = _read_request()
    if remote_sha != PINNED_REMOTE_SHA256:
        raise BrokerError("request rejected")
    approval = _read_approval()
    now = int(time.time())
    _validate_activation(activation, approval, now)
    if _sha256(__file__) != approval["broker_sha256"]:
        raise BrokerError("broker hash mismatch")
    _validate_helper()
    expected_date = _due_date(now)
    state_fd = _consume_state()
    try:
        handoff_at = int(time.time())
        _validate_activation(activation, approval, handoff_at)
        if _due_date(handoff_at) != expected_date:
            raise BrokerError("daily date boundary crossed")
        raw_result = _run_helper(request, min(MAX_HELPER_SECONDS, WINDOW_SECONDS - (handoff_at - activation)))
        completed_at = int(time.time())
        _validate_activation(activation, approval, completed_at)
        if _due_date(completed_at) != expected_date:
            raise BrokerError("daily date boundary crossed")
        clean_result = _validate_result(raw_result, expected_date)
        os.write(sys.stdout.fileno(), clean_result)
        return 0
    finally:
        os.close(state_fd)


def main() -> int:
    try:
        return run()
    except Exception:
        try:
            os.write(sys.stderr.fileno(), b"backup check failed\n")
        except OSError:
            pass
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
