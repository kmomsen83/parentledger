import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../models/user_role.dart';

class UserRoleService {
  UserRoleService._();

  static final _db = FirebaseFirestore.instance;

  static String? _cachedUid;
  static UserRole? _cachedRole;

  static Future<UserRole> roleForUid(String uid) async {
    if (_cachedUid == uid && _cachedRole != null) {
      return _cachedRole!;
    }
    final doc = await _db.collection('users').doc(uid).get();
    final role = UserRole.fromObject(doc.data()?['role']);
    _cachedUid = uid;
    _cachedRole = role;
    return role;
  }

  static Future<UserRole> currentRole() async {
    final u = FirebaseAuth.instance.currentUser;
    if (u == null) return UserRole.parent;
    return roleForUid(u.uid);
  }

  /// Call after sign-out or role changes so the next lookup refreshes.
  static void clearCache() {
    _cachedUid = null;
    _cachedRole = null;
  }
}
