import 'package:cloud_firestore/cloud_firestore.dart';

import 'case_paths.dart';

/// Case messaging — one primary thread per matter.
///
/// Legacy conversation ids (`schedule`, `expenses`, `disputes`) may still exist
/// in Firestore; the app no longer creates or surfaces them. Use Ryno to find
/// topic-specific messages inside the primary thread.
class CaseThreadCatalog {
  CaseThreadCatalog._();

  /// Threads seeded for new cases (primary only).
  static const List<String> orderedThreadIds = [
    CasePaths.defaultConversationId,
  ];

  /// Historical multi-thread ids (read-only / migration awareness).
  static const List<String> legacyTopicThreadIds = [
    'schedule',
    'expenses',
    'disputes',
  ];

  static bool isStandardThread(String conversationId) =>
      orderedThreadIds.contains(conversationId) ||
      legacyTopicThreadIds.contains(conversationId);

  static String defaultTitleForId(String id) {
    switch (id) {
      case CasePaths.defaultConversationId:
        return 'Messages';
      case 'schedule':
        return 'Schedule Discussion';
      case 'expenses':
        return 'Expenses';
      case 'disputes':
        return 'Disputes';
      default:
        return 'Messages';
    }
  }

  /// Prefer stored [title] on the conversation doc; fall back to catalog.
  static String threadTitle(String conversationId, Map<String, dynamic>? data) {
    final t = (data?['title'] ?? '').toString().trim();
    if (t.isNotEmpty && t != 'Case discussion' && t != 'General Communication') {
      return t;
    }
    return defaultTitleForId(conversationId);
  }

  /// Prefer primary; otherwise catalog order then [updatedAt] desc.
  static List<QueryDocumentSnapshot<Map<String, dynamic>>> sortInboxThreads(
    List<QueryDocumentSnapshot<Map<String, dynamic>>> docs,
  ) {
    int rank(String id) {
      if (id == CasePaths.defaultConversationId) return 0;
      final i = legacyTopicThreadIds.indexOf(id);
      return i >= 0 ? i + 1 : 1000;
    }

    final copy = [...docs];
    copy.sort((a, b) {
      final ra = rank(a.id);
      final rb = rank(b.id);
      if (ra != rb) return ra.compareTo(rb);
      final ta = a.data()['updatedAt'];
      final tb = b.data()['updatedAt'];
      if (ta is Timestamp && tb is Timestamp) {
        return tb.compareTo(ta);
      }
      if (ta is Timestamp) return -1;
      if (tb is Timestamp) return 1;
      return a.id.compareTo(b.id);
    });
    return copy;
  }
}
