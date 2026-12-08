#!/usr/bin/env bash

# Copyright (C) 2026 Intel Corporation
# SPDX-License-Identifier: BSD-3-Clause
#
# prepare_release.sh
# Validates and dry-runs selected Wave Viewer packages without publishing.
#
# 2026 October 07
# Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

set -euo pipefail

export DART_SUPPRESS_ANALYTICS=true
export FLUTTER_SUPPRESS_ANALYTICS=true

usage() {
  cat <<'USAGE'
Usage: tool/prepare_release.sh [options] [package ...]

Packages:
  dart_wellen
  rohd_wave_viewer

No package names selects `dart_wellen`, the first package in publication order.
Select `rohd_wave_viewer` explicitly after its hosted `dart_wellen` dependency
is available. Each package keeps the version declared in its own manifest.

Options:
  --validate-only  Validate selection, metadata, and source provenance only.
  --run-tests      Run the complete local Dart, Flutter, Rust, and browser tests.
  --run-pana       Run the repository's isolated hosted-dependency/Pana gate.
  -h, --help       Show this help.

The helper may fetch canonical main and create ignored build outputs and
temporary directories. It never uploads, publishes, commits, tags, pushes,
merges, rebases, or rewrites package versions.
USAGE
}

fail() {
  echo "Release preparation: $*" >&2
  exit 1
}

run_stage() {
  local label="$1"
  shift
  local status
  printf '\n=== %s ===\n' "$label"
  set +e
  (
    set -euo pipefail
    "$@"
  )
  status=$?
  set -e
  if [[ "$status" -eq 0 ]]; then
    echo "PASSED: $label"
  else
    echo "FAILED: $label (exit $status)" >&2
    exit "$status"
  fi
}

manifest_value() {
  local manifest="$1"
  local key="$2"
  sed -n \
    "s/^${key}:[[:space:]]*[\"']\\{0,1\\}\\([^\"']*\\)[\"']\\{0,1\\}[[:space:]]*$/\\1/p" \
    "$manifest" |
    head -n 1
}

package_directory() {
  case "$1" in
    dart_wellen) printf '%s/packages/dart_wellen' "$repo_root" ;;
    rohd_wave_viewer) printf '%s' "$repo_root" ;;
    *) return 2 ;;
  esac
}

package_sdk() {
  case "$1" in
    dart_wellen) printf 'dart' ;;
    rohd_wave_viewer) printf 'flutter' ;;
    *) return 2 ;;
  esac
}

