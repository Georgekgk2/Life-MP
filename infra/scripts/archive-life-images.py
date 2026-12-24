#!/usr/bin/env python3
"""Archive unused Life-MP images beyond the two rollback candidates per repository."""
from __future__ import annotations

import hashlib
import json
import os
import argparse
import gzip
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

ROOT = Path('/Volumes/Crucial X9 Pro/Backups/life-mp')
REPOS = ('ghcr.io/georgekgk2/life-commerce', 'ghcr.io/georgekgk2/life-storefront')
SSH = ['ssh', '-T', '-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'Port=22',
       '-o', 'Hostname=34.139.21.224', '-o', 'User=medgemma-user', '-o',
       'HostKeyAlias=34.139.21.224', '-o', 'ControlPath=none', '-o', 'ForwardAgent=no',
       '-o', 'ForwardX11=no', '-o', 'ClearAllForwardings=yes', '-o', 'ProxyCommand=none',
       '-o', 'ProxyJump=none', '-o', 'ConnectTimeout=8', 'jorvis-prod-vm']
DIGEST = re.compile(r'^sha256:[0-9a-f]{64}$')


def run(args: list[str], *, capture=True, input_bytes=None, allow_empty_lsof=False):
    p = subprocess.run(args, stdout=subprocess.PIPE if capture else None,
                       stderr=subprocess.PIPE if capture else None, input=input_bytes, check=False)
    if allow_empty_lsof and p.returncode == 1 and not p.stdout and not p.stderr:
        return b''
    if p.returncode:
        raise RuntimeError(f'{args[0]} failed ({p.returncode})')
    return p.stdout if capture else b''


def inventory() -> list[tuple[str, str]]:
    # Docker emits one JSON record per immutable repo digest with its image ID,
    # creation time and container use. The remote command contains no user data.
    code = r'''import json,subprocess
repos=%r
containers=subprocess.check_output(["docker","ps","-aq","--no-trunc"],text=True).split()
used=set()
for c in containers:
 try: used.add(subprocess.check_output(["docker","inspect","-f","{{.Image}}",c],text=True).strip())
 except subprocess.CalledProcessError: raise SystemExit(2)
for repo in repos:
 raw=subprocess.check_output(["docker","image","ls","--no-trunc","--digests","--format","{{.Repository}}|{{.Digest}}|{{.ID}}|{{.CreatedAt}}",repo],text=True)
 for line in raw.splitlines():
  parts=line.split("|",3)
  if len(parts)==4 and parts[0]==repo and parts[1].startswith("sha256:"):
   inspect=json.loads(subprocess.check_output(["docker","image","inspect",parts[2]],text=True))[0]
   refs=inspect.get("RepoDigests") or []
   if repo+"@"+parts[1] not in refs: raise SystemExit(3)
   print(json.dumps({"repo":repo,"digest":parts[1],"id":parts[2],"created":parts[3],"used":parts[2] in used}))
''' % (REPOS,)
    raw = run(SSH + ['python3', '-'], input_bytes=code.encode()).decode()
    items = [json.loads(line) for line in raw.splitlines() if line.strip()]
    selected = []
    for repo in REPOS:
        rows = [x for x in items if x.get('repo') == repo and isinstance(x.get('digest'), str) and DIGEST.fullmatch(x['digest'])]
        if not rows:
            raise ValueError(f'No immutable digests found for {repo}')
        rows.sort(key=lambda x: x['created'], reverse=True)
        unused = [r for r in rows if not r.get('used')]
        selected.extend(unused[2:])
    unique = {(x['repo'], x['digest']): x for x in selected}
    return [(repo, digest) for repo, digest in sorted(unique)]


