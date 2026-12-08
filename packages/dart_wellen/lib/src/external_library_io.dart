// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause
//
// external_library_io.dart
// Native platform implementation - stubs for web-only functions
//
// 2026 January 03
// Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

// 2026 January 03
// Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

import 'dart:async';
import 'dart:io';

import 'package:flutter_rust_bridge/flutter_rust_bridge_for_generated.dart';

/// On native platforms, locate a bundled or development bridge.
///
/// The codegen config (`flutter_rust_bridge.yaml`) uses paths relative to the
/// `packages/dart_wellen/` directory, but the runtime loader resolves
/// `ioDirectory` from `Directory.current`.  When tests or `flutter run`
/// execute from the `rohd-wave-viewer/` project root the default
/// `../../rust/…` path resolves two levels too high. The embedded DevTools
/// app instead runs from its parent directory, with the viewer below
/// `rohd-wave-viewer/`.
///
/// Returns an [ExternalLibrary] when the native lib is found in a macOS app
/// bundle or at a known relative location, or `null` for the default loader.
ExternalLibrary? createPreloadedExternalLibrary() {
  final explicitLibrary = Platform.environment['DART_WELLEN_LIBRARY'];
  if (explicitLibrary != null && explicitLibrary.isNotEmpty) {
    return ExternalLibrary.open(explicitLibrary);
  }
  final String lib;
  if (Platform.isMacOS) {
    lib = 'libwellen_bridge.dylib';
  } else if (Platform.isLinux) {
    lib = 'libwellen_bridge.so';
  } else {
    return null;
  }
  final candidates = [
    if (Platform.isMacOS)
      File(
        '${File(Platform.resolvedExecutable).parent.parent.path}'
        '/Frameworks/$lib',
      ),
    if (Platform.isLinux)
      File('${File(Platform.resolvedExecutable).parent.path}/lib/$lib'),
    // Standalone rohd-wave-viewer project root.
    File('rust/wellen_bridge/target/release/$lib'),
    // rohd_devtools_extension project root with an embedded wave viewer.
    File('rohd-wave-viewer/rust/wellen_bridge/target/release/$lib'),
  ];
  for (final candidate in candidates) {
    if (candidate.existsSync()) {
      return ExternalLibrary.open(candidate.absolute.path);
    }
  }
  return null;
}

/// Stub - only available on web platform.
Future<void> waitForWasmInit({
  Duration timeout = const Duration(seconds: 10),
}) async {
  throw UnsupportedError('waitForWasmInit is only available on web');
}

/// Stub - only available on web platform.
Future<void> loadWasmScript(String scriptUrl) async {
  throw UnsupportedError('loadWasmScript is only available on web');
}

/// Stub - only available on web platform.
Future<Uint8List> fetchBytes(String url) async {
  throw UnsupportedError('fetchBytes is only available on web');
}
