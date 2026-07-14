import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

import 'web_layout.dart';

/// Centers onboarding / legal flows on wide browsers without mobile full-bleed UI.
Widget webOnboardingFrame(BuildContext context, Widget child) {
  if (!kIsWeb) return child;
  return Scaffold(
    backgroundColor: const Color(0xfff8fafc),
    body: Center(
      child: SingleChildScrollView(
        padding: const EdgeInsets.all(24),
        child: ConstrainedBox(
          constraints: BoxConstraints(maxWidth: webFormMaxWidth(context) + 160),
          child: child,
        ),
      ),
    ),
  );
}