def verify_archive(path: Path, expected_digest: str | None = None) -> None:
    # A tar end marker can precede the gzip trailer. Validate the trailer too.
    with gzip.open(path, 'rb') as compressed:
        while compressed.read(1024 * 1024):
            pass
    index, blobs = None, {}
    with tarfile.open(path, 'r|gz') as tf:
        for member in tf:
            if member.name == 'index.json':
                stream = tf.extractfile(member)
                if stream is None:
                    raise ValueError('OCI index is unreadable')
                index = json.load(stream)
            elif member.name.startswith('blobs/sha256/'):
                named = member.name.rsplit('/', 1)[-1]
                if not re.fullmatch(r'[0-9a-f]{64}', named):
                    raise ValueError('Invalid OCI blob path')
                stream = tf.extractfile(member)
                if stream is None:
                    raise ValueError('OCI blob is unreadable')
                check, size = hashlib.sha256(), 0
                while data := stream.read(1024 * 1024):
                    check.update(data)
                    size += len(data)
                if check.hexdigest() != named:
                    raise ValueError('OCI blob digest mismatch')
                if named in blobs:
                    raise ValueError('Duplicate OCI blob')
                blobs[named] = size
    if not isinstance(index, dict) or not isinstance(index.get('manifests'), list) or not index['manifests']:
        raise ValueError('Archive is not a valid OCI image layout')
    refs = set()
    for descriptor in index['manifests']:
        digest = descriptor.get('digest') if isinstance(descriptor, dict) else None
        if not isinstance(digest, str) or not DIGEST.fullmatch(digest):
            raise ValueError('OCI index has an invalid manifest digest')
        refs.add(digest[7:])
        if descriptor.get('size') != blobs.get(digest[7:]):
            raise ValueError('OCI index references a missing or wrong-sized manifest blob')
    if not refs <= blobs.keys():
        raise ValueError('OCI index references a missing manifest blob')
    all_refs = set(refs)
    for manifest_digest in refs:
        raw_path = f'blobs/sha256/{manifest_digest}'
        # Stream archive once to obtain the manifest JSON. Archive is bounded to
        # approved image blobs and no filesystem extraction occurs.
        with tarfile.open(path, 'r|gz') as tf:
            manifest_data = None
            for member in tf:
                if member.name == raw_path:
                    stream = tf.extractfile(member)
                    if stream is not None:
                        manifest_data = json.load(stream)
                    break
        if not isinstance(manifest_data, dict):
            raise ValueError('OCI manifest is missing or invalid')
        config = manifest_data.get('config')
        layers = manifest_data.get('layers')
        if not isinstance(config, dict) or not isinstance(layers, list) or not layers:
            raise ValueError('OCI manifest has no config or image layers')
        for blob in [config, *layers]:
            blob_digest = blob.get('digest') if isinstance(blob, dict) else None
            if not isinstance(blob_digest, str) or not DIGEST.fullmatch(blob_digest):
                raise ValueError('OCI manifest contains an invalid blob digest')
            blob_hex = blob_digest[7:]
            if blob.get('size') != blobs.get(blob_hex):
                raise ValueError('OCI manifest references a missing or wrong-sized config/layer')
            all_refs.add(blob_hex)
    if not all_refs <= blobs.keys():
        raise ValueError('OCI manifest references a missing blob')
    if expected_digest and refs != {expected_digest[7:]}:
        raise ValueError('OCI index does not contain exactly the requested image digest')


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open('rb') as stream:
        while chunk := stream.read(1024 * 1024):
            digest.update(chunk)
    return digest.hexdigest()


def check_volume(volume_uuid: str) -> None:
    import plistlib
    mount = Path('/Volumes/Crucial X9 Pro')
    if mount.is_symlink() or ROOT.is_symlink() or not os.path.ismount(mount) or not ROOT.is_dir():
        raise ValueError('Required backup volume or destination is missing or symlinked')
    info = plistlib.loads(run(['diskutil', 'info', '-plist', str(mount)]))
    if info.get('VolumeUUID') != volume_uuid:
        raise ValueError('Mounted volume UUID does not match the requested backup disk')
    if ROOT.resolve() != ROOT or ROOT.stat().st_dev != mount.stat().st_dev:
        raise ValueError('Archive directory must be on the verified volume')


