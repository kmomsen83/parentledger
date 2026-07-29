import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:purchases_flutter/purchases_flutter.dart';
import 'package:purchases_ui_flutter/purchases_ui_flutter.dart';

import '../util/platform_detect.dart';
import 'crashlytics_service.dart';

class RevenueCatService {
  RevenueCatService._();

  /// Default **public** SDK key (Google Play). Override for App Store / CI:
  /// `--dart-define=REVENUECAT_PUBLIC_API_KEY=appl_xxx` (iOS) or `test_xxx`.
  static const String _defaultGooglePublicApiKey =
      'goog_KhrJyrBVPbCrGjSRqdJSGBuXSvR';

  /// Marker thrown to surface misconfigured iOS builds early (paywall + restore
  /// would otherwise silently fail with empty offerings on the App Store).
  /// Caught by [_configureOnce] / [ensureConfigured] so the rest of the app
  /// continues to load (the paywall UI shows the store-unavailable state).
  static const String _missingIosApiKeyMessage =
      'REVENUECAT_PUBLIC_API_KEY (appl_...) must be passed via '
      '--dart-define for iOS builds. Falling back to the Play SDK key would '
      'misconfigure StoreKit and break purchases on iOS.';

  static String get apiKey {
    const k = String.fromEnvironment('REVENUECAT_PUBLIC_API_KEY');
    if (k.isNotEmpty) {
      return k;
    }
    if (isIOSPlatform) {
      throw StateError(_missingIosApiKeyMessage);
    }
    return _defaultGooglePublicApiKey;
  }

  static const String proEntitlementId = 'ParentLedger Pro';
  static const String yearlyProductId = 'parentledger_yearly';
  static const String monthlyProductId = 'parentledger_monthly';

  static bool _configured = false;
  static Future<void>? _configureFuture;

  /// True after [configure] succeeds. Never call [Purchases] APIs when false.
  static bool get isConfigured => _configured;

  /// Last good [loadPackages] result (short TTL) to survive flaky StoreKit / RC.
  static ({Package? monthly, Package? yearly})? _cachedPackages;
  static DateTime? _cachedPackagesAt;
  static const Duration _offeringsCacheTtl = Duration(minutes: 8);

  /// Last error from a failed [loadPackages] (no usable cache). For UI hints only.
  static Object? _lastOfferingsLoadError;
  static Object? get lastOfferingsLoadError => _lastOfferingsLoadError;

  static void clearOfferingsCache() {
    _cachedPackages = null;
    _cachedPackagesAt = null;
    _lastOfferingsLoadError = null;
  }

