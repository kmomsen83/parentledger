import 'dart:collection';

import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';

/// Bounded in-memory cache for counsel-portal read models.
///
/// Security rules:
/// - Keys always include the authenticated uid (and orgId/caseId when relevant).
/// - Short TTLs for permission-sensitive entries.
/// - Cleared on sign-out and on explicit invalidation after role/access changes.
/// - Never stores OAuth tokens, secrets, passwords, or raw confidential exports.
class CounselPortalCache {
  CounselPortalCache._();

  static final CounselPortalCache instance = CounselPortalCache._();

  static const int maxEntries = 128;
  static const Duration defaultTtl = Duration(seconds: 45);
  static const Duration statusTtl = Duration(seconds: 30);
  static const Duration caseListTtl = Duration(seconds: 40);
  static const Duration profileTtl = Duration(seconds: 90);

  final LinkedHashMap<String, _CacheEntry> _entries = LinkedHashMap();
  String? _boundUid;

  /// Test-only bind when Firebase Auth is unavailable.
  @visibleForTesting
  void bindForTest(String uid) {
    if (uid != _boundUid) {
      clearAll();
      _boundUid = uid;
    }
  }

  /// Ensures cache is scoped to the current Firebase user; clears on switch.
  void bindCurrentUser() {
    String? uid;
    try {
      uid = FirebaseAuth.instance.currentUser?.uid;
    } catch (_) {
      uid = _boundUid;
    }
    if (uid != _boundUid) {
      // Keep test-bound uid when Auth is null (unit tests).
      if (uid == null && _boundUid != null) return;
      clearAll();
      _boundUid = uid;
    }
  }

  void clearAll() {
    _entries.clear();
  }

  void clearOnSignOut() {
    clearAll();
    _boundUid = null;
  }

  /// Invalidate after role / membership / matter-access changes.
  void invalidateSecuritySensitive() {
    bindCurrentUser();
    final keys = _entries.keys
        .where(
          (k) =>
              k.contains(':perm:') ||
              k.contains(':status:') ||
              k.contains(':cases:') ||
              k.contains(':org:') ||
              k.contains(':card:'),
        )
        .toList();
    for (final k in keys) {
      _entries.remove(k);
    }
  }

  void invalidateCase(String caseId) {
    bindCurrentUser();
    final id = caseId.trim();
    if (id.isEmpty) return;
    final keys = _entries.keys.where((k) {
      return k.contains(':$id:') || k.endsWith(':$id');
    }).toList();
    for (final k in keys) {
      _entries.remove(k);
    }
  }

  T? get<T>(String key) {
    bindCurrentUser();
    final e = _entries[key];
    if (e == null) return null;
    if (e.isExpired) {
      _entries.remove(key);
      return null;
    }
    // LRU touch
    _entries.remove(key);
    _entries[key] = e;
    return e.value as T?;
  }

  void set(String key, Object? value, {Duration ttl = defaultTtl}) {
    bindCurrentUser();
    if (_boundUid == null) return;
    _entries.remove(key);
    _entries[key] = _CacheEntry(value, DateTime.now().add(ttl));
    while (_entries.length > maxEntries) {
      _entries.remove(_entries.keys.first);
    }
  }

  /// Returns cached value or computes and stores it.
  Future<T> getOrLoad<T>(
    String key,
    Future<T> Function() loader, {
    Duration ttl = defaultTtl,
  }) async {
    final hit = get<T>(key);
    if (hit != null) return hit;
    final value = await loader();
    set(key, value, ttl: ttl);
    return value;
  }

  String keyFor(String namespace, {String? caseId, String? orgId, String? extra}) {
    bindCurrentUser();
    final uid = _boundUid ?? 'anon';
    final parts = <String>[uid, namespace];
    if (orgId != null && orgId.isNotEmpty) parts.add('org:$orgId');
    if (caseId != null && caseId.isNotEmpty) parts.add(caseId);
    if (extra != null && extra.isNotEmpty) parts.add(extra);
    return parts.join(':');
  }
}

class _CacheEntry {
  _CacheEntry(this.value, this.expiresAt);
  final Object? value;
  final DateTime expiresAt;
  bool get isExpired => DateTime.now().isAfter(expiresAt);
}
