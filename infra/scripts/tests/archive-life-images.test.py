#!/usr/bin/env python3
"""Offline tests for OCI archive verification. Leaves fixtures for inspection."""
import gzip
import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / 'archive-life-images.py'
spec = importlib.util.spec_from_file_location('archive_life_images', SCRIPT)
module = importlib.util.module_from_spec(spec)
assert spec and spec.loader
spec.loader.exec_module(module)


def make_layout(path: Path, corrupt=False):
    blobs = {'config': b'{"config":{}}', 'layer': b'layer-bytes'}
    if corrupt:
        blobs['layer'] += b'x'
    config_digest = hashlib.sha256(blobs['config']).hexdigest()
    layer_digest = hashlib.sha256(blobs['layer']).hexdigest()
    image_manifest = json.dumps({'schemaVersion': 2,
        'config': {'digest': 'sha256:' + config_digest, 'size': len(blobs['config'])},
        'layers': [{'digest': 'sha256:' + layer_digest, 'size': len(blobs['layer'])}]}).encode()
    manifest_digest = hashlib.sha256(image_manifest).hexdigest()
    index = json.dumps({'schemaVersion': 2, 'manifests': [{'digest': 'sha256:' + manifest_digest,
                                                           'size': len(image_manifest)}]}).encode()
    with tarfile.open(path, 'w:gz') as tar:
        entries = [('index.json', index), ('blobs/sha256/' + manifest_digest, image_manifest)]
        entries += [('blobs/sha256/' + hashlib.sha256(payload).hexdigest(), payload) for payload in blobs.values()]
        for name, payload in entries:
            info = tarfile.TarInfo(name)
            info.size = len(payload)
            tar.addfile(info, io.BytesIO(payload))


class ArchiveVerificationTests(unittest.TestCase):
    def test_accepts_oci_layout_with_all_blob_digests_verified(self):
        path = Path(tempfile.mkdtemp(prefix='life-image-archive-test-')) / 'valid.tar.gz'
        make_layout(path)
        module.verify_archive(path)

    def test_requires_exact_requested_digest(self):
        path = Path(tempfile.mkdtemp(prefix='life-image-archive-test-')) / 'expected.tar.gz'
        make_layout(path)
        with self.assertRaisesRegex(ValueError, 'exactly the requested'):
            module.verify_archive(path, 'sha256:' + '0' * 64)

    def test_rejects_missing_layer_blob(self):
        path = Path(tempfile.mkdtemp(prefix='life-image-archive-test-')) / 'corrupt.tar.gz'
        make_layout(path)
        # Rebuild a valid gzip layout that omits one referenced layer.
        with tarfile.open(path, 'r:gz') as source:
            members = [(m, source.extractfile(m).read()) for m in source if m.isfile()]
        layer_path = 'blobs/sha256/' + hashlib.sha256(b'layer-bytes').hexdigest()
        target = Path(tempfile.mkdtemp(prefix='life-image-archive-test-')) / 'missing.tar.gz'
        with tarfile.open(target, 'w:gz') as out:
            for member, payload in members:
                if member.name == layer_path:
                    continue
                member.size = len(payload)
                out.addfile(member, io.BytesIO(payload))
        with self.assertRaisesRegex(ValueError, 'missing or wrong-sized'):
            module.verify_archive(target)

    def test_rejects_archive_without_oci_index(self):
        path = Path(tempfile.mkdtemp(prefix='life-image-archive-test-')) / 'docker.tar.gz'
        with tarfile.open(path, 'w:gz') as tar:
            payload = b'[]'
            info = tarfile.TarInfo('manifest.json')
            info.size = len(payload)
            tar.addfile(info, io.BytesIO(payload))
        with self.assertRaisesRegex(ValueError, 'OCI image layout'):
            module.verify_archive(path)

    def test_wrong_volume_fails_before_remote_work(self):
        module.ROOT = Path(tempfile.mkdtemp(prefix='life-image-archive-test-'))
        with mock.patch.object(module.os.path, 'ismount', return_value=True), \
                mock.patch.object(module, 'run', return_value=b'<?xml version="1.0"?><plist><dict><key>VolumeUUID</key><string>AAAAAAAA-AAAA-AAAA-AAAA-AAAAAAAAAAAA</string></dict></plist>') as run:
            with self.assertRaisesRegex(ValueError, 'UUID'):
                module.check_volume('BBBBBBBB-BBBB-BBBB-BBBB-BBBBBBBBBBBB')
            self.assertEqual(run.call_count, 1)


if __name__ == '__main__':
    unittest.main()