  /// Best-effort prefetch after login so paywalls hit warm StoreKit / RC data.
  static Future<void> warmOfferingsCache() async {
    try {
      await loadPackages();
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'revenuecat_warm_offerings',
      );
    }
  }

  /// Idempotent; concurrent callers share one in-flight configure.
  static Future<void> configure() async {
    if (_configured) return;
    _configureFuture ??= _configureOnce();
    try {
      await _configureFuture;
    } catch (_) {
      _configureFuture = null;
      rethrow;
    }
  }

  /// Returns false if configure failed (callers must skip Purchases APIs).
  static Future<bool> ensureConfigured() async {
    try {
      await configure();
      return _configured;
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'revenuecat_ensure_configured',
      );
      return false;
    }
  }

  static Future<void> _configureOnce() async {
    if (_configured) return;
    if (kIsWeb) {
      if (kDebugMode) {
        debugPrint(
          '[RevenueCatService] skipped on web — subscription state comes from Firestore',
        );
      }
      _configured = true;
      return;
    }
    try {
      const verbose = bool.fromEnvironment('REVENUECAT_VERBOSE_LOGS');
      await Purchases.setLogLevel(
        kDebugMode && verbose ? LogLevel.debug : LogLevel.warn,
      );
      await Purchases.configure(PurchasesConfiguration(apiKey));
      _configured = true;
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'revenuecat_configure_impl',
      );
      rethrow;
    }
  }

  static void addCustomerInfoListener(CustomerInfoUpdateListener listener) {
    if (!_configured) {
      if (kDebugMode) {
        debugPrint(
          '[RevenueCatService] addCustomerInfoListener skipped — not configured',
        );
      }
      return;
    }
    Purchases.addCustomerInfoUpdateListener(listener);
  }

  static void removeCustomerInfoListener(CustomerInfoUpdateListener listener) {
    if (!_configured) return;
    Purchases.removeCustomerInfoUpdateListener(listener);
  }

  static Future<CustomerInfo> purchasePackage(Package package) async {
    await configure();
    final result = await Purchases.purchase(PurchaseParams.package(package));
    return result.customerInfo;
  }

  static Future<CustomerInfo> restorePurchases() async {
    await configure();
    return Purchases.restorePurchases();
  }

  static Future<void> logIn(String appUserId) async {
    if (!await ensureConfigured()) return;
    clearOfferingsCache();
    await Purchases.logIn(appUserId);
  }

  static Future<void> logOut() async {
    if (!_configured) return;
    await Purchases.logOut();
    clearOfferingsCache();
  }

  static Future<CustomerInfo> customerInfo() async {
    await configure();
    return Purchases.getCustomerInfo();
  }

  static Future<bool> hasProEntitlement() async {
    final info = await customerInfo();
    return info.entitlements.active.containsKey(proEntitlementId);
  }

  static Future<EntitlementInfo?> proEntitlementDetails() async {
    try {
      final info = await customerInfo();
      return info.entitlements.all[proEntitlementId] ??
          info.entitlements.active[proEntitlementId];
    } catch (_) {
      return null;
    }
  }

  static Future<int?> trialDaysRemaining() async {
    final ent = await proEntitlementDetails();
    if (ent == null || !ent.isActive) return null;
    if (ent.periodType != PeriodType.trial) return null;
    final expStr = ent.expirationDate;
    if (expStr == null || expStr.isEmpty) return null;
    try {
      final exp = DateTime.parse(expStr).toUtc();
      final now = DateTime.now().toUtc();
      final remaining = exp.difference(now);
      if (remaining.isNegative) return 0;
      return remaining.inDays;
    } catch (_) {
      return null;
    }
  }

  static Future<({Package? monthly, Package? yearly})> loadPackages() async {
    try {
      if (!await ensureConfigured()) {
        return (monthly: null, yearly: null);
      }
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'revenuecat_configure',
      );
      return _cachedPackages ?? (monthly: null, yearly: null);
    }

    final now = DateTime.now();
    if (_cachedPackages != null &&
        _cachedPackagesAt != null &&
        now.difference(_cachedPackagesAt!) < _offeringsCacheTtl) {
      _lastOfferingsLoadError = null;
      return _cachedPackages!;
    }

    const attempts = 4;
    const perAttemptTimeout = Duration(seconds: 14);
    var backoffMs = 450;
    Offerings? offerings;
    Object? lastError;

    for (var i = 0; i < attempts; i++) {
      if (i > 0) {
        await Future<void>.delayed(Duration(milliseconds: backoffMs));
        backoffMs = (backoffMs * 2).clamp(450, 5000);
      }
      try {
        offerings = await Purchases.getOfferings().timeout(
          perAttemptTimeout,
          onTimeout: () {
            throw TimeoutException(
              'Purchases.getOfferings',
              perAttemptTimeout,
            );
          },
        );
        lastError = null;
        break;
      } catch (e, st) {
        lastError = e;
        CrashlyticsService.log(
          'revenuecat_get_offerings attempt=${i + 1}/$attempts: $e',
        );
        if (i == attempts - 1) {
          await CrashlyticsService.recordError(
            e,
            st,
            reason: 'revenuecat_get_offerings_exhausted',
          );
        }
      }
    }

    if (offerings == null) {
      if (_cachedPackages != null) {
        CrashlyticsService.log(
          'revenuecat_offerings_using_stale_cache lastError=$lastError',
        );
        _lastOfferingsLoadError = null;
        return _cachedPackages!;
      }
      _lastOfferingsLoadError = lastError;
      return (monthly: null, yearly: null);
    }

    final current = offerings.current;
    if (current == null) {
      if (_cachedPackages != null) {
        _lastOfferingsLoadError = null;
        return _cachedPackages!;
      }
      _lastOfferingsLoadError = lastError ?? 'offerings_current_null';
      return (monthly: null, yearly: null);
    }

    Package? monthly;
    Package? yearly;

    for (final pkg in current.availablePackages) {
      final id = pkg.storeProduct.identifier;
      if (id == monthlyProductId) {
        monthly = pkg;
      }
      if (id == yearlyProductId) {
        yearly = pkg;
      }
    }

    monthly ??= current.monthly;
    yearly ??= current.annual;

    if (monthly != null || yearly != null) {
      _cachedPackages = (monthly: monthly, yearly: yearly);
      _cachedPackagesAt = DateTime.now();
      _lastOfferingsLoadError = null;
    } else if (_cachedPackages != null) {
      CrashlyticsService.log(
        'revenuecat_packages_empty_falling_back_cache err=$lastError',
      );
      _lastOfferingsLoadError = null;
      return _cachedPackages!;
    } else {
      _lastOfferingsLoadError = lastError ?? 'offerings_packages_empty';
    }

    return (monthly: monthly, yearly: yearly);
  }

  /// User-facing hint for offerings failures (network vs store vs config).
  static String offeringsFailureHint(Object? error) {
    if (error != null && error.toString().toLowerCase().contains('socket')) {
      return 'no_connection';
    }
    if (error is TimeoutException) {
      return 'timeout';
    }
    if (error is PlatformException) {
      final code = PurchasesErrorHelper.getErrorCode(error);
      switch (code) {
        case PurchasesErrorCode.storeProblemError:
        case PurchasesErrorCode.productNotAvailableForPurchaseError:
          return 'store';
        case PurchasesErrorCode.networkError:
        case PurchasesErrorCode.offlineConnectionError:
          return 'no_connection';
        case PurchasesErrorCode.purchaseNotAllowedError:
        case PurchasesErrorCode.purchaseInvalidError:
          return 'store';
        default:
          return 'revenuecat';
      }
    }
    return 'unknown';
  }

  static Future<PaywallResult> presentPaywallIfNeeded() async {
    await configure();
    return RevenueCatUI.presentPaywallIfNeeded(proEntitlementId);
  }

  static Future<PaywallResult> presentPaywall() async {
    await configure();
    return RevenueCatUI.presentPaywall();
  }

  static Future<bool> presentCustomerCenter() async {
    await configure();
    try {
      await RevenueCatUI.presentCustomerCenter();
      return true;
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'presentCustomerCenter',
      );
      return false;
    }
  }
}
