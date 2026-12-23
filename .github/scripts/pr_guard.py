#!/usr/bin/env python3
"""Pull request guard: size limit and a review note for sensitive code.

Usage: pr_guard.py <event.json>   (run inside a full clone that has base and head)

The review note is an attestation written by the pull request author. It proves
that a note exists for this exact patch, not that the review was independent.
"""
from __future__ import annotations

import json
import re
import subprocess
import sys
from pathlib import Path, PurePosixPath

MAX_CODE_LINES = 1000

SENSITIVE = {
    "міграції": (
        r"/migrations/[^/]+\.(ts|js|sql)$",
        r"^infra/compose/postgres/",
        # Runs the release migration against production.
        r"^infra/scripts/promote-public-demo\.sh$",
    ),
    "платежі": (
        r"payment",
        r"liqpay|monobank|fondy|wayforpay|webhook",
        r"^apps/storefront/app/checkout/",
        r"/checkout-[^/]*\.tsx?$",
    ),
    "авторизація": (
        r"[/-]middlewares?\.ts$",
        r"auth-hardening|/authorization\.ts$|/auth/|-session\.ts$",
        r"/(login|register|logout)/|password|staff-role",
        r"production-path-policy",
        r"/customer-bff\.ts$",
    ),
    "правила цієї перевірки": (
        r"^\.github/scripts/pr_guard\.py$",
        r"^\.github/workflows/pr-guard\.yml$",
    ),
}

# A test folder inside src/ can hold shipped code, so only the file suffix counts there.
TEST = re.compile(r"^(?!(.*/)?src/)(.*/)?(tests?|e2e|integration-tests)/|/__tests__/|\.(test|spec)\.[a-z]+$")
NOT_CODE = {".md", ".lock", ".png", ".jpg", ".jpeg", ".webp", ".avif", ".gif", ".svg", ".ico", ".woff2"}
LOCKFILES = {"pnpm-lock.yaml", "package-lock.json"}


def git(*args: str, stdin: bytes | None = None) -> bytes:
    return subprocess.run(["git", *args], input=stdin, check=True, capture_output=True).stdout


def is_test(path: str) -> bool:
    return bool(TEST.search(path))


def is_code(path: str) -> bool:
    name = PurePosixPath(path)
    return not (is_test(path) or name.suffix.lower() in NOT_CODE or name.name in LOCKFILES)


def sensitive_areas(paths: list[str]) -> dict[str, list[str]]:
    found: dict[str, list[str]] = {}
    for path in paths:
        if is_test(path) or PurePosixPath(path).suffix.lower() in NOT_CODE:
            continue
        for area, patterns in SENSITIVE.items():
            if any(re.search(pattern, path, re.I) for pattern in patterns):
                found.setdefault(area, []).append(path)
    return found


def field(body: str, name: str) -> str:
    """Value of a `Name: value` line. HTML comments do not count."""
    visible = re.sub(r"<!--.*?(-->|\Z)", "", body, flags=re.S)
    visible = visible.replace("*", "").replace("`", "")
    match = re.search(rf"^[ \t]*(?:(?:-|\d+\.)[ \t]+)?{re.escape(name)}:[ \t]*(\S.*?)[ \t\r]*$", visible, re.M)
    return match.group(1) if match else ""


def changes(base: str, head: str) -> list[tuple[str, int]]:
    raw = git("diff", "--numstat", "--no-renames", "-z", f"{base}...{head}").decode()
    result = []
    for row in filter(None, raw.split("\0")):
        added, deleted, path = row.split("\t", 2)
        # Binary files report "-".
        result.append((path, 0 if added == "-" else int(added) + int(deleted)))
    return result


def patch_id(base: str, commit: str) -> str:
    diff = git("diff", "--no-renames", "--full-index", "--binary", f"{base}...{commit}")
    return git("patch-id", "--verbatim", stdin=diff).decode().split(" ")[0]


def review_problem(body: str, base: str, head: str) -> str:
    reviewer, sha, verdict = (field(body, n) for n in ("Рецензент", "Перевірений commit", "Висновок"))
    if not (reviewer and sha and verdict):
        return "немає повної нотатки рецензії (Рецензент, Перевірений commit, Висновок)"
    if verdict.lower().rstrip(".") != "схвалено":
        return f"висновок рецензії не «схвалено», а «{verdict[:40]}»"
    if not re.fullmatch(r"[0-9a-f]{40}", sha):
        return "«Перевірений commit» має бути повним SHA з 40 символів"
    if sha == head:
        return ""
    if subprocess.run(["git", "merge-base", "--is-ancestor", sha, head], capture_output=True).returncode:
        return "перевірений commit не входить до цієї гілки"
    if patch_id(base, sha) != patch_id(base, head):
        return "після рецензії код змінився; потрібна нова рецензія"
    return ""


def evaluate(body: str, base: str, head: str) -> tuple[list[str], list[str]]:
    """Return (problems, notes)."""
    problems, notes = [], []
    changed = changes(base, head)
    size = sum(lines for path, lines in changed if is_code(path))
    notes.append(f"Рядків коду без тестів і документації: {size} (межа {MAX_CODE_LINES}).")
    if size > MAX_CODE_LINES:
        reason = field(body, "Великий PR погоджено")
        if reason:
            notes.append(f"Перевищення погоджено: {reason[:200]}")
        else:
            problems.append(f"PR завеликий: {size} рядків. Розділіть його або заповніть «Великий PR погоджено:».")
    areas = sensitive_areas([path for path, _ in changed])
    for area, paths in areas.items():
        notes.append(f"Чутлива зона «{area}»: {', '.join(paths[:5])}{' …' if len(paths) > 5 else ''}")
    if areas and (problem := review_problem(body, base, head)):
        problems.append(f"Чутливі зміни ({', '.join(areas)}): {problem}.")
    return problems, notes


def main() -> int:
    pull = json.loads(Path(sys.argv[1]).read_text(encoding="utf-8"))["pull_request"]
    problems, notes = evaluate(pull["body"] or "", pull["base"]["sha"], pull["head"]["sha"])
    # Paths and body text are untrusted: the prefix neutralises workflow commands.
    for line in notes + problems:
        print("|", re.sub(r"[\r\n]", " ", line))
    if not problems:
        print("| Перевірку пройдено.")
        return 0
    if pull.get("draft"):
        print("| Це чернетка, тому перевірка поки не блокує.")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
