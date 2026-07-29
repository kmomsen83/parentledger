import 'package:firebase_app_check/firebase_app_check.dart';
import 'package:flutter/foundation.dart';

import 'messaging_flow_telemetry.dart';

/// Initializes App Check once per isolate. Duplicate [activate] calls can trigger
/// Android/iOS `Too many attempts` — when Firestore App Check enforcement is
/// on, that often surfaces as `PERMISSION_DENIED` on reads.
class AppCheckBootstrap {
  AppCheckBootstrap._();

  static bool _activated = false;

  /// Debug escape hatch: `--dart-define=SKIP_APP_CHECK=true`
  /// Only honored in debug/profile builds — never in release.
  static const bool _skipAppCheck = bool.fromEnvironment(
    'SKIP_APP_CHECK',
    defaultValue: false,
  );

  /// Debug: use console-registered debug tokens. Release: Play Integrity + App Attest
  /// with Device Check fallback (iOS).
  static Future<void> activateIfNeeded() async {
    if (_activated) {
      return;
    }
    if (_skipAppCheck && !kReleaseMode) {
      _activated = true;
      if (kDebugMode) {
        debugPrint(
          'App Check: SKIPPED via SKIP_APP_CHECK=true (debug only). '
          'If Firestore/Functions enforce App Check, requests may fail.',
        );
      }
      return;
    }
    try {
      if (kIsWeb) {
        const recaptchaKey = String.fromEnvironment('FIREBASE_RECAPTCHA_SITE_KEY');
        if (recaptchaKey.isEmpty) {
          if (kDebugMode) {
            debugPrint(
              'App Check: skipped on web (set FIREBASE_RECAPTCHA_SITE_KEY '
              'dart-define after registering reCAPTCHA v3 in Firebase Console).',
            );
          }
          return;
        }
        await FirebaseAppCheck.instance.activate(
          webProvider: ReCaptchaV3Provider(recaptchaKey),
        );
      } else {
        await FirebaseAppCheck.instance.activate(
          androidProvider: kDebugMode
              ? AndroidProvider.debug
              : AndroidProvider.playIntegrity,
          appleProvider: kDebugMode
              ? AppleProvider.debug
              : AppleProvider.appAttestWithDeviceCheckFallback,
        );
      }
      _activated = true;
      MessagingFlowTelemetry.event(
        'app_check_activated',
        context: {
          'platform': defaultTargetPlatform.name,
          'debug': kDebugMode.toString(),
        },
      );
      if (kDebugMode) {
        debugPrint(
          'App Check: debug providers in debug builds. Register the debug '
          'token in Firebase Console → App Check → Manage debug tokens. '
          'Hot-restart spam causes "Too many attempts" — force-stop and wait '
          '~15 min, or relaunch with --dart-define=SKIP_APP_CHECK=true.',
        );
      }
    } catch (e, st) {
      final msg = e.toString();
      if (msg.contains('Too many attempts')) {
        // Stop the native SDK from hammering token refresh while throttled.
        try {
          await FirebaseAppCheck.instance.setTokenAutoRefreshEnabled(false);
        } catch (_) {}
        _activated = true;
      }
      MessagingFlowTelemetry.event(
        'app_check_activation_failed',
        context: {
          'platform': defaultTargetPlatform.name,
          'exception_type': e.runtimeType.toString(),
        },
      );
      if (kDebugMode) {
        debugPrint(
          'Firebase App Check activation failed: $e\n'
          'Hot-restart can trigger "Too many attempts" — force-stop the app, '
          'wait ~15 minutes, then cold-start. Or use:\n'
          '  flutter run --dart-define=SKIP_APP_CHECK=true\n'
          'Or temporarily set App Check to Monitor (not Enforce) in Console.\n$st',
        );
      }
    }
  }
}
