#!/usr/bin/env python3
"""Print true only when a non-empty NUL-delimited path list is docs-only."""

import sys


def is_documentation_path(path: bytes) -> bool:
    return path == b"README.md" or (path.startswith(b"docs/") and path.endswith(b".md"))


paths = sys.stdin.buffer.read().split(b"\0")
paths = [path for path in paths if path]
print("true" if paths and all(is_documentation_path(path) for path in paths) else "false")
