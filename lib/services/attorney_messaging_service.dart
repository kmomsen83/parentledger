import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:firebase_storage/firebase_storage.dart';
import 'package:flutter/foundation.dart' show kDebugMode, debugPrint;

import '../models/attorney_message.dart';
import 'counsel_access_policy.dart';

/// Attorney → client one-way messaging (callables + Firestore streams).
class AttorneyMessagingService {
  AttorneyMessagingService._();

  static final _db = FirebaseFirestore.instance;
  static final _functions = FirebaseFunctions.instanceFor(region: 'us-central1');
  static final _storage = FirebaseStorage.instance;

  static CollectionReference<Map<String, dynamic>> get _col =>
      _db.collection(kAttorneyMessagesCollection);

  static Future<T> _call<T>(
    String name,
    Map<String, dynamic> data, {
    Duration timeout = const Duration(seconds: 45),
  }) async {
    final callable = _functions.httpsCallable(
      name,
      options: HttpsCallableOptions(timeout: timeout),
    );
    try {
      final result = await callable.call(data);
      return result.data as T;
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) {
        debugPrint('[AttorneyMessaging] $name ${e.code} ${e.message}');
      }
      throw Exception(_safeMessage(e));
    }
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty) return m;
    return switch (e.code) {
      'permission-denied' => 'You do not have permission for this action.',
      'unauthenticated' => 'Please sign in and try again.',
      'resource-exhausted' => 'Too many attempts. Try again later.',
      'failed-precondition' => 'This action is not available right now.',
      'invalid-argument' => 'Please check your input and try again.',
      _ => 'Something went wrong. Please try again.',
    };
  }

  // ---------------------------------------------------------------------------
  // Streams / queries
  // ---------------------------------------------------------------------------

  static Stream<List<AttorneyMessage>> watchAttorneyMessages({
    required String attorneyId,
    int limit = 50,
    String? clientId,
    bool? urgentActiveOnly,
  }) {
    Query<Map<String, dynamic>> q =
        _col.where('attorneyId', isEqualTo: attorneyId);
    if (clientId != null && clientId.isNotEmpty) {
      q = q.where('clientId', isEqualTo: clientId);
    }
    if (urgentActiveOnly == true) {
      q = q.where('urgentActive', isEqualTo: true);
    }
    q = q.orderBy('createdAt', descending: true).limit(limit);
    return q.snapshots().map(
          (s) => s.docs.map(AttorneyMessage.fromDoc).toList(),
        );
  }

  /// Paginated attorney list (call repeatedly with [startAfter]).
  static Future<List<AttorneyMessage>> fetchAttorneyMessagesPage({
    required String attorneyId,
    int limit = 40,
    DocumentSnapshot<Map<String, dynamic>>? startAfter,
    String? clientId,
  }) async {
    Query<Map<String, dynamic>> q =
        _col.where('attorneyId', isEqualTo: attorneyId);
    if (clientId != null && clientId.isNotEmpty) {
      q = q.where('clientId', isEqualTo: clientId);
    }
    q = q.orderBy('createdAt', descending: true).limit(limit);
    if (startAfter != null) q = q.startAfterDocument(startAfter);
    final snap = await q.get();
    return snap.docs.map(AttorneyMessage.fromDoc).toList();
  }

  static Stream<List<AttorneyMessage>> watchClientMessages({
    required String clientId,
    int limit = 50,
  }) {
    return _col
        .where('clientId', isEqualTo: clientId)
        .where('status', whereIn: ['sent', 'delivered', 'read'])
        .orderBy('createdAt', descending: true)
        .limit(limit)
        .snapshots()
        .map((s) => s.docs.map(AttorneyMessage.fromDoc).toList());
  }

  static Stream<AttorneyMessage?> watchMessage(String messageId) {
    return _col.doc(messageId).snapshots().map((d) {
      if (!d.exists) return null;
      return AttorneyMessage.fromDoc(d);
    });
  }

  static Future<AttorneyMessage?> getMessage(String messageId) async {
    final d = await _col.doc(messageId).get();
    if (!d.exists) return null;
    return AttorneyMessage.fromDoc(d);
  }

  /// Active urgent count for nav badges (acknowledged urgents excluded).
  static Stream<int> watchActiveUrgentCount(String attorneyId) {
    return _col
        .where('attorneyId', isEqualTo: attorneyId)
        .where('urgentActive', isEqualTo: true)
        .limit(50)
        .snapshots()
        .map((s) => s.docs.length);
  }

  static List<AttorneyMessage> applyLocalSearch(
    List<AttorneyMessage> items,
    String query,
  ) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return items;
    return items.where((m) {
      final hay = [
        m.subject,
        m.bodyPlain,
        m.body,
        m.clientName,
        m.category,
        ...m.attachments.map((a) => a.name),
      ].join(' ').toLowerCase();
      return hay.contains(q);
    }).toList();
  }

  // ---------------------------------------------------------------------------
  // Callables
  // ---------------------------------------------------------------------------

  static Future<String> createDraft({
    required String caseId,
    required String clientId,
    String subject = '',
    String body = '',
    String priority = 'normal',
    String category = 'General',
    List<AttorneyMessageAttachment> attachments = const [],
  }) async {
    final data = await _call<Map>('createAttorneyMessageDraft', {
      'caseId': caseId,
      'clientId': clientId,
      'subject': subject,
      'body': body,
      'priority': priority,
      'category': category,
      'attachments': attachments.map((a) => a.toMap()).toList(),
    });
    final id = (data['messageId'] ?? '').toString();
    if (id.isEmpty) throw Exception('Draft was not created.');
    return id;
  }

  static Future<void> updateDraft({
    required String messageId,
    String? caseId,
    String? clientId,
    String? subject,
    String? body,
    String? priority,
    String? category,
    List<AttorneyMessageAttachment>? attachments,
  }) async {
    await _call<Map>('updateAttorneyMessageDraft', {
      'messageId': messageId,
      if (caseId != null) 'caseId': caseId,
      if (clientId != null) 'clientId': clientId,
      if (subject != null) 'subject': subject,
      if (body != null) 'body': body,
      if (priority != null) 'priority': priority,
      if (category != null) 'category': category,
      if (attachments != null)
        'attachments': attachments.map((a) => a.toMap()).toList(),
    });
  }

  static Future<String> sendMessage({
    String? messageId,
    String? caseId,
    String? clientId,
    String? subject,
    String? body,
    String? priority,
    String? category,
    List<AttorneyMessageAttachment>? attachments,
  }) async {
    final data = await _call<Map>('sendAttorneyClientMessage', {
      if (messageId != null) 'messageId': messageId,
      if (caseId != null) 'caseId': caseId,
      if (clientId != null) 'clientId': clientId,
      if (subject != null) 'subject': subject,
      if (body != null) 'body': body,
      if (priority != null) 'priority': priority,
      if (category != null) 'category': category,
      if (attachments != null)
        'attachments': attachments.map((a) => a.toMap()).toList(),
    });
    final id = (data['messageId'] ?? messageId ?? '').toString();
    if (id.isEmpty) throw Exception('Message was not sent.');
    return id;
  }

  static Future<void> deleteDraft(String messageId) async {
    await _call<Map>('deleteAttorneyMessageDraft', {'messageId': messageId});
  }

  static Future<void> archiveMessage(String messageId, {bool archived = true}) async {
    await _call<Map>('archiveAttorneyClientMessage', {
      'messageId': messageId,
      'archived': archived,
    });
  }

  /// Attorney opens message — clears urgent presentation after view.
  static Future<void> recordAttorneyView(String messageId) async {
    await _call<Map>('recordAttorneyClientMessageView', {
      'messageId': messageId,
    });
  }

  /// Client marks read (no reply path).
  static Future<void> markRead(String messageId) async {
    await _call<Map>('markAttorneyClientMessageRead', {
      'messageId': messageId,
    });
  }

  static Future<void> logAttachmentDownload({
    required String messageId,
    required String storagePath,
  }) async {
    try {
      await _call<Map>('logAttorneyMessageAttachmentDownload', {
        'messageId': messageId,
        'storagePath': storagePath,
      });
    } catch (_) {
      // Non-blocking audit.
    }
  }

  /// Optional AI assist. Returns null when disabled / unavailable.
  static Future<String?> assist({
    required String action,
    required String subject,
    required String body,
    String? caseId,
  }) async {
    try {
      final data = await _call<Map>('assistAttorneyClientMessage', {
        'action': action,
        'subject': subject,
        'body': body,
        if (caseId != null) 'caseId': caseId,
      });
      if (data['enabled'] != true) return null;
      final result = (data['result'] ?? '').toString().trim();
      return result.isEmpty ? null : result;
    } on Exception {
      return null;
    }
  }

  // ---------------------------------------------------------------------------
  // Attachments
  // ---------------------------------------------------------------------------

  static String contentTypeForFileName(String name) {
    final lower = name.toLowerCase();
    if (lower.endsWith('.pdf')) return 'application/pdf';
    if (lower.endsWith('.docx')) {
      return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    }
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    return 'application/octet-stream';
  }

  static bool isAllowedAttachmentName(String name) {
    final lower = name.toLowerCase();
    return lower.endsWith('.pdf') ||
        lower.endsWith('.docx') ||
        lower.endsWith('.png') ||
        lower.endsWith('.jpg') ||
        lower.endsWith('.jpeg');
  }

  /// Upload after draft exists. Path: attorney_messages/{messageId}/{fileName}
  static Future<AttorneyMessageAttachment> uploadAttachment({
    required String messageId,
    required String fileName,
    required Uint8List bytes,
    String? contentType,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw Exception('Sign in required.');
    if (!isAllowedAttachmentName(fileName)) {
      throw Exception('Allowed types: PDF, DOCX, PNG, JPG, JPEG.');
    }
    if (CounselAccessPolicy.fileExceedsAttorneyLimit(bytes.length)) {
      throw const CounselUploadLimitException();
    }
    final safeName = fileName.replaceAll(RegExp(r'[^\w.\- ]'), '_').trim();
    final ct = contentType ?? contentTypeForFileName(safeName);
    final path = 'attorney_messages/$messageId/$safeName';
    final ref = _storage.ref(path);
    await ref.putData(bytes, SettableMetadata(contentType: ct));
    final url = await ref.getDownloadURL();
    return AttorneyMessageAttachment(
      name: safeName,
      url: url,
      contentType: ct,
      size: bytes.length,
      storagePath: path,
    );
  }

  /// Linked clients for recipient dropdown (from attorney case links).
  static Future<List<LinkedClientOption>> loadLinkedClients(
    String attorneyUid,
  ) async {
    final snap = await _db
        .collection('users')
        .doc(attorneyUid)
        .collection('cases')
        .orderBy('linkedAt', descending: true)
        .limit(100)
        .get();
    final out = <LinkedClientOption>[];
    for (final d in snap.docs) {
      final m = d.data();
      final status =
          (m['accessStatus'] ?? m['status'] ?? 'active').toString().toLowerCase();
      if (status == 'revoked' ||
          status == 'inactive' ||
          status == 'expired' ||
          status == 'closed') {
        continue;
      }
      final clientId = (m['clientUserId'] ?? '').toString().trim();
      if (clientId.isEmpty) continue;
      final label = (m['parentNamesLabel'] ?? m['clientName'] ?? 'Client')
          .toString()
          .trim();
      out.add(
        LinkedClientOption(
          caseId: d.id,
          clientId: clientId,
          displayName: label.isEmpty ? 'Client' : label,
        ),
      );
    }
    return out;
  }
}

class LinkedClientOption {
  const LinkedClientOption({
    required this.caseId,
    required this.clientId,
    required this.displayName,
  });

  final String caseId;
  final String clientId;
  final String displayName;

  String get key => '$caseId|$clientId';
}
