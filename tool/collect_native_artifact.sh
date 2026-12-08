#!/usr/bin/env bash
# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause

set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
case "$(uname -s):$(uname -m)" in
  Linux:x86_64)
    host_platform=linux-x64
    make_command=make
    library=libwellen_bridge.so
    ;;
  Darwin:arm64)
    host_platform=macos-arm64
    make_command=gmake
    library=libwellen_bridge.dylib
    ;;
  Darwin:x86_64)
    host_platform=macos-x64
    make_command=gmake
    library=libwellen_bridge.dylib
    ;;
  *)
    echo "Unsupported native build host: $(uname -s) $(uname -m)" >&2
    exit 1
    ;;
esac

platform="${1:-$host_platform}"
output="${2:-build/native-collection}"
if [[ $# -gt 2 || "$platform" != "$host_platform" ]]; then
  echo "Usage: bash tool/collect_native_artifact.sh [$host_platform] [output-directory]" >&2
  echo "Native artifacts must be built and validated on their matching host." >&2
  exit 2
fi

cd "$root"
flutter pub get --enforce-lockfile
"$make_command" rust-native
python3 packages/dart_wellen/tool/native_artifacts.py collect \
  --platform "$platform" \
  --binary "rust/wellen_bridge/target/release/$library" \
  --output "$output"
