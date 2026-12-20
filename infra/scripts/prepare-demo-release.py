#!/usr/bin/env python3
"""Prepare a review-only, digest-scoped public-demo release grant."""

from __future__ import annotations

import argparse
import base64
import difflib
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

REPOSITORY = "Georgekgk2/Life-MP"
COMMERCE_REPO = "ghcr.io/georgekgk2/life-commerce"
STOREFRONT_REPO = "ghcr.io/georgekgk2/life-storefront"
ISSUER = "https://token.actions.githubusercontent.com"
IDENTITY = "https://github.com/Georgekgk2/Life-MP/.github/workflows/release-images.yml@refs/heads/main"
PREDICATE = "https://slsa.dev/provenance/v1"
HEX64 = re.compile(r"^[0-9a-f]{64}$")
COMMIT = re.compile(r"^[0-9a-f]{40}$")


def _json(value: str, label: str):
    try:
        return json.loads(value)
    except (TypeError, json.JSONDecodeError) as exc:
        raise ValueError(f"Invalid {label} JSON") from exc


def _digest_image(images: dict, service: str, repository: str) -> str:
    image = images.get(service)
    if not isinstance(image, dict) or image.get("repository") != repository:
        raise ValueError(f"Manifest {service} repository is not the approved repository")
    digest = image.get("digest")
    if not isinstance(digest, str) or not re.fullmatch(r"sha256:[0-9a-f]{64}", digest):
        raise ValueError(f"Manifest {service} must use an immutable sha256 digest")
    return f"{repository}@{digest}"


def parse_manifest(manifest: dict) -> dict:
    if not isinstance(manifest, dict):
        raise ValueError("Release manifest must be an object")
    source = manifest.get("sourceCommit")
    if not isinstance(source, str) or not COMMIT.fullmatch(source):
        raise ValueError("Manifest sourceCommit must be a full 40-character commit SHA")
    provenance = manifest.get("provenance")
    if manifest.get("policyStatus") != "CONTAINED_PHASE_P2":
        raise ValueError("Manifest is not from the contained Phase P2 release")
    if not isinstance(provenance, dict) or provenance.get("system") != "sigstore-cosign-keyless" or any(
        provenance.get(key) != expected
        for key, expected in (("attestationType", PREDICATE), ("certificateIssuer", ISSUER), ("certificateIdentity", IDENTITY))
    ):
        raise ValueError("Manifest provenance identity does not match the release workflow")
    images = manifest.get("images")
    if not isinstance(images, dict):
        raise ValueError("Manifest images are missing")
    result_images = {
        "commerce": _digest_image(images, "commerce", COMMERCE_REPO),
        "storefront": _digest_image(images, "storefront", STOREFRONT_REPO),
    }
    for service in ("commerce", "storefront"):
        if images[service].get("tag") != f"sha-{source}":
            raise ValueError(f"Manifest {service} tag is not bound to sourceCommit")
    return {
        "source_commit": source,
        "images": result_images,
    }


def verify_attestation(output: str, image: str, source_commit: str) -> None:
    """Validate the same SLSA subject/source binding as demo-release-provenance.ts."""
    try:
        parsed = json.loads(output)
        envelopes = parsed if isinstance(parsed, list) else [parsed]
    except json.JSONDecodeError:
        try:
            envelopes = [json.loads(line) for line in output.splitlines() if line.strip()]
        except json.JSONDecodeError as exc:
            raise ValueError("Cosign returned invalid attestation JSON") from exc
    wanted = image.rsplit("@sha256:", 1)[-1]
    if not HEX64.fullmatch(wanted) or not isinstance(envelopes, list) or not envelopes:
        raise ValueError("Cosign result is missing a valid immutable image attestation")
    for envelope in envelopes:
        try:
            payload = json.loads(base64.b64decode(envelope["payload"], validate=True))
            subjects = payload["subject"]
            dependencies = payload["predicate"]["buildDefinition"]["resolvedDependencies"]
        except (KeyError, TypeError, ValueError, json.JSONDecodeError) as exc:
            raise ValueError("Cosign attestation has an invalid SLSA envelope") from exc
        if payload.get("predicateType") != PREDICATE:
            raise ValueError("Cosign attestation predicate type is not SLSA v1")
        if not any(subject.get("digest", {}).get("sha256") == wanted for subject in subjects):
            raise ValueError("Cosign attestation does not bind the image digest")
        if not any(dep.get("digest", {}).get("gitCommit") == source_commit for dep in dependencies):
            raise ValueError("Cosign attestation does not bind the exact source commit")


