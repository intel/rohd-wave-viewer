#!/usr/bin/env python3
# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause
#
# native_artifacts.py
# Prepares and stages packaged native Wellen bridges.
#
# 2026 December 07
# Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

"""Prepare, verify, install, or stage prebuilt native Wellen bridges."""

import argparse
import ctypes
import gzip
import io
import json
import os
from pathlib import Path
import re
import shutil
import struct
import subprocess
import sys
import tarfile
import tempfile
import urllib.error

import bridge_artifacts as web


PACKAGE = Path(__file__).resolve().parents[1]
BUILD_MANIFEST = Path("tool/native_artifacts.build.json")
FILES = {
    "linux-x64": "native/linux-x64/libwellen_bridge.so",
    "macos-arm64": "native/macos-arm64/libwellen_bridge.dylib",
    "macos-x64": "native/macos-x64/libwellen_bridge.dylib",
}


def atomic_write(target, data):
    target.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=target.parent, delete=False) as temporary:
        path = Path(temporary.name)
        try:
            temporary.write(data)
            temporary.flush()
            os.fchmod(temporary.fileno(), 0o644)
            path.replace(target)
        finally:
            path.unlink(missing_ok=True)


def contract(package):
    source = web.read_contract(package)
    suffix = f"dart_wellen-{source['version']}-web.tar.gz"
    if not source["archive_url"].endswith("/" + suffix):
        raise ValueError("Web artifact URL does not match the package version")
    return {
        "version": source["version"],
        "bridge_version": source["bridge_version"],
        "profile": "release",
        "archive_url": source["archive_url"][:-len(suffix)]
        + f"dart_wellen-{source['version']}-native.tar.gz",
        "files": list(FILES.values()),
    }


def content_hash(package):
    generated = (package / "lib/src/rust/frb_generated.dart").read_text()
    match = re.search(r"int get rustContentHash => (-?\d+);", generated)
    if not match:
        raise ValueError("Generated Dart bridge content hash is missing")
    return int(match[1])


def validate_binary(platform, data):
    if platform == "linux-x64":
        valid = (
            len(data) >= 20 and data[:6] == b"\x7fELF\x02\x01"
            and struct.unpack_from("<H", data, 16)[0] == 3
            and struct.unpack_from("<H", data, 18)[0] == 62
        )
    else:
        cpu = {"macos-x64": 0x01000007, "macos-arm64": 0x0100000C}[platform]
        valid = len(data) >= 16 and struct.unpack_from("<II", data) == (
            0xFEEDFACF, cpu,
        ) and struct.unpack_from("<I", data, 12)[0] == 6
    if not valid:
        raise ValueError(f"Native artifact is not a {platform} shared library")


def collect(package, repository, platform, binary, output):
    source = contract(package)
    data = binary.read_bytes()
    validate_binary(platform, data)
    library = ctypes.CDLL(str(binary.resolve()))
    library.frb_get_rust_content_hash.argtypes = []
    library.frb_get_rust_content_hash.restype = ctypes.c_int32
    actual = library.frb_get_rust_content_hash()
    expected = content_hash(package)
    if actual != expected:
        raise ValueError(f"Native bridge content hash {actual} does not match {expected}")
    commit = web.source_commit(repository)
    if not commit:
        raise ValueError("Native artifact production requires a Git checkout")
    status = subprocess.run(
        ["git", "-C", str(repository), "status", "--porcelain", "--untracked-files=all"],
        check=True, capture_output=True, text=True,
    )
    if status.stdout:
        raise ValueError(
            "Native artifact production requires a clean source checkout:\n"
            + status.stdout
        )
    name = FILES[platform]
    atomic_write(output / name, data)
    metadata = {
        "version": source["version"],
        "bridge_version": source["bridge_version"],
        "source_commit": commit,
        "content_hash": actual,
        "file": name,
        "sha256": web.digest(data),
    }
    atomic_write(
        output / f"{platform}.json", (json.dumps(metadata, indent=2) + "\n").encode(),
    )


def validate_manifest(package, manifest):
    expected = contract(package)
    if not isinstance(manifest, dict):
        raise ValueError("Native artifact metadata must be an object")
    for key in ("version", "bridge_version", "profile", "archive_url"):
        if manifest.get(key) != expected[key]:
            raise ValueError(f"Native artifact metadata mismatch: {key}")
    files = manifest.get("files")
    if not isinstance(files, dict) or set(files) != set(expected["files"]):
        raise ValueError("Native artifact inventory does not match the package")
    checksums = [*files.values(), manifest.get("archive_sha256")]
    if not all(isinstance(value, str) and re.fullmatch(r"[a-f0-9]{64}", value)
               for value in checksums):
        raise ValueError("Native artifact metadata requires SHA-256 checksums")
    if not re.fullmatch(r"[a-f0-9]{40}", manifest.get("source_commit", "")):
        raise ValueError("Native artifact metadata requires a source commit")
    if manifest.get("content_hash") != content_hash(package):
        raise ValueError("Native artifact content hash does not match the generated bindings")


