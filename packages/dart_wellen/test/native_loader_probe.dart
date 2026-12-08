// Copyright (C) 2026 Intel Corporation
// SPDX-License-Identifier: BSD-3-Clause
//
// native_loader_probe.dart
// Exercises explicit native bridge loading in a subprocess.
//
// 2026 December 07
// Author: Desmond Kirkpatrick <desmond.a.kirkpatrick@intel.com>

import 'package:dart_wellen/src/external_library_io.dart';

void main() {
  createPreloadedExternalLibrary();
}
