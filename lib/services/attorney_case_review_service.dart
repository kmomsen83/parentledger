import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import 'case_messaging_service.dart';

/// Per-counsel review cursor for a matter (never shared across the firm).
///
/// Stored at `users/{attorneyUid}/attorneyCaseReviews/{caseId}`.
/// Does not alter original evidence.
class AttorneyCaseReviewState {
  const AttorneyCaseReviewState({
    required this.caseId,
    this.lastReviewedAt,
  });

  final String caseId;
  final DateTime? lastReviewedAt;

  bool get hasReviewed => lastReviewedAt != null;
}

class AttorneyCaseChangeItem {
  const AttorneyCaseChangeItem({
    required this.id,
    required this.type,
    required this.title,
    required this.subtitle,
    required this.at,
    this.sourceId,
  });

  final String id;
  final String type; // message | expense | document | timeline
  final String title;
  final String subtitle;
  final DateTime at;
  final String? sourceId;
}

class AttorneyCaseReviewService {
  AttorneyCaseReviewService._();

  static final _db = FirebaseFirestore.instance;

  static DocumentReference<Map<String, dynamic>> _doc(
    String uid,
    String caseId,
  ) =>
      _db
          .collection('users')
          .doc(uid)
          .collection('attorneyCaseReviews')
          .doc(caseId);

  static Stream<AttorneyCaseReviewState> watch(String caseId) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      return Stream.value(AttorneyCaseReviewState(caseId: caseId));
    }
    return _doc(uid, caseId).snapshots().map((snap) {
      final m = snap.data();
      final t = m?['lastReviewedAt'];
      return AttorneyCaseReviewState(
        caseId: caseId,
        lastReviewedAt: t is Timestamp ? t.toDate() : null,
      );
    });
  }

  static Future<void> markReviewed(String caseId) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    await _doc(uid, caseId).set(
      <String, dynamic>{
        'caseId': caseId,
        'lastReviewedAt': FieldValue.serverTimestamp(),
        'updatedAt': FieldValue.serverTimestamp(),
      },
      SetOptions(merge: true),
    );
  }

  /// Capped, permission-scoped activity since [since] (or last 14 days).
  static Future<List<AttorneyCaseChangeItem>> fetchChangesSince({
    required String caseId,
    DateTime? since,
    int limitPerType = 25,
  }) async {
    final cutoff = since ??
        DateTime.now().toUtc().subtract(const Duration(days: 14));
    final caseRef = _db.collection('cases').doc(caseId);
    final out = <AttorneyCaseChangeItem>[];

    DateTime? parseWhen(dynamic raw) {
      if (raw is Timestamp) return raw.toDate();
      if (raw is String) return DateTime.tryParse(raw);
      return null;
    }

    final msgSnap = await caseRef
        .collection('conversations')
        .doc(CaseMessagingService.defaultConversationId)
        .collection('messages')
        .orderBy('createdAt', descending: true)
        .limit(limitPerType * 2)
        .get();
    for (final d in msgSnap.docs) {
      final m = d.data();
      final at = parseWhen(m['createdAt']);
      if (at == null || at.isBefore(cutoff)) continue;
      final text = (m['text'] ?? '').toString().trim();
      out.add(
        AttorneyCaseChangeItem(
          id: 'msg_${d.id}',
          type: 'message',
          title: 'Message',
          subtitle: text.isEmpty
              ? '(attachment or empty)'
              : (text.length > 120 ? '${text.substring(0, 120)}…' : text),
          at: at,
          sourceId: d.id,
        ),
      );
    }

    // Finance v1 may use ISO strings; legacy may use Timestamps — no orderBy.
    final expSnap =
        await caseRef.collection('expenses').limit(limitPerType * 3).get();
    for (final d in expSnap.docs) {
      final m = d.data();
      final at = parseWhen(m['updatedAt']) ?? parseWhen(m['createdAt']);
      if (at == null || at.isBefore(cutoff)) continue;
      final title = (m['title'] ?? m['description'] ?? 'Expense').toString();
      final status = (m['requestStatus'] ?? m['status'] ?? '').toString();
      out.add(
        AttorneyCaseChangeItem(
          id: 'exp_${d.id}',
          type: 'expense',
          title: 'Expense · $status',
          subtitle: title,
          at: at,
          sourceId: d.id,
        ),
      );
    }

    final docSnap = await caseRef
        .collection('documents')
        .orderBy('uploadedAt', descending: true)
        .limit(limitPerType * 2)
        .get();
    for (final d in docSnap.docs) {
      final m = d.data();
      if (m['deleted'] == true) continue;
      final at = parseWhen(m['uploadedAt']);
      if (at == null || at.isBefore(cutoff)) continue;
      final title = (m['title'] ?? m['fileName'] ?? 'Document').toString();
      out.add(
        AttorneyCaseChangeItem(
          id: 'doc_${d.id}',
          type: 'document',
          title: 'Document',
          subtitle: title,
          at: at,
          sourceId: d.id,
        ),
      );
    }

    final tlSnap = await caseRef
        .collection('timeline')
        .orderBy('timestamp', descending: true)
        .limit(limitPerType * 2)
        .get();
    for (final d in tlSnap.docs) {
      final m = d.data();
      final at = parseWhen(m['timestamp']);
      if (at == null || at.isBefore(cutoff)) continue;
      final type = (m['type'] ?? 'event').toString();
      final lower = type.toLowerCase();
      if (lower.contains('firestore') || lower.contains('token')) continue;
      out.add(
        AttorneyCaseChangeItem(
          id: 'tl_${d.id}',
          type: 'timeline',
          title: type.replaceAll('_', ' '),
          subtitle: (m['title'] ?? m['description'] ?? 'Timeline event')
              .toString(),
          at: at,
          sourceId: d.id,
        ),
      );
    }

    out.sort((a, b) => b.at.compareTo(a.at));
    return out;
  }
}