def archive(repo: str, digest: str) -> None:
    if repo not in REPOS or not DIGEST.fullmatch(digest):
        raise ValueError('Refusing an unapproved repository or mutable image reference')
    ref = f'{repo}@{digest}'
    stem = f'{repo.rsplit("/", 1)[-1]}-{digest[7:]}'
    final = ROOT / f'{stem}.docker.tar.gz'
    sidecar = ROOT / f'{stem}.json'
    if final.is_symlink() or sidecar.is_symlink():
        raise ValueError('Refusing symlinked archive or sidecar')
    if final.exists() or sidecar.exists():
        if final.is_file() and sidecar.is_file():
            verify_archive(final, digest)
            metadata = json.loads(sidecar.read_text())
            if metadata.get('image') == ref and metadata.get('archive_sha256') == sha256_file(final):
                return
        raise ValueError(f'Existing archive is incomplete or does not verify: {stem}')
    fd, tmpname = tempfile.mkstemp(prefix=f'.{stem}.', dir=ROOT)
    os.close(fd)
    temp = Path(tmpname)
    try:
        check_remote(ref)
        proc = subprocess.Popen(SSH + ['docker', 'image', 'save', ref], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        assert proc.stdout is not None
        with temp.open('wb') as raw, gzip.GzipFile(fileobj=raw, mode='wb', compresslevel=1, mtime=0) as gz:
            shutil.copyfileobj(proc.stdout, gz)
        _, err = proc.communicate()
        if proc.returncode:
            raise RuntimeError('Remote docker save failed')
        verify_archive(temp, digest)
        checksum = sha256_file(temp)
        if final.exists():
            raise ValueError('Archive appeared during write, refusing to overwrite')
        temp.rename(final)
        sidecar.write_text(json.dumps({'image': ref, 'archive_sha256': checksum}, sort_keys=True) + '\n')
    finally:
        # Preserve failed temporary evidence for operator inspection. A later
        # run refuses to overwrite an existing final archive or sidecar.
        pass


def check_remote(ref: str) -> None:
    script = r'''set -euo pipefail
ref=$1
[[ "$ref" =~ ^ghcr\.io/georgekgk2/life-(commerce|storefront)@sha256:[a-f0-9]{64}$ ]]
repo=${ref%@*}
test "$(docker image inspect --format '{{range .RepoDigests}}{{println .}}{{end}}' "$ref" | grep -Fx "$ref")" = "$ref"
test "$(docker image inspect --format '{{.Id}}' "$ref")" = "sha256:${ref##*@sha256:}"
test -n "$(docker image inspect --format '{{range .RepoTags}}{{println .}}{{end}}' "$ref")"
'''
    run(SSH + ['bash', '-se', '--', ref], input_bytes=script.encode())


# Runs on the server right before removal. It repeats the usage and rollback
# checks there, so a stale inventory cannot remove a protected image.
REMOTE_ROTATE = r'''set -euo pipefail
ref=$1
[[ "$ref" =~ ^ghcr\.io/georgekgk2/life-(commerce|storefront)@sha256:[a-f0-9]{64}$ ]]
repo=${ref%@*}; id=sha256:${ref##*@sha256:}
lock=/var/backups/life-mp/demo-3d12005.lock
test -f "$lock"; exec 9<"$lock"; flock -n 9
used=$(docker ps -aq --no-trunc | xargs -r docker inspect -f '{{.Image}}' | sort -u)
test -n "$used"
if grep -Fxq "$id" <<<"$used"; then exit 2; fi
ids=$(docker images --no-trunc --format '{{.CreatedAt}}|{{.ID}}' "$repo" | sort -r | cut -d'|' -f2 | awk '!seen[$0]++')
unused=$(grep -Fxv -f <(printf '%s\n' "$used") <<<"$ids")
grep -Fxq "$id" < <(tail -n +3 <<<"$unused")
id="sha256:${ref##*@sha256:}"
test "$(docker image inspect --format '{{.Id}} {{json .RepoDigests}} {{json .RepoTags}}' "$ref")" = "$id [\"$ref\"] [\"$ref\"]"
rc=0; sudo -n lsof "$HOME/life-mp-backup/housekeeping.lock" >/dev/null || rc=$?; test "$rc" = 1
docker image rm --no-prune "$ref"
remaining=$(docker image ls --no-trunc --digests --format '{{.Repository}}@{{.Digest}}' "$repo")
if grep -Fxq "$ref" <<< "$remaining"; then exit 3; fi
'''


def rotate(repo: str, digest: str, volume_uuid: str) -> None:
    ref = f'{repo}@{digest}'
    stem = f'{repo.rsplit("/", 1)[-1]}-{digest[7:]}'
    archive_path, sidecar = ROOT / f'{stem}.docker.tar.gz', ROOT / f'{stem}.json'
    if ROOT.is_symlink() or archive_path.is_symlink() or sidecar.is_symlink() or any(p.stat().st_dev != ROOT.stat().st_dev for p in (archive_path, sidecar)):
        raise ValueError('Backup archive paths cannot be symlinks')
    verify_archive(archive_path, digest)
    meta = json.loads(sidecar.read_text())
    if meta.get('image') != ref or meta.get('archive_sha256') != sha256_file(archive_path):
        raise ValueError('Archive sidecar or checksum mismatch')
    check_volume(volume_uuid)
    if Path.home().joinpath('.local/state/update-all/lock').exists():
        raise ValueError('update-all lock is active')
    run(['python3', '-IB', str(Path.home() / '.config/agent-harness/tools/verify_control_plane.py')])
    if run(['lsof', str(archive_path), str(sidecar)], allow_empty_lsof=True):
        raise ValueError('Archive is open')
    print(f'Verified {ref} archive={meta["archive_sha256"]} rollback=docker image load -i {archive_path.name}', flush=True)
    run(SSH + ['bash', '-se', '--', ref], input_bytes=REMOTE_ROTATE.encode())
    print(f'Removed {ref}', flush=True)
    run(['python3', '-IB', str(Path.home() / '.config/agent-harness/tools/verify_control_plane.py')])
    if Path.home().joinpath('.local/state/update-all/lock').exists():
        raise ValueError('update-all lock became active')


def main() -> int:
    try:
        parser = argparse.ArgumentParser(description=__doc__)
        parser.add_argument('--volume-uuid', required=True)
        parser.add_argument('--rotate', action='store_true')
        args = parser.parse_args()
        if not re.fullmatch(r'[A-F0-9-]{36}', args.volume_uuid):
            raise ValueError('Invalid expected volume UUID')
        check_volume(args.volume_uuid)
        usage = shutil.disk_usage(ROOT)
        if usage.free < 2 * 1024**3:
            raise ValueError('Less than 2 GiB free in the backup destination')
        selected = inventory()
        for repo, digest in selected:
            archive(repo, digest)
        if args.rotate:
            for repo, digest in selected:
                rotate(repo, digest, args.volume_uuid)
        print('Verified Life-MP image archive set is current.')
        return 0
    except (OSError, ValueError, RuntimeError, json.JSONDecodeError) as exc:
        print(f'Archive stopped: {exc}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
