#!/usr/bin/env python3
"""Offline tests for .github/scripts/pr_guard.py using a throwaway repository."""
from __future__ import annotations

import importlib.util
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "pr_guard.py"
spec = importlib.util.spec_from_file_location("pr_guard", SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

MIGRATION = "apps/commerce/src/modules/marketplace/migrations/Migration20270101000000.ts"


class GuardTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(self.tmp.name)
        self.run_git("init", "-q", "-b", "main")
        self.run_git("config", "user.email", "t@example.invalid")
        self.run_git("config", "user.name", "t")
        self.run_git("config", "commit.gpgsign", "false")
        self.base = self.commit({"README.md": "x\n"})
        self.run_git("checkout", "-q", "-b", "pr")

    def run_git(self, *args):
        return subprocess.run(["git", *args], check=True, capture_output=True, text=True).stdout.strip()

    def commit(self, files):
        for name, text in files.items():
            path = Path(name)
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(text)
        self.run_git("add", "-A")
        self.run_git("commit", "-q", "-m", "c")
        return self.run_git("rev-parse", "HEAD")

    def note(self, sha, verdict="схвалено"):
        return f"Рецензент: незалежна модель\r\nПеревірений commit: `{sha}`\r\nВисновок: {verdict}\r\n"

    def problems(self, body, head, base=None):
        return guard.evaluate(body, base or self.base, head)[0]

    def test_small_plain_change_passes(self):
        self.assertEqual(self.problems("", self.commit({"apps/a.ts": "1\n"})), [])

    def test_size_limit_boundary_and_reason(self):
        exact = self.commit({"apps/a.ts": "1\n" * guard.MAX_CODE_LINES})
        self.assertEqual(self.problems("", exact), [])
        over = self.commit({"apps/b.ts": "1\n"})
        self.assertIn("завеликий", self.problems("", over)[0])
        self.assertIn("завеликий", self.problems("Великий PR погоджено:\r\n\r\nтекст", over)[0])
        self.assertIn("завеликий", self.problems("<!-- Великий PR погоджено: так -->", over)[0])
        self.assertEqual(self.problems("Великий PR погоджено: власник, 23.12", over), [])

    def test_tests_docs_and_lockfile_do_not_count(self):
        big = "1\n" * 5000
        head = self.commit({"apps/x/test/a.ts": big, "docs/a.md": big, "pnpm-lock.yaml": big, "apps/a.spec.ts": big})
        self.assertEqual(self.problems("", head), [])

    def test_test_folder_inside_src_counts_as_code(self):
        self.assertTrue(guard.is_code("apps/commerce/src/test/helpers/production-code.ts"))
        self.assertFalse(guard.is_code("apps/commerce/src/a/__tests__/b.ts"))
        self.assertFalse(guard.is_code("tests/a.ts"))

    def test_markdown_note_is_accepted(self):
        head = self.commit({MIGRATION: "up\n"})
        body = f"1. **Рецензент:** модель\n- **Перевірений commit:** `{head}`\n**Висновок:** Схвалено.\n"
        self.assertEqual(self.problems(body, head), [])

    def test_whitespace_change_in_code_needs_new_review(self):
        head = self.commit({MIGRATION: "'staff admin'\n"})
        changed = self.commit({MIGRATION: "'staffadmin'\n"})
        self.assertIn("код змінився", self.problems(self.note(head), changed)[0])

    def test_sensitive_paths(self):
        for path in (
            MIGRATION,
            "apps/commerce/src/api/middlewares.ts",
            "apps/storefront/src/middleware.ts",
            "apps/commerce/src/modules/liqpay-payment/provider.ts",
            "apps/storefront/app/checkout/page.tsx",
            "apps/storefront/app/team/api/login/route.ts",
            "apps/commerce/src/modules/marketplace/authorization.ts",
            "apps/commerce/src/services/postgres-webhook-ledger.ts",
            "apps/commerce/src/modules/marketplace/models/staff-role-assignment.ts",
            "apps/commerce/src/subscribers/vendor-password-reset.ts",
            "apps/commerce/src/modules/marketplace/public-intake-middleware.ts",
            "apps/commerce/src/services/PaymentAdapter.ts",
            "infra/scripts/promote-public-demo.sh",
            ".github/scripts/pr_guard.py",
        ):
            self.assertTrue(guard.sensitive_areas([path]), path)
        for path in ("apps/storefront/app/page.tsx", "docs/payment.md", "apps/commerce/test/authorization.test.ts",
                     "packages/config/src/demo-update-authorization.ts"):
            self.assertFalse(guard.sensitive_areas([path]), path)

    def test_review_note_required_and_bound_to_patch(self):
        head = self.commit({MIGRATION: "up\n"})
        self.assertIn("немає повної", self.problems("", head)[0])
        self.assertIn("немає повної", self.problems(f"<!--\n{self.note(head)}-->", head)[0])
        self.assertIn("не «схвалено»", self.problems(self.note(head, "не схвалено"), head)[0])
        self.assertIn("40 символів", self.problems(self.note(head[:12]), head)[0])
        self.assertIn("не входить", self.problems(self.note("0" * 40), head)[0])
        self.assertEqual(self.problems(self.note(head), head), [])
        changed = self.commit({MIGRATION: "up\nmore\n"})
        self.assertIn("код змінився", self.problems(self.note(head), changed)[0])

    def test_renamed_sensitive_file_is_seen(self):
        self.run_git("checkout", "-q", "main")
        base = self.commit({MIGRATION: "up\n" * 20})
        self.run_git("checkout", "-q", "-b", "rename")
        self.run_git("mv", MIGRATION, "apps/other.ts")
        head = self.commit({})
        self.assertIn("немає повної", self.problems("", head, base)[0])

    def test_updating_branch_from_main_keeps_review(self):
        reviewed = self.commit({MIGRATION: "up\n"})
        self.run_git("checkout", "-q", "main")
        base = self.commit({"other.ts": "1\n"})
        self.run_git("checkout", "-q", "pr")
        self.run_git("merge", "-q", "--no-edit", "main")
        head = self.run_git("rev-parse", "HEAD")
        self.assertEqual(self.problems(self.note(reviewed), head, base), [])

    def test_exit_codes_and_draft(self):
        head = self.commit({MIGRATION: "up\n"})
        for draft, expected in ((False, 1), (True, 0)):
            event = {"pull_request": {"body": None, "draft": draft, "base": {"sha": self.base}, "head": {"sha": head}}}
            Path("event.json").write_text(json.dumps(event))
            result = subprocess.run([sys.executable, "-I", "-B", str(SCRIPT), "event.json"], capture_output=True)
            self.assertEqual(result.returncode, expected, result.stderr)


if __name__ == "__main__":
    unittest.main()