validate_package_metadata() {
  local package="$1"
  local directory
  directory="$(package_directory "$package")"
  local manifest="$directory/pubspec.yaml"
  local version
  local name
  local description
  local homepage
  local repository
  local issue_tracker

  [[ -f "$manifest" ]] || fail "$package is missing pubspec.yaml"
  [[ -f "$directory/README.md" ]] || fail "$package is missing README.md"
  [[ -f "$directory/CHANGELOG.md" ]] || fail "$package is missing CHANGELOG.md"
  [[ -f "$directory/LICENSE" ]] || fail "$package is missing LICENSE"

  name="$(manifest_value "$manifest" name)"
  version="$(manifest_value "$manifest" version)"
  description="$(manifest_value "$manifest" description)"
  homepage="$(manifest_value "$manifest" homepage)"
  repository="$(manifest_value "$manifest" repository)"
  issue_tracker="$(manifest_value "$manifest" issue_tracker)"

  [[ "$name" == "$package" ]] ||
    fail "$manifest declares name '$name'; expected '$package'"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([+-][0-9A-Za-z.-]+)?$ ]] ||
    fail "$manifest needs a semantic version; found '$version'"
  [[ -n "$description" ]] || fail "$manifest needs a description"
  [[ "$homepage" =~ ^https:// ]] || fail "$manifest needs an HTTPS homepage"
  [[ "$repository" == 'https://github.com/intel/rohd-wave-viewer' ]] ||
    fail "$manifest has unexpected repository '$repository'"
  [[ "$issue_tracker" == 'https://github.com/intel/rohd-wave-viewer/issues' ]] ||
    fail "$manifest has unexpected issue tracker '$issue_tracker'"
  ! grep -Eq '^publish_to:[[:space:]]*["'\'']?none["'\'']?[[:space:]]*$' \
    "$manifest" ||
    fail "$manifest disables publication"
  grep -Eq '^[[:space:]]+sdk:[[:space:]]*' "$manifest" ||
    fail "$manifest has no Dart SDK constraint"
  grep -Eq "^##[[:space:]]+$version([[:space:]]*)$" "$directory/CHANGELOG.md" ||
    fail "$directory/CHANGELOG.md has no release heading for $version"

  echo "$package: version $version metadata validated"
}

validate_source_provenance() {
  local dirty
  dirty="$(git -C "$repo_root" status --porcelain --untracked-files=all)"
  if [[ -n "$dirty" ]]; then
    echo "$dirty" >&2
    fail 'the release source must be a clean Git worktree'
  fi

  source_commit="$(git -C "$repo_root" rev-parse HEAD)"
  echo "Fetching canonical main from $release_repository..."
  git -C "$repo_root" fetch --quiet --no-tags \
    "$release_repository" refs/heads/main
  main_commit="$(git -C "$repo_root" rev-parse FETCH_HEAD)"
  git -C "$repo_root" merge-base --is-ancestor \
    "$main_commit" "$source_commit" ||
    fail "release source $source_commit does not contain canonical main $main_commit"

  echo "Release source: $source_commit"
  echo "Canonical main: $main_commit"
}

resolve_and_analyze_package() {
  local package="$1"
  local directory
  local sdk
  directory="$(package_directory "$package")"
  sdk="$(package_sdk "$package")"

  (
    cd "$directory"
    "$sdk" pub get
    dart format --output=none --set-exit-if-changed .
    if [[ "$package" == rohd_wave_viewer ]]; then
      flutter analyze --fatal-infos --no-pub
    else
      dart analyze --fatal-infos
    fi
  )
}

verify_root_hosted_resolution() {
  local hosted_root="$temp_dir/rohd_wave_viewer_hosted"
  bash "$script_dir/stage_hosted_viewer.sh" "$hosted_root"

  (
    cd "$hosted_root"
    flutter pub get
    flutter analyze --fatal-infos --no-pub
  )
}

run_complete_tests() {
  "${MAKE:-make}" -C "$repo_root" test
  "${MAKE:-make}" -C "$repo_root" rust-test
  "${MAKE:-make}" -C "$repo_root" browser-test
}

run_pana() {
  PATH="$PATH:${PUB_CACHE:-$HOME/.pub-cache}/bin" \
    "${MAKE:-make}" -C "$repo_root" pana
}

run_pub_dry_run() {
  local package="$1"
  local directory
  local sdk
  local output="$temp_dir/${package}_publish.txt"
  local status
  directory="$(package_directory "$package")"
  sdk="$(package_sdk "$package")"
  if [[ "$package" == rohd_wave_viewer ]]; then
    directory="$temp_dir/rohd_wave_viewer_hosted"
  fi

  set +e
  (
    cd "$directory"
    "$sdk" pub publish --dry-run </dev/null
  ) 2>&1 | tee "$output"
  status="${PIPESTATUS[0]}"
  set -e

  if [[ "$package" == rohd_wave_viewer ]] &&
    grep -Eq 'vscode-extension|Waveform\.mp4|waveform-demo\.mp4' "$output"; then
    echo 'rohd_wave_viewer archive contains independent extension or demo-video payload.' >&2
    return 1
  fi
  if [[ "$package" == rohd_wave_viewer ]] &&
    grep -Eq 'frb_generated(\.io|\.web)?\.dart|wellen_bridge(_bg\.wasm|\.js)' "$output"; then
    echo 'rohd_wave_viewer archive duplicates independently published bridge artifacts.' >&2
    return 1
  fi
  if [[ "$package" == dart_wellen ]] &&
    [[ -f "$repo_root/packages/dart_wellen/tool/native_artifacts.py" ]]; then
    local dylib_count
    dylib_count="$(grep -Fc 'libwellen_bridge.dylib' "$output" || true)"
    if [[ "$dylib_count" != 2 ]] ||
      ! grep -Fq 'libwellen_bridge.so' "$output" ||
      ! grep -Fq 'native_artifacts.build.json' "$output" ||
      ! grep -Fq 'native_artifacts.py' "$output"; then
      echo 'dart_wellen publication inventory is missing native artifacts or metadata.' >&2
      return 1
    fi
  fi

  if [[ "$status" -eq 0 ]]; then
    return
  fi

  if [[ "$status" -eq 65 ]] &&
    grep -Eq '^Package has 1 warning( and [1-9][0-9]* hints?)?\.$' "$output" &&
    awk '
      /^Package validation found the following.*potential issues?:$/ { warnings = 1; next }
      /^Package validation found the following.*hint[s]?:$/ { warnings = 0; next }
      /^Package has / { warnings = 0 }
      warnings && /^\* / {
        count++
        if ($0 == "* Your dependency on \"flutter_rust_bridge\" should allow more than one version." ||
            $0 == "* Your dependency on \"flutter_rust_bridge\" should allow more than one version. For example:") {
          known++
        }
      }
      END { exit !(count == 1 && known == 1) }
    ' "$output"; then
    echo "KNOWN EXCEPTION: $package pins flutter_rust_bridge to its generated bridge version."
    return
  fi

  echo "$package publication dry run failed (exit $status)." >&2
  return "$status"
}

validate_only=false
run_tests=false
run_pana_gate=false
packages=()
for argument in "$@"; do
  case "$argument" in
    --validate-only) validate_only=true ;;
    --run-tests) run_tests=true ;;
    --run-pana) run_pana_gate=true ;;
    -h|--help)
      usage
      exit 0
      ;;
    --*)
      echo "Unsupported option: $argument" >&2
      usage >&2
      exit 2
      ;;
    *) packages+=("$argument") ;;
  esac
