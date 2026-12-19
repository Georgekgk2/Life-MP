"""Read-only local verification for Life-MP release and daily backups."""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys


FILE_MODE = 0o600
DIR_MODE = 0o700
RESTORE_TIMEOUT_SECONDS = 30
CHUNK_SIZE = 1024 * 1024
RELEASE_DIR_RE = re.compile(r"demo-[0-9a-f]{7}\Z")
DAILY_NAME_RE = re.compile(r"life-mp-\d{4}-\d{2}-\d{2}\.dump\.gpg\Z")
CHECKSUM_NAMES = {
    "compose.before.yml",
    "runtime.before.txt",
    "environment.sha256",
    "database.dump",
}


class VerificationError(Exception):
    """A sanitized backup validation failure."""

    def __init__(self, reason: str, exit_code: int = 1):
        super().__init__(reason)
        self.exit_code = exit_code
        self.reason = reason


class UsageError(Exception):
    """An argument error without echoing untrusted command-line text."""


class RedactedArgumentParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        raise UsageError


def _mode_is(path: Path, expected: int, *, directory: bool = False) -> os.stat_result:
    try:
        info = path.lstat()
    except OSError as exc:
        raise VerificationError("required file or directory is unavailable") from exc
    kind = stat.S_IFDIR if directory else stat.S_IFREG
    if stat.S_IFMT(info.st_mode) != kind:
        raise VerificationError("unsafe file type")
    if stat.S_IMODE(info.st_mode) != expected:
        raise VerificationError("unsafe file permissions")
    return info


def _open_regular(path: Path, expected_mode: int):
    _mode_is(path, expected_mode)
    flags = os.O_RDONLY
    flags |= getattr(os, "O_NOFOLLOW", 0)
    flags |= getattr(os, "O_CLOEXEC", 0)
    try:
        fd = os.open(path, flags)
    except OSError as exc:
        raise VerificationError("file could not be opened safely") from exc
    try:
        info = os.fstat(fd)
        if not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != expected_mode:
            raise VerificationError("unsafe file type or permissions")
        return os.fdopen(fd, "rb")
    except Exception:
        os.close(fd)
        raise


def _read_manifest(directory: Path) -> str:
    with _open_regular(directory / "CHECKSUMS.sha256", FILE_MODE) as manifest:
        if os.fstat(manifest.fileno()).st_size == 0:
            raise VerificationError("checksum manifest is empty")
        try:
            raw_manifest = manifest.read(4097)
            if len(raw_manifest) > 4096:
                raise VerificationError("checksum manifest is too large")
            lines = raw_manifest.decode("ascii").splitlines()
        except (UnicodeDecodeError, OSError) as exc:
            raise VerificationError("checksum manifest is invalid") from exc

    seen: set[str] = set()
    database_digest: str | None = None
    for line in lines:
        # sha256sum's ordinary text format: digest, two spaces, filename.
        match = re.fullmatch(r"([0-9a-f]{64})  ([A-Za-z0-9._-]+)", line)
        if match is None:
            raise VerificationError("checksum manifest is invalid")
        digest, name = match.groups()
        if name not in CHECKSUM_NAMES or name in seen:
            raise VerificationError("checksum manifest contains an unknown or duplicate entry")
        seen.add(name)
        if name == "database.dump":
            database_digest = digest
    if database_digest is None:
        raise VerificationError("database checksum is missing")
    return database_digest


def _hash_file(stream) -> tuple[str, int]:
    digest = hashlib.sha256()
    size = 0
    while True:
        chunk = stream.read(CHUNK_SIZE)
        if not chunk:
            break
        digest.update(chunk)
        size += len(chunk)
    return digest.hexdigest(), size


def _safe_directory(path_arg: str, expected_name: re.Pattern[str]) -> Path:
    path = Path(os.path.abspath(path_arg))
    if not expected_name.fullmatch(path.name):
        raise VerificationError("directory name is invalid")
    current = Path(path.anchor)
    for component in path.parts[1:]:
        current /= component
        try:
            info = current.lstat()
        except OSError as exc:
            raise VerificationError("required directory is unavailable") from exc
        if stat.S_ISLNK(info.st_mode):
            raise VerificationError("symlink path component is unsafe")
        if current != path and not stat.S_ISDIR(info.st_mode):
            raise VerificationError("path component is not a directory")
    _mode_is(path, DIR_MODE, directory=True)
    return path


