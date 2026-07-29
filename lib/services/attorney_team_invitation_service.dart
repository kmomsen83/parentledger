import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Attorney → co-counsel / staff invitations for a linked matter.
class AttorneyTeamInvitationService {
  AttorneyTeamInvitationService._();

  static final _db = FirebaseFirestore.instance;
  static final _functions = FirebaseFunctions.instance;

  static CollectionReference<Map<String, dynamic>> get _col =>
      _db.collection('attorneyTeamInvitations');

  static Stream<QuerySnapshot<Map<String, dynamic>>> watchForCase(String caseId) =>
      _col
          .where('caseId', isEqualTo: caseId)
          .orderBy('createdAt', descending: true)
          .snapshots();

  /// Pending invites addressed to the signed-in counsel.
  static Stream<QuerySnapshot<Map<String, dynamic>>> watchPendingForInvitee({
    required String uid,
    String? email,
  }) {
    if (email != null && email.trim().isNotEmpty) {
      return _col
          .where('inviteeEmail', isEqualTo: email.trim().toLowerCase())
          .where('accessStatus', isEqualTo: 'pendingInviteeAcceptance')
          .orderBy('createdAt', descending: true)
          .snapshots();
    }
    return _col
        .where('inviteeUserId', isEqualTo: uid)
        .where('accessStatus', isEqualTo: 'pendingInviteeAcceptance')
        .orderBy('createdAt', descending: true)
        .snapshots();
  }

  static Future<String> createInvitation({
    required String caseId,
    required String inviteeEmail,
    required String teamRole,
    String? message,
  }) async {
    final callable = _functions.httpsCallable(
      'createAttorneyTeamInvitation',
      options: HttpsCallableOptions(timeout: const Duration(seconds: 45)),
    );
    try {
      final result = await callable.call(<String, dynamic>{
        'caseId': caseId,
        'inviteeEmail': inviteeEmail.trim().toLowerCase(),
        'teamRole': teamRole,
        if (message != null && message.trim().isNotEmpty) 'message': message.trim(),
      });
      final data = Map<String, dynamic>.from(result.data as Map? ?? {});
      final id = (data['invitationId'] ?? '').toString();
      if (id.isEmpty) {
        throw Exception('Invitation was not created. Please try again.');
      }
      return id;
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) {
        debugPrint('createAttorneyTeamInvitation ${e.code} ${e.message}');
      }
      throw Exception(_safeMessage(e));
    }
  }

  static Future<void> cancelInvitation(String invitationId) async {
    final callable = _functions.httpsCallable('cancelAttorneyTeamInvitation');
    try {
      await callable.call(<String, dynamic>{'invitationId': invitationId});
    } on FirebaseFunctionsException catch (e) {
      throw Exception(_safeMessage(e));
    }
  }

  static Future<void> respond({
    required String invitationId,
    required bool accept,
  }) async {
    final callable = _functions.httpsCallable('respondAttorneyTeamInvitation');
    try {
      await callable.call(<String, dynamic>{
        'invitationId': invitationId,
        'decision': accept ? 'accept' : 'decline',
      });
    } on FirebaseFunctionsException catch (e) {
      throw Exception(_safeMessage(e));
    }
  }

  static Future<void> removeMember({
    required String caseId,
    required String memberUserId,
  }) async {
    final callable = _functions.httpsCallable('removeAttorneyTeamMember');
    try {
      await callable.call(<String, dynamic>{
        'caseId': caseId,
        'memberUserId': memberUserId,
      });
    } on FirebaseFunctionsException catch (e) {
      throw Exception(_safeMessage(e));
    }
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty) return m;
    return 'Something went wrong. Please try again.';
  }
}
