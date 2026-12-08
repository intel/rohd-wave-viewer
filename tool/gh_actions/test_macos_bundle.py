#!/usr/bin/env python3
# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause
#
# test_macos_bundle.py
# Smoke-tests a relocated macOS app and its bundled native bridge.
#
# 2026 December 07
# Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import time


ROOT = Path(__file__).resolve().parents[2]
STARTUP_MARKER = "[Home] Color emoji available:"
FORMATS = ("vcd", "fst", "ghw")


def launch(app, fixture, working_directory, environment, log, *, expect_success):
    executable = app / "Contents/MacOS/rohd_wave_viewer"
    with log.open("w") as output:
        process = subprocess.Popen(
            [str(executable), str(fixture)],
            cwd=working_directory,
            env=environment,
            stdout=output,
            stderr=subprocess.STDOUT,
        )
        try:
            deadline = time.monotonic() + 30
            while time.monotonic() < deadline:
                text = log.read_text(errors="replace")
                status = process.poll()
                if expect_success:
                    # The home widget starts only after main awaits loadFile.
                    if STARTUP_MARKER in text and status is None:
                        return
                    if status is not None:
                        raise RuntimeError(f"App exited with {status} before startup:\n{text}")
                elif status is not None:
                    if status != 0 and "Error loading waveform:" in text:
                        return
                    raise RuntimeError(f"Missing bridge did not fail as expected ({status}):\n{text}")
                time.sleep(0.1)
            raise RuntimeError(f"Timed out waiting for app startup or failure:\n{text}")
        finally:
            if process.poll() is None:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path, help="Built .app bundle")
    args = parser.parse_args()
    source = args.app.resolve(strict=True)
    if not source.is_dir() or source.suffix != ".app":
        parser.error("app must be a macOS .app bundle")
    environment = {
        key: value for key, value in os.environ.items()
        if not key.startswith("DYLD_")
        and key not in ("DART_WELLEN_LIBRARY", "ROHD_WAVE_VCD")
    }
    with tempfile.TemporaryDirectory(prefix="rohd-wave-macos-smoke-") as directory:
        temporary = Path(directory)
        app = temporary / source.name
        shutil.copytree(source, app, symlinks=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", str(app)], check=True)
        bridge = app / "Contents/Frameworks/libwellen_bridge.dylib"
        if not bridge.is_file():
            raise RuntimeError(f"App bundle is missing the native bridge: {bridge}")
        for extension in FORMATS:
            fixture = ROOT / f"test/fixtures/xz_transitions.{extension}"
            if not fixture.is_file():
                raise RuntimeError(f"Missing waveform fixture: {fixture}")
            launch(
                app, fixture, temporary, environment, temporary / "startup.log",
                expect_success=True,
            )
            print(f"Relocated app loaded {extension.upper()}", flush=True)
        bridge.unlink()
        launch(
            app, ROOT / "test/fixtures/xz_transitions.vcd", temporary,
            environment, temporary / "missing-bridge.log", expect_success=False,
        )
        print("Missing bundled bridge fails explicitly", flush=True)


if __name__ == "__main__":
    main()
