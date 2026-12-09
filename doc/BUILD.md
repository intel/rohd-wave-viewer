# Building ROHD Wave Viewer

See the [script inventory](../scripts/README.md) for each script's purpose,
whether it is intended for direct use, and its preferred Makefile entry point.

## Prerequisites

- Flutter with its bundled Dart SDK. The root `pubspec.yaml` declares package
  compatibility, the GitHub Actions workflows pin CI, and
  `scripts/verify_flutter_version.sh` validates the active toolchain.
- Rust and the `wasm32-unknown-unknown` target, installed by the repository
  setup scripts.
- Native build tools, including CMake, Clang/LLVM, and GTK development files
  for Linux desktop builds.
- Node.js as selected by `.nvmrc` for VS Code extension builds.
- `wasm-pack`, `wasm-bindgen-cli`, Binaryen, and wabt for WebAssembly builds.

## Environment Setup

Install the same Rust, WASM, native, and Pub dependencies used by CI:

```bash
tool/gh_actions/install_rust_1_92.sh
tool/gh_actions/install_wasm_tools.sh
tool/gh_actions/install_build_tools.sh
tool/gh_actions/install_dependencies.sh
```

These scripts and `.nvmrc` are authoritative for development-tool versions.
Native Linux builds require the compiler, CMake, LLVM/Clang, and GTK
dependencies installed by `install_build_tools.sh`.

Resolve the Pub workspace from the repository root:

```bash
flutter pub get
```

The workspace includes the root application and `packages/dart_wellen`. To
inspect or change the selected hosted, Git, or local dependency sources, use:

```bash
bash scripts/wave_dev_mode.sh show
bash scripts/wave_dev_mode.sh manifest
```

See [DEVELOPER.md](DEVELOPER.md) for dependency groups, source-selection
commands, and VS Code tasks.

Verify the active environment before building:

```bash
bash scripts/verify_flutter_version.sh
flutter pub get
flutter analyze
```

## Cleaning Generated Outputs

`make clean` runs `flutter clean` for the root package and every package
listed under `workspace:` in the root `pubspec.yaml`. It also removes compiled
VS Code extension output and packaged webview assets while retaining Node
dependency caches. Use `make real-clean` to remove those caches and all
generated Flutter Rust Bridge Dart and Rust sources. `make dart` recreates the
bindings after a real clean.

## Build Targets

```bash
# Generate all Flutter Rust Bridge Dart and Rust binding files.
make dart

# Generate Flutter Rust Bridge bindings and build the Wellen WebAssembly bridge.
make wasm

# Build the native Wellen library used by desktop tests and applications.
make rust-native

# Build the Wellen library on macOS (requires GNU Make 4.3 or later).
gmake macos-bridge

# Build Flutter web artifacts.
make web-debug
make web-release

# Build Flutter Linux artifacts.
make linux-debug
make linux-release

# Build Flutter macOS artifacts (requires GNU Make 4.3 or later).
gmake macos-debug
gmake macos-release

# Verify a relocated macOS app and its bundled native bridge.
python3 tool/gh_actions/test_macos_bundle.py \
  build/macos/Build/Products/Release/rohd_wave_viewer.app

# Build a VS Code extension package.
make extension
make vsix

# Build the versioned slim extension archive (`extension` alias).
make package
```

For the same host-native build and validation used by the release workflow,
run `bash tool/collect_native_artifact.sh` from a clean checkout. It writes the
library and provenance metadata to `build/native-collection/`; an optional
platform and output directory may be supplied. The platform must match the
host, because validation loads the library. A complete release requires the
collected Linux x64, macOS arm64, and macOS x64 artifacts; a single-host
collection is not a complete release package.

The macOS bundle smoke test loads VCD, FST, and GHW fixtures from a relocated
copy and checks that removing the bundled bridge causes an explicit failure.
CI runs it for both debug and release builds on Apple Silicon and Intel.

`vscode-extension/` is the sole extension source tree. `make extension`
compiles its TypeScript host, builds the Flutter web application, and stages
the runtime package under `build/extension/<name>-<version>/`. It then creates
the slim extension archive. `make vsix` packages that same staged directory
with pinned `@vscode/vsce` as the standard Marketplace package
`build/rohd-wave-viewer-<version>.vsix`. `make verify-vsix` checks the existing
archive's VSIX metadata, publisher/version, and required Flutter/Rust WASM
assets without rebuilding it.

The root [`pubspec.yaml`](../pubspec.yaml) is the shared release-version
source for the published Dart package and VSIX. The extension
[`package.json`](../vscode-extension/package.json) and
[`package-lock.json`](../vscode-extension/package-lock.json) must contain that
same version; packaging and Marketplace CI run `make verify-extension-version`
and fail on drift. After intentionally changing the Pub version, run
`make sync-version`, commit the manifest updates, and use the matching
`v<version>` release tag.