def verify(package, manifest):
    validate_manifest(package, manifest)
    for platform, name in FILES.items():
        path = package / name
        if not path.is_file():
            raise ValueError(f"Missing native artifact: {path}")
        data = path.read_bytes()
        if web.digest(data) != manifest["files"][name]:
            raise ValueError(f"Native artifact checksum mismatch: {path}")
        validate_binary(platform, data)


def prepare(package, repository, inputs):
    source = contract(package)
    commit = web.source_commit(repository)
    if not commit:
        raise ValueError("Native artifact preparation requires a Git checkout")
    expected_hash = content_hash(package)
    payloads = {}
    for platform, name in FILES.items():
        data = (inputs / name).read_bytes()
        metadata = json.loads((inputs / f"{platform}.json").read_text())
        expected = {
            "version": source["version"], "bridge_version": source["bridge_version"],
            "source_commit": commit, "content_hash": expected_hash,
            "file": name, "sha256": web.digest(data),
        }
        if metadata != expected:
            raise ValueError(f"Native artifact provenance mismatch: {platform}")
        validate_binary(platform, data)
        payloads[name] = data
    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, mode="wb", mtime=0) as compressed:
        with tarfile.open(fileobj=compressed, mode="w") as archive:
            for name, data in payloads.items():
                info = tarfile.TarInfo(name)
                info.size = len(data)
                info.mode = 0o644
                archive.addfile(info, io.BytesIO(data))
    archive = output.getvalue()
    manifest = {
        **source,
        "source_commit": commit,
        "content_hash": expected_hash,
        "files": {name: web.digest(data) for name, data in payloads.items()},
        "archive_sha256": web.digest(archive),
    }
    for name, data in payloads.items():
        atomic_write(package / name, data)
    atomic_write(
        package / BUILD_MANIFEST, (json.dumps(manifest, indent=2) + "\n").encode(),
    )
    verify(package, manifest)
    archive_path = repository / "build" / f"dart_wellen-{source['version']}-native.tar.gz"
    atomic_write(archive_path, archive)
    print(f"Prepared {archive_path}")


def install(package):
    manifest_path = package / BUILD_MANIFEST
    if manifest_path.is_file():
        verify(package, json.loads(manifest_path.read_text()))
        return
    source = contract(package)
    metadata = web.download(source["archive_url"] + ".json")
    manifest = json.loads(metadata)
    validate_manifest(package, manifest)
    payload = web.download(source["archive_url"])
    if web.digest(payload) != manifest["archive_sha256"]:
        raise ValueError("Native archive SHA-256 mismatch")
    with tempfile.TemporaryDirectory(prefix="dart-wellen-native-") as temporary:
        staging = Path(temporary)
        shutil.copyfile(package / "pubspec.yaml", staging / "pubspec.yaml")
        for name in (web.MANIFEST, Path("lib/src/rust/frb_generated.dart")):
            (staging / name).parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(package / name, staging / name)
        with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as archive:
            members = archive.getmembers()
            if len(members) != len(FILES) or {m.name for m in members} != set(FILES.values()):
                raise ValueError("Native archive has an unexpected file inventory")
            for member in members:
                if not member.isfile():
                    raise ValueError(f"Native artifact is not a regular file: {member.name}")
                with archive.extractfile(member) as file:
                    atomic_write(staging / member.name, file.read())
        verify(staging, manifest)
        for name in FILES.values():
            atomic_write(package / name, (staging / name).read_bytes())
    atomic_write(manifest_path, metadata)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    collect_parser = commands.add_parser("collect", help="Validate a host-built bridge")
    collect_parser.add_argument("--platform", choices=FILES, required=True)
    collect_parser.add_argument("--binary", type=Path, required=True)
    collect_parser.add_argument("--output", type=Path, required=True)
    prepare_parser = commands.add_parser("prepare", help="Assemble validated bridges")
    prepare_parser.add_argument("--inputs", type=Path, required=True)
    commands.add_parser("verify", help="Verify packaged bridges offline")
    commands.add_parser("install", help="Install or verify versioned bridges")
    stage_parser = commands.add_parser("stage", help="Copy a bridge into an application")
    stage_parser.add_argument("--platform", choices=FILES, required=True)
    stage_parser.add_argument("--destination", type=Path, required=True)
    args = parser.parse_args()
    try:
        repository = PACKAGE.parents[1]
        if args.command == "collect":
            collect(PACKAGE, repository, args.platform, args.binary, args.output)
        elif args.command == "prepare":
            prepare(PACKAGE, repository, args.inputs)
        elif args.command == "verify":
            verify(PACKAGE, json.loads((PACKAGE / BUILD_MANIFEST).read_text()))
        elif args.command == "install":
            install(PACKAGE)
        else:
            install(PACKAGE)
            source = PACKAGE / FILES[args.platform]
            atomic_write(args.destination / source.name, source.read_bytes())
            print(f"Staged {args.destination / source.name}")
    except (OSError, ValueError, KeyError, tarfile.TarError, urllib.error.URLError,
            subprocess.CalledProcessError) as error:
        parser.exit(1, f"dart_wellen native artifact error: {error}\n")


if __name__ == "__main__":
    main()
