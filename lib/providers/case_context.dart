import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';
import '../models/user_role.dart';
import '../services/firestore_fields.dart';
import '../services/invite_service.dart';
import '../services/revenuecat_service.dart';
import '../services/subscription_service.dart';
import '../services/subscription_user_firestore_sync.dart';
import '../services/user_subscription_firestore.dart';
import '../startup_diag.dart';

/// Single source of truth for signed-in user profile, case membership,
/// subscription state, and related Firestore listeners.
///
/// [AppRouter] only reads this; it does not load user/case data itself.
class CaseContext extends ChangeNotifier {
  /// First Firestore user-doc snapshot can hang offline / permission / channel issues.
  static const Duration _firstUserDocTimeout = Duration(seconds: 18);

  /// RevenueCat network can stall on poor connectivity.
  static const Duration _premiumRefreshTimeout = Duration(seconds: 25);

  CaseContext({SubscriptionService? subscriptionService})
      : _subscription = subscriptionService;

  final SubscriptionService? _subscription;

  /// Must match RevenueCat and [PaywallScreen] / paywall checks.
  static const String premiumEntitlementId = 'ParentLedger Pro';

  /// Dev-only: when true, treats user as premium without RevenueCat (never use in release).
  static bool debugPremiumOverride = false;

  User? _user;
  bool get isSignedIn => _user != null;

  Map<String, dynamic> _userData = {};
  bool _userDocExists = false;
  bool get userDocExists => _userDocExists;

  String? caseId;

  /// Case members (see [FirestoreFields.readCaseMemberIds]).
  List<String> memberIds = [];
  List<dynamic> children = [];

  /// True until the first auth emission is processed.
  bool authInitializing = true;

  /// True while waiting for the first user-document snapshot after sign-in.
  bool userDocLoading = true;

  /// True until [refreshPremiumStatus] completes for the current session.
  bool premiumLoading = true;

  /// Case document loading (only relevant when [caseId] is non-null).
  bool caseLoading = false;

  /// RevenueCat entitlement — synced via [SubscriptionService] when provided.
  bool _revenueCatPremium = false;

  /// Effective premium: RevenueCat entitlement, optional Firestore [isPremium]
  /// (server/Admin only — not client-writable), or debug override **in debug builds only**.
  bool get isPremium => (kDebugMode && debugPremiumOverride)
      ? true
      : (_revenueCatPremium || _userData['isPremium'] == true);

  /// RevenueCat entitlement only (no debug override or server grant).
  bool get hasRevenueCatPremium => _revenueCatPremium;

  String get accessLevel => (_userData['accessLevel'] ?? 'free').toString();

  /// Parents: lifetime / RevenueCat+server premium / Firestore `subscription` access.
  /// Attorneys: always treated as fully entitled (no parent paywall / no store gate).
  bool get hasFullAccess =>
      isAttorney ||
      accessLevel == 'lifetime' ||
      isPremium ||
      accessLevel == 'subscription';

  /// Parent Pro features: exports without counsel watermark, advanced insights, etc.
  /// Attorneys always use the limited counsel experience regardless of this flag.
  bool get unlockedParentPremiumFeatures => !isAttorney && hasFullAccess;

  String get onboardingStep => _userData['onboardingStep'] as String? ?? '';

  /// True when this parent joined an existing case via co-parent invite.
  bool get joinedViaCoparentInvite =>
      _userData['joinedViaCoparentInvite'] == true;

  /// Firestore `freeTrialUsed` — once true, onboarding/manage UI hides the trial path.
  bool get freeTrialUsed => _userData['freeTrialUsed'] == true;

  /// Client + server maintained: `none`, `free`, `trialing`, `active`, etc.
  String get subscriptionStatus =>
      (_userData['subscriptionStatus'] ?? 'none').toString();

  /// Canonical profile image (falls back to legacy `photoUrl`).
  String? get profilePhotoUrl {
    final p = _userData['profilePhotoUrl'] ?? _userData['photoUrl'];
    if (p is String && p.trim().isNotEmpty) return p.trim();
    return null;
  }