## Running Locally

Use the dependency-aware launcher for the supported application run modes:

```bash
bash scripts/wave_run.sh web-debug
bash scripts/wave_run.sh web-release
bash scripts/wave_run.sh linux-debug
bash scripts/wave_run.sh linux-release
bash scripts/wave_run.sh macos-debug
bash scripts/wave_run.sh macos-release
```

The web modes start a server at `http://127.0.0.1:9299`. The launcher resolves
the Pub workspace and verifies the Flutter/Dart toolchain before starting.

For direct Makefile development targets, use:

```bash
make web-run
make linux-run-debug
make linux-run-release
```

`make web-run` uses port 9199 and is independent of `wave_run.sh`.

On macOS, use `gmake macos-run-debug` or `gmake macos-run-release`. The
`macos` target aliases `macos-release`, matching `linux` and `linux-release`.
The app and its bundled Wellen bridge are built for the host architecture.
The runner is not sandboxed so that command-line and environment-specified
waveform paths work as on Linux; Mac App Store distribution would require a
separate sandbox and file-access design. The local build is not notarized.

The macOS app icon uses the web PWA artwork in `web/icons/waveform-512.png`.
After changing that artwork, regenerate the macOS icon sizes with:

```bash
for size in 16 32 64 128 256 512 1024; do
  sips -z "$size" "$size" web/icons/waveform-512.png \
    --out "macos/Runner/Assets.xcassets/AppIcon.appiconset/app_icon_${size}.png"
done
```

## VS Code Extension Installation

```bash
# Install the generated VSIX into local VS Code.
make install-local

# Package and install to a remote VS Code Server.
make install-remote
```

## Marketplace VSIX Artifact

Once its workflow file is available on the repository's default branch, the
`Extension release artifact` workflow runs on a matching `v<version>` tag or
manual dispatch (select `publish` as the branch). It checks the extension
version, tests the Rust WebAssembly bridge in Chrome under both Dart web
compilers, and checks the viewer's URL-strategy behavior in a WebAssembly
browser test to prevent VS Code webview history-origin failures. It then builds
and verifies the VSIX, then uploads that archive and its
SHA-256 checksum as a GitHub Actions artifact retained for 90 days. It
intentionally does not publish to the Marketplace.

An authorized admin for the `intel-corporation` Marketplace publisher can
download the artifact ZIP from the successful workflow run, extract it, verify
the checksum, and upload the contained `.vsix` (not the GitHub ZIP) through the
[Marketplace publisher management page](https://marketplace.visualstudio.com/manage/publishers).

`make install` is an alias for `make install-remote`.

## WebAssembly Compatibility Patches

The Makefile runs `scripts/patch_wasm_binary.sh` and
`scripts/patch_wasm_js.sh` after creating the Wellen WebAssembly package.
It also runs `scripts/fix_bootstrap.py` after the Flutter web build. See
[WASM_WEBVIEW_PATCH.md](WASM_WEBVIEW_PATCH.md) for details.

## Validation and Cleanup

```bash
flutter analyze
tool/gh_actions/generate_documentation.sh
make test
make rust-test
make browser-test
make coverage
make pana

make clean
make real-clean
```

`make test` delegates to `tool/gh_actions/run_tests.sh`; pass `ARGS` to select
root-package tests. The root package requires Flutter's test runner:
`dart test` cannot load Flutter's `dart:ui` library. Bare `dart test` reports
this immediately; explicit paths bypass the diagnostic. Run `flutter test`
for the root package alone, or select a root-package test with:

```bash
make test ARGS=test/services/signal_data_service_test.dart
```

`make coverage` runs the root Flutter tests and the `dart_wellen` package tests
with coverage, then merges both results into `coverage/lcov.info` and the HTML
report. Rust tests remain a separate `make rust-test` validation gate.

`make browser-test` builds the Wellen WebAssembly bridge and runs the
`dart_wellen` browser integration test in Chrome through both Dart2Js and
Dart2Wasm. It validates bridge initialization and representative waveform
values from a tracked fixture. CI runs this in a dedicated hosted-Ubuntu job
with an explicitly installed Chrome, using the generated bindings and WASM
assets from the main build job. It also runs the viewer URL-strategy regression
with Flutter's WebAssembly test runner. On Linux CI that Flutter test emits
verbose browser-launch diagnostics and fails after five minutes if it hangs;
local runs retain Flutter's normal output and timeout behavior.
The browser workflows temporarily pin Chrome for Testing to 158.0.8127.107,
the version used by the last passing Linux run. The same test hung after Chrome
updated to 159; the exact cause remains unconfirmed. Revalidate the Flutter WASM
test on Linux before advancing the pin in all three browser workflows.

---

Copyright (C) 2023-2026 Intel Corporation
SPDX-License-Identifier: BSD-3-Clause