done

if [[ "${#packages[@]}" -eq 0 ]]; then
  packages=(dart_wellen)
fi

selected_packages=()
for package in "${packages[@]}"; do
  case "$package" in
    dart_wellen|rohd_wave_viewer) ;;
    *)
      echo "Unsupported package: $package" >&2
      usage >&2
      exit 2
      ;;
  esac
  if [[ " ${selected_packages[*]-} " != *" $package "* ]]; then
    selected_packages+=("$package")
  fi
done

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
repo_root="$(cd "$script_dir/.." && pwd)"
release_repository="${ROHD_WAVE_RELEASE_REPOSITORY:-https://github.com/intel/rohd-wave-viewer.git}"
source_commit=''
main_commit=''
package_versions=()
temp_dir="$(mktemp -d "${TMPDIR:-/tmp}/rohd-wave-release.XXXXXXXX")"
trap 'rm -rf "$temp_dir"' EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

command -v git >/dev/null || fail 'git is required'
command -v dart >/dev/null || fail 'dart is required'
for package in "${selected_packages[@]}"; do
  command -v "$(package_sdk "$package")" >/dev/null ||
    fail "$(package_sdk "$package") is required for $package"
done

run_stage 'Source provenance' validate_source_provenance
source_commit="$(git -C "$repo_root" rev-parse HEAD)"
main_commit="$(git -C "$repo_root" rev-parse FETCH_HEAD)"
for package in "${selected_packages[@]}"; do
  run_stage "$package metadata" validate_package_metadata "$package"
  package_versions+=(
    "$package=$(manifest_value "$(package_directory "$package")/pubspec.yaml" version)"
  )
