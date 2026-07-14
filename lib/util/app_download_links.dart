import 'package:flutter/foundation.dart';
import 'package:url_launcher/url_launcher.dart';

/// Store URLs for directing co-parents to the mobile app (account setup is app-only).
abstract final class AppDownloadLinks {
  static const playStoreUrl =
      'https://play.google.com/store/apps/details?id=com.parentledger.app';

  static const appStoreSearchUrl =
      'https://apps.apple.com/us/search?term=ParentLedger';

  static Uri get playStore => Uri.parse(playStoreUrl);

  static Uri get appStoreSearch => Uri.parse(appStoreSearchUrl);

  /// Opens the best store link for the current platform (web defaults to Play on
  /// Android UA, App Store search elsewhere).
  static Future<bool> openStoreListing() {
    final uri = _preferredStoreUri();
    return launchUrl(uri, mode: LaunchMode.externalApplication);
  }

  static Uri _preferredStoreUri() {
    if (kIsWeb) {
      // Web has no defaultTargetPlatform; offer Play as primary (also linked on landing).
      return playStore;
    }
    switch (defaultTargetPlatform) {
      case TargetPlatform.iOS:
        return appStoreSearch;
      default:
        return playStore;
    }
  }
}
