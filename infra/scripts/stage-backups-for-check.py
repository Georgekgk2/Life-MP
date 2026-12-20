#!/usr/bin/python3
"""Copy only approved backup inputs into the short-lived private runtime tree."""

from __future__ import annotations

import datetime as dt
import json
import os
from pathlib import Path
import pwd
import re
import stat
import sys


SOURCE_ROOT = Path("/var/backups/life-mp")
RELEASE_DESCRIPTOR = Path("/etc/life-mp/backup-check-release.json")
STAGING_ROOT = Path("/run/life-mp-backup-stage")
SERVICE_USER = "life-mp-backup-check"
MAX_FILE_BYTES = 1024**3
MAX_TOTAL_STAGED_BYTES = 2 * 1024**3
RELEASE_RE = re.compile(r"/var/backups/life-mp/(demo-[0-9a-f]{7})\Z")
DAILY_RE = re.compile(r"life-mp-\d{4}-\d{2}-\d{2}\.dump\.gpg\Z")
RELEASE_FILES = ("BACKUP_COMPLETE", "PROMOTION_COMPLETE", "CHECKSUMS.sha256", "database.dump")
DIR_FLAGS = os.O_RDONLY | getattr(os, "O_DIRECTORY", 0) | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)
FILE_FLAGS = os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0)


class StageError(Exception):
    """A sanitized stage failure."""


def _due_daily_name(now: dt.datetime) -> str:
    current = now.astimezone(dt.timezone.utc)
    date = current.date()
    if (current.hour, current.minute) < (2, 30):
        date -= dt.timedelta(days=1)
    return f"life-mp-{date.isoformat()}.dump.gpg"


def _open_directory_chain(path: Path, *, trusted: bool) -> int:
    """Open every component without following links; trusted parents must be root-owned."""
    parts = path.absolute().parts
    fd = os.open(parts[0], DIR_FLAGS)
    try:
        for index, part in enumerate(parts[1:]):
            next_fd = os.open(part, DIR_FLAGS, dir_fd=fd)
            info = os.fstat(next_fd)
            final = index == len(parts[1:]) - 1
            if not stat.S_ISDIR(info.st_mode) or (trusted and not final
                    and (info.st_uid != 0 or info.st_mode & 0o022)):
                os.close(next_fd)
                raise StageError("protected directory unavailable")
            os.close(fd)
            fd = next_fd
        return fd
    except Exception:
        os.close(fd)
        raise


def _open_child_directory(parent_fd: int, name: str, owner_uid: int, expected_mode: int) -> int:
    try:
        fd = os.open(name, DIR_FLAGS, dir_fd=parent_fd)
        info = os.fstat(fd)
        if (not stat.S_ISDIR(info.st_mode) or stat.S_IMODE(info.st_mode) != expected_mode
                or info.st_uid != owner_uid):
            os.close(fd)
            raise StageError("source directory unavailable")
        return fd
    except StageError:
        raise
    except OSError as exc:
        raise StageError("source directory unavailable") from exc


