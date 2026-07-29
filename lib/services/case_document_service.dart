import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';

import '../models/case_document_category.dart';
import '../models/case_event.dart';
import '../models/user_role.dart';
import 'attorney_case_access_service.dart';
import 'counsel_access_policy.dart';
import 'counsel_display_names.dart';
import 'crashlytics_service.dart';
import 'event_logger_service.dart';
import 'notification_service.dart';

/// `cases/{caseId}/documents/{docId}` with files under Storage `cases/{caseId}/documents/...`.
///
/// Immutability: core fields are written once; only lifecycle flags may update (rules-enforced).
class CaseDocumentService {
  CaseDocumentService._();

  static final _db = FirebaseFirestore.instance;

  static CollectionReference<Map<String, dynamic>> documentsCol(String caseId) =>
      _db.collection('cases').doc(caseId).collection('documents');

  static Reference _storageRef(String caseId, String docId, String fileName) =>
      FirebaseStorage.instance
          .ref()
          .child('cases')
          .child(caseId)
          .child('documents')
          .child(docId)
          .child(fileName);

  static Future<String> _resolveUploaderRole() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return 'parent';
    final snap = await _db.collection('users').doc(uid).get();
    final role = UserRole.fromObject(snap.data()?['role']);
    return role.isAttorney ? 'attorney' : 'parent';
  }

  static String _guessContentType(String fileName) {
    final lower = fileName.toLowerCase();
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.heic') || lower.endsWith('.heif')) return 'image/heic';
    return 'application/octet-stream';
  }

  /// Upload a PDF or image; [category] and [title] are required for the court-ready library.
  ///
  /// Uses [bytes] + [putData] so Flutter web (where [PlatformFile.path] is null) works.
  /// Counsel uploads are rejected unless [caseId] is a linked client matter.
  static Future<String> uploadDocument({
    required String caseId,
    required Uint8List bytes,
    required String fileName,
    required CaseDocumentCategory category,
    required String title,
    String? notes,
  }) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) throw StateError('Not signed in');
    if (bytes.isEmpty) throw ArgumentError('File is empty');

    final trimmedCaseId = caseId.trim();
    if (trimmedCaseId.isEmpty) throw ArgumentError('Case is required');

    final uploaderRole = await _resolveUploaderRole();
    final trimmedTitle = title.trim();
    if (trimmedTitle.isEmpty) throw ArgumentError('Title is required');

    if (uploaderRole == 'attorney') {
      final linked = await AttorneyCaseAccessService.attorneyHasAccess(
        attorneyUid: user.uid,
        caseId: trimmedCaseId,
      );
      if (!linked) throw const CounselCaseAccessException();
      if (CounselAccessPolicy.fileExceedsAttorneyLimit(bytes.length)) {
        throw const CounselUploadLimitException();
      }
    }

    final docRef = documentsCol(trimmedCaseId).doc();
    final docId = docRef.id;
    final safeName = fileName.replaceAll(RegExp(r'[/\\]'), '_');
    final storageRef = _storageRef(trimmedCaseId, docId, safeName);

    await storageRef.putData(
      bytes,
      SettableMetadata(contentType: _guessContentType(safeName)),
    );
    final fileUrl = await storageRef.getDownloadURL();

    final noteStr = notes?.trim() ?? '';
    // Map the internal role used by the UI to the canonical value the
    // Firestore rules expect on `cases/{caseId}/documents/{docId}.role`
    // (`'coparent'` for parents, `'attorney'` for counsel).
    final canonicalRole = uploaderRole == 'attorney' ? 'attorney' : 'coparent';
    final payload = <String, dynamic>{
      'caseId': trimmedCaseId,
      'fileUrl': fileUrl,
      'fileName': safeName,
      'title': trimmedTitle,
      'uploadedBy': user.uid,
      'role': canonicalRole,
      'uploaderRole': uploaderRole,
      'storagePath': storageRef.fullPath,
      'category': category.firestoreValue,
      'immutable': true,
      'createdAt': FieldValue.serverTimestamp(),
      'uploadedAt': FieldValue.serverTimestamp(),
      'superseded': false,
      'deleted': false,
      if (noteStr.isNotEmpty) 'notes': noteStr,
    };

    await docRef.set(payload);

    try {
      await EventLoggerService.logEventForActor(
        caseId: trimmedCaseId,
        type: CaseEventTypes.statusChange,
        title: 'Document uploaded',
        description: trimmedTitle,
        actorId: user.uid,
        metadata: <String, dynamic>{
          'documentId': docId,
          'fileName': safeName,
          'category': category.firestoreValue,
          'title': trimmedTitle,
          'uploaderRole': uploaderRole,
          'status': 'uploaded',
        },
      );
    } catch (e, st) {
      // Keep the library row + Storage object. Counsel uploads were previously
      // wiped when ledger auth failed, which looked like "upload doesn't work"
      // even after a successful file write.
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'document ledger write (document retained)',
      );
    }

    try {
      await NotificationService.notifyCounselDocumentUploaded(
        caseId: trimmedCaseId,
        title: trimmedTitle,
        excludeUploaderUid:
            uploaderRole == 'attorney' ? user.uid : null,
      );
    } catch (e, st) {
      await CrashlyticsService.recordError(
        e,
        st,
        reason: 'notifyCounselDocument',
      );
    }

    return docId;
  }

  /// Marks a document superseded (immutable metadata unchanged).
  static Future<void> markSuperseded({
    required String caseId,
    required String documentId,
    String? supersededByDocId,
  }) async {
    final ref = documentsCol(caseId).doc(documentId);
    await ref.update(<String, dynamic>{
      'superseded': true,
      'supersededAt': FieldValue.serverTimestamp(),
      if (supersededByDocId != null) 'supersededByDocId': supersededByDocId,
    });
  }

  /// Soft-delete: hidden from default list; record retained for audit.
  static Future<void> markDeleted({
    required String caseId,
    required String documentId,
  }) async {
    final ref = documentsCol(caseId).doc(documentId);
    await ref.update(<String, dynamic>{
      'deleted': true,
      'deletedAt': FieldValue.serverTimestamp(),
    });
  }

  static Stream<QuerySnapshot<Map<String, dynamic>>> watchDocuments(
    String caseId,
  ) =>
      documentsCol(caseId)
          .orderBy('uploadedAt', descending: true)
          .snapshots();

  /// Display name cache for uploader ids (best-effort).
  static Future<Map<String, String>> loadUploaderNames(Iterable<String> uids) async {
    // Never surface Firebase Auth UIDs as uploader labels (counsel professionalism).
    return CounselDisplayNames.resolveMany(uids, fallback: 'Participant');
  }
}
