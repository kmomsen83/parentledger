// ignore: avoid_web_libraries_in_flutter
import 'dart:html' as html;

String _webPath() => (html.window.location.pathname ?? '').toLowerCase();

/// True when the browser is on the counsel portal (`/attorney`…).
bool webAttorneyPortalRequested() {
  final path = _webPath();
  return path == '/attorney' || path.startsWith('/attorney/');
}

/// True when the user intentionally opened the sign-in / counsel portal flow
/// (not the marketing page).
bool webSignInRequested() {
  final path = _webPath();
  if (path == '/login' ||
      path == '/register' ||
      webAttorneyPortalRequested()) {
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
/// (e.g. /attorney/register or /?signin=1&register=attorney).
bool webAttorneyRegisterRequested() {
  final path = _webPath();
  if (path == '/attorney/register' || path.startsWith('/attorney/register/')) {
    return true;
  }
  final uri = Uri.parse(html.window.location.href);
  return uri.queryParameters['register'] == 'attorney';
}

void redirectToMarketingLanding() {
  final path = (html.window.location.pathname ?? '').toLowerCase();
  if (path == '/landing') {
    return;
  }
  // Intentional product entry (counsel portal, login, invites) — stay in Flutter.
  if (webSignInRequested()) {
    return;
  }
  // Reserved for ParentLedger Ad Studio (Next.js on Cloud Run via Firebase rewrite).
  if (path == '/studio' || path.startsWith('/studio/')) {
    return;
  }
  html.window.location.href = '/landing';
}