def _run(args: list[str], cwd: Path, *, json_result=False) -> str | object:
    result = subprocess.run(args, cwd=cwd, text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False, timeout=60)
    if result.returncode:
        raise ValueError(f"Command failed: {args[0]} (exit {result.returncode})")
    return _json(result.stdout, "command output") if json_result else result.stdout.strip()


def collect_evidence(root: Path, manifest: dict) -> tuple[dict, dict]:
    """Require exact local HEAD, clean checkout, successful CI/release, and verified Cosign."""
    release = parse_manifest(manifest)
    head = _run(["git", "rev-parse", "HEAD"], root)
    if head != release["source_commit"]:
        raise ValueError("Checkout HEAD must equal the release manifest sourceCommit")
    if _run(["git", "status", "--porcelain", "--untracked-files=all"], root):
        raise ValueError("Use a clean checkout at the exact release commit")
    origin = _run(["git", "remote", "get-url", "origin"], root)
    if not re.fullmatch(r"(?:https://github\.com/Georgekgk2/Life-MP(?:\.git)?|git@github\.com:Georgekgk2/Life-MP(?:\.git)?)", origin):
        raise ValueError("Origin must be Georgekgk2/Life-MP on GitHub")
    _run(["git", "fetch", "origin", "main"], root)
    if _run(["git", "rev-parse", "FETCH_HEAD"], root) != head:
        raise ValueError("Release commit must be the current fetched origin/main")
    policy = json.loads((root / "infra/deployment-policy.json").read_text(encoding="utf-8"))
    current = policy["scoped_demo_update"]
    runner = root / current["runner"]["path"]
    if hashlib.sha256(runner.read_bytes()).hexdigest() != current["runner"]["sha256"]:
        raise ValueError("Current canonical runner bytes do not match the existing scoped policy pin")
    changed_migrations = _run(["git", "diff", "--name-only", f"{current['source_commit']}..{head}", "--",
                               "apps/commerce/src/modules/marketplace/migrations", "apps/commerce/src/migrations"], root)
    if changed_migrations:
        raise ValueError("Release contains migration changes; prepare their exact backup and migration scope manually")

    runs = _run(["gh", "run", "list", "--repo", REPOSITORY, "--commit", head,
                 "--json", "databaseId,headSha,headBranch,event,status,conclusion,workflowName", "--limit", "100"], root, json_result=True)
    if not isinstance(runs, list):
        raise ValueError("GitHub did not return a workflow run list")
    successful = [r for r in runs if isinstance(r, dict) and r.get("headSha") == head and r.get("headBranch") == "main" and r.get("event") == "push" and r.get("status") == "completed" and r.get("conclusion") == "success"]
    by_name = {}
    for run in successful:
        name = run.get("workflowName")
        if name in by_name:
            raise ValueError(f"Multiple successful {name} runs exist for this commit; resolve ambiguity manually")
        by_name[name] = run
    required = ("CI", "Release Container Images (GHCR)")
    if any(name not in by_name for name in required):
        raise ValueError("Both successful main-push CI and release workflow runs are required for the exact commit")
    run_id = by_name[required[1]].get("databaseId")
    if type(run_id) is not int or run_id <= 0 or type(by_name[required[0]].get("databaseId")) is not int or by_name[required[0]]["databaseId"] <= 0:
        raise ValueError("Release workflow run ID is invalid")
    for name in required:
        verified = _run(["gh", "run", "view", str(by_name[name]["databaseId"]), "--repo", REPOSITORY,
                         "--json", "headSha,headBranch,event,status,conclusion"], root, json_result=True)
        if verified != {"headSha": head, "headBranch": "main", "event": "push", "status": "completed", "conclusion": "success"}:
            raise ValueError(f"GitHub run details do not confirm successful {name} for the exact source commit")
    for image in release["images"].values():
        output = _run(["cosign", "verify-attestation", "--type", PREDICATE,
                       "--certificate-oidc-issuer", ISSUER, "--certificate-identity", IDENTITY, image], root)
        verify_attestation(output, image, head)
    return release, {"ci_run_id": by_name[required[0]]["databaseId"], "release_run_id": run_id}


