#!/usr/bin/env python3
"""Zero-dependency regression checks for Life-MP's custom Gitleaks rules.

Run: python3 test_gitleaks_config.py /path/to/.gitleaks.toml
All scan input is generated in memory and passed through stdin. Subprocess output
is captured and parsed; findings and synthetic values are never printed.
"""
from __future__ import annotations

import json
import hashlib
import base64
import subprocess
import sys
import unittest
from pathlib import Path

PAYMENT_RULE = "life-payment-provider-credentials"
SERVICE_RULE = "life-service-secret-assignments"
GENERIC_RULE = "life-generic-named-secrets"
PAYMENT_NAMES = (
    "LIQPAY_PRIVATE_KEY",
    "FONDY_SECRET_KEY",
    "WAYFORPAY_SECRET_KEY",
    "WAYFORPAY_API_KEY",
    "MONOBANK_SANDBOX_TOKEN",
    "NOVA_POSHTA_API_KEY",
    "R2_ACCESS_KEY_ID",
    "R2_SECRET_ACCESS_KEY",
    "CLOUDFLARE_API_TOKEN",
    "RESEND_API_KEY",
    "MUX_TOKEN_SECRET",
)
SERVICE_NAMES = (
    "MEDUSA_SECRET_KEY",
    "JWT_SECRET",
    "COOKIE_SECRET",
    "PAYLOAD_SECRET",
    "REDIS_PASSWORD",
    "SENTRY_AUTH_TOKEN",
)
GENERIC_NAMES = (
    "INTERNAL_SECRET",
    "WORKER_TOKEN",
    "SERVICE_API_KEY",
    "SIGNING_PRIVATE_KEY",
)


def generated_value(name: str) -> str:
    # Deterministic high-entropy synthetic values, never credentials.
    return base64.b64encode(hashlib.sha512(name.encode("ascii")).digest()).decode("ascii")


def assigned_lines(names: tuple[str, ...]) -> tuple[str, dict[str, str]]:
    values = {name: generated_value(name) for name in names}
    lines = []
    for index, (name, value) in enumerate(values.items()):
        if index % 3 == 0:
            lines.append(f"export {name}='{value}'")
        elif index % 3 == 1:
            lines.append(f'"{name}": "{value}"')
        else:
            lines.append(f"{name}: '{value}'")
    return "\n".join(lines), values


class GitleaksRuleTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        if len(sys.argv) != 2:
            raise RuntimeError("usage: test_gitleaks_config.py CONFIG_PATH")
        cls.config = Path(sys.argv.pop()).resolve()
        if not cls.config.is_file():
            raise RuntimeError("Gitleaks config path is not a file")
        try:
            version = subprocess.run(
                ["gitleaks", "version"], check=True, capture_output=True, text=True
            ).stdout.strip()
        except (OSError, subprocess.CalledProcessError) as exc:
            raise RuntimeError("Gitleaks must be installed and runnable") from exc
        parts = tuple(int(part) for part in version.split(".")[:3])
        if parts < (8, 24, 3):
            raise RuntimeError("Gitleaks 8.24.3 or newer is required")

    def scan(self, text: str, enabled_rules: tuple[str, ...] = ()) -> tuple[int, list[dict], str]:
        rule_flags = [item for rule in enabled_rules for item in ("--enable-rule", rule)]
        result = subprocess.run(
            [
                "gitleaks", "stdin", "--config", str(self.config),
                "--no-banner", "--redact", "--report-format", "json",
                "--report-path", "-", "--exit-code", "23",
            ] + rule_flags,
            input=text,
            capture_output=True,
            text=True,
            check=False,
        )
        if result.returncode not in (0, 23):
            self.fail("Gitleaks failed to scan synthetic stdin input")
        try:
            findings = json.loads(result.stdout or "[]")
        except json.JSONDecodeError:
            self.fail("Gitleaks did not return a JSON report")
        return result.returncode, findings, result.stdout + result.stderr

    def assert_findings_cover(self, findings: list[dict], rule_id: str, values: dict[str, str]) -> None:
        matching = [f for f in findings if f.get("RuleID") == rule_id]
        self.assertEqual(len(matching), len(values), f"unexpected finding count for {rule_id}")
        matches = [str(f.get("Match", "")) for f in matching]
        for name in values:
            self.assertTrue(any(name in match for match in matches), f"missing assignment: {name}")

    def test_payment_provider_assignments_trigger_custom_rule(self) -> None:
        text, values = assigned_lines(PAYMENT_NAMES)
        code, findings, output = self.scan(text, (PAYMENT_RULE,))
        self.assertEqual(code, 23)
        self.assert_findings_cover(findings, PAYMENT_RULE, values)
        self.assertTrue(all(value not in output for value in values.values()))

    def test_service_secret_assignments_trigger_custom_rule(self) -> None:
        text, values = assigned_lines(SERVICE_NAMES)
        code, findings, output = self.scan(text, (SERVICE_RULE,))
        self.assertEqual(code, 23)
        self.assert_findings_cover(findings, SERVICE_RULE, values)
        self.assertTrue(all(value not in output for value in values.values()))

    def test_generic_named_secret_assignments_trigger_custom_rule(self) -> None:
        text, values = assigned_lines(GENERIC_NAMES)
        code, findings, output = self.scan(text, (GENERIC_RULE,))
        self.assertEqual(code, 23)
        self.assert_findings_cover(findings, GENERIC_RULE, values)
        self.assertTrue(all(value not in output for value in values.values()))

    def test_placeholder_comment_does_not_hide_payment_secret(self) -> None:
        value = generated_value("payment secret with placeholder comment")
        text = f"LIQPAY_PRIVATE_KEY='{value}' # placeholder"

        code, findings, output = self.scan(text, (PAYMENT_RULE,))
        self.assertEqual(code, 23)
        self.assertTrue(any(f.get("RuleID") == PAYMENT_RULE for f in findings))
        self.assertNotIn(value, output)

        code, findings, output = self.scan(text)
        self.assertEqual(code, 23)
        self.assertTrue(findings)
        self.assertNotIn(value, output)

    def test_references_placeholders_and_public_values_are_not_findings(self) -> None:
        benign = "\n".join(
            (
                "LIQPAY_PRIVATE_KEY=",
                "FONDY_SECRET_KEY=${FONDY_SECRET_KEY}",
                "WAYFORPAY_API_KEY={{ WAYFORPAY_API_KEY }}",
                "MEDUSA_SECRET_KEY=replace-me",
                "JWT_SECRET=your-secret",
                "REDIS_PASSWORD=changeme",
                "CLOUDFLARE_API_TOKEN=process.env.CLOUDFLARE_API_TOKEN",
                "R2_ACCESS_KEY_ID=public-account-000000",
                '"FONDY_SECRET_KEY": "${FONDY_SECRET_KEY}"',
                "This prose mentions a token and a private key without assigning either.",
            )
        )
        code, findings, _ = self.scan(benign, (PAYMENT_RULE, SERVICE_RULE, GENERIC_RULE))
        self.assertEqual(code, 0)
        self.assertEqual(findings, [])

    def test_builtin_generic_api_key_rule_remains_enabled(self) -> None:
        # A deterministic high-entropy generic key exists only in memory.
        synthetic_key = generated_value("built-in generic rule probe")
        code, findings, output = self.scan("BUILD_API_KEY=" + synthetic_key, ("generic-api-key",))
        self.assertEqual(code, 23)
        rule_ids = {f.get("RuleID") for f in findings}
        self.assertIn("generic-api-key", rule_ids)
        self.assertNotIn(synthetic_key, output)


if __name__ == "__main__":
    unittest.main(argv=[sys.argv[0]])