  /// Mirrors `role` for analytics and rules-friendly merges.
  String get accountType => isAttorney ? 'attorney' : 'parent';

  /// Last known RevenueCat entitlement identifier written after purchase/restore.
  String? get activeEntitlementId {
    final v = _userData['entitlementId'];
    if (v is String && v.trim().isNotEmpty) return v.trim();
    return null;
  }

  /// Firestore `subscriptionTier` when present; otherwise inferred from role + access.
  String get subscriptionTier {
    final raw = (_userData['subscriptionTier'] as String?)?.trim();
    if (raw != null && raw.isNotEmpty) {
      if (raw == 'pro') return UserSubscriptionFirestore.tierParentPro;
      return raw;
    }
    if (isAttorney) return UserSubscriptionFirestore.tierAttorneyPro;
    if (unlockedParentPremiumFeatures) {
      return UserSubscriptionFirestore.tierParentPro;
    }
    return UserSubscriptionFirestore.tierFree;
  }

  /// Optional server/client-maintained capability map (`users/{uid}.entitlementFlags`).
  Map<String, dynamic> get entitlementFlags {
    final raw = _userData['entitlementFlags'];
    if (raw is Map<String, dynamic>) return Map<String, dynamic>.from(raw);
    if (raw is Map) {
      return raw.map((k, v) => MapEntry(k.toString(), v));
    }
    return const <String, dynamic>{};
  }

  /// Optional UX copy tier: `neutral`, `professional`, or `legal` (`users/{uid}.uxTone`).
  String? get userUxTone => _userData['uxTone'] as String?;

  /// `parent` (default) or `attorney` — see [UserRole.fromUserData].
  UserRole get userRole => UserRole.fromUserData(_userData);

  bool get isAttorney => userRole.isAttorney;

  /// Applies latest `users/{uid}` from Firestore (e.g. after role selection merge).
  Future<void> refreshUserDocFromServer() async {
    final uid = _user?.uid;
    if (uid == null) return;
    try {
      final snap =
          await FirebaseFirestore.instance.collection('users').doc(uid).get();
      if (!snap.exists) {
        _userDocExists = false;
        _userData = {};
        _notifyListenersAndTrackReady();
        return;
      }
      _userDocExists = true;
      _userData = Map<String, dynamic>.from(snap.data()!);
      final nextCaseId = _userData['caseId'] as String?;
      if (nextCaseId != caseId) {
        caseId = nextCaseId;
        _syncCaseListener(nextCaseId);
      }
      _notifyListenersAndTrackReady();
    } catch (e) {
      _log('[CaseContext] refreshUserDocFromServer failed: $e');
    }
  }

  /// Short given name for greetings (Firestore first, then display name, email).
  String get greetingFirstName {
    final fn = (_userData['firstName'] ?? '').toString().trim();
    if (fn.isNotEmpty) return fn;
    final dn = (_userData['displayName'] ?? '').toString().trim();
    if (dn.isNotEmpty) {
      final first = dn.split(RegExp(r'\s+')).first;
      if (first.isNotEmpty) return first;
    }
    final email = _user?.email?.trim();
    if (email != null && email.contains('@')) {
      final local = email.split('@').first;
      if (local.isNotEmpty) {
        final part = local.split('.').first;
        if (part.length == 1) return part.toUpperCase();
        return '${part[0].toUpperCase()}${part.substring(1)}';
      }
    }
    return 'there';
  }

  /// Ready for [AppRouter] to branch (signed-out is allowed).
  bool get sessionReadyForRouter {
    if (authInitializing) return false;
    if (_user == null) return true;
    return !userDocLoading && !premiumLoading;
  }

  /// Re-run RevenueCat + user doc wait (used by [SessionLoadingGate] retry).
  Future<void> retrySessionLoading() async {
    if (_user == null) return;
    userDocLoading = true;
    premiumLoading = true;
    _notifyListenersAndTrackReady();
    try {
      await _subscribeUserDoc(_user!.uid);
      await refreshPremiumStatus();
    } catch (_) {
      userDocLoading = false;
      premiumLoading = false;
      _notifyListenersAndTrackReady();
    }
  }

