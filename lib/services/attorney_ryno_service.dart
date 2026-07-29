import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_core/firebase_core.dart';

/// Client for Ryno / MGE attorney bridge callables (search, brief, court packet).
/// Answers are grounded in case records — never invent facts beyond returned data.
class AttorneyRynoService {
  AttorneyRynoService._();

  static FirebaseFunctions get _fn =>
      FirebaseFunctions.instanceFor(app: Firebase.app(), region: 'us-central1');

  static Future<RynoSearchResult> searchMessages({
    required String caseId,
    required String query,
    int limit = 40,
  }) async {
    final result = await _fn.httpsCallable('rynoSearchCaseMessages').call({
      'caseId': caseId,
      'query': query.trim(),
      'limit': limit,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    final raw = map['messages'];
    final messages = <RynoCitedMessage>[];
    if (raw is List) {
      for (final item in raw) {
        if (item is Map) {
          messages.add(
            RynoCitedMessage.fromMap(Map<String, dynamic>.from(item)),
          );
        }
      }
    }
    return RynoSearchResult(
      caseId: (map['caseId'] ?? caseId).toString(),
      query: (map['query'] ?? query).toString(),
      count: map['count'] as int? ?? messages.length,
      messages: messages,
      disclaimer: (map['disclaimer'] ?? '').toString(),
    );
  }

  /// Deterministic multi-source counsel search (messages/expenses/docs/timeline).
  static Future<CounselEvidenceSearchResult> searchCaseEvidence({
    required String caseId,
    required String query,
    int limit = 40,
    List<String>? recordTypes,
  }) async {
    final result = await _fn.httpsCallable('counselSearchCaseEvidence').call({
      'caseId': caseId,
      'query': query.trim(),
      'limit': limit,
      if (recordTypes != null && recordTypes.isNotEmpty)
        'recordTypes': recordTypes,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    final raw = map['results'];
    final hits = <CounselEvidenceHit>[];
    final seen = <String>{};
    if (raw is List) {
      for (final item in raw) {
        if (item is! Map) continue;
        final hit = CounselEvidenceHit.fromMap(Map<String, dynamic>.from(item));
        final key = '${hit.recordType}:${hit.recordId}';
        if (seen.contains(key)) continue;
        seen.add(key);
        hits.add(hit);
      }
    }
    hits.sort((a, b) {
      final r = b.rank.compareTo(a.rank);
      if (r != 0) return r;
      final t = b.occurredAt.compareTo(a.occurredAt);
      if (t != 0) return t;
      return a.recordId.compareTo(b.recordId);
    });
    final byTypeRaw = map['byType'];
    final byType = <String, int>{};
    if (byTypeRaw is Map) {
      byTypeRaw.forEach((k, v) {
        if (v is num) byType[k.toString()] = v.toInt();
      });
    }
    return CounselEvidenceSearchResult(
      caseId: (map['caseId'] ?? caseId).toString(),
      query: (map['query'] ?? query).toString(),
      count: map['count'] as int? ?? hits.length,
      totalMatched: map['totalMatched'] as int? ?? hits.length,
      truncated: map['truncated'] == true,
      byType: byType,
      results: hits,
      disclaimer: (map['disclaimer'] ?? '').toString(),
    );
  }

  static Future<RynoCaseBrief> getCaseBrief({required String caseId}) async {
    final result = await _fn.httpsCallable('rynoGetCaseBrief').call({
      'caseId': caseId,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return RynoCaseBrief(
      caseId: (map['caseId'] ?? caseId).toString(),
      title: (map['title'] ?? '').toString(),
      briefText: (map['briefText'] ?? '').toString(),
      messageCount: map['messageCount'] as int? ?? 0,
      eventCount: map['eventCount'] as int? ?? 0,
      expenseCount: map['expenseCount'] as int? ?? 0,
      answerGuidance: (map['answerGuidance'] ?? '').toString(),
    );
  }

  static Future<RynoCourtPacketResult> prepareCourtPacket({
    required String caseId,
    String? title,
    String? dateFrom,
    String? dateTo,
  }) async {
    final result = await _fn.httpsCallable('rynoPrepareCourtPacket').call({
      'caseId': caseId,
      if (title != null && title.trim().isNotEmpty) 'title': title.trim(),
      if (dateFrom != null) 'dateFrom': dateFrom,
      if (dateTo != null) 'dateTo': dateTo,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return RynoCourtPacketResult(
      packetId: (map['packetId'] ?? '').toString(),
      caseId: (map['caseId'] ?? caseId).toString(),
      markdown: (map['markdownReport'] ?? map['markdown'] ?? '').toString(),
      storagePath: map['storagePath']?.toString(),
      messageCount: map['messageCount'] as int? ?? 0,
    );
  }

  /// Synthesized hearing-prep memo (counsel only) — saves manual chronology work.
  static Future<RynoHearingPrepResult> prepareHearingPrep({
    required String caseId,
    String? hearingFocus,
    String locale = 'en',
  }) async {
    final languageTag = locale.trim().isEmpty ? 'en' : locale.trim();
    final result = await _fn.httpsCallable('rynoPrepareHearingPrep').call({
      'caseId': caseId,
      if (hearingFocus != null && hearingFocus.trim().isNotEmpty)
        'hearingFocus': hearingFocus.trim(),
      'locale': languageTag,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return RynoHearingPrepResult(
      prepId: (map['prepId'] ?? '').toString(),
      caseId: (map['caseId'] ?? caseId).toString(),
      hearingFocus: (map['hearingFocus'] ?? '').toString(),
      markdown: (map['markdown'] ?? '').toString(),
      messageCount: map['messageCount'] as int? ?? 0,
      eventCount: map['eventCount'] as int? ?? 0,
      expenseCount: map['expenseCount'] as int? ?? 0,
      disclaimer: (map['disclaimer'] ?? '').toString(),
      aiRequestId: map['aiRequestId']?.toString(),
    );
  }
}

class RynoCitedMessage {
  const RynoCitedMessage({
    required this.id,
    required this.text,
    required this.senderId,
    required this.createdAt,
    this.legalFlag,
  });

  final String id;
  final String text;
  final String senderId;
  final String createdAt;
  final String? legalFlag;

  factory RynoCitedMessage.fromMap(Map<String, dynamic> map) {
    return RynoCitedMessage(
      id: (map['id'] ?? '').toString(),
      text: (map['text'] ?? '').toString(),
      senderId: (map['senderId'] ?? '').toString(),
      createdAt: (map['createdAt'] ?? '').toString(),
      legalFlag: map['legalFlag']?.toString(),
    );
  }
}

class RynoSearchResult {
  const RynoSearchResult({
    required this.caseId,
    required this.query,
    required this.count,
    required this.messages,
    required this.disclaimer,
  });

  final String caseId;
  final String query;
  final int count;
  final List<RynoCitedMessage> messages;
  final String disclaimer;
}

class CounselEvidenceHit {
  const CounselEvidenceHit({
    required this.recordType,
    required this.recordId,
    required this.title,
    required this.snippet,
    required this.occurredAt,
    required this.rank,
    required this.matchKind,
  });

  final String recordType;
  final String recordId;
  final String title;
  final String snippet;
  final String occurredAt;
  final int rank;
  final String matchKind;

  factory CounselEvidenceHit.fromMap(Map<String, dynamic> map) {
    return CounselEvidenceHit(
      recordType: (map['recordType'] ?? 'message').toString(),
      recordId: (map['recordId'] ?? '').toString(),
      title: (map['title'] ?? '').toString(),
      snippet: (map['snippet'] ?? '').toString(),
      occurredAt: (map['occurredAt'] ?? '').toString(),
      rank: map['rank'] is num ? (map['rank'] as num).toInt() : 0,
      matchKind: (map['matchKind'] ?? 'partial').toString(),
    );
  }
}

class CounselEvidenceSearchResult {
  const CounselEvidenceSearchResult({
    required this.caseId,
    required this.query,
    required this.count,
    required this.totalMatched,
    required this.truncated,
    required this.byType,
    required this.results,
    required this.disclaimer,
  });

  final String caseId;
  final String query;
  final int count;
  final int totalMatched;
  final bool truncated;
  final Map<String, int> byType;
  final List<CounselEvidenceHit> results;
  final String disclaimer;
}

class RynoCaseBrief {
  const RynoCaseBrief({
    required this.caseId,
    required this.title,
    required this.briefText,
    required this.messageCount,
    required this.eventCount,
    required this.expenseCount,
    required this.answerGuidance,
  });

  final String caseId;
  final String title;
  final String briefText;
  final int messageCount;
  final int eventCount;
  final int expenseCount;
  final String answerGuidance;
}

class RynoCourtPacketResult {
  const RynoCourtPacketResult({
    required this.packetId,
    required this.caseId,
    required this.markdown,
    required this.messageCount,
    this.storagePath,
  });

  final String packetId;
  final String caseId;
  final String markdown;
  final int messageCount;
  final String? storagePath;
}

class RynoHearingPrepResult {
  const RynoHearingPrepResult({
    required this.prepId,
    required this.caseId,
    required this.hearingFocus,
    required this.markdown,
    required this.messageCount,
    required this.eventCount,
    required this.expenseCount,
    required this.disclaimer,
    this.aiRequestId,
  });

  final String prepId;
  final String caseId;
  final String hearingFocus;
  final String markdown;
  final int messageCount;
  final int eventCount;
  final int expenseCount;
  final String disclaimer;
  final String? aiRequestId;
}
