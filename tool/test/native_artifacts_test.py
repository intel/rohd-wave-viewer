# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause
#
# native_artifacts_test.py
# Tests native Wellen bridge packaging and verification.
#
# 2026 December 07
# Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

import importlib.util
import io
import json
from pathlib import Path
import struct
import sys
import tarfile
import tempfile
import unittest
from unittest.mock import MagicMock, patch


ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "packages/dart_wellen/tool"))
spec = importlib.util.spec_from_file_location(
    "native_artifacts", ROOT / "packages/dart_wellen/tool/native_artifacts.py",
)
native = importlib.util.module_from_spec(spec)
spec.loader.exec_module(native)
COMMIT = "a" * 40


class NativeArtifactsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        self.package = self.root / "packages/dart_wellen"
        (self.package / "tool").mkdir(parents=True)
        (self.package / "pubspec.yaml").write_text(
            "version: 0.1.4\ndependencies:\n  flutter_rust_bridge: 2.13.0\n"
        )
        (self.package / native.web.MANIFEST).write_text(json.dumps({
            "version": "0.1.4", "bridge_version": "2.13.0", "profile": "release",
            "archive_url": "https://example.org/dart_wellen-0.1.4-web.tar.gz",
            "files": list(native.web.FILES),
        }))
        generated = self.package / "lib/src/rust/frb_generated.dart"
        generated.parent.mkdir(parents=True)
        generated.write_text("int get rustContentHash => 42;\n")
        self.inputs = self.root / "inputs"
        self.files = {
            "linux-x64": b"\x7fELF\x02\x01" + bytes(10) + struct.pack("<HH", 3, 62),
            "macos-arm64": struct.pack("<IIII", 0xFEEDFACF, 0x0100000C, 0, 6),
            "macos-x64": struct.pack("<IIII", 0xFEEDFACF, 0x01000007, 0, 6),
        }
        for platform, name in native.FILES.items():
            path = self.inputs / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(self.files[platform])
            (self.inputs / f"{platform}.json").write_text(json.dumps({
                "version": "0.1.4", "bridge_version": "2.13.0",
                "source_commit": COMMIT, "content_hash": 42, "file": name,
                "sha256": native.web.digest(self.files[platform]),
            }))

    def prepare(self):
        with patch.object(native.web, "source_commit", return_value=COMMIT):
            native.prepare(self.package, self.root, self.inputs)

    def test_prepare_and_offline_verification(self):
        self.prepare()
        manifest = json.loads((self.package / native.BUILD_MANIFEST).read_text())
        native.verify(self.package, manifest)
        self.assertEqual((self.package / native.FILES["linux-x64"]).stat().st_mode & 0o777, 0o644)
        with patch.object(native.web, "download") as download:
            native.install(self.package)
            download.assert_not_called()
        archive = self.root / "build/dart_wellen-0.1.4-native.tar.gz"
        self.assertEqual(native.web.digest(archive.read_bytes()), manifest["archive_sha256"])
        original = archive.read_bytes()
        self.prepare()
        self.assertEqual(original, archive.read_bytes())

    def test_wrong_commit_or_architecture_rejected(self):
        metadata = self.inputs / "macos-x64.json"
        contents = json.loads(metadata.read_text())
        contents["source_commit"] = "b" * 40
        metadata.write_text(json.dumps(contents))
        with self.assertRaisesRegex(ValueError, "provenance"):
            self.prepare()
        with self.assertRaisesRegex(ValueError, "macos-x64"):
            native.validate_binary("macos-x64", self.files["macos-arm64"])

    def test_collection_rejects_dirty_source(self):
        library = MagicMock()
        library.frb_get_rust_content_hash.return_value = 42
        with patch.object(native.ctypes, "CDLL", return_value=library), \
                patch.object(native.web, "source_commit", return_value=COMMIT), \
                patch.object(native.subprocess, "run", return_value=MagicMock(stdout=" M source\n")):
            with self.assertRaisesRegex(ValueError, "clean source checkout:\n M source"):
                native.collect(
                    self.package, self.root, "linux-x64",
                    self.inputs / native.FILES["linux-x64"], self.root / "output",
                )
        self.assertFalse((self.root / "output").exists())

    def test_collection_checks_the_compiled_content_hash(self):
        library = MagicMock()
        library.frb_get_rust_content_hash.return_value = 41
        with patch.object(native.ctypes, "CDLL", return_value=library):
            with self.assertRaisesRegex(ValueError, "content hash"):
                native.collect(
                    self.package, self.root, "linux-x64",
                    self.inputs / native.FILES["linux-x64"], self.root / "output",
                )
        self.assertFalse((self.root / "output").exists())

    def test_tampering_is_not_silently_reinstalled(self):
        self.prepare()
        (self.package / native.FILES["linux-x64"]).write_bytes(b"bad")
        with patch.object(native.web, "download") as download:
            with self.assertRaisesRegex(ValueError, "checksum"):
                native.install(self.package)
            download.assert_not_called()

    def test_git_download_and_reject_bad_archive(self):
        self.prepare()
        manifest = (self.package / native.BUILD_MANIFEST).read_bytes()
        archive = (self.root / "build/dart_wellen-0.1.4-native.tar.gz").read_bytes()
        (self.package / native.BUILD_MANIFEST).unlink()
        for name in native.FILES.values():
            (self.package / name).unlink()
        with patch.object(native.web, "download", side_effect=[manifest, archive]):
            native.install(self.package)
        native.verify(self.package, json.loads(manifest))
        (self.package / native.BUILD_MANIFEST).unlink()
        with patch.object(native.web, "download", side_effect=[manifest, b"bad"]):
            with self.assertRaisesRegex(ValueError, "SHA-256"):
                native.install(self.package)

    def test_reject_unsafe_archive(self):
        self.prepare()
        metadata = json.loads((self.package / native.BUILD_MANIFEST).read_text())
        (self.package / native.BUILD_MANIFEST).unlink()
        output = io.BytesIO()
        with tarfile.open(fileobj=output, mode="w:gz") as archive:
            entry = tarfile.TarInfo("../outside")
            entry.size = 3
            archive.addfile(entry, io.BytesIO(b"bad"))
        payload = output.getvalue()
        metadata["archive_sha256"] = native.web.digest(payload)
        with patch.object(
            native.web, "download",
            side_effect=[json.dumps(metadata).encode(), payload],
        ):
            with self.assertRaisesRegex(ValueError, "inventory"):
                native.install(self.package)
        self.assertFalse((self.root / "outside").exists())


if __name__ == "__main__":
    unittest.main()
