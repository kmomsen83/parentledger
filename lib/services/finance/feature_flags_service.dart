import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/foundation.dart';

import '../../config/feature_flags.dart';

/// Loads `appConfig/featureFlags` for client gating (defaults off if missing).
class FeatureFlagsService extends ChangeNotifier {
  FeatureFlagsService._();
  static final FeatureFlagsService instance = FeatureFlagsService._();

  FeatureFlagSet _flags = FeatureFlagSet.defaults;
  FeatureFlagSet get flags => _flags;

  StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? _sub;
  bool _started = false;

  /// Starts a single Firestore listener (safe to call multiple times).
  void ensureStarted() {
    if (_started) return;
    _started = true;
    _sub = FirebaseFirestore.instance
        .collection('appConfig')
        .doc('featureFlags')
        .snapshots()
        .listen(
      (snap) {
        _flags = FeatureFlagSet.fromStringMap(snap.data());
        notifyListeners();
      },
      onError: (_) {
        _flags = FeatureFlagSet.defaults;
        notifyListeners();
      },
    );
  }

  Future<FeatureFlagSet> fetchOnce() async {
    try {
      final snap = await FirebaseFirestore.instance
          .collection('appConfig')
          .doc('featureFlags')
          .get();
      _flags = FeatureFlagSet.fromStringMap(snap.data());
      notifyListeners();
    } catch (_) {
      _flags = FeatureFlagSet.defaults;
    }
    return _flags;
  }

  @override
  void dispose() {
    _sub?.cancel();
    super.dispose();
  }
}