def build_proposal(root: Path, release: dict, run_id: int) -> tuple[dict, str]:
    """Create a machine-readable grant and a review-only patch; never write repo files."""
    policy_path = root / "infra/deployment-policy.json"
    policy = json.loads(policy_path.read_text(encoding="utf-8"))
    old = policy["scoped_demo_update"]
    prefix = release["source_commit"][:7]
    grant_id = f"DEMO-UPDATE-{prefix}"
    backup = f"/var/backups/life-mp/demo-{prefix}"
    if not isinstance(old.get("id"), str) or not isinstance(old.get("source_commit"), str):
        raise ValueError("Current scoped grant is malformed")
    if hashlib.sha256((root / old["runner"]["path"]).read_bytes()).hexdigest() != old["runner"]["sha256"]:
        raise ValueError("Current canonical runner bytes do not match the existing scoped policy pin")

    replacements = {
        old["source_commit"]: release["source_commit"],
        str(old["release_run_id"]): str(run_id),
        old["host_backup_directory"]: backup,
        old["id"]: grant_id,
        old["images"]["commerce"]: release["images"]["commerce"],
        old["images"]["storefront"]: release["images"]["storefront"],
    }
    files = ["infra/deployment-policy.json", "packages/config/src/demo-update-authorization.ts",
             "packages/config/test/demo-update-authorization.test.ts", "deploy/docker-compose.prod.yml",
             "infra/scripts/promote-public-demo.sh"]
    before_after = {}
    for rel in files:
        path = root / rel
        before = path.read_text(encoding="utf-8")
        after = before
        for prior, current in replacements.items():
            if prior not in after:
                continue
            after = after.replace(prior, current)
        if rel.endswith("promote-public-demo.sh"):
            after = re.sub(r'(?m)^STATE=/var/backups/life-mp/demo-[a-f0-9]{7}$', f"STATE={backup}", after)
        if rel.endswith("deployment-policy.json"):
            after = json.dumps(policy, ensure_ascii=False, indent=2) + "\n"
            for prior, current in replacements.items():
                after = after.replace(prior, current)
        before_after[rel] = (before, after)

    policy_obj = json.loads(before_after["infra/deployment-policy.json"][1])
    policy_obj["rationale"] = (
        f"Phase P2 allows immutable CI publication and this exact scoped public-demo update only through the existing hash-bound runner. "
        f"The proposed grant targets source {release['source_commit']} and release run {run_id}; it remains subject to the required PR checks and exact owner approval before deployment. "
        "This proposal does not authorize generic deployment, change global gates, alter environment topology, or claim that a deployment occurred. "
        "No migration files differ from the prior scoped grant source."
    )
    before_after["infra/deployment-policy.json"] = (before_after["infra/deployment-policy.json"][0], json.dumps(policy_obj, ensure_ascii=False, indent=2) + "\n")

    remote_after = before_after["infra/scripts/promote-public-demo.sh"][1]
    policy_after = before_after["infra/deployment-policy.json"][1]
    policy_obj = json.loads(policy_after)
    policy_obj["scoped_demo_update"]["remote_script"]["sha256"] = hashlib.sha256(remote_after.encode()).hexdigest()
    before_after["infra/deployment-policy.json"] = (before_after["infra/deployment-policy.json"][0], json.dumps(policy_obj, ensure_ascii=False, indent=2) + "\n")

    # The read-only backup client pins the entire deployment policy. Refresh that chain as
    # part of the proposal so the later approved grant does not leave CI with stale pins.
    deployment_policy_sha = hashlib.sha256(before_after["infra/deployment-policy.json"][1].encode()).hexdigest()
    client_path = root / "infra/scripts/backup-check-client.py"
    client_before = client_path.read_text(encoding="utf-8")
    old_deployment_policy_sha = json.loads((root / "infra/backup-check-policy.json").read_text(encoding="utf-8"))["deployment_policy_sha256"]
    client_after = client_before.replace(old_deployment_policy_sha, deployment_policy_sha)
    if client_after == client_before:
        raise ValueError("Backup client deployment-policy pin was not found")
    backup_policy_path = root / "infra/backup-check-policy.json"
    backup_policy = json.loads(backup_policy_path.read_text(encoding="utf-8"))
    backup_policy_before = backup_policy_path.read_text(encoding="utf-8")
    backup_policy["deployment_policy_sha256"] = deployment_policy_sha
    backup_policy["client_sha256"] = hashlib.sha256(client_after.encode()).hexdigest()
    backup_policy_after = json.dumps(backup_policy, ensure_ascii=False, indent=2) + "\n"
    before_after["infra/scripts/backup-check-client.py"] = (client_before, client_after)
    before_after["infra/backup-check-policy.json"] = (backup_policy_before, backup_policy_after)
    patch = "".join("".join(difflib.unified_diff(
        before.splitlines(keepends=True), after.splitlines(keepends=True),
        fromfile=f"a/{rel}", tofile=f"b/{rel}"))
        for rel, (before, after) in before_after.items())
    proposal = {
        "status": "prepared-for-owner-review",
        "approval_required_before_deployment": True,
        "deployment_performed": False,
        "authorization": {
            "id": grant_id, "environment": "public-demo", "source_commit": release["source_commit"],
            "release_run_id": run_id, "host_backup_directory": backup,
            "images": release["images"], "operations": ["discovery", "promote", "verify", "rollback"],
        },
        "proposed_files": list(before_after),
        "notes": ["Review and apply this proposal through the repository PR process; owner approval remains required before deployment.",
                  "This preparer does not authorize generic deployment, change global gates, or invoke the deployment runner."],
    }
    return proposal, patch


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", type=Path, help="unmodified IMAGE_DIGESTS.json release artifact")
    parser.add_argument("--output-dir", required=True, type=Path, help="new review-artifact directory")
    args = parser.parse_args()
    root = Path(__file__).resolve().parents[2]
    try:
        manifest = _json(args.manifest.read_text(encoding="utf-8"), "release manifest")
        release, runs = collect_evidence(root, manifest)
        proposal, patch = build_proposal(root, release, runs["release_run_id"])
        output = args.output_dir.resolve()
        output.mkdir(mode=0o700, parents=True, exist_ok=False)
        backup_release = json.dumps({"release_path": proposal["authorization"]["host_backup_directory"]}, indent=2) + "\n"
        for name, contents in (("proposed-grant.json", json.dumps({**proposal, "evidence": runs}, ensure_ascii=False, indent=2) + "\n"), ("proposed-changes.patch", patch), ("backup-check-release.json", backup_release)):
            target = output / name
            target.write_text(contents, encoding="utf-8")
            target.chmod(0o600)
        print(json.dumps({"status": proposal["status"], "output_dir": str(output), "files": ["proposed-grant.json", "proposed-changes.patch", "backup-check-release.json"]}))
        return 0
    except (OSError, ValueError, KeyError, TypeError, subprocess.SubprocessError) as exc:
        print(f"preparation failed: {exc}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