  /// Serializes [authStateChanges] with an immediate current-user bootstrap so the
  /// router does not wait indefinitely for the first stream tick.
  Future<void> _authChain = Future<void>.value();

  StreamSubscription<User?>? _authSub;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _userDocSub;
  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _caseDocSub;

  String? _sessionUid;
  String? _inviteCheckedUid;

  /// Last [sessionReadyForRouter] value after the previous notify (for transition logs).
  bool _lastNotifiedSessionReady = false;
  bool _userDocFirstSnapshotDone = false;

  /// Call once from [ChangeNotifierProvider] create.
  void start() {
    startupDiag('CaseContext.start', 'subscribe auth + prime currentUser');
    if (kDebugMode) {
      debugPrint(
        '[CaseContext] start() — auth queue + authStateChanges',
      );
    }
    _subscription?.addListener(_onSubscriptionServiceChanged);

    final cur = FirebaseAuth.instance.currentUser;
    // Signed-out: unblock [sessionReadyForRouter] synchronously — do not wait for
    // the first authStateChanges tick (can lag), which previously trapped guests in
    // [SessionLoadingGate] indefinitely with authInitializing == true.
    if (cur == null) {
      authInitializing = false;
      userDocLoading = false;
      premiumLoading = false;
      _user = null;
      notifyListeners();
      startupDiag(
        'CaseContext.start',
        'sync signed-out → sessionReadyForRouter without waiting for stream',
      );
    }

    _authSub = FirebaseAuth.instance.authStateChanges().listen((User? user) {
      _authChain = _authChain.then((_) => _onAuthChanged(user));
    });
    _authChain = _authChain.then((_) => _onAuthChanged(cur));
  }

  void _onSubscriptionServiceChanged() {
    if (_user == null) return;
    _syncRcPremiumFromService();
    _notifyListenersAndTrackReady();
  }

  void _syncRcPremiumFromService() {
    final sub = _subscription;
    if (sub == null) return;
    _revenueCatPremium = sub.isPremiumTier;
  }

  void _log(String message) {
    if (kDebugMode) {
      debugPrint(message);
    }
  }

  void _notifyListenersAndTrackReady() {
    notifyListeners();
    final ready = sessionReadyForRouter;
    if (ready && !_lastNotifiedSessionReady) {
      _log(
        '[CaseContext] sessionReadyForRouter → true '
        '(signedIn=$isSignedIn, onboardingStep=$onboardingStep, '
        'userDocLoading=$userDocLoading, premiumLoading=$premiumLoading, '
        'isPremium=$isPremium, revenueCatPremium=$_revenueCatPremium)',
      );
    }
    _lastNotifiedSessionReady = ready;
  }

  Future<void> _onAuthChanged(User? user) async {
    _log(
      '[CaseContext] authStateChanges → ${user == null ? "signedOut" : "signedIn"}',
    );
    startupDiag(
      'CaseContext._onAuthChanged',
      user == null ? 'signedOut' : 'uid=${user.uid}',
    );
    authInitializing = false;

    if (user == null) {
      await _clearSession();
      _userDocFirstSnapshotDone = false;
      _notifyListenersAndTrackReady();
      startupDiag('CaseContext._onAuthChanged', 'signed-out session cleared');
      return;
    }

    if (_sessionUid == user.uid) {
      startupDiag(
        'CaseContext._onAuthChanged',
        'skip duplicate uid (already hydrated)',
      );
      return;
    }

    await _clearSession();
    _sessionUid = user.uid;
    _user = user;

    userDocLoading = true;
    premiumLoading = true;
    _userDocFirstSnapshotDone = false;
    _notifyListenersAndTrackReady();

    try {
      try {
        await RevenueCatService.logIn(user.uid);
      } catch (_) {}

      unawaited(RevenueCatService.warmOfferingsCache());

      startupDiag('CaseContext.hydrate', 'ensureUserDoc');
      await _ensureUserDoc(user);
      startupDiag('CaseContext.hydrate', 'subscribeUserDoc');
      await _subscribeUserDoc(user.uid);
      startupDiag('CaseContext.hydrate', 'refreshPremiumStatus');
      await refreshPremiumStatus();

      if (_inviteCheckedUid != user.uid) {
        _inviteCheckedUid = user.uid;
        try {
          await InviteService.checkAndAcceptInvite(user);
        } catch (_) {}
      }
    } catch (_, __) {
      _log('CaseContext session attach failed');
      userDocLoading = false;
      premiumLoading = false;
      _notifyListenersAndTrackReady();
    }
  }

