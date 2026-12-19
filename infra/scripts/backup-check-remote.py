#!/usr/bin/python3
"""Restricted SSH forced-command endpoint for one offline-approved backup check.

Deployment must provide a root-controlled, read-only grant FIFO at GRANT_FIFO_PATH.
The infrastructure owner writes one grant record and closes it when activating a
single session. A forced-command broker must also admit at most one session per
activation; this endpoint does not persist state or modify the host.
"""

from __future__ import annotations

import datetime as dt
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
REQUEST_ID = "LIFE-MP-BACKUP-RO-20261220-01"
GRANT_FIFO_PATH = "/run/life-mp/backup-check-remote.grant"
ENDPOINT_CONFIG_PATH = "/etc/life-mp/backup-check-endpoint.json"
VERIFIER_PATH = str(Path(__file__).with_name("verify-backups.py"))
VERIFIER_SHA256 = "3f7c97c472bb8044ef2c947bf1a6f5f3c63dad69248bbea7c950b5d3dd2e6a4c"
AWS_PATH = "/usr/bin/aws"
PYTHON_PATH = "/usr/bin/python3"
AWS_PROFILE = "life-mp-backup-readonly"
AWS_CONFIG_FILE = "/etc/life-mp/aws-config"
AWS_CREDENTIALS_FILE = "/etc/life-mp/aws-credentials"
RELEASE_PATH = "/var/backups/life-mp/demo-34ed8c1"
DAILY_DIR = "/var/backups/life-mp/daily"
WINDOW_SECONDS = 1800
MAX_RUNTIME_SECONDS = 120
GRANT_WAIT_SECONDS = 3
MAX_GRANT_BYTES = 256
REQUEST_TIMEOUT_SECONDS = 3

_REQUEST_RE = re.compile(rb"LIFE-MP-BACKUP-RO-20261220-01 ([0-9]{1,12}) ([0-9a-f]{64})\n\Z")
_GRANT_RE = re.compile(rb"LIFE-MP-BACKUP-RO-20261220-01 ([0-9]{1,12}) ([0-9a-f]{64})\n\Z")
_R2_ENDPOINT_RE = re.compile(r"https://[a-z0-9]{32}\.r2\.cloudflarestorage\.com\Z")
_SHA_RE = re.compile(r"[0-9a-f]{64}\Z")


class CheckError(Exception):
    """A sanitized endpoint failure."""


def parse_request(raw: bytes) -> tuple[int, str]:
    match = _REQUEST_RE.fullmatch(raw)
    if match is None:
        raise CheckError("invalid request")
    return int(match.group(1)), match.group(2).decode("ascii")


def due_daily_name(now: dt.datetime) -> str:
    current = now.astimezone(dt.timezone.utc)
    due_date = current.date()
    if (current.hour, current.minute) < (2, 30):
        due_date -= dt.timedelta(days=1)
    return f"life-mp-{due_date.isoformat()}.dump.gpg"


def _read_input() -> bytes:
    fd = sys.stdin.fileno()
    deadline = time.monotonic() + REQUEST_TIMEOUT_SECONDS
    raw = bytearray()
    while True:
        remaining = deadline - time.monotonic()
        if remaining <= 0 or not select.select([fd], [], [], remaining)[0]:
            raise CheckError("invalid request")
        chunk = os.read(fd, 1)
        if not chunk:
            break
        raw.extend(chunk)
        if len(raw) > 129:
            raise CheckError("invalid request")
    if not raw.endswith(b"\n"):
        raise CheckError("invalid request")
    try:
        bytes(raw).decode("ascii")
    except UnicodeDecodeError as exc:
        raise CheckError("invalid request") from exc
    return bytes(raw)


