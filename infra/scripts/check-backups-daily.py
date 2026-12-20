#!/usr/bin/env python3
"""Run the fixed-scope, read-only daily Life-MP backup integrity check."""

from __future__ import annotations

import datetime as dt
import hashlib
import importlib.util
import json
from pathlib import Path
import re
import sys
import time


REMOTE_HELPER_SHA256 = "60b31a066296193bbedc8ea7c47a23edeb4a3085aa9385b182f1c2c2d30a442a"
VERIFIER_SHA256 = "3f7c97c472bb8044ef2c947bf1a6f5f3c63dad69248bbea7c950b5d3dd2e6a4c"
MAX_RUNTIME_SECONDS = 120
REMOTE_HELPER_PATH = Path(__file__).resolve().with_name("backup-check-remote.py")
RELEASE_DESCRIPTOR_PATH = "/etc/life-mp/backup-check-release.json"
RELEASE_PATH_RE = re.compile(r"/var/backups/life-mp/demo-[0-9a-f]{7}\Z")


class DailyCheckError(Exception):
    """A sanitized daily-check failure."""


def _sha256(path: Path) -> str:
    digest = hashlib.sha256()
    try:
        with path.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
    except OSError as exc:
        raise DailyCheckError("pinned backup helper unavailable") from exc
    return digest.hexdigest()


def _load_remote_helper():
    if _sha256(REMOTE_HELPER_PATH) != REMOTE_HELPER_SHA256:
        raise DailyCheckError("pinned backup helper hash mismatch")
    spec = importlib.util.spec_from_file_location("life_mp_backup_check_remote", REMOTE_HELPER_PATH)
    if spec is None or spec.loader is None:
        raise DailyCheckError("pinned backup helper unavailable")
    helper = importlib.util.module_from_spec(spec)
    try:
        spec.loader.exec_module(helper)
    except Exception as exc:
        raise DailyCheckError("pinned backup helper unavailable") from exc
    return helper


def run(helper=None) -> dict[str, object]:
    """Check the fixed release and current due daily object, using no SSH/FIFO grant."""
    remote = helper or _load_remote_helper()
    if remote._verifier_hash() != VERIFIER_SHA256:
        raise DailyCheckError("pinned backup verifier hash mismatch")
    descriptor = remote._read_protected_json(RELEASE_DESCRIPTOR_PATH)
    if set(descriptor) != {"release_path"}:
        raise DailyCheckError("current release descriptor is invalid")
    release_path = descriptor.get("release_path")
    if not isinstance(release_path, str) or RELEASE_PATH_RE.fullmatch(release_path) is None:
        raise DailyCheckError("current release descriptor is invalid")

    start = dt.datetime.now(dt.timezone.utc)
    due_name = remote.due_daily_name(start)
    deadline = time.monotonic() + MAX_RUNTIME_SECONDS
    remote._check_date_boundary(due_name)
    release = remote._run_verifier(["release", release_path], remote._remaining_seconds(deadline))
    remote._check_date_boundary(due_name)
    endpoint = remote._load_endpoint()
    daily = remote._stream_object_to_verifier(
        f"db-backups/{due_name}", endpoint, due_name, deadline
    )
    remote._check_date_boundary(due_name)

    release_bytes = release.get("size_bytes")
    daily_bytes = daily.get("size_bytes")
    if (type(release_bytes) is not int or release_bytes <= 0
            or type(daily_bytes) is not int or daily_bytes <= 0
            or daily.get("backup_date_utc") != due_name[8:18]):
        raise DailyCheckError("backup verification failed")
    return {
        "status": "ok",
        "date": due_name[8:18],
        "release_bytes": release_bytes,
        "daily_bytes": daily_bytes,
    }


def main() -> int:
    try:
        result = run()
    except Exception:
        print("backup check failed", file=sys.stderr)
        return 1
    print(json.dumps(result, separators=(",", ":")))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
