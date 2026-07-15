// ignore: avoid_web_libraries_in_flutter
import 'dart:html' as html;

/// True when the user intentionally opened the sign-in flow (not the marketing page).
bool webSignInRequested() {
  final path = html.window.location.pathname ?? '';
  if (path == '/login' || path == '/register') {
    return true;
  }
  final uri = Uri.parse(html.window.location.href);
  if (uri.queryParameters['signin'] == '1') return true;
  if (uri.queryParameters.containsKey('invite')) return true;
  if (uri.queryParameters.containsKey('token')) return true;
  if (uri.queryParameters.containsKey('code')) return true;
  if (path.contains('/invite')) return true;
  return false;
}

/// True when the visitor followed an attorney-registration link
/// (e.g. /?signin=1&register=attorney from the marketing site).
bool webAttorneyRegisterRequested() {
  final uri = Uri.parse(html.window.location.href);
  return uri.queryParameters['register'] == 'attorney';
}

void redirectToMarketingLanding() {
  final path = html.window.location.pathname ?? '';
  if (path == '/landing') {
    return;
  }
  // Reserved for ParentLedger Ad Studio (Next.js on Cloud Run via Firebase rewrite).
  if (path == '/studio' || path.startsWith('/studio/')) {
    return;
  }
  html.window.location.href = '/landing';
}
