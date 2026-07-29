import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/foundation.dart';

/// Attorney Decision Log + Strategy Workspace (Phase 4).
///
/// Private work product under `users/{uid}/attorneyDecisionLogs` and
/// `users/{uid}/attorneyStrategyNotes` — never visible to co-parents or other
/// firm members. Reads stream directly from Firestore (owner-only per
/// security rules); every write goes through a flag-gated callable that
/// re-verifies matter access and permission server-side. Decision log
/// entries are append-only — updates add a new entry rather than mutating
/// history.
class AttorneyDecisionLogService {
  AttorneyDecisionLogService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');
  static final _db = FirebaseFirestore.instance;

  static CollectionReference<Map<String, dynamic>>? _logsCol() {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return null;
    return _db.collection('users').doc(uid).collection('attorneyDecisionLogs');
  }

  static CollectionReference<Map<String, dynamic>>? _notesCol() {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return null;
    return _db
        .collection('users')
        .doc(uid)
        .collection('attorneyStrategyNotes');
  }

  // --- Streams (owner-only reads; server writes only) -----------------------

  static Stream<List<AttorneyDecisionLog>> watchDecisionLogs(String caseId) {
    final col = _logsCol();
    if (col == null) return Stream.value(const []);
    return col
        .where('caseId', isEqualTo: caseId)
        .orderBy('updatedAt', descending: true)
        .snapshots()
        .map((snap) => snap.docs.map(AttorneyDecisionLog.fromDoc).toList());
  }

  static Stream<List<AttorneyDecisionLogEntry>> watchEntries(
    String decisionLogId,
  ) {
    final col = _logsCol();
    if (col == null) return Stream.value(const []);
    return col
        .doc(decisionLogId)
        .collection('entries')
        .orderBy('createdAt', descending: true)
        .snapshots()
        .map(
          (snap) => snap.docs.map(AttorneyDecisionLogEntry.fromDoc).toList(),
        );
  }

  static Stream<List<AttorneyStrategyNote>> watchStrategyNotes(
    String caseId,
  ) {
    final col = _notesCol();
    if (col == null) return Stream.value(const []);
    return col
        .where('caseId', isEqualTo: caseId)
        .orderBy('updatedAt', descending: true)
        .snapshots()
        .map((snap) => snap.docs.map(AttorneyStrategyNote.fromDoc).toList());
  }

  static Future<Map<String, dynamic>> _call(
    String name,
    Map<String, dynamic> data,
  ) async {
    try {
      final result = await _functions.httpsCallable(name).call(data);
      return Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      );
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) debugPrint('$name ${e.code} ${e.message}');
      throw Exception(_safeMessage(e));
    }
  }

  // --- Decision logs -----------------------------------------------------------

  static Future<Map<String, dynamic>> listDecisionLogs({
    required String caseId,
    int? limit,
    bool includeEntries = false,
  }) =>
      _call('listAttorneyDecisionLogs', {
        'caseId': caseId,
        if (limit != null) 'limit': limit,
        'includeEntries': includeEntries,
      });

  static Future<Map<String, dynamic>> createDecisionLog({
    required String caseId,
    required String title,
    String category = 'other',
    String? decisionDate,
    required String body,
    List<Map<String, String>>? recordRefs,
    List<String>? tags,
  }) =>
      _call('createAttorneyDecisionLog', {
        'caseId': caseId,
        'title': title,
        'category': category,
        if (decisionDate != null && decisionDate.trim().isNotEmpty)
          'decisionDate': decisionDate,
        'body': body,
        if (recordRefs != null) 'recordRefs': recordRefs,
        if (tags != null) 'tags': tags,
      });

  static Future<Map<String, dynamic>> updateDecisionLogMeta({
    required String decisionLogId,
    String? title,
    String? status,
    List<String>? tags,
  }) =>
      _call('updateAttorneyDecisionLog', {
        'decisionLogId': decisionLogId,
        if (title != null) 'title': title,
        if (status != null) 'status': status,
        if (tags != null) 'tags': tags,
      });

  static Future<Map<String, dynamic>> appendDecisionLogEntry({
    required String decisionLogId,
    required String body,
    String? decisionDate,
    List<Map<String, String>>? recordRefs,
    String entryType = 'update',
  }) =>
      _call('updateAttorneyDecisionLog', {
        'decisionLogId': decisionLogId,
        'appendEntry': {
          'body': body,
          if (decisionDate != null && decisionDate.trim().isNotEmpty)
            'decisionDate': decisionDate,
          if (recordRefs != null) 'recordRefs': recordRefs,
          'entryType': entryType,
        },
      });

  // --- Strategy workspace ------------------------------------------------------

  static Future<Map<String, dynamic>> listStrategyNotes({
    required String caseId,
    int? limit,
  }) =>
      _call('listAttorneyStrategyNotes', {
        'caseId': caseId,
        if (limit != null) 'limit': limit,
      });

  static Future<Map<String, dynamic>> upsertStrategyNote({
    required String caseId,
    String? noteId,
    required String title,
    required String body,
    List<String>? tags,
  }) =>
      _call('upsertAttorneyStrategyNote', {
        'caseId': caseId,
        if (noteId != null && noteId.trim().isNotEmpty) 'noteId': noteId,
        'title': title,
        'body': body,
        if (tags != null) 'tags': tags,
      });

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty && m.length < 200 && !m.contains('Firebase')) return m;
    return switch (e.code) {
      'permission-denied' => 'You do not have permission for this action.',
      'failed-precondition' => 'This capability is not enabled yet.',
      'resource-exhausted' => 'Too many attempts. Please wait and try again.',
      'unauthenticated' => 'Please sign in again.',
      'not-found' => 'Not found.',
      _ => 'Something went wrong. Please try again.',
    };
  }
}

