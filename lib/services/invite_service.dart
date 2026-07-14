import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';
import 'package:uuid/uuid.dart';

import '../utils/child_name_normalize.dart';
import 'case_messaging_service.dart';
import 'event_logger_service.dart';
import 'invite_callable_utils.dart';

/// Paths-only invite URLs from [InviteService.createAttorneyInvite].
class AttorneyInviteLinks {
  const AttorneyInviteLinks({
    required this.token,
    required this.universalLink,
    required this.deepLink,
  });

  final String token;
  final String universalLink;
  final String deepLink;
}

class InviteService {
  static final _db = FirebaseFirestore.instance;
  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');
  static const _uuid = Uuid();

  /// Pending invite from deep link (consumed by [checkAndAcceptInvite]).
  static String? pendingInviteId;
  static String? pendingInviteToken;

  /// Clears static invite flags when [InviteLinkService.consume] runs.
  static void clearPendingDeepLinkState() {
    pendingInviteId = null;
    pendingInviteToken = null;
  }

  /// Creates a `caseInvites` token (attorney flows, etc.).
  /// Prefer [CoparentInviteCodeService.createInviteCode] for native co-parent invites.
  static Future<String> createInvite({
    required String caseId,
    required String role,
  }) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) {
      throw Exception('User not authenticated');
    }
    final normalizedRole = role.trim().toLowerCase();
    if (normalizedRole != 'coparent' && normalizedRole != 'attorney') {
      throw Exception('Invalid role. Must be coparent or attorney.');
    }
    final token = _uuid.v4();
    final inviteRef = _db.collection('caseInvites').doc();
    final maxUses = normalizedRole == 'coparent' ? 1 : 3;

    await inviteRef.set(<String, dynamic>{
      'caseId': caseId,
      'createdBy': user.uid,
      'role': normalizedRole,
      'token': token,
      'status': 'pending',
      'maxUses': maxUses,
      'uses': 0,
      'expiresAt': Timestamp.fromDate(
        DateTime.now().add(const Duration(hours: 48)),
      ),
      'createdAt': FieldValue.serverTimestamp(),
    });

    await EventLoggerService.logEventForActor(
      caseId: caseId,
      type: 'invite_sent',
      title: 'Invite sent',
      description: 'A $normalizedRole invite was created.',
      actorId: user.uid,
      metadata: <String, dynamic>{
        'inviteId': inviteRef.id,
        'role': normalizedRole,
      },
    );

    return token;
  }

  static Future<Map<String, dynamic>> validateCaseInviteToken(
    String token,
  ) async {
    final callable = _functions.httpsCallable('validateCaseInvite');
    final result = await callable.call(<String, dynamic>{'token': token});
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
  }

  static Future<Map<String, dynamic>> acceptCaseInviteToken(String token) async {
    final callable = _functions.httpsCallable('acceptCaseInvite');
    final result = await callable.call(<String, dynamic>{'token': token});
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
  }

  static Future<void> declineCoparentInviteToken(String token) async {
    final callable = _functions.httpsCallable('declineCoparentInvite');
    await callable.call(<String, dynamic>{'token': token});
  }

  /// Accept invite: transaction on Firestore (client-side).
  static Future<void> acceptInvite(String inviteId) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) {
      throw Exception('User not authenticated');
    }

    try {
      final callable = _functions.httpsCallable('acceptInvite');
      await callable.call(<String, dynamic>{'inviteId': inviteId});
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) {
        debugPrint('acceptInvite callable failed: ${e.code} ${e.message}');
      }
      rethrow;
    }

    await _handleMergeIfNeeded(user.uid);
    await _ensureCaseThreadsAfterJoin(user.uid);
    // `invite_accepted` is recorded by the `acceptInvite` Cloud Function (hashed ledger).
  }

  /// Seeds `cases/{caseId}/conversations/*` after SMS / legacy [acceptInvite] (token flow does this in UI).
  static Future<void> _ensureCaseThreadsAfterJoin(String uid) async {
    try {
      final snap = await _db.collection('users').doc(uid).get();
      final cid = snap.data()?['caseId'] as String?;
      if (cid == null || cid.isEmpty) return;
      await CaseMessagingService.ensureCaseThreads(cid);
    } catch (e) {
      if (kDebugMode) {
        debugPrint('ensureCaseThreads after acceptInvite: $e');
      }
    }
  }

  /// Shareable attorney invite (path-only URLs; no query params).
  static Future<AttorneyInviteLinks> createAttorneyInvite({
    required String caseId,
    required String fromUserId,
    String? intendedRecipientEmail,
    String? intendedRecipientUserId,
  }) async {
    assert(caseId.isNotEmpty && fromUserId.isNotEmpty);
    final callable = _functions.httpsCallable(
      'createCaseInvite',
      options: HttpsCallableOptions(timeout: const Duration(seconds: 60)),
    );
    late final Map<String, dynamic> data;
    try {
      final result = await callable.call(<String, dynamic>{
        'role': 'attorney',
        'toPhone': '',
        'intendedRecipientEmail': intendedRecipientEmail?.trim().toLowerCase(),
        'intendedRecipientUserId': intendedRecipientUserId?.trim(),
      });
      data = InviteCallableUtils.normalizeData(result.data);
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) {
        debugPrint('createCaseInvite failed ${e.code} ${e.message}');
      }
      throw Exception(InviteCallableUtils.userMessageFor(e));
    }
    if (data['success'] == false) {
      throw Exception(
        data['message']?.toString().trim().isNotEmpty == true
            ? data['message'].toString().trim()
            : 'Could not create attorney invite. Please try again.',
      );
    }
    final token = InviteCallableUtils.pickInviteToken(data);
    final universalLink = (data['universalLink'] ?? '').toString().trim();
    final deepLink = (data['deepLink'] ?? '').toString().trim();
    if (token == null ||
        token.isEmpty ||
        universalLink.isEmpty ||
        deepLink.isEmpty) {
      if (kDebugMode) {
        debugPrint('createCaseInvite unexpected payload keys=${data.keys.toList()}');
      }
      throw Exception(
        'Could not create attorney invite links. Please try again or update the app.',
      );
    }
    final u = Uri.tryParse(universalLink);
    if (u == null || u.hasQuery) {
      throw Exception('Invalid attorney universal link from server.');
    }
    final segs = u.pathSegments;
    final ix = segs.indexOf('attorney');
    if (ix < 0 || ix + 1 >= segs.length) {
      throw Exception('Invalid attorney universal link from server.');
    }
    final seg = segs[ix + 1];
    if (seg != token && Uri.decodeComponent(seg) != token) {
      throw Exception('Invalid attorney universal link from server.');
    }
    final ud = Uri.tryParse(deepLink);
    if (ud == null || ud.scheme.toLowerCase() != 'parentledger') {
      throw Exception('Invalid attorney deep link from server.');
    }
    final ds = ud.pathSegments;
    final di = ds.indexOf('attorney');
    if (di < 0 || di + 1 >= ds.length) {
      throw Exception('Invalid attorney deep link from server.');
    }
    final dseg = ds[di + 1];
    if (dseg != token && Uri.decodeComponent(dseg) != token) {
      throw Exception('Invalid attorney deep link from server.');
    }
    return AttorneyInviteLinks(
      token: token,
      universalLink: universalLink,
      deepLink: deepLink,
    );
  }

  static Future<Map<String, dynamic>> validateInvite(String inviteId) async {
    final trimmed = inviteId.trim();
    if (trimmed.isEmpty) {
      throw Exception('Invite code invalid or expired.');
    }
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) {
      throw Exception('Sign in to use this invite code.');
    }
    final callable = _functions.httpsCallable(
      'validateInvite',
      options: HttpsCallableOptions(timeout: const Duration(seconds: 60)),
    );
    try {
      final result = await callable
          .call(<String, dynamic>{'inviteId': trimmed})
          .timeout(const Duration(seconds: 60));
      final data = Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      );
      if (data.isEmpty) {
        if (kDebugMode) {
          debugPrint(
            'validateInvite empty payload inviteId=$trimmed path=caseInvites/$trimmed',
          );
        }
        throw Exception('Invite code invalid or expired.');
      }
      return data;
    } on FirebaseFunctionsException {
      rethrow;
    } on TimeoutException {
      rethrow;
    }
  }

  static Future<void> _handleMergeIfNeeded(String userId) async {
    final userRef = _db.collection('users').doc(userId);
    final userSnap = await userRef.get();

    final data = userSnap.data();
    final mergeFrom = data?['mergeFromCaseId'] as String?;
    final newCaseId = data?['caseId'] as String?;

    if (mergeFrom == null || mergeFrom.isEmpty || newCaseId == null || newCaseId.isEmpty) {
      return;
    }

    final targetAny = await _db
        .collection('cases')
        .doc(newCaseId)
        .collection('children')
        .limit(1)
        .get();

    if (targetAny.docs.isNotEmpty) {
      await userRef.update({'mergeFromCaseId': FieldValue.delete()});
      return;
    }

    final oldChildren = await _db
        .collection('cases')
        .doc(mergeFrom)
        .collection('children')
        .get();

    if (oldChildren.docs.isEmpty) {
      await userRef.update({'mergeFromCaseId': FieldValue.delete()});
      return;
    }

    final usedNames = <String>{};
    for (final doc in oldChildren.docs) {
      final raw = doc.data();
      final nm = normalizeChildNameForDedupe((raw['name'] ?? '').toString());
      if (nm.isNotEmpty) {
        if (usedNames.contains(nm)) continue;
        usedNames.add(nm);
      }
      final copy = Map<String, dynamic>.from(raw);
      copy.remove('photoUrl');
      copy.remove('childPhotoUrl');
      copy.remove('childPhotoUrls');
      copy.remove('uploadedByUid');
      await _db
          .collection('cases')
          .doc(newCaseId)
          .collection('children')
          .add(copy);
    }

    await userRef.update({
      'mergeFromCaseId': FieldValue.delete(),
    });
  }

  static Future<void> checkAndAcceptInvite(User user) async {
    final pendingId = pendingInviteId?.trim();
    if (pendingId != null && pendingId.isNotEmpty) {
      final inviteId = pendingId;
      pendingInviteId = null;
      try {
        await acceptInvite(inviteId);
      } catch (_) {
        if (kDebugMode) {
          debugPrint('Invite accept failed');
        }
      }
      return;
    }

    final phone = user.phoneNumber;
    try {
      if (phone != null && phone.isNotEmpty) {
        final phoneInvites = await _db
            .collection('caseInvites')
            .where('toPhone', isEqualTo: phone)
            .where('status', isEqualTo: 'pending')
            .limit(1)
            .get();
        if (phoneInvites.docs.isNotEmpty) {
          await acceptInvite(phoneInvites.docs.first.id);
          return;
        }
      }

      final email = user.email?.trim().toLowerCase();
      if (email != null && email.isNotEmpty) {
        final emailInvites = await _db
            .collection('caseInvites')
            .where('intendedRecipient.email', isEqualTo: email)
            .where('status', isEqualTo: 'pending')
            .limit(1)
            .get();
        if (emailInvites.docs.isNotEmpty) {
          await acceptInvite(emailInvites.docs.first.id);
        }
      }
    } catch (_) {
      if (kDebugMode) {
        debugPrint('Invite lookup failed');
      }
    }
  }
}
