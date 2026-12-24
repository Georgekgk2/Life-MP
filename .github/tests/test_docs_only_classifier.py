#!/usr/bin/env python3
"""Offline behavior tests for the documentation-only classifier."""

import subprocess
import sys
import tempfile
from pathlib import Path


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "classify-docs-only.py"


def classify(paths: list[bytes]) -> str:
    result = subprocess.run(
        [sys.executable, "-I", "-B", str(SCRIPT)],
        input=b"\0".join(paths) + b"\0",
        check=True,
        capture_output=True,
    )
    return result.stdout.decode().strip()


assert classify([b"README.md", b"docs/release.md"]) == "true"
assert classify([b"README.md"]) == "true"
assert classify([b"docs/tool.py"]) == "false"
assert classify([b"docs/release.md", b"apps/storefront/page.tsx"]) == "false"
assert classify([]) == "false"

# With --no-renames, a rename arrives as the old and new paths. One non-doc
# endpoint must keep the PR on full CI.
with tempfile.TemporaryDirectory() as temporary:
    repo = Path(temporary)
    subprocess.run(["git", "init", "-q", str(repo)], check=True)
    (repo / "README.md").write_text("doc\n")
    subprocess.run(["git", "-C", str(repo), "add", "README.md"], check=True)
    subprocess.run(
        ["git", "-C", str(repo), "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "commit", "-qm", "initial"],
        check=True,
    )
    (repo / "README.md").rename(repo / "src.ts")
    subprocess.run(["git", "-C", str(repo), "add", "-A"], check=True)
    changed = subprocess.run(
        ["git", "-C", str(repo), "diff", "--cached", "--no-renames", "--name-only", "-z"],
        check=True,
        capture_output=True,
    ).stdout
    result = subprocess.run(
        [sys.executable, "-I", "-B", str(SCRIPT)], input=changed, check=True, capture_output=True
    )
    assert result.stdout.strip() == b"false"

print("documentation-only classifier tests passed")
