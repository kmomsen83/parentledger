import 'dart:async';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_auth_platform_interface/firebase_auth_platform_interface.dart'
    show FirebaseAuthPlatform;

/// No-op — invisible reCAPTCHA does not need a DOM slot.
void ensureWebRecaptchaViewRegistered() {}

RecaptchaVerifier? _warmVerifier;
Future<void>? _warmupInFlight;

RecaptchaVerifier _createInvisibleVerifier() =>
    // No container -> FlutterFire renders an invisible widget attached to the
    // document root and removes any stale widget from a previous attempt.
    RecaptchaVerifier(auth: FirebaseAuthPlatform.instance);

/// Pre-loads Google's verification script and pre-renders the invisible
/// widget while the user is still typing their phone number, so clicking
/// "Send verification code" fires the SMS immediately (mobile-app speed)
/// instead of waiting several seconds for the script to load — or hanging
/// silently when it fails to load at click time.
Future<void> warmUpWebPhoneAuth() {
  if (_warmVerifier != null) return Future.value();
  return _warmupInFlight ??= () async {
    try {
      final v = _createInvisibleVerifier();
      await v.render().timeout(const Duration(seconds: 20));
      _warmVerifier = v;
    } catch (_) {
      _warmVerifier = null; // Fall back to on-demand creation on send.
    } finally {
      _warmupInFlight = null;
    }
  }();
}

/// Sends the SMS using the pre-rendered invisible reCAPTCHA when available.
Future<ConfirmationResult> sendWebPhoneSignInCode(String e164) async {
  // If a warm-up is still in flight, let it finish rather than racing it
  // with a second widget.
  final pending = _warmupInFlight;
  if (pending != null) {
    try {
      await pending;
    } catch (_) {}
  }

  var verifier = _warmVerifier;
  _warmVerifier = null;
  verifier ??= _createInvisibleVerifier();

  try {
    return await FirebaseAuth.instance
        .signInWithPhoneNumber(e164, verifier)
        .timeout(const Duration(seconds: 60));
  } on TimeoutException {
    throw FirebaseAuthException(
      code: 'web-sms-timeout',
      message: 'The verification service did not respond. '
          'Reload the page and try again.',
    );
  } finally {
    try {
      verifier.clear();
    } catch (_) {}
    // Pre-render a fresh widget so a retry / resend is instant too.
    unawaited(warmUpWebPhoneAuth());
  }
}
