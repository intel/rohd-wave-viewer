# Changelog

## 0.1.5

- Publish matching Linux x64 and macOS arm64/x64 native bridge artifacts under
  version 0.1.5.

## 0.1.4

- Distribute matching Linux x64 and macOS arm64/x64 native bridges for
  applications to stage alongside the existing web runtime.

## 0.1.3

- Update Flutter Rust Bridge and its generator to 2.13.0, requiring Dart 3.9.2 or newer.
- Include the waveform-reading example in the published package.

## 0.1.2 (retracted)

- Update Flutter Rust Bridge and its generator to 2.13.0, requiring Dart 3.9.2 or newer.
- Include the waveform-reading example in the published package.
- Keep generated hosted artifact metadata aligned with the canonical Intel producer contract and validate hosted artifacts offline.

## 0.1.1

- Support both 0.1.x and 0.2.x releases of the shared hierarchy and waveform packages without increasing the Dart SDK lower bound.
- Update the Flutter Rust Bridge runtime and generated bindings together to 2.7.1.
- Package the matching web runtime and license notices alongside generated Dart bindings. Add checksummed release bundles and a non-building installer for Git consumers, with bridge versions determined by this package.
- Automatically distribute immutable CI bundles for every pushed branch, with Git consumers selecting the exact resolved commit rather than a branch-specific or package-release URL.
- Keep runner-specific archive and runtime checksums in generated build metadata distributed with the tested bundle, separate from the checked-in package contract.

## 0.1.0

- Initial public release of the Dart bindings for the Wellen waveform library.
- Pins Flutter Rust Bridge 2.7.0 to match the generated Dart and Rust bindings.
- Uses serialized bridge responses for Dart-to-Wasm compatibility.
