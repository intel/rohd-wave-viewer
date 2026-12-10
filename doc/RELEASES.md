# Releases

## Release Inventory

The repository produces independently releasable packages and applications.
The root `rohd_wave_viewer` Pub package and ROHD Wave Viewer VSIX are a
matched release pair: they share the root `pubspec.yaml` version and use the
same `v<version>` release tag. Other components can release independently,
except where one selected package has a hosted dependency on another.

| Component | Distribution | Version source | Release relationship |
| --- | --- | --- | --- |
| `dart_wellen` | pub.dev package from `packages/dart_wellen` | `packages/dart_wellen/pubspec.yaml` | Publish before any new `rohd_wave_viewer` version that depends on it. Native and WebAssembly callers must also stage the matching bridge artifact. |
| `rohd_wave_viewer` | Embeddable pub.dev Flutter package from the repository root | Root `pubspec.yaml` | Requires its declared `dart_wellen` constraint to resolve from pub.dev. Its version must match the companion VSIX. |
| Hosted Wave Viewer | GitHub Pages application built by `.github/workflows/app.yml` | Deployment source commit; no independent package version | Deploys workspace source and does not prove pub.dev readiness. |
| Linux Wave Viewer | Flutter Linux application bundle under `build/linux` | Root application metadata at the selected source commit | Build and distribute when a Linux application release is wanted; it does not force either Pub package or other application distributions to release. |
| ROHD Wave Viewer extension | Slim ZIP or VSIX built from `vscode-extension` | Root `pubspec.yaml`, mirrored in `vscode-extension/package.json` and `package-lock.json` | Ships with the matching `rohd_wave_viewer` Pub version. Packaging and CI fail if either extension manifest drifts from `pubspec.yaml`. |

## Non-Publishing Preparation

Run preparation from a clean release commit that contains current canonical
`main`:

```bash
# The first package in dependency order (dart_wellen).
tool/prepare_release.sh

# Explicit package selection.
tool/prepare_release.sh dart_wellen
tool/prepare_release.sh rohd_wave_viewer

# Optional local repetitions of the full suites and Pana.
tool/prepare_release.sh --run-tests dart_wellen
tool/prepare_release.sh --run-pana dart_wellen
tool/prepare_release.sh --run-tests --run-pana rohd_wave_viewer
```

Keep the checked-in workspace `pubspec.lock` resolved against hosted external
dependencies. Local development overrides are ignored by Git, but Pub records
their absolute paths in that tracked lockfile; do not commit those paths.
Before signing a release-preparation commit, resolve in a disposable checkout
without local overrides and include its hosted lockfile. CI dependency
installation must leave the committed lockfile unchanged, otherwise the
clean-source provenance check stops preparation before building a bundle.

The helper:

- validates package metadata and changelog headings;
- fetches canonical `main` and verifies source ancestry;
- generates Flutter Rust Bridge bindings;
- builds and validates matching native and WebAssembly bridge artifacts;
- resolves, formats, and analyzes selected packages;
- verifies hosted-only root resolution when `rohd_wave_viewer` is selected;
- runs publication dry runs only for selected packages; and
- reports each stage independently.

The dry run permits the intentional exact Flutter Rust Bridge dependency warning,
including when Pub also reports informational hints. Other warnings still fail
release preparation. A version-gap hint may suggest a retracted version; publish
using the next available version instead.

It never uploads packages or artifacts and never commits, tags, pushes, merges,
rebases, or rewrites package versions. Full tests and Pana remain independent
local opt-ins. The manually dispatched **Release Checks** workflow runs the
same preparation in CI with independent test and Pana inputs. Release Checks
is not triggered by branch pushes. It requires a dispatch from `main` and a
successful **General** push run for the exact dispatched commit before any
multi-host builds start. Its optional manual-dispatch
`publish_bundle` input enables a separate CI job that publishes only the
verified bridge bundle to the pinned GitHub release URL. It defaults to off;
it requires selecting `dart_wellen` or `both` and does not publish Pub
packages, Pages, Linux archives, or VSIX packages. The separate
`replace_assets_test_only` option also defaults to off and requires
`publish_bundle`.

For an asset-only build, leave both publication options off. To publish the
bridge assets to GitHub for testing, select `dart_wellen` and enable
`publish_bundle`; enable `replace_assets_test_only` only when replacement is
necessary and the precautions below are met. Selecting `rohd_wave_viewer`
alone cannot publish bridge assets; select `both` to check both packages, but
the viewer's hosted `dart_wellen` dependency must already be available.
These options do not publish either package to a local Pub server.

The no-argument default prepares only `dart_wellen`. This avoids implying that
the root package is release-ready before its first hosted dependency exists.
After `dart_wellen` is published, select `rohd_wave_viewer` explicitly.

## Pub.dev Order

Publish the two packages in dependency order:

