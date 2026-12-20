#!/usr/bin/python3
"""Send one generic failure message to a configured HTTPS alert endpoint."""

from __future__ import annotations

import os
from pathlib import Path
import stat
import sys
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener


MESSAGE = b'{"text":"Life-MP daily backup check failed"}'
MAX_URL_BYTES = 2048


class NotifyError(Exception):
    """A sanitized alert-delivery failure."""


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def _read_alert_url(path: Path) -> str:
    try:
        info = path.lstat()
        if (not stat.S_ISREG(info.st_mode) or info.st_mode & 0o077
                or info.st_size <= 0 or info.st_size > MAX_URL_BYTES):
            raise NotifyError("alert configuration unavailable")
        fd = os.open(path, os.O_RDONLY | getattr(os, "O_NOFOLLOW", 0) | getattr(os, "O_CLOEXEC", 0))
        with os.fdopen(fd, "rb") as stream:
            opened = os.fstat(stream.fileno())
            if not stat.S_ISREG(opened.st_mode) or opened.st_ino != info.st_ino:
                raise NotifyError("alert configuration unavailable")
            raw = stream.read(MAX_URL_BYTES + 1)
        url = raw.decode("ascii").strip()
    except NotifyError:
        raise
    except (OSError, UnicodeError) as exc:
        raise NotifyError("alert configuration unavailable") from exc
    _validate_url(url)
    return url


def _validate_url(url: str) -> None:
    parts = urlsplit(url)
    if (not url or len(url.encode("ascii", errors="ignore")) > MAX_URL_BYTES
            or parts.scheme != "https" or not parts.hostname
            or parts.username is not None or parts.password is not None or parts.fragment):
        raise NotifyError("alert configuration invalid")


def send(url: str, opener=None) -> None:
    _validate_url(url)
    request = Request(url, data=MESSAGE, headers={"Content-Type": "application/json"}, method="POST")
    try:
        response = (opener or build_opener(NoRedirect())).open(request, timeout=8)
        try:
            status = response.status
        finally:
            response.close()
    except Exception as exc:
        raise NotifyError("alert delivery failed") from exc
    if not 200 <= status < 300:
        raise NotifyError("alert delivery failed")


def main() -> int:
    credential_dir = os.environ.get("CREDENTIALS_DIRECTORY", "")
    if not credential_dir:
        print("backup check alert failed", file=sys.stderr)
        return 1
    try:
        send(_read_alert_url(Path(credential_dir) / "alert-url"))
    except Exception:
        print("backup check alert failed", file=sys.stderr)
        return 1
    print("backup check failure alert sent")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
