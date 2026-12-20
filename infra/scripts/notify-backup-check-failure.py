#!/usr/bin/python3
"""Send a fixed backup-check alert through the Resend API."""

from __future__ import annotations

import json
import os
from pathlib import Path
import re
import stat
import sys
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener


RESEND_URL = "https://api.resend.com/emails"
TIMEOUT_SECONDS = 10
MAX_CREDENTIAL_BYTES = 8192
MAX_RESPONSE_BYTES = 65536
FAILURE_SUBJECT = "Помилка щоденної перевірки резервних копій Life-MP"
FAILURE_MESSAGE = "Щоденна перевірка резервних копій Life-MP завершилася помилкою."
TEST_SUBJECT = "Тест сповіщення Life-MP про резервні копії"
TEST_MESSAGE = "Це тестове повідомлення каналу сповіщень Life-MP. Інцидент не стався, дій не потрібно."
PROVIDER_ID = re.compile(r"[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}\Z")
SYSTEMD_CREDENTIAL_DIRS = {
    "/run/credentials/life-mp-backup-check-alert.service",
    "/run/credentials/life-mp-mailtest.service",
}


class NotifyError(Exception):
    """A sanitized alert-delivery failure."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _is_trusted_systemd_credential(path: Path) -> bool:
    directory = str(path.parent)
    if (directory not in SYSTEMD_CREDENTIAL_DIRS or str(path) != f"{directory}/resend.json"
            or os.environ.get("CREDENTIALS_DIRECTORY") != directory):
        return False
    try:
        directory_info = path.parent.lstat()
        info = path.lstat()
        readonly_flag = getattr(os, "ST_RDONLY", 1)
        directory_readonly = bool(os.statvfs(path.parent).f_flag & readonly_flag)
        file_readonly = bool(os.statvfs(path).f_flag & readonly_flag)
        os.getxattr(path.parent, "system.posix_acl_access", follow_symlinks=False)
        os.getxattr(path, "system.posix_acl_access", follow_symlinks=False)
        can_read = os.access(path, os.R_OK, effective_ids=True)
    except (OSError, TypeError, NotImplementedError):
        return False
    return (
        stat.S_ISDIR(directory_info.st_mode)
        and directory_info.st_uid == 0
        and directory_info.st_gid == 0
        and stat.S_IMODE(directory_info.st_mode) == 0o550
        and directory_readonly
        and stat.S_ISREG(info.st_mode)
        and info.st_uid == 0
        and info.st_gid == 0
        and stat.S_IMODE(info.st_mode) == 0o440
        and info.st_size > 0
        and info.st_size <= MAX_CREDENTIAL_BYTES
        and file_readonly
        and can_read
    )


def _read_credentials(path: Path) -> dict[str, str]:
    try:
        info = path.lstat()
        systemd_credential = _is_trusted_systemd_credential(path)
        if (not stat.S_ISREG(info.st_mode)
                or (not systemd_credential and info.st_mode & 0o077)
                or (systemd_credential and (info.st_uid != 0 or info.st_gid != 0
                                            or stat.S_IMODE(info.st_mode) != 0o440))
                or info.st_size <= 0 or info.st_size > MAX_CREDENTIAL_BYTES):
            raise NotifyError("alert configuration unavailable")
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
        with os.fdopen(fd, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if (not stat.S_ISREG(opened.st_mode) or opened.st_ino != info.st_ino
                    or opened.st_dev != info.st_dev
                    or (systemd_credential and (opened.st_uid != 0 or opened.st_gid != 0
                                                or stat.S_IMODE(opened.st_mode) != 0o440))):
                raise NotifyError("alert configuration unavailable")
            raw = stream.read(MAX_CREDENTIAL_BYTES + 1)
        values = json.loads(raw.decode("utf-8"))
    except NotifyError:
        raise
    except Exception as exc:
        raise NotifyError("alert configuration unavailable") from exc
    if (not isinstance(values, dict) or set(values) != {"api_key", "from", "to"}
            or any(not isinstance(values[key], str) for key in values)):
        raise NotifyError("alert configuration invalid")
    for key, value in values.items():
        if (not value or len(value) > 1024 or any(ord(char) < 32 or ord(char) == 127 for char in value)):
            raise NotifyError("alert configuration invalid")
    return values


def _message(test: bool) -> tuple[str, str]:
    if test:
        return TEST_SUBJECT, TEST_MESSAGE
    return FAILURE_SUBJECT, FAILURE_MESSAGE


def send(credentials: dict[str, str], *, test: bool = False, opener=None) -> str | None:
    if (not isinstance(credentials, dict) or set(credentials) != {"api_key", "from", "to"}
            or any(not isinstance(value, str) or not value for value in credentials.values())):
        raise NotifyError("alert configuration invalid")
    subject, message = _message(test)
    payload = json.dumps({
        "from": credentials["from"],
        "to": [credentials["to"]],
        "subject": subject,
        "text": message,
        "html": f"<p>{message}</p>",
    }, ensure_ascii=False).encode("utf-8")
    request = Request(RESEND_URL, data=payload, headers={
        "Authorization": f"Bearer {credentials['api_key']}",
        "Content-Type": "application/json",
        "User-Agent": "life-mp-backup-check-alert/1",
    }, method="POST")
    try:
        response = (opener or build_opener(NoRedirect())).open(request, timeout=TIMEOUT_SECONDS)
        try:
            status = response.status
            body = response.read(MAX_RESPONSE_BYTES + 1)
        finally:
            response.close()
    except HTTPError as exc:
        try:
            exc.close()
        except Exception:
            pass
        raise NotifyError("alert delivery failed") from exc
    except Exception as exc:
        raise NotifyError("alert delivery failed") from exc
    if not 200 <= status < 300:
        raise NotifyError("alert delivery failed")
    if len(body) > MAX_RESPONSE_BYTES:
        raise NotifyError("alert acceptance failed")
    try:
        provider_id = json.loads(body.decode("utf-8"))["id"]
    except Exception as exc:
        raise NotifyError("alert acceptance failed") from exc
    if not isinstance(provider_id, str) or not PROVIDER_ID.fullmatch(provider_id):
        raise NotifyError("alert acceptance failed")
    return provider_id if test else None


def main() -> int:
    if sys.argv[1:] not in ([], ["--test"]):
        print("backup check alert failed", file=sys.stderr)
        return 2
    credential_dir = os.environ.get("CREDENTIALS_DIRECTORY", "")
    if not credential_dir:
        print("backup check alert failed", file=sys.stderr)
        return 1
    try:
        provider_id = send(_read_credentials(Path(credential_dir) / "resend.json"), test=bool(sys.argv[1:]))
    except Exception:
        print("backup check alert failed", file=sys.stderr)
        return 1
    if provider_id is None:
        print("backup check failure alert sent")
    else:
        print(f"backup check alert test accepted: id={provider_id}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
