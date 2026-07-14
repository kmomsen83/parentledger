import 'dart:developer' as developer;

import 'package:firebase_crashlytics/firebase_crashlytics.dart';
import 'package:flutter/foundation.dart';

import 'crashlytics_service.dart';

/// Crashlytics + debug logs for subscription / paywall flows (App Review diagnostics).
class SubscriptionFlowTelemetry {
  SubscriptionFlowTelemetry._();

  static void event(
    String name, {
    Map<String, String?> context = const {},
  }) {
    final parts = <String>[name];
    for (final e in context.entries) {
      final v = e.value?.trim();
      if (v == null || v.isEmpty) continue;
      parts.add('${e.key}=$v');
      try {
        FirebaseCrashlytics.instance.setCustomKey('sub_${e.key}', v);
      } catch (_) {}
    }
    final line = parts.join(' ');
    CrashlyticsService.log(line);
    if (kDebugMode) {
      developer.log(line, name: 'SubscriptionFlow');
    }
  }

  static Future<void> failure(
    String name, {
    required Object error,
    StackTrace? stack,
    Map<String, String?> context = const {},
  }) async {
    event(
      name,
      context: {
        ...context,
        'exception_type': error.runtimeType.toString(),
      },
    );
    await CrashlyticsService.recordError(
      error,
      stack ?? StackTrace.current,
      reason: name,
    );
  }
}
