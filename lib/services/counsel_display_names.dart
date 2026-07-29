import 'package:cloud_firestore/cloud_firestore.dart';

import '../models/user_role.dart';
import 'counsel_portal_cache.dart';
import 'timeline_actor_resolver.dart';

/// Counsel-facing party labels — never returns a Firebase Auth UID.
class CounselDisplayNames {
  CounselDisplayNames._();

  static final _db = FirebaseFirestore.instance;

  /// Human label for a user id. Falls back to [fallback], never to the raw uid.
  static Future<String> resolve(
    String uid, {
    String fallback = 'Participant',
  }) async {
    final id = uid.trim();
    if (id.isEmpty) return fallback;
    final cacheKey =
        CounselPortalCache.instance.keyFor('partyName', extra: id);
    final hit = CounselPortalCache.instance.get<String>(cacheKey);
    if (hit != null && hit.isNotEmpty && hit != id) return hit;

    try {
      final actor = await TimelineActor.load(id);
      final name = actor.fullName.trim();
      if (name.isNotEmpty && name != id && !_looksLikeUid(name)) {
        CounselPortalCache.instance.set(
          cacheKey,
          name,
          ttl: CounselPortalCache.profileTtl,
        );
        return name;
      }
    } catch (_) {}

    try {
      final snap = await _db.collection('users').doc(id).get();
      final name = _nameFromUserDoc(snap.data());
      if (name.isNotEmpty && !_looksLikeUid(name)) {
        CounselPortalCache.instance.set(
          cacheKey,
          name,
          ttl: CounselPortalCache.profileTtl,
        );
        return name;
      }
      final role = UserRole.fromObject(snap.data()?['role']);
      if (role.isAttorney) return 'Counsel';
    } catch (_) {}

    return fallback;
  }

  static Future<Map<String, String>> resolveMany(
    Iterable<String> uids, {
    String fallback = 'Participant',
  }) async {
    final out = <String, String>{};
    await Future.wait(
      uids.toSet().where((u) => u.trim().isNotEmpty).map((uid) async {
        out[uid] = await resolve(uid, fallback: fallback);
      }),
    );
    return out;
  }

  /// Firm-member label preferring org directory fields when available.
  static String fromFirmMemberFields({
    required String userId,
    String? displayName,
    String? email,
    String fallback = 'Counsel',
  }) {
    final dn = (displayName ?? '').trim();
    if (dn.isNotEmpty && !_looksLikeUid(dn)) return dn;
    final em = (email ?? '').trim();
    if (em.isNotEmpty) {
      final local = em.split('@').first.trim();
      if (local.isNotEmpty) return local;
    }
    return fallback;
  }

  static String _nameFromUserDoc(Map<String, dynamic>? d) {
    if (d == null) return '';
    final dn = (d['displayName'] ?? '').toString().trim();
    if (dn.isNotEmpty && !_looksLikeUid(dn)) return dn;
    final fn = (d['firstName'] ?? '').toString().trim();
    final ln = (d['lastName'] ?? '').toString().trim();
    final full = '$fn $ln'.trim();
    if (full.isNotEmpty) return full;
    final em = (d['email'] ?? '').toString().trim();
    if (em.isNotEmpty) return em.split('@').first;
    return '';
  }

  /// Heuristic: Firebase Auth UIDs are typically 28 URL-safe chars without spaces.
  static bool _looksLikeUid(String value) {
    final v = value.trim();
    if (v.length < 20 || v.length > 36) return false;
    if (v.contains(' ') || v.contains('@')) return false;
    return RegExp(r'^[A-Za-z0-9_-]+$').hasMatch(v);
  }

  static bool looksLikeFirebaseUid(String value) => _looksLikeUid(value);
}
