import 'dart:developer' as developer;

import 'package:firebase_crashlytics/firebase_crashlytics.dart';
import 'package:flutter/foundation.dart';

import 'crashlytics_service.dart';

/// Crashlytics + debug logs for case thread message sends.
class MessagingFlowTelemetry {
  MessagingFlowTelemetry._();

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
        FirebaseCrashlytics.instance.setCustomKey('msg_${e.key}', v);
      } catch (_) {}
    }
    final line = parts.join(' ');
    CrashlyticsService.log(line);
    if (kDebugMode) {
      developer.log(line, name: 'MessagingFlow');
    }
  }

  static Future<void> sendFailure({
    required Object error,
    StackTrace? stack,
    required String uid,
    required String caseId,
    required String conversationId,
    String? firestorePath,
    String? phase,
  }) async {
    event(
      'send_message_failed',
      context: {
        'uid': uid,
        'workspace_id': caseId,
        'conversation_id': conversationId,
        'firestore_path': firestorePath,
        'phase': phase,
        'exception_type': error.runtimeType.toString(),
      },
    );
    await CrashlyticsService.recordError(
      error,
      stack ?? StackTrace.current,
      reason: 'send_message_failed',
    );
  }
}