def _validate_root_managed_path(path: str, *, regular_file: bool) -> os.stat_result:
    target = Path(path)
    current = Path(target.anchor)
    for component in target.parts[1:-1]:
        current /= component
        info = current.lstat()
        if not stat.S_ISDIR(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
            raise CheckError("protected path unavailable")
    info = target.lstat()
    expected_kind = stat.S_ISREG if regular_file else stat.S_ISFIFO
    if not expected_kind(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o022:
        raise CheckError("protected path unavailable")
    if not regular_file and info.st_mode & 0o004:
        raise CheckError("protected path unavailable")
    return info


def _read_protected_json(path: str) -> dict[str, object]:
    try:
        info = _validate_root_managed_path(path, regular_file=True)
        flags = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
        fd = os.open(path, flags)
        with os.fdopen(fd, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if not stat.S_ISREG(opened.st_mode) or opened.st_ino != info.st_ino or opened.st_uid != 0:
                raise CheckError("protected configuration unavailable")
            raw = stream.read(4097)
        if len(raw) > 4096:
            raise CheckError("protected configuration unavailable")
        value = json.loads(raw.decode("ascii"))
        if not isinstance(value, dict):
            raise CheckError("protected configuration unavailable")
        return value
    except (OSError, UnicodeError, ValueError) as exc:
        raise CheckError("protected configuration unavailable") from exc


def _consume_grant() -> tuple[int, str]:
    try:
        info = _validate_root_managed_path(GRANT_FIFO_PATH, regular_file=False)
        if stat.S_IMODE(info.st_mode) != 0o640:
            raise CheckError("activation unavailable")
        fd = os.open(GRANT_FIFO_PATH, os.O_RDONLY | os.O_NONBLOCK | getattr(os, "O_NOFOLLOW", 0))
    except OSError as exc:
        raise CheckError("activation unavailable") from exc
    try:
        opened = os.fstat(fd)
        if not stat.S_ISFIFO(opened.st_mode) or opened.st_ino != info.st_ino or opened.st_uid != 0:
            raise CheckError("activation unavailable")
        ready, _, _ = select.select([fd], [], [], GRANT_WAIT_SECONDS)
        if not ready:
            raise CheckError("activation unavailable")
        raw = os.read(fd, MAX_GRANT_BYTES + 1)
        if len(raw) > MAX_GRANT_BYTES or _GRANT_RE.fullmatch(raw) is None:
            raise CheckError("activation unavailable")
        return int(_GRANT_RE.fullmatch(raw).group(1)), _GRANT_RE.fullmatch(raw).group(2).decode("ascii")
    except OSError as exc:
        raise CheckError("activation unavailable") from exc
    finally:
        os.close(fd)


def _self_sha256() -> str:
    digest = hashlib.sha256()
    try:
        _validate_root_managed_path(__file__, regular_file=True)
        with open(__file__, "rb") as source:
            for chunk in iter(lambda: source.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError as exc:
        raise CheckError("endpoint unavailable") from exc
    return digest.hexdigest()


def _load_endpoint() -> str:
    value = _read_protected_json(ENDPOINT_CONFIG_PATH)
    if set(value) != {"endpoint_url"}:
        raise CheckError("endpoint unavailable")
    endpoint = value.get("endpoint_url")
    if not isinstance(endpoint, str) or _R2_ENDPOINT_RE.fullmatch(endpoint) is None:
        raise CheckError("endpoint unavailable")
    return endpoint


def _remaining_seconds(deadline: float) -> float:
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise CheckError("check timed out")
    return remaining


def _check_date_boundary(due_name: str) -> None:
    if due_daily_name(dt.datetime.now(dt.timezone.utc)) != due_name:
        raise CheckError("daily date boundary crossed")


def _run_verifier(args: list[str], timeout: float, input_data: bytes | None = None) -> dict[str, object]:
    try:
        completed = subprocess.run(
            [PYTHON_PATH, "-I", "-B", VERIFIER_PATH, *args],
            input=input_data,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            timeout=timeout,
            check=False,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"},
        )
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise CheckError("backup verification failed") from exc
    if completed.returncode != 0:
        raise CheckError("backup verification failed")
    try:
        result = json.loads(completed.stdout.decode("ascii"))
    except (UnicodeError, ValueError) as exc:
        raise CheckError("backup verification failed") from exc
    if not isinstance(result, dict) or result.get("status") != "ok":
        raise CheckError("backup verification failed")
    return result


def _stream_object_to_verifier(key: str, endpoint: str, due_name: str, deadline: float) -> dict[str, object]:
    _check_date_boundary(due_name)
    if key != f"db-backups/{due_name}":
        raise CheckError("daily date boundary crossed")
    read_fd, write_fd = os.pipe()
    verifier: subprocess.Popen[bytes] | None = None
    aws: subprocess.Popen[bytes] | None = None
    try:
        verifier = subprocess.Popen(
            [PYTHON_PATH, "-I", "-B", VERIFIER_PATH, "daily", DAILY_DIR, "--r2-stdin"],
            stdin=read_fd,
            stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL,
            env={"PATH": "/usr/bin:/bin", "LC_ALL": "C"},
        )
        os.close(read_fd)
        read_fd = -1
        _check_date_boundary(due_name)
        aws = subprocess.Popen(
            [AWS_PATH, "s3api", "get-object", "--bucket", "life-mp-media", "--key", key,
             "--endpoint-url", endpoint, f"/dev/fd/{write_fd}"],
            stdin=subprocess.DEVNULL,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            env={
                "PATH": "/usr/bin:/bin",
                "LC_ALL": "C",
                "AWS_PROFILE": AWS_PROFILE,
                "AWS_CONFIG_FILE": AWS_CONFIG_FILE,
                "AWS_SHARED_CREDENTIALS_FILE": AWS_CREDENTIALS_FILE,
                "AWS_MAX_ATTEMPTS": "1",
                "AWS_EC2_METADATA_DISABLED": "true",
                "AWS_PAGER": "",
            },
            pass_fds=(write_fd,),
        )
        os.close(write_fd)
        write_fd = -1
        try:
            verifier_output, _ = verifier.communicate(timeout=_remaining_seconds(deadline))
        except subprocess.TimeoutExpired as exc:
            raise CheckError("backup verification failed") from exc
        if verifier.returncode != 0:
            raise CheckError("backup verification failed")
        try:
            aws_returncode = aws.wait(timeout=_remaining_seconds(deadline))
        except subprocess.TimeoutExpired as exc:
            raise CheckError("backup verification failed") from exc
        if aws_returncode != 0:
            raise CheckError("backup verification failed")
        try:
            result = json.loads(verifier_output.decode("ascii"))
        except (UnicodeError, ValueError) as exc:
            raise CheckError("backup verification failed") from exc
        if not isinstance(result, dict) or result.get("status") != "ok" or result.get("backup_date_utc") != due_name[8:18]:
            raise CheckError("backup verification failed")
        return result
    except OSError as exc:
        raise CheckError("backup verification failed") from exc
    finally:
        for fd in (read_fd, write_fd):
            if fd >= 0:
                os.close(fd)
        for process in (aws, verifier):
            if process is not None and process.poll() is None:
                process.kill()
                try:
                    process.wait(timeout=2)
                except subprocess.TimeoutExpired:
                    pass


def run() -> int:
    if len(sys.argv) != 1 or os.environ.get("SSH_ORIGINAL_COMMAND") != COMMAND:
        raise CheckError("request rejected")
    requested_activation, requested_sha = parse_request(_read_input())
    grant_activation, grant_sha = _consume_grant()
    now = int(time.time())
    if requested_activation != grant_activation or requested_sha != grant_sha or not _SHA_RE.fullmatch(requested_sha):
        raise CheckError("activation mismatch")
    if not requested_activation <= now < requested_activation + WINDOW_SECONDS:
        raise CheckError("activation expired")
    activation_date = dt.datetime.fromtimestamp(requested_activation, dt.timezone.utc)
    if _self_sha256() != requested_sha:
        raise CheckError("endpoint hash mismatch")
    if _verifier_hash() != VERIFIER_SHA256:
        raise CheckError("verifier hash mismatch")
    endpoint = _load_endpoint()
    start = dt.datetime.now(dt.timezone.utc)
    due_name = due_daily_name(start)
    if due_daily_name(activation_date) != due_name:
        raise CheckError("daily date changed since activation")
    deadline = time.monotonic() + min(MAX_RUNTIME_SECONDS, requested_activation + WINDOW_SECONDS - time.time())
    _check_date_boundary(due_name)
    release = _run_verifier(["release", RELEASE_PATH], _remaining_seconds(deadline))
    _check_date_boundary(due_name)
    key = f"db-backups/{due_name}"
    daily = _stream_object_to_verifier(key, endpoint, due_name, deadline)
    _check_date_boundary(due_name)
    release_bytes = release.get("size_bytes")
    daily_bytes = daily.get("size_bytes")
    if type(release_bytes) is not int or release_bytes <= 0 or type(daily_bytes) is not int or daily_bytes <= 0:
        raise CheckError("backup verification failed")
    print(json.dumps({"status": "ok", "date": due_name[8:18], "release_bytes": release_bytes, "daily_bytes": daily_bytes}, separators=(",", ":")))
    return 0


def _verifier_hash() -> str:
    digest = hashlib.sha256()
    try:
        _validate_root_managed_path(VERIFIER_PATH, regular_file=True)
        with open(VERIFIER_PATH, "rb") as verifier:
            for chunk in iter(lambda: verifier.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError as exc:
        raise CheckError("verifier unavailable") from exc
    return digest.hexdigest()


def main() -> int:
    try:
        return run()
    except Exception:
        print("backup check failed", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
