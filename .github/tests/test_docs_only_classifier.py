#!/usr/bin/env python3
"""Offline behavior tests for the documentation-only classifier."""

import re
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

# A required check that GitHub skips counts as passed. "Verify" must therefore
# never wait for another job, and the heavy jobs may wait only for "Verify".
workflow = (SCRIPT.parents[1] / "workflows" / "ci.yml").read_text()
jobs = re.split(r"(?m)^  (?=[\w-]+:$)", workflow.split("\njobs:\n", 1)[1])
jobs = {job.split(":", 1)[0].strip(): job for job in jobs if job.strip()}
assert set(jobs) == {
    "verify",
    "catalog-provider-integration",
    "catalog-provider-migrations",
    "storefront-e2e",
}, sorted(jobs)
for name, job in jobs.items():
    needs = re.findall(r"(?m)^    needs: (.*)$", job)
    conditions = re.findall(r"(?m)^    if: (.*)$", job)
    if name == "verify":
        assert (needs, conditions) == ([], [])
    else:
        assert needs == ["[verify]"], (name, needs)
        assert conditions == ["needs.verify.outputs.docs_only != 'true'"], (name, conditions)

print("documentation-only classifier tests passed")
