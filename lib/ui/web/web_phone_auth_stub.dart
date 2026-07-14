import 'package:firebase_auth/firebase_auth.dart';

void ensureWebRecaptchaViewRegistered() {}

Future<void> warmUpWebPhoneAuth() async {}

Future<ConfirmationResult> sendWebPhoneSignInCode(String e164) {
  throw UnsupportedError('Web phone auth is only available on web.');
}
