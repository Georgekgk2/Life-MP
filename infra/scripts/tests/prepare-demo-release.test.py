#!/usr/bin/env python3
"""Offline synthetic tests for prepare-demo-release.py."""

import base64
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "prepare-demo-release.py"
SPEC = importlib.util.spec_from_file_location("prepare_demo_release", SCRIPT)
PREP = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(PREP)


def manifest():
    return {
        "sourceCommit": "a" * 40,
        "buildTimestamp": "2026-12-20T00:00:00Z",
        "policyStatus": "CONTAINED_PHASE_P2",
        "provenance": {"system": "sigstore-cosign-keyless", "attestationType": PREP.PREDICATE,
                       "certificateIssuer": PREP.ISSUER, "certificateIdentity": PREP.IDENTITY},
        "images": {
            "commerce": {"repository": PREP.COMMERCE_REPO, "tag": "sha-" + "a" * 40, "digest": "sha256:" + "b" * 64},
            "storefront": {"repository": PREP.STOREFRONT_REPO, "tag": "sha-" + "a" * 40, "digest": "sha256:" + "c" * 64},
        },
    }


class PrepareDemoReleaseTests(unittest.TestCase):
    def test_accepts_real_release_manifest_shape_and_pins_digests(self):
        got = PREP.parse_manifest(manifest())
        self.assertEqual(got["source_commit"], "a" * 40)
        self.assertEqual(got["images"]["commerce"], PREP.COMMERCE_REPO + "@sha256:" + "b" * 64)

    def test_rejects_mutable_image_tag_and_wrong_workflow_identity(self):
        value = manifest()
        value["images"]["commerce"]["digest"] = "sha-main"
        with self.assertRaisesRegex(ValueError, "immutable sha256"):
            PREP.parse_manifest(value)
        value = manifest()
        value["provenance"]["certificateIdentity"] = "https://example.invalid"
        with self.assertRaisesRegex(ValueError, "provenance identity"):
            PREP.parse_manifest(value)
        value = manifest()
        value["images"]["storefront"]["tag"] = "latest"
        with self.assertRaisesRegex(ValueError, "tag is not bound"):
            PREP.parse_manifest(value)

    def test_cosign_provenance_requires_exact_digest_and_source_commit(self):
        image = PREP.COMMERCE_REPO + "@sha256:" + "b" * 64
        statement = {"predicateType": PREP.PREDICATE,
                     "subject": [{"digest": {"sha256": "b" * 64}}],
                     "predicate": {"buildDefinition": {"resolvedDependencies": [{"digest": {"gitCommit": "a" * 40}}]}}}
        envelope = json.dumps({"payload": base64.b64encode(json.dumps(statement).encode()).decode()})
        PREP.verify_attestation(envelope, image, "a" * 40)
        with self.assertRaisesRegex(ValueError, "exact source commit"):
            PREP.verify_attestation(envelope, image, "d" * 40)

    def test_proposal_is_review_only_and_updates_runner_backup_hash_pins(self):
        root = Path(__file__).resolve().parents[3]
        release = PREP.parse_manifest(manifest())
        proposal, patch = PREP.build_proposal(root, release, 123)
        self.assertTrue(proposal["approval_required_before_deployment"])
        self.assertFalse(proposal["deployment_performed"])
        self.assertIn("infra/backup-check-policy.json", patch)
        self.assertEqual(json.loads(json.dumps({"release_path": proposal["authorization"]["host_backup_directory"]})),
                         {"release_path": "/var/backups/life-mp/demo-aaaaaaa"})
        self.assertIn("DEMO-UPDATE-aaaaaaa", patch)
        self.assertIn("No migration files differ", patch)
        self.assertIn("demo-aaaaaaa", patch)
        checked = subprocess.run(["git", "apply", "--check", "-"], cwd=root, input=patch,
                                 text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False)
        self.assertEqual(checked.returncode, 0, checked.stderr)
        # Preparing a patch must not mutate the checked-in runner or policy.
        self.assertEqual(PREP.hashlib.sha256((root / "scripts/promote-public-demo.mjs").read_bytes()).hexdigest(),
                         json.loads((root / "infra/deployment-policy.json").read_text())["scoped_demo_update"]["runner"]["sha256"])


if __name__ == "__main__":
    unittest.main()