1. Follow the [GitHub-first release procedure](#dart_wellen-github-first-release)
   and manually publish `dart_wellen` from its package directory.
2. Wait until the exact version is visible on pub.dev.
3. Verify availability with:

   ```bash
   dart pub cache add dart_wellen --version <version>
   ```

4. Run preparation and required CI for `rohd_wave_viewer`. Its hosted-only
   resolution must now pass; ensure the local `main` commit still matches the
   successful Release Checks run.
5. Stage the embedding package without its independently published bridge:

   ```bash
   bash tool/stage_hosted_viewer.sh
   cd build/pub/rohd_wave_viewer
   flutter pub publish --dry-run
   ```

   After reviewing the dry run, manually run `flutter pub publish` from that
   staging directory, not the workspace root.
   The helper refuses an existing destination to prevent stale publication
   files; choose a new destination for a subsequent staging run.

The exact `flutter_rust_bridge` constraint intentionally matches the generated
Dart/Rust bridge version. Preparation narrowly recognizes Pub's corresponding
single-version warning; any additional publication warning still fails.

Publishing `dart_wellen` distributes its Dart API, generated bindings, matching
JavaScript/WebAssembly runtime under `web/pkg`, and prebuilt Linux x64 and
macOS arm64/x64 libraries, including license notices. Native applications stage
the appropriate matching library using the package's `native_artifacts.py`.
Hosts that embed
`EmbeddedWaveViewer` with their own `SignalWaveformApi` do not initialize the
Wellen bridge.

## dart_wellen GitHub-First Release

The GitHub release makes the CI-built bridge available for testing before the
irreversible pub.dev publication. The release is public immediately; it is not
a private staging area. Neither CI workflow publishes a Pub package.

1. Merge the release commit and require **General** to pass for that commit.
   Check that the `dart_wellen` version and the checked-in web release URL
   identify the intended version.
2. On GitHub, open **Actions → Release Checks → Run workflow** and select
   `main` at that exact release commit. Select `dart_wellen`; choose whether
   to run the optional full tests and Pana checks; check **Publish the verified
   versioned dart_wellen bridge bundle to GitHub Releases** (`publish_bundle`);
   and click **Run workflow**. The workflow must exist on the default branch
   for the manual-dispatch control to appear. Leave `replace_assets_test_only`
   off except for the explicitly described pre-Pub testing case below.
3. Wait for all jobs to succeed. The run summary links to the web and native
   assets and records their checksums and source commit. Confirm that the
   `dart-wellen-<version>` release has both archives and their `.json`
   sidecars, and test a Git consumer as described in
   [Git Dependency Release Test](#git-dependency-release-test). Include the
   relevant native and web platforms in release validation.
4. On the publishing machine, pull `main` and create a **fresh** detached
   worktree at the exact successful Release Checks commit. Stop if `main` has
   advanced since that run; run Release Checks again for the new commit. A
   fresh worktree prevents ignored files from an older build or release from
   being reused.

   ```bash
   git switch main
   git pull --ff-only
   git rev-parse HEAD # Compare with the successful Release Checks commit
   git worktree add --detach ../dart-wellen-publish HEAD
   cd ../dart-wellen-publish
   ```

5. Install the exact GitHub release assets, without rebuilding, and check that
   both build manifests name the checked-out commit. The installers verify the
   package and bridge versions, inventories and checksums; this additional
   check prevents publishing artifacts from a different source commit.

   ```bash
   python3 packages/dart_wellen/tool/bridge_artifacts.py install
   python3 packages/dart_wellen/tool/native_artifacts.py install
   python3 - <<'PY'
   import json
   from pathlib import Path
   import subprocess

   commit = subprocess.check_output(
       ["git", "rev-parse", "HEAD"], text=True
   ).strip()
   for name in ("bridge_artifacts.build.json", "native_artifacts.build.json"):
       manifest = json.loads(
           (Path("packages/dart_wellen/tool") / name).read_text()
       )
       if manifest.get("source_commit") != commit:
           raise SystemExit(f"{name} does not match release commit {commit}")
   print(f"Both artifact manifests match {commit}")
   PY
   ```

   Confirm this commit is also the successful Release Checks run's commit. If
   anything does not match, stop; do not rebuild or publish the package.
6. From that worktree, inspect the Pub dry-run inventory and publish manually
   using the authorized publisher account:

   ```bash
   cd packages/dart_wellen
   dart pub publish --dry-run
   # After reviewing the output and resolving unexpected warnings:
   dart pub publish
   ```

   The inventory must include the generated Dart bindings, web runtime and
   licenses, both build manifests, and Linux x64 and macOS arm64/x64 native
   libraries. The exact Flutter Rust Bridge dependency warning described above
   is intentional. Do not run local release preparation between installation
   and publication: it rebuilds artifacts instead of using the tested bytes.

If GitHub assets are wrong, stop before Pub publication. By default the workflow
refuses to replace differing assets. Only for testing before the version is
published to pub.dev, a maintainer may explicitly enable
`replace_assets_test_only` with `publish_bundle`; this can replace differing
public archives and sidecars after checksum and commit validation. The workflow
checks pub.dev before a test-only upload or replacement: only HTTP 404 for the
exact version permits it; HTTP 200, any other response, or a network failure
stops the run. Missing assets are also checked to protect retries of interrupted
replacements. The check is not atomic with pub.dev publication, so maintainers
must prevent concurrent publication and replacement.
Replacement can temporarily leave assets unavailable or incomplete, and can
break consumers or cached checksums; use a new version if the release may have
been used. A failed run must be retried and all four assets and their source
commits verified before publication. Reruns can produce different bytes even
for the same commit. **Never replace GitHub release assets after publication
to pub.dev.** Pub.dev packages are immutable; correct mistakes with a new
version.

### Consumer Web Artifacts: Local, Git, and Hosted

The viewer owns bridge compilation and version selection, not embedding apps.
After producing a validated bridge release set, prepare its consumer package:

```bash
make consumer-artifacts \
   BRIDGE_RELEASE_URL=https://github.com/intel/rohd-wave-viewer/releases/download/dart-wellen-0.1.5/dart_wellen-0.1.5-web.tar.gz
```

Use the selected package's version in the URL; it is not the bridge version.
The target validates generated Dart, Rust, native, and WASM versions/content
hashes before packaging the existing files. The checked-in
`packages/dart_wellen/tool/bridge_artifacts.json` is the source contract:
package/bridge versions, file inventory, and an explicit versioned release URL.
It does not contain compiled-binary checksums.
The contract explicitly identifies the WASM profile as `release`; Flutter
debug and release hosts both consume this prebuilt runtime. Debugger build
mode never changes the Rust profile or triggers a Cargo build.
Commit this small contract and the installer, **not** generated artifacts.
Review the contract whenever versions, inventory, or distribution URLs change.

Preparation writes actual archive/file SHA-256 checksums and the producer
checkout's commit to ignored `tool/bridge_artifacts.build.json` inside
`dart_wellen`. That generated metadata belongs to the built package, not the
source commit. Equal bridge API/content hashes do not guarantee byte-identical
WASM from different runners or toolchains. Repackaging the same input files is
deterministic; recompiling them is not assumed to be.

Release preparation performs this packaging step too. Its final clean-source
check requires the source contract to remain unchanged; generated checksums
are not compared with a local developer's build. Preparation preserves the
committed contract's versioned download URL only for the same package version.
The canonical contract points to
`intel/rohd-wave-viewer` and must name the same repository as the publication
workflow. A fork that publishes a bundle must commit a matching versioned fork
URL on its own branch and must not merge that fork-specific contract upstream.
Publishing Release Checks validate the contract against their repository
before publication. Set `BRIDGE_RELEASE_URL` explicitly when changing
the package version; it also overrides the saved URL when selecting a different
release for that version.
The **General** workflow runs validation for every push, including `main`.
It prepares and publishes the complete `dart_wellen` payload under the public
commit-addressed `artifacts` branch for the checked commit. Development
consumers can download that payload by selecting CI source mode, which verifies
that the payload commit matches their resolved Git dependency. General never
creates a GitHub Release.
After General succeeds for the exact main commit, manually dispatch
**Release Checks** from `main` for `dart_wellen` with `publish_bundle` enabled. The
publication job runs only after all selected checks succeed, matches build
metadata to the source contract and checked-out commit, and rechecks the
archive SHA-256 before contacting GitHub.

The publication job creates the missing
`dart-wellen-<package-version>` GitHub Release at the checked commit and
uploads the archive plus its JSON checksum sidecar. A package version with a
SemVer prerelease suffix creates a GitHub prerelease; every other package
version creates a regular release without changing the repository's latest
release. The publication job is the only job given `contents: write`. It
never moves an existing tag and refuses differing assets unless the explicit
pre-pub.dev `replace_assets_test_only` option is enabled.
Neither General nor Release Checks publishes to pub.dev.

Release Checks builds both macOS libraries on their native runners and the
Linux x64 library on `intel-ubuntu-latest` for the Intel repository or
`ubuntu-latest` elsewhere. Each runner checks the actual bridge content hash
against its generated bindings and records the source commit. The Linux
artifact's glibc 2.35 compatibility must be verified separately on Ubuntu
22.04; the runner's native checks do not establish that baseline.
Native collection requires a clean checkout. Each native build job and the
preparation job set `XDG_CONFIG_HOME` to an absolute directory under
`RUNNER_TEMP` before invoking Flutter, keeping its configuration out of the
source tree. A dirty-check failure lists the offending files.
Preparation verifies those records, packages the native binaries and their
checksums, and includes them in the Pub dry run. The same release job publishes
a separate `dart_wellen-<version>-native.tar.gz` and JSON sidecar, immutable
by default, without changing the existing web bundle inventory.

For local release preparation, provide the same three runner-validated
collections in `build/native-collection` (or set `DART_WELLEN_NATIVE_INPUTS`).
On macOS, set `MAKE=gmake` when invoking `tool/prepare_release.sh`.
Collect each library on its matching host with:

```bash
python3 packages/dart_wellen/tool/native_artifacts.py collect \
  --platform <linux-x64|macos-arm64|macos-x64> \
  --binary <native-library> --output <collection-directory>
```

All three collections must come from the release source commit. A hosted
package verifies the included native files offline. Git consumers stage the
same files from the versioned native archive. The Git release bundles must be
published before the Pub package.

To publish the tested files, follow the
[GitHub-first release procedure](#dart_wellen-github-first-release).

The immutable release URL is verified against the repository only when
`publish_bundle` is enabled. General CI can validate fork or feature branches
whose checked-in release contract continues to reference the canonical Intel
release location; non-publishing Release Checks still require `main`.

Consumer installation, after Pub selects the package, is:

```bash
python3 <resolved-dart_wellen-root>/tool/bridge_artifacts.py install
```

- Prepared local checkouts and hosted Pub archives already contain the files;
  installation verifies them against their included
  `tool/bridge_artifacts.build.json` without network access.
- Git dependencies contain the installer and manifest, not compiled objects.
  They must resolve to a released `dart_wellen` version. The installer uses
  that version's release URL from the manifest, retrieves its JSON sidecar over
  HTTPS, validates the package contract, then validates the archive and every
  extracted file against the producer's checksums. It caches the verified build
  metadata for offline reinstallation. It never invokes Cargo or code
  generation.
- Branch-CI consumers resolve the same package source from Git, then download
  General's public `artifacts` branch payload for the exact resolved commit.
  This mode is intended for development branches and does not require GitHub
  Actions API access.
- Missing manifests, stale versions, unavailable versioned releases, and
  checksum failures fail explicitly. There is no fallback to an older runtime
  or a source build.

Hosts stage `web/pkg` from that resolved package, including notices, into their
own ignored web output. They must refresh it when switching dependency sources
or versions, not maintain an independent bridge pin or vendored WASM copy.

### Git Dependency Release Test

Git dependencies are supported only after the selected package version has a
matching versioned bridge release. After creating that release as described
above:

1. In the embedding app, select **both** `rohd_wave_viewer` at repository
   root and `dart_wellen` at `packages/dart_wellen` from the same repository
   URL and versioned release tag or commit. A package's own
   `dependency_overrides` do not propagate to its consumers, so overriding
   only the root viewer is insufficient while its hosted `dart_wellen`
   dependency is unpublished.
2. Run Pub, then the resolved `dart_wellen` web and native installers. A clean
   Git checkout lacks generated bindings, WASM and native binaries; the
   installers download the matching versioned bundles and validate their hashes.
   Stage the appropriate native library for the host application. If Pub still
   locks the previous release, explicitly upgrade `rohd_wave_viewer` and
   `dart_wellen` together, then check `resolved-ref`.

Success requires Pub's package configuration to identify Git-cache locations
for both packages, real versioned-bundle downloads on the first installation,
verified runtime checksums, and successful host startup. A subsequent install
should verify the cached files without downloading or compiling anything.

For pub.dev, publish `dart_wellen` **with** the generated files, `web/pkg`,
and `tool/bridge_artifacts.build.json`
included by its `.pubignore`, then publish `rohd_wave_viewer` against that
hosted version. The root viewer archive should not carry another copy of the
bridge. Hosts use the same package-relative artifact location and installation
step; verification succeeds offline because Pub already delivered the files.
`tool/stage_hosted_viewer.sh` provides the isolated embedding package used by
both release checks and manual publication; it excludes the nested package
and standalone runtime without hiding `dart_wellen` from its own publication.

## Required CI and Manual Publication

Before either manual publication:

1. Require the **General** workflow to pass for the exact release commit.
2. Run **Release Checks** for the selected package and require it to pass.
3. Review the dry-run archive and its narrowly documented exception, if any.
4. Publish using the authorized pub.dev publisher account.

Pub publication, commits, pushes, Pages deployments, Linux archives, and VSIX
publication remain explicit maintainer actions outside the helper. GitHub
bridge release publication is explicit: after General passes, enable
`publish_bundle` on Release Checks to create the versioned `dart_wellen`
release. Neither workflow publishes to pub.dev, and the publication job never
moves an existing tag.

---

Copyright (C) 2026 Intel Corporation
SPDX-License-Identifier: BSD-3-Clause
