// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause
//
// native_loader_test.dart
// Tests explicit native bridge selection.
//
// 2026 December 07
// Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

import 'dart:io';

import 'package:test/test.dart';

void main() {
  test(
    'an explicitly selected missing bridge fails rather than falling back',
    () async {
      final missing = File('missing-native-wellen-bridge').absolute.path;
      final result = await Process.run(
        Platform.resolvedExecutable,
        ['run', 'test/native_loader_probe.dart'],
        environment: {'DART_WELLEN_LIBRARY': missing},
      );
      expect(result.exitCode, isNot(0));
      expect(result.stderr.toString(), contains(missing));
    },
  );
}