def _read_file_at(directory_fd: int, name: str, *, expected_mode: int, owner_uid: int,
                  limit: int, allow_empty: bool = True) -> bytes:
    try:
        before = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
        if (not stat.S_ISREG(before.st_mode) or stat.S_IMODE(before.st_mode) != expected_mode
                or before.st_uid != owner_uid or before.st_nlink != 1
                or before.st_size > limit or (not allow_empty and before.st_size == 0)):
            raise StageError("source file unavailable")
        fd = os.open(name, FILE_FLAGS, dir_fd=directory_fd)
        with os.fdopen(fd, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if (not stat.S_ISREG(opened.st_mode) or opened.st_ino != before.st_ino
                    or opened.st_dev != before.st_dev or opened.st_uid != owner_uid
                    or opened.st_nlink != 1 or opened.st_size != before.st_size):
                raise StageError("source file changed")
            data = stream.read(limit + 1)
        if len(data) > limit or len(data) != before.st_size:
            raise StageError("source file changed")
        return data
    except StageError:
        raise
    except OSError as exc:
        raise StageError("source file unavailable") from exc


def _copy_file_at(source_fd: int, name: str, dest_fd: int, uid: int, gid: int,
                  source_uid: int, remaining_total: int) -> int:
    try:
        before = os.stat(name, dir_fd=source_fd, follow_symlinks=False)
        if (not stat.S_ISREG(before.st_mode) or stat.S_IMODE(before.st_mode) != 0o600
                or before.st_uid != source_uid or before.st_nlink != 1
                or before.st_size > min(MAX_FILE_BYTES, remaining_total)):
            raise StageError("source file unavailable")
        src_fd = os.open(name, FILE_FLAGS, dir_fd=source_fd)
        dest_file_fd = os.open(name, os.O_WRONLY | os.O_CREAT | os.O_EXCL | getattr(os, "O_NOFOLLOW", 0), 0o600,
                               dir_fd=dest_fd)
    except StageError:
        raise
    except OSError as exc:
        raise StageError("source file unavailable") from exc
    try:
        opened = os.fstat(src_fd)
        if (not stat.S_ISREG(opened.st_mode) or opened.st_ino != before.st_ino
                or opened.st_dev != before.st_dev or opened.st_nlink != 1
                or opened.st_uid != source_uid or stat.S_IMODE(opened.st_mode) != 0o600
                or opened.st_size != before.st_size):
            raise StageError("source file changed")
        total = 0
        with os.fdopen(src_fd, "rb") as source, os.fdopen(dest_file_fd, "wb") as target:
            src_fd = dest_file_fd = -1
            while True:
                chunk = source.read(1024 * 1024)
                if not chunk:
                    break
                total += len(chunk)
                if total > min(MAX_FILE_BYTES, remaining_total):
                    raise StageError("source file too large")
                target.write(chunk)
            if total != before.st_size:
                raise StageError("source file changed")
            target.flush()
            os.fsync(target.fileno())
        os.chown(name, uid, gid, dir_fd=dest_fd, follow_symlinks=False)
        os.chmod(name, 0o600, dir_fd=dest_fd, follow_symlinks=False)
        return total
    finally:
        if src_fd >= 0:
            os.close(src_fd)
        if dest_file_fd >= 0:
            os.close(dest_file_fd)


def _source_size_at(directory_fd: int, name: str, source_uid: int) -> int:
    try:
        info = os.stat(name, dir_fd=directory_fd, follow_symlinks=False)
    except OSError as exc:
        raise StageError("source file unavailable") from exc
    if (not stat.S_ISREG(info.st_mode) or stat.S_IMODE(info.st_mode) != 0o600
            or info.st_uid != source_uid or info.st_nlink != 1 or info.st_size > MAX_FILE_BYTES):
        raise StageError("source file unavailable")
    return info.st_size


def stage(*, source_root: Path, descriptor_path: Path, staging_root: Path,
          uid: int, gid: int, now: dt.datetime | None = None, trusted_source: bool = False) -> None:
    """Stage the descriptor-selected release and only the current due daily file."""
    source_fd = _open_directory_chain(source_root, trusted=trusted_source)
    staging_fd = _open_directory_chain(staging_root, trusted=trusted_source)
    descriptor_parent_fd = _open_directory_chain(descriptor_path.parent, trusted=trusted_source)
    release_fd = daily_fd = inputs_fd = staged_release_fd = staged_daily_fd = -1
    try:
        root_info = os.fstat(source_fd)
        if stat.S_IMODE(root_info.st_mode) != 0o755 or root_info.st_mode & 0o022:
            raise StageError("source root unavailable")
        staging_info = os.fstat(staging_fd)
        staging_owner = 0 if trusted_source else os.getuid()
        if staging_info.st_uid != staging_owner or stat.S_IMODE(staging_info.st_mode) != 0o700:
            raise StageError("staging root unavailable")
        descriptor_parent_info = os.fstat(descriptor_parent_fd)
        if (trusted_source and (descriptor_parent_info.st_uid != 0 or descriptor_parent_info.st_mode & 0o022)):
            raise StageError("release descriptor unavailable")
        source_owner = root_info.st_uid
        descriptor_owner = 0 if trusted_source else os.getuid()
        descriptor = json.loads(_read_file_at(descriptor_parent_fd, descriptor_path.name,
                                              expected_mode=0o644, owner_uid=descriptor_owner,
                                              limit=4096).decode("ascii"))
        if not isinstance(descriptor, dict) or set(descriptor) != {"release_path"}:
            raise StageError("release descriptor invalid")
        raw_release = descriptor.get("release_path")
        match = RELEASE_RE.fullmatch(raw_release) if isinstance(raw_release, str) else None
        if match is None:
            raise StageError("release descriptor invalid")
        release_name = match.group(1)
        release_fd = _open_child_directory(source_fd, release_name, source_owner, 0o700)
        daily_fd = _open_child_directory(source_fd, "daily", source_owner, 0o700)
        due_name = _due_daily_name(now or dt.datetime.now(dt.timezone.utc))
        if DAILY_RE.fullmatch(due_name) is None:
            raise StageError("daily name invalid")

        sizes = [_source_size_at(release_fd, name, source_owner) for name in RELEASE_FILES]
        sizes.append(_source_size_at(daily_fd, due_name, source_owner))
        if sum(sizes) > MAX_TOTAL_STAGED_BYTES:
            raise StageError("staged data exceeds limit")

        os.mkdir("inputs", 0o700, dir_fd=staging_fd)
        inputs_fd = _open_child_directory(staging_fd, "inputs", os.geteuid(), 0o700)
        os.fchmod(inputs_fd, 0o755)
        os.mkdir(release_name, 0o700, dir_fd=inputs_fd)
        os.mkdir("daily", 0o700, dir_fd=inputs_fd)
        staged_release_fd = _open_child_directory(inputs_fd, release_name, os.geteuid(), 0o700)
        staged_daily_fd = _open_child_directory(inputs_fd, "daily", os.geteuid(), 0o700)
        os.fchown(inputs_fd, uid, gid)
        os.fchown(staged_release_fd, uid, gid)
        os.fchown(staged_daily_fd, uid, gid)
        staged_bytes = 0
        for name in RELEASE_FILES:
            staged_bytes += _copy_file_at(release_fd, name, staged_release_fd, uid, gid,
                                          source_owner, MAX_TOTAL_STAGED_BYTES - staged_bytes)
        staged_bytes += _copy_file_at(daily_fd, due_name, staged_daily_fd, uid, gid,
                                      source_owner, MAX_TOTAL_STAGED_BYTES - staged_bytes)
    except StageError:
        raise
    except (OSError, UnicodeError, ValueError, TypeError, json.JSONDecodeError) as exc:
        raise StageError("backup inputs unavailable") from exc
    finally:
        for fd in (staged_release_fd, staged_daily_fd, inputs_fd, release_fd, daily_fd,
                   descriptor_parent_fd, source_fd, staging_fd):
            if fd >= 0:
                os.close(fd)


def main() -> int:
    if os.geteuid() != 0 or sys.argv[1:] != ["stage"]:
        print("backup check staging failed", file=sys.stderr)
        return 1
    try:
        account = pwd.getpwnam(SERVICE_USER)
        stage(source_root=SOURCE_ROOT, descriptor_path=RELEASE_DESCRIPTOR,
              staging_root=STAGING_ROOT, uid=account.pw_uid, gid=account.pw_gid, trusted_source=True)
    except Exception:
        print("backup check staging failed", file=sys.stderr)
        return 1
    print("backup check inputs staged")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