  /// Creates a minimal `users/{uid}` doc if missing (client-side; no Cloud Function).
  Future<void> _ensureUserDoc(User user) async {
    try {
      final fn = FirebaseFunctions.instanceFor(region: 'us-central1');
      final callable = fn.httpsCallable('ensureUserBootstrap');
      await callable.call().timeout(
        const Duration(seconds: 20),
        onTimeout: () {
          throw TimeoutException('ensureUserBootstrap');
        },
      );
    } catch (e) {
      _log('[CaseContext] _ensureUserDoc failed: $e');
    }
  }

  Future<void> _subscribeUserDoc(String uid) async {
    await _userDocSub?.cancel();
    final first = Completer<void>();
    // App session state — not used with a [StreamBuilder] for the same [snapshots] instance.
    _userDocSub = FirebaseFirestore.instance
        .collection('users')
        .doc(uid)
        .snapshots()
        .listen((snap) {
      userDocLoading = false;
      if (!first.isCompleted) {
        first.complete();
      }
      final isFirst = !_userDocFirstSnapshotDone;
      _userDocFirstSnapshotDone = true;
      _log(
        '[CaseContext] user doc snapshot '
        '(${isFirst ? "initial" : "update"}, exists=${snap.exists}, '
        'path=${snap.reference.path})',
      );
      if (!snap.exists) {
        _userDocExists = false;
        _userData = {};
        caseId = null;
        _detachCaseListener();
        _notifyListenersAndTrackReady();
        return;
      }

      _userDocExists = true;
      _userData = Map<String, dynamic>.from(snap.data()!);
      final nextCaseId = _userData['caseId'] as String?;
      if (nextCaseId != caseId) {
        caseId = nextCaseId;
        _syncCaseListener(nextCaseId);
      }
      _notifyListenersAndTrackReady();
    });
    try {
      await first.future.timeout(_firstUserDocTimeout);
    } on TimeoutException {
      _log(
        '[CaseContext] user doc first snapshot TIMEOUT (${_firstUserDocTimeout.inSeconds}s) — unblocking router',
      );
      startupDiag(
        'CaseContext._subscribeUserDoc',
        'TIMEOUT — forcing userDocLoading=false',
      );
      userDocLoading = false;
      if (!first.isCompleted) {
        first.complete();
      }
      _notifyListenersAndTrackReady();
    }
  }

  void _syncCaseListener(String? cid) {
    _caseDocSub?.cancel();
    _caseDocSub = null;

    if (cid == null) {
      memberIds = [];
      children = [];
      caseLoading = false;
      _log('[CaseContext] case doc — no caseId, skipping listener');
      return;
    }

    caseLoading = true;
    _log('[CaseContext] case doc — subscribing to cases/$cid');
    _caseDocSub = FirebaseFirestore.instance
        .collection('cases')
        .doc(cid)
        // Same pattern: single subscription for [ChangeNotifier], not parallel [StreamBuilder].
        .snapshots()
        .listen((snap) {
      if (!snap.exists) {
        memberIds = [];
        children = [];
        caseLoading = false;
        _log(
          '[CaseContext] case doc snapshot — missing document '
          '(path=${snap.reference.path})',
        );
        _notifyListenersAndTrackReady();
        return;
      }

      final data = snap.data() as Map<String, dynamic>;
      memberIds = FirestoreFields.readCaseMemberIds(data);
      children = List<dynamic>.from(data['children'] ?? []);
      caseLoading = false;
      _log(
        '[CaseContext] case doc loaded '
        '(path=${snap.reference.path}, members=${memberIds.length})',
      );
      _notifyListenersAndTrackReady();
    });
  }