const List<String> kDecisionLogCategories = [
  'custody',
  'financial',
  'communication',
  'compliance',
  'other',
];

const List<String> kDecisionLogStatuses = ['open', 'monitoring', 'resolved'];

String decisionLogCategoryLabel(String category) {
  switch (category) {
    case 'custody':
      return 'Custody';
    case 'financial':
      return 'Financial';
    case 'communication':
      return 'Communication';
    case 'compliance':
      return 'Compliance';
    default:
      return 'Other';
  }
}

String decisionLogStatusLabel(String status) {
  switch (status) {
    case 'monitoring':
      return 'Monitoring';
    case 'resolved':
      return 'Resolved';
    default:
      return 'Open';
  }
}

DateTime? _asDate(Object? v) {
  if (v is Timestamp) return v.toDate();
  if (v is String) return DateTime.tryParse(v);
  return null;
}

List<String> _asStringList(Object? v) {
  if (v is! List) return const [];
  return v.map((e) => e.toString()).toList();
}

/// Summary doc for a decision log — mutable metadata over append-only entries.
class AttorneyDecisionLog {
  const AttorneyDecisionLog({
    required this.id,
    required this.caseId,
    required this.title,
    required this.category,
    required this.status,
    required this.tags,
    required this.entryCount,
    required this.latestEntryAt,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String caseId;
  final String title;
  final String category;
  final String status;
  final List<String> tags;
  final int entryCount;
  final DateTime? latestEntryAt;
  final DateTime? createdAt;
  final DateTime? updatedAt;

  factory AttorneyDecisionLog.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? const {};
    return AttorneyDecisionLog(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      title: (m['title'] ?? 'Untitled decision').toString(),
      category: (m['category'] ?? 'other').toString(),
      status: (m['status'] ?? 'open').toString(),
      tags: _asStringList(m['tags']),
      entryCount: (m['entryCount'] is num) ? (m['entryCount'] as num).toInt() : 0,
      latestEntryAt: _asDate(m['latestEntryAt']),
      createdAt: _asDate(m['createdAt']),
      updatedAt: _asDate(m['updatedAt']),
    );
  }
}

/// One append-only entry within a decision log's history.
class AttorneyDecisionLogEntry {
  const AttorneyDecisionLogEntry({
    required this.id,
    required this.decisionLogId,
    required this.entryType,
    required this.body,
    required this.decisionDate,
    required this.recordRefs,
    required this.createdAt,
  });

  final String id;
  final String decisionLogId;
  final String entryType;
  final String body;
  final String? decisionDate;
  final List<Map<String, dynamic>> recordRefs;
  final DateTime? createdAt;

  factory AttorneyDecisionLogEntry.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? const {};
    final refsRaw = m['recordRefs'];
    final refs = refsRaw is List
        ? refsRaw
            .whereType<Object?>()
            .map((e) => e is Map ? e.cast<String, dynamic>() : <String, dynamic>{})
            .toList()
        : const <Map<String, dynamic>>[];
    final decisionDate = m['decisionDate'];
    return AttorneyDecisionLogEntry(
      id: doc.id,
      decisionLogId: (m['decisionLogId'] ?? '').toString(),
      entryType: (m['entryType'] ?? 'update').toString(),
      body: (m['body'] ?? '').toString(),
      decisionDate: decisionDate?.toString(),
      recordRefs: refs,
      createdAt: _asDate(m['createdAt']),
    );
  }
}

/// A private strategy note (freeform, editable in place).
class AttorneyStrategyNote {
  const AttorneyStrategyNote({
    required this.id,
    required this.caseId,
    required this.title,
    required this.body,
    required this.tags,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String caseId;
  final String title;
  final String body;
  final List<String> tags;
  final DateTime? createdAt;
  final DateTime? updatedAt;

  factory AttorneyStrategyNote.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? const {};
    return AttorneyStrategyNote(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      title: (m['title'] ?? 'Untitled note').toString(),
      body: (m['body'] ?? '').toString(),
      tags: _asStringList(m['tags']),
      createdAt: _asDate(m['createdAt']),
      updatedAt: _asDate(m['updatedAt']),
    );
  }
}
