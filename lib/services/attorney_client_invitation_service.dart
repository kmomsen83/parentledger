import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';

/// Attorney → client invitation (METHOD A). Access begins only after parent accept.
class AttorneyClientInvitationService {
  AttorneyClientInvitationService._();

  static final _db = FirebaseFirestore.instance;
  static final _functions = FirebaseFunctions.instance;

  static CollectionReference<Map<String, dynamic>> get _col =>
      _db.collection('attorneyClientInvitations');

  static Stream<QuerySnapshot<Map<String, dynamic>>> watchAttorneyInvitations(
    String attorneyUid,
  ) =>
      _col
          .where('attorneyUserId', isEqualTo: attorneyUid)
          .orderBy('createdAt', descending: true)
          .snapshots();

  /// Pending requests addressed to the signed-in parent.
  static Stream<QuerySnapshot<Map<String, dynamic>>> watchPendingForClient({
    required String uid,
    String? email,
  }) {
    if (email != null && email.trim().isNotEmpty) {
      return _col
          .where('intendedClientEmail', isEqualTo: email.trim().toLowerCase())
          .where('accessStatus', isEqualTo: 'pendingClientApproval')
          .orderBy('createdAt', descending: true)
          .snapshots();
    }
    return _col
        .where('clientUserId', isEqualTo: uid)
        .where('accessStatus', isEqualTo: 'pendingClientApproval')
        .orderBy('createdAt', descending: true)
        .snapshots();
  }

  static Future<String> createInvitation({
    required String clientEmail,
    String? clientPhone,
    String? message,
    String? caseDisplayName,
  }) async {
    final callable = _functions.httpsCallable(
      'createAttorneyClientInvitation',
      options: HttpsCallableOptions(timeout: const Duration(seconds: 45)),
    );
    try {
      final result = await callable.call(<String, dynamic>{
        'clientEmail': clientEmail.trim().toLowerCase(),
        if (clientPhone != null && clientPhone.trim().isNotEmpty)
          'clientPhone': clientPhone.trim(),
        if (message != null && message.trim().isNotEmpty)
          'message': message.trim(),
        if (caseDisplayName != null && caseDisplayName.trim().isNotEmpty)
          'caseDisplayName': caseDisplayName.trim(),
      });
      final data = Map<String, dynamic>.from(result.data as Map? ?? {});
      final id = (data['invitationId'] ?? '').toString();
      if (id.isEmpty) {
        throw Exception('Invitation was not created. Please try again.');
      }
      return id;
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) {
        debugPrint('createAttorneyClientInvitation ${e.code} ${e.message}');
      }
      throw Exception(_safeMessage(e));
    }
  }

  static Future<void> cancelInvitation(String invitationId) async {
    final callable = _functions.httpsCallable('cancelAttorneyClientInvitation');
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
    final callable = _functions.httpsCallable('respondAttorneyClientInvitation');
    try {
      await callable.call(<String, dynamic>{
        'invitationId': invitationId,
        'decision': accept ? 'accept' : 'decline',
      });
    } on FirebaseFunctionsException catch (e) {
      throw Exception(_safeMessage(e));
    }
  }

  static Future<void> submitVerification({
    String? fullName,
    String? firmName,
    String? workEmail,
    String? workPhone,
    String? officeAddress,
    String? barNumber,
    String? barState,
    List<String>? jurisdictionStates,
  }) async {
    final callable = _functions.httpsCallable('submitAttorneyVerification');
    try {
      await callable.call(<String, dynamic>{
        if (fullName != null) 'fullName': fullName,
        if (firmName != null) 'firmName': firmName,
        if (workEmail != null) 'workEmail': workEmail,
        if (workPhone != null) 'workPhone': workPhone,
        if (officeAddress != null) 'officeAddress': officeAddress,
        if (barNumber != null) 'barNumber': barNumber,
        if (barState != null) 'barState': barState,
        if (jurisdictionStates != null) 'jurisdictionStates': jurisdictionStates,
      });
    } on FirebaseFunctionsException catch (e) {
      throw Exception(_safeMessage(e));
    }
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty && m.length < 200 && !m.contains('Firebase')) return m;
    return switch (e.code) {
      'permission-denied' => 'You do not have permission for this action.',
      'failed-precondition' => 'This action is not available right now.',
      'resource-exhausted' => 'Too many attempts. Please wait and try again.',
      'unauthenticated' => 'Please sign in again.',
      _ => 'Something went wrong. Please try again.',
    };
  }

  static String? currentUserEmail() =>
      FirebaseAuth.instance.currentUser?.email?.trim().toLowerCase();
}