  void _detachCaseListener() {
    _caseDocSub?.cancel();
    _caseDocSub = null;
    memberIds = [];
    children = [];
    caseLoading = false;
  }

  /// Sync RevenueCat after purchase/restore; updates [isPremium].
  Future<void> refreshPremiumStatus() async {
    if (_user == null) {
      premiumLoading = false;
      _revenueCatPremium = false;
      _notifyListenersAndTrackReady();
      return;
    }

    /// Invite-only counsel accounts are not billed; skip RevenueCat for faster readiness.
    if (isAttorney) {
      premiumLoading = false;
      _revenueCatPremium = false;
      _notifyListenersAndTrackReady();
      return;
    }

    premiumLoading = true;
    _notifyListenersAndTrackReady();

    final previousPremium = _revenueCatPremium;
    try {
      final sub = _subscription;
      if (sub != null) {
        try {
          await sub.refresh().timeout(_premiumRefreshTimeout);
        } on TimeoutException {
          _log(
            '[CaseContext] refreshPremiumStatus SubscriptionService.refresh TIMEOUT',
          );
          startupDiag('refreshPremiumStatus', 'SubscriptionService TIMEOUT');
        }
        _syncRcPremiumFromService();
        _log(
          '[CaseContext] refreshPremiumStatus (SubscriptionService) → '
          'revenueCatPremium=$_revenueCatPremium',
        );
      } else {
        try {
          _revenueCatPremium = await RevenueCatService.hasProEntitlement()
              .timeout(_premiumRefreshTimeout);
        } on TimeoutException {
          _revenueCatPremium = previousPremium;
          _log(
            '[CaseContext] refreshPremiumStatus hasProEntitlement TIMEOUT',
          );
          startupDiag('refreshPremiumStatus', 'RevenueCat direct TIMEOUT');
        }
        _log(
          '[CaseContext] refreshPremiumStatus (direct RC) → '
          'revenueCatPremium=$_revenueCatPremium',
        );
      }
    } catch (e) {
      _revenueCatPremium = previousPremium;
      _log('[CaseContext] refreshPremiumStatus failed (keeping prior): $e');
    }

    if (!isAttorney && _user != null) {
      try {
        final info = await RevenueCatService.customerInfo();
        await SubscriptionUserFirestoreSync
            .syncTrialConsumptionFromCustomerInfo(
          info,
          existingUserData: Map<String, dynamic>.from(_userData),
        );
      } catch (_) {}
    }

    premiumLoading = false;
    _notifyListenersAndTrackReady();
  }

  /// Same as [memberIds]; avoid using `parents` in new code.
  List<String> get parents => memberIds;

  String? get coparentId {
    final uid = _user?.uid;
    if (uid == null) return null;
    try {
      return memberIds.firstWhere((id) => id != uid);
    } catch (_) {
      return null;
    }
  }

  Future<void> _clearSession() async {
    await _userDocSub?.cancel();
    await _caseDocSub?.cancel();
    _userDocSub = null;
    _caseDocSub = null;

    _user = null;
    _userDocExists = false;
    _userData = {};
    caseId = null;
    _sessionUid = null;
    memberIds = [];
    children = [];

    userDocLoading = true;
    premiumLoading = true;
    _revenueCatPremium = false;

    try {
      await RevenueCatService.logOut();
    } catch (_) {}
    try {
      await _subscription?.handleLoggedOut();
    } catch (_) {}

    _inviteCheckedUid = null;
    _userDocFirstSnapshotDone = false;

    _notifyListenersAndTrackReady();
  }

  /// Called when the user signs out from UI (optional; auth listener also clears).
  Future<void> reset() async {
    await _clearSession();
    authInitializing = false;
    _notifyListenersAndTrackReady();
  }

  @override
  void dispose() {
    _subscription?.removeListener(_onSubscriptionServiceChanged);
    _authSub?.cancel();
    _userDocSub?.cancel();
    _caseDocSub?.cancel();
    super.dispose();
  }
}
