#!/usr/bin/env python3
"""Send Resend email only when root disk usage changes alert level."""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import time
import uuid
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener


RESEND_URL = "https://api.resend.com/emails"
THRESHOLDS = (85, 90, 95)
MAX_CREDENTIAL_BYTES = 8192
MAX_RESPONSE_BYTES = 65536
UUID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\Z")


class MonitorError(Exception):
    """A sanitized configuration, state, or delivery failure."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def alert_level(percent: int) -> int:
    return max((threshold for threshold in THRESHOLDS if percent >= threshold), default=0)


def message(level: int, percent: int, previous: int) -> tuple[str, str]:
    if level == 0:
        return ("Life-MP: місце на диску відновлено",
                f"Використання кореневого диска знизилося до {percent}%, нижче порогу 85%.")
    if level < previous:
        return (f"Life-MP: використання диска знизилося нижче порогу {previous}%",
                f"Використання кореневого диска знизилося до {percent}%, нижче порогу {previous}%; поточний рівень попередження — {level}%. Перевірте вільне місце на сервері.")
    return (f"Life-MP: диск заповнено на {percent}% (поріг {level}%)",
            f"Використання кореневого диска становить {percent}% і досягло порогу {level}%. Перевірте вільне місце на сервері.")


def read_usage() -> int:
    try:
        result = subprocess.run(["/usr/bin/df", "--output=pcent", "/"], check=True,
                                capture_output=True, text=True, timeout=5, env={"LC_ALL": "C"})
        values = result.stdout.splitlines()
        if len(values) != 2:
            raise ValueError("unexpected df output")
        value = values[1].strip()
        if not re.fullmatch(r"\d{1,3}%", value):
            raise ValueError("invalid df percentage")
        return min(100, int(value[:-1]))
    except Exception as exc:
        raise MonitorError("disk usage unavailable") from exc


def read_state(path: Path) -> dict:
    try:
        info = path.lstat()
    except FileNotFoundError:
        return {"level": 0, "pending": None}
    except OSError as exc:
        raise MonitorError("monitor state unavailable") from exc
    if (not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077 or info.st_nlink != 1
            or info.st_uid != os.geteuid()):
        raise MonitorError("monitor state invalid")
    try:
        data = json.loads(path.read_text(encoding="ascii"))
    except Exception as exc:
        raise MonitorError("monitor state invalid") from exc
    if not isinstance(data, dict) or set(data) not in ({"level"}, {"level", "pending"}):
        raise MonitorError("monitor state invalid")
    level = data["level"]
    if type(level) is not int or level not in (0, *THRESHOLDS):
        raise MonitorError("monitor state invalid")
    pending = data.get("pending")
    if pending is not None:
        if (not isinstance(pending, dict) or set(pending) != {"level", "percent", "key"}
                or type(pending["level"]) is not int or pending["level"] not in (0, *THRESHOLDS)
                or type(pending["percent"]) is not int or not 0 <= pending["percent"] <= 100
                or not isinstance(pending["key"], str) or not UUID.fullmatch(pending["key"])):
            raise MonitorError("monitor state invalid")
    return {"level": level, "pending": pending}


def write_state(path: Path, level: int, pending: dict | None = None) -> None:
    path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    staging = path.parent / ".state.next"
    fd = os.open(staging, os.O_WRONLY | os.O_CREAT | os.O_TRUNC | getattr(os, "O_NOFOLLOW", 0), 0o600)
    os.fchmod(fd, 0o600)
    with os.fdopen(fd, "w", encoding="ascii") as stream:
        stream.write(json.dumps({"level": level, "pending": pending}, separators=(",", ":")) + "\n")
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(staging, path)


def read_credentials(path: Path) -> dict[str, str]:
    credential_dir = os.environ.get("CREDENTIALS_DIRECTORY", "")
    try:
        info = path.lstat()
        trusted_mount = (str(path.parent) == credential_dir
                         and credential_dir == "/run/credentials/life-mp-disk-monitor.service"
                         and stat.S_IMODE(info.st_mode) == 0o440
                         and info.st_uid == 0 and info.st_gid == 0)
        if trusted_mount:
            try:
                directory_info = path.parent.lstat()
                readonly_flag = getattr(os, "ST_RDONLY", 1)
                trusted_mount = (
                    stat.S_ISDIR(directory_info.st_mode)
                    and directory_info.st_uid == 0 and directory_info.st_gid == 0
                    and stat.S_IMODE(directory_info.st_mode) == 0o550
                    and bool(os.statvfs(path.parent).f_flag & readonly_flag)
                    and bool(os.statvfs(path).f_flag & readonly_flag)
                    and os.getxattr(path.parent, "system.posix_acl_access", follow_symlinks=False) is not None
                    and os.getxattr(path, "system.posix_acl_access", follow_symlinks=False) is not None
                    and os.access(path, os.R_OK, effective_ids=True)
                )
            except (OSError, TypeError, NotImplementedError):
                trusted_mount = False
        if (not stat.S_ISREG(info.st_mode) or info.st_size <= 0
                or info.st_size > MAX_CREDENTIAL_BYTES
                or (info.st_mode & 0o077 and not trusted_mount)):
            raise MonitorError("alert configuration unavailable")
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
        with os.fdopen(fd, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if (not stat.S_ISREG(opened.st_mode) or opened.st_ino != info.st_ino or opened.st_dev != info.st_dev
                    or (trusted_mount and (opened.st_uid != 0 or opened.st_gid != 0
                                           or stat.S_IMODE(opened.st_mode) != 0o440))):
                raise MonitorError("alert configuration unavailable")
            raw = stream.read(MAX_CREDENTIAL_BYTES + 1)
        values = json.loads(raw.decode("utf-8"))
    except MonitorError:
        raise
    except Exception as exc:
        raise MonitorError("alert configuration unavailable") from exc
    if (not isinstance(values, dict) or set(values) != {"api_key", "from", "to"}
            or any(not isinstance(value, str) or not value or len(value) > 1024
                   or any(ord(char) < 32 or ord(char) == 127 for char in value)
                   for value in values.values())):
        raise MonitorError("alert configuration invalid")
    if any("@" not in values[key] for key in ("from", "to")):
        raise MonitorError("alert configuration invalid")
    return values


def send(credentials: dict[str, str], level: int, percent: int, previous: int,
         idempotency_key: str, *, opener=None) -> None:
    subject, body = message(level, percent, previous)
    payload = json.dumps({"from": credentials["from"], "to": [credentials["to"]],
                          "subject": subject, "text": body, "html": f"<p>{body}</p>"},
                         ensure_ascii=False).encode("utf-8")
    request = Request(RESEND_URL, data=payload, headers={
        "Authorization": f"Bearer {credentials['api_key']}",
        "Content-Type": "application/json", "User-Agent": "life-mp-disk-monitor/1",
        "Idempotency-Key": idempotency_key,
    }, method="POST")
    for attempt in range(3):
        try:
            response = (opener or build_opener(NoRedirect())).open(request, timeout=10)
            try:
                status = response.status
                raw = response.read(MAX_RESPONSE_BYTES + 1)
            finally:
                response.close()
            if not 200 <= status < 300 or len(raw) > MAX_RESPONSE_BYTES:
                raise ValueError("alert delivery failed")
            provider_id = json.loads(raw.decode("utf-8"))["id"]
            if not isinstance(provider_id, str) or not UUID.fullmatch(provider_id):
                raise ValueError("alert acceptance failed")
            return
        except HTTPError as exc:
            try:
                exc.close()
            except Exception:
                pass
        except Exception:
            pass
        if attempt < 2:
            time.sleep(1 << attempt)
    raise MonitorError("alert delivery failed")


def run(percent: int, state_path: Path, credentials: dict[str, str], *, opener=None) -> str:
    if type(percent) is not int or not 0 <= percent <= 100:
        raise MonitorError("disk usage invalid")
    state = read_state(state_path)
    previous = state["level"]
    current = alert_level(percent)
    pending = state["pending"]
    if pending is not None and current == previous:
        write_state(state_path, previous)
        return f"disk monitor unchanged: usage={percent}% level={current}%"
    if pending is not None and current == pending["level"]:
        target = pending["level"]
        value = pending["percent"]
        key = pending["key"]
    else:
        target = current
        value = percent
        key = str(uuid.uuid4())
        if target == previous:
            return f"disk monitor unchanged: usage={percent}% level={current}%"
        pending = {"level": target, "percent": value, "key": key}
        write_state(state_path, previous, pending)
    send(credentials, target, value, previous, key, opener=opener)
    write_state(state_path, target)
    return f"disk monitor alert accepted: usage={value}% level={target}%"


def main() -> int:
    if sys.argv[1:]:
        print("disk monitor failed", file=sys.stderr)
        return 2
    state_path = Path("/var/lib/life-mp-disk-monitor/state.json")
    credential_dir = os.environ.get("CREDENTIALS_DIRECTORY", "")
    if not credential_dir:
        print("disk monitor failed", file=sys.stderr)
        return 1
    try:
        status = run(read_usage(), state_path, read_credentials(Path(credential_dir) / "resend.json"))
    except Exception:
        print("disk monitor failed", file=sys.stderr)
        return 1
    print(status)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