done

printf '\nSelected package inventory:\n'
printf '  %s\n' "${package_versions[@]}"

if [[ "$validate_only" == true ]]; then
  echo 'Validation-only preparation completed; no builds or dry runs were run.'
  exit 0
fi

run_stage 'Generate Flutter Rust Bridge bindings' "${MAKE:-make}" -C "$repo_root" dart
run_stage 'Build native Wellen bridge' "${MAKE:-make}" -C "$repo_root" rust-native
run_stage 'Build WebAssembly Wellen bridge' "${MAKE:-make}" -C "$repo_root" wasm
run_stage 'Validate matching bridge release set' \
  "$script_dir/verify_bridge_release.sh"
bridge_version="$(manifest_value "$repo_root/packages/dart_wellen/pubspec.yaml" version)"
bridge_release_url="${BRIDGE_RELEASE_URL:-}"
if [[ -z "$bridge_release_url" ]] &&
  [[ -f "$repo_root/packages/dart_wellen/tool/bridge_artifacts.json" ]]; then
  bridge_release_url="$(
    python3 -c '
import json
import sys

with open(sys.argv[1]) as source:
    manifest = json.load(source)
if manifest.get("version") != sys.argv[2]:
    sys.exit("Artifact manifest is stale. Set BRIDGE_RELEASE_URL for the new package version.")
print(manifest["archive_url"])
' "$repo_root/packages/dart_wellen/tool/bridge_artifacts.json" "$bridge_version"
  )"
fi
bridge_release_url="${bridge_release_url:-https://github.com/intel/rohd-wave-viewer/releases/download/dart-wellen-$bridge_version/dart_wellen-$bridge_version-web.tar.gz}"
run_stage 'Package dart_wellen consumer artifacts' \
  python3 "$repo_root/packages/dart_wellen/tool/bridge_artifacts.py" prepare \
    --release-url "$bridge_release_url"
if [[ -f "$repo_root/packages/dart_wellen/tool/native_artifacts.py" ]]; then
  run_stage 'Package verified native bridge artifacts' \
    python3 "$repo_root/packages/dart_wellen/tool/native_artifacts.py" prepare \
      --inputs "${DART_WELLEN_NATIVE_INPUTS:-$repo_root/build/native-collection}"
fi

for package in "${selected_packages[@]}"; do
  run_stage "$package dependency resolution, formatting, and analysis" \
    resolve_and_analyze_package "$package"
done

if [[ " ${selected_packages[*]} " == *' rohd_wave_viewer '* ]]; then
  run_stage 'rohd_wave_viewer hosted dependency resolution' \
    verify_root_hosted_resolution
fi

if [[ "$run_tests" == true ]]; then
  run_stage 'Complete local test suites' run_complete_tests
else
  echo 'Complete local tests skipped; use --run-tests to include them.'
fi

if [[ "$run_pana_gate" == true ]]; then
  PATH="$PATH:${PUB_CACHE:-$HOME/.pub-cache}/bin" \
    command -v pana >/dev/null 2>&1 ||
    fail 'Pana is required; run tool/gh_actions/install_pana.sh first'
  run_stage 'Hosted dependency and Pana gate' run_pana
else
  echo 'Pana skipped; use --run-pana to include it.'
fi

for package in "${selected_packages[@]}"; do
  run_stage "$package publication dry run" run_pub_dry_run "$package"
done

run_stage 'Release source remained unchanged' \
  git -C "$repo_root" diff --exit-code
[[ -z "$(git -C "$repo_root" status --porcelain --untracked-files=all)" ]] ||
  fail 'release preparation left untracked or modified source files'

printf '\nRelease preparation PASSED for source %s:\n' "$source_commit"
printf '  %s\n' "${package_versions[@]}"
echo 'No packages were uploaded and no Git history or refs were changed.'
