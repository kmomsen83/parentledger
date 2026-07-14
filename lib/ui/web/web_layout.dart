import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';

/// Minimum width for the desktop-style portal (sidebar + content).
const double kWebPortalMinWidth = 900;

/// True when running in a browser on a wide enough viewport for portal chrome.
bool useWebPortalLayout(BuildContext context) {
  if (!kIsWeb) return false;
  return MediaQuery.sizeOf(context).width >= kWebPortalMinWidth;
}

/// Max content width for readable forms on web (onboarding, paywall, etc.).
double webFormMaxWidth(BuildContext context) {
  final w = MediaQuery.sizeOf(context).width;
  if (!kIsWeb) return w;
  return w.clamp(420.0, 560.0);
}