def _verify_release(path_arg: str) -> tuple[list[str], int]:
    directory = _safe_directory(path_arg, RELEASE_DIR_RE)
    checks = ["release_directory"]
    for marker in ("BACKUP_COMPLETE", "PROMOTION_COMPLETE"):
        with _open_regular(directory / marker, FILE_MODE):
            pass
    checks.append("completion_markers")

    expected_digest = _read_manifest(directory)
    checks.append("checksum_manifest")
    dump_path = directory / "database.dump"
    pg_restore = shutil.which("pg_restore", path=os.environ.get("PATH", "/usr/bin:/bin"))
    if pg_restore is None:
        raise VerificationError("pg_restore is unavailable", 2)
    with _open_regular(dump_path, FILE_MODE) as dump:
        dump_info = os.fstat(dump.fileno())
        if dump_info.st_size <= 0:
            raise VerificationError("database dump is empty")
        actual_digest, _ = _hash_file(dump)
        if actual_digest != expected_digest:
            raise VerificationError("database dump checksum does not match")
        checks.append("database_checksum")
        dump.seek(0)
        try:
            result = subprocess.run(
                [pg_restore, "-l"],
                stdin=dump,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=RESTORE_TIMEOUT_SECONDS,
                check=False,
                env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "LC_ALL": "C"},
            )
        except OSError as exc:
            raise VerificationError("pg_restore could not be started", 2) from exc
        except subprocess.TimeoutExpired as exc:
            raise VerificationError("pg_restore could not verify the dump") from exc
    if result.returncode != 0:
        raise VerificationError("pg_restore rejected the dump")
    checks.append("pg_restore_list")
    return checks, dump_info.st_size


def _expected_daily_name(now: dt.datetime | None = None) -> str:
    current = now or dt.datetime.now(dt.timezone.utc)
    current = current.astimezone(dt.timezone.utc)
    due_date = current.date()
    if (current.hour, current.minute) < (2, 30):
        due_date -= dt.timedelta(days=1)
    return f"life-mp-{due_date.isoformat()}.dump.gpg"


def _verify_daily(path_arg: str) -> tuple[list[str], str, int]:
    directory = _safe_directory(path_arg, re.compile(r".+"))
    checks = ["daily_directory"]
    expected_name = _expected_daily_name()
    if not DAILY_NAME_RE.fullmatch(expected_name):
        raise VerificationError("expected daily backup name is invalid")
    local_path = directory / expected_name
    with _open_regular(local_path, FILE_MODE) as local:
        if os.fstat(local.fileno()).st_size <= 0:
            raise VerificationError("daily backup is empty")
        local_digest, local_size = _hash_file(local)
    checks.append("daily_file")

    if sys.stdin.isatty():
        raise VerificationError("R2 ciphertext input is unavailable")
    try:
        digest = hashlib.sha256()
        remote_size = 0
        while remote_size <= local_size:
            chunk = sys.stdin.buffer.read(min(CHUNK_SIZE, local_size + 1 - remote_size))
            if not chunk:
                break
            remote_size += len(chunk)
            digest.update(chunk)
        remote_digest = digest.hexdigest()
    except OSError as exc:
        raise VerificationError("R2 ciphertext input could not be read") from exc
    if remote_size <= 0:
        raise VerificationError("R2 ciphertext input is empty")
    if (remote_digest, remote_size) != (local_digest, local_size):
        raise VerificationError("daily and R2 ciphertext do not match")
    checks.append("r2_ciphertext_match")
    return checks, expected_name[8:18], local_size


def main(argv: list[str] | None = None) -> int:
    parser = RedactedArgumentParser(description="Read-only Life-MP backup verifier", allow_abbrev=False)
    subparsers = parser.add_subparsers(dest="mode", required=True)
    release = subparsers.add_parser("release", allow_abbrev=False)
    release.add_argument("path")
    daily = subparsers.add_parser("daily", allow_abbrev=False)
    daily.add_argument("path")
    daily.add_argument("--r2-stdin", action="store_true", required=True)
    try:
        args = parser.parse_args(argv)
    except UsageError:
        print(json.dumps({
            "mode": "unknown",
            "status": "failed",
            "checks": [],
            "reason": "invalid arguments",
        }, separators=(",", ":")))
        return 2

    try:
        if args.mode == "release":
            checks, size = _verify_release(args.path)
            details = {"size_bytes": size}
        else:
            checks, backup_date, size = _verify_daily(args.path)
            details = {"backup_date_utc": backup_date, "size_bytes": size}
        status, code = "ok", 0
        reason = None
    except VerificationError as exc:
        checks, status, code, details, reason = [], "failed", exc.exit_code, {}, exc.reason
    except (OSError, ValueError):
        checks, status, code, details, reason = [], "failed", 2, {}, "operational error"
    result = {"mode": args.mode, "status": status, "checks": checks}
    if status == "ok":
        result.update(details)
        result["reason"] = "verified"
    else:
        result["reason"] = reason
    print(json.dumps(result, separators=(",", ":")))
    return code


if __name__ == "__main__":
    raise SystemExit(main())
