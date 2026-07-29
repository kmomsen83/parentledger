import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Attorney Analytics (Phase 4) — read-only aggregation of EXISTING case
/// records (counts, ids, small derived summaries). Never copies message,
/// expense, calendar, document, or custody payloads.
///
/// Every method is a thin wrapper around a flag-gated callable; the server
/// enforces `attorneyAnalyticsEnabled` plus a per-capability flag, matter
/// access, and granular permission on every call. UI callers should still
/// check [FeatureFlag.attorneyAnalyticsEnabled] and the relevant capability
/// flag before invoking these to avoid needless round trips and to render a
/// clean "not enabled" state instead of surfacing a server error.
class AttorneyAnalyticsService {
  AttorneyAnalyticsService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');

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

  // --- 1. Case analytics (KPI summary) --------------------------------------

  static Future<AttorneyCaseAnalyticsSummary> getCaseAnalytics({
    required String caseId,
  }) async {
    final data = await _call('getAttorneyCaseAnalytics', {'caseId': caseId});
    return AttorneyCaseAnalyticsSummary.fromMap(data);
  }

  // --- Timeline analytics ----------------------------------------------------

  static Future<Map<String, dynamic>> getTimelineAnalytics({
    required String caseId,
  }) =>
      _call('getAttorneyTimelineAnalytics', {'caseId': caseId});

  // --- Evidence graph ----------------------------------------------------------

  static Future<Map<String, dynamic>> getEvidenceGraph({
    required String caseId,
  }) =>
      _call('getAttorneyEvidenceGraph', {'caseId': caseId});

  // --- 2. Case readiness -------------------------------------------------------

  static Future<AttorneyCaseReadiness> getCaseReadiness({
    required String caseId,
  }) async {
    final data = await _call('getAttorneyCaseReadiness', {'caseId': caseId});
    return AttorneyCaseReadiness.fromMap(data);
  }

  // --- 3. Evidence conflicts -----------------------------------------------------

  static Future<AttorneyEvidenceConflicts> detectEvidenceConflicts({
    required String caseId,
  }) async {
    final data =
        await _call('detectAttorneyEvidenceConflicts', {'caseId': caseId});
    return AttorneyEvidenceConflicts.fromMap(data);
  }

  // --- 4. Missing evidence checklist ---------------------------------------------

  static Future<AttorneyMissingEvidence> detectMissingEvidence({
    required String caseId,
  }) async {
    final data =
        await _call('detectAttorneyMissingEvidence', {'caseId': caseId});
    return AttorneyMissingEvidence.fromMap(data);
  }

  // --- AI-flagged capabilities (deterministic stubs; aiAssisted: false) ---------

  static Future<Map<String, dynamic>> generateAiExhibitOrganization({
    required String caseId,
    String? exhibitSetId,
  }) =>
      _call('generateAttorneyAiExhibitOrganization', {
        'caseId': caseId,
        if (exhibitSetId != null) 'exhibitSetId': exhibitSetId,
      });

  static Future<Map<String, dynamic>> generateAiChronology({
    required String caseId,
  }) =>
      _call('generateAttorneyAiChronology', {'caseId': caseId});

  // --- 7. Analytics report (manifest-style JSON, persisted per-attorney) --------

  static Future<AttorneyAnalyticsReport> generateAnalyticsReport({
    required String caseId,
  }) async {
    final data =
        await _call('generateAttorneyAnalyticsReport', {'caseId': caseId});
    return AttorneyAnalyticsReport.fromMap(data);
  }

  // --- 8. Collaboration analytics --------------------------------------------------

  static Future<AttorneyCollaborationAnalytics> getCollaborationAnalytics({
    required String caseId,
  }) async {
    final data =
        await _call('getAttorneyCollaborationAnalytics', {'caseId': caseId});
    return AttorneyCollaborationAnalytics.fromMap(data);
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty && m.length < 200 && !m.contains('Firebase')) return m;
    return switch (e.code) {
      'permission-denied' => 'You do not have permission to view this.',
      'failed-precondition' => 'This capability is not enabled yet.',
      'resource-exhausted' => 'Too many attempts. Please wait and try again.',
      'unauthenticated' => 'Please sign in again.',
      'not-found' => 'Not found.',
      _ => 'Something went wrong. Please try again.',
    };
  }
}

int _asInt(Object? v, [int fallback = 0]) =>
    v is num ? v.toInt() : fallback;

bool _asBool(Object? v, [bool fallback = false]) =>
    v is bool ? v : fallback;

String _asString(Object? v, [String fallback = '']) =>
    v == null ? fallback : v.toString();

List<Map<String, dynamic>> _asMapList(Object? v) {
  if (v is! List) return const [];
  return v
      .whereType<Object?>()
      .map((e) => e is Map ? e.cast<String, dynamic>() : <String, dynamic>{})
      .toList();
}

/// Result of `getAttorneyCaseAnalytics` — reference counts only.
class AttorneyCaseAnalyticsSummary {
  const AttorneyCaseAnalyticsSummary({
    required this.caseId,
    required this.messageTotal,
    required this.messageFlagged,
    required this.messageCapped,
    required this.expenseTotal,
    required this.expenseUnpaid,
    required this.timelineTotal,
    required this.missedExchanges,
    required this.documentTotal,
    required this.integrityEventTotal,
    required this.exhibitSetCount,
    required this.exhibitItemCount,
    required this.decisionLogTotal,
  });

  final String caseId;
  final int messageTotal;
  final int messageFlagged;
  final bool messageCapped;
  final int expenseTotal;
  final int expenseUnpaid;
  final int timelineTotal;
  final int missedExchanges;
  final int documentTotal;
  final int integrityEventTotal;
  final int exhibitSetCount;
  final int exhibitItemCount;
  final int decisionLogTotal;

  factory AttorneyCaseAnalyticsSummary.fromMap(Map<String, dynamic> m) {
    final messages = (m['messages'] as Map?)?.cast<String, dynamic>() ?? {};
    final expenses = (m['expenses'] as Map?)?.cast<String, dynamic>() ?? {};
    final timeline = (m['timeline'] as Map?)?.cast<String, dynamic>() ?? {};
    final documents = (m['documents'] as Map?)?.cast<String, dynamic>() ?? {};
    final integrity =
        (m['integrityEvents'] as Map?)?.cast<String, dynamic>() ?? {};
    final exhibits = (m['exhibits'] as Map?)?.cast<String, dynamic>() ?? {};
    final decisionLogs =
        (m['decisionLogs'] as Map?)?.cast<String, dynamic>() ?? {};
    return AttorneyCaseAnalyticsSummary(
      caseId: _asString(m['caseId']),
      messageTotal: _asInt(messages['total']),
      messageFlagged: _asInt(messages['flagged']),
      messageCapped: _asBool(messages['capped']),
      expenseTotal: _asInt(expenses['total']),
      expenseUnpaid: _asInt(expenses['unpaid']),
      timelineTotal: _asInt(timeline['total']),
      missedExchanges: _asInt(timeline['missedExchanges']),
      documentTotal: _asInt(documents['total']),
      integrityEventTotal: _asInt(integrity['total']),
      exhibitSetCount: _asInt(exhibits['setCount']),
      exhibitItemCount: _asInt(exhibits['itemCount']),
      decisionLogTotal: _asInt(decisionLogs['total']),
    );
  }
}

/// One weighted component of `getAttorneyCaseReadiness`.
class AttorneyReadinessComponent {
  const AttorneyReadinessComponent({
    required this.key,
    required this.label,
    required this.weight,
    required this.score,
    required this.detail,
  });

  final String key;
  final String label;
  final double weight;
  final int score;
  final String detail;

  factory AttorneyReadinessComponent.fromMap(Map<String, dynamic> m) {
    return AttorneyReadinessComponent(
      key: _asString(m['key']),
      label: _asString(m['label']),
      weight: (m['weight'] is num) ? (m['weight'] as num).toDouble() : 0,
      score: _asInt(m['score']),
      detail: _asString(m['detail']),
    );
  }
}

/// Result of `getAttorneyCaseReadiness` — 0-100 score + breakdown.
class AttorneyCaseReadiness {
  const AttorneyCaseReadiness({
    required this.caseId,
    required this.score,
    required this.level,
    required this.components,
  });

  final String caseId;
  final int score;
  final String level;
  final List<AttorneyReadinessComponent> components;

  factory AttorneyCaseReadiness.fromMap(Map<String, dynamic> m) {
    return AttorneyCaseReadiness(
      caseId: _asString(m['caseId']),
      score: _asInt(m['score']),
      level: _asString(m['level'], 'low'),
      components: _asMapList(m['components'])
          .map(AttorneyReadinessComponent.fromMap)
          .toList(),
    );
  }
}

/// One checklist row from `detectAttorneyMissingEvidence`.
class AttorneyMissingEvidenceFinding {
  const AttorneyMissingEvidenceFinding({
    required this.checkId,
    required this.label,
    required this.present,
    required this.severity,
    required this.detail,
  });

  final String checkId;
  final String label;
  final bool present;
  final String severity;
  final String detail;

  factory AttorneyMissingEvidenceFinding.fromMap(Map<String, dynamic> m) {
    return AttorneyMissingEvidenceFinding(
      checkId: _asString(m['checkId']),
      label: _asString(m['label']),
      present: _asBool(m['present']),
      severity: _asString(m['severity'], 'info'),
      detail: _asString(m['detail']),
    );
  }
}

/// Result of `detectAttorneyMissingEvidence`.
class AttorneyMissingEvidence {
  const AttorneyMissingEvidence({
    required this.caseId,
    required this.findings,
    required this.gapCount,
    required this.importantGapCount,
  });

  final String caseId;
  final List<AttorneyMissingEvidenceFinding> findings;
  final int gapCount;
  final int importantGapCount;

  factory AttorneyMissingEvidence.fromMap(Map<String, dynamic> m) {
    return AttorneyMissingEvidence(
      caseId: _asString(m['caseId']),
      findings: _asMapList(m['findings'])
          .map(AttorneyMissingEvidenceFinding.fromMap)
          .toList(),
      gapCount: _asInt(m['gapCount']),
      importantGapCount: _asInt(m['importantGapCount']),
    );
  }
}

/// One conflict/gap row from `detectAttorneyEvidenceConflicts`.
class AttorneyEvidenceConflictFinding {
  const AttorneyEvidenceConflictFinding({
    required this.kind,
    required this.recordType,
    required this.recordId,
    required this.relatedRecordId,
    required this.note,
    required this.severity,
  });

  final String kind;
  final String recordType;
  final String recordId;
  final String? relatedRecordId;
  final String note;
  final String severity;

  bool get isCounselFlagged => kind == 'counsel_flagged_contradiction';

  factory AttorneyEvidenceConflictFinding.fromMap(Map<String, dynamic> m) {
    final relatedRaw = m['relatedRecordId'];
    final related = relatedRaw == null ? '' : _asString(relatedRaw);
    return AttorneyEvidenceConflictFinding(
      kind: _asString(m['kind']),
      recordType: _asString(m['recordType']),
      recordId: _asString(m['recordId']),
      relatedRecordId: related.isEmpty ? null : related,
      note: _asString(m['note']),
      severity: _asString(m['severity'], 'low'),
    );
  }
}

/// Result of `detectAttorneyEvidenceConflicts`.
class AttorneyEvidenceConflicts {
  const AttorneyEvidenceConflicts({
    required this.caseId,
    required this.findings,
    required this.counselFlaggedCount,
    required this.heuristicGapCount,
  });

  final String caseId;
  final List<AttorneyEvidenceConflictFinding> findings;
  final int counselFlaggedCount;
  final int heuristicGapCount;

  factory AttorneyEvidenceConflicts.fromMap(Map<String, dynamic> m) {
    return AttorneyEvidenceConflicts(
      caseId: _asString(m['caseId']),
      findings: _asMapList(m['findings'])
          .map(AttorneyEvidenceConflictFinding.fromMap)
          .toList(),
      counselFlaggedCount: _asInt(m['counselFlaggedCount']),
      heuristicGapCount: _asInt(m['heuristicGapCount']),
    );
  }
}

/// Result of `getAttorneyCollaborationAnalytics` — safe-empty without a firm.
class AttorneyCollaborationAnalytics {
  const AttorneyCollaborationAnalytics({
    required this.caseId,
    required this.hasOrganization,
    required this.organizationId,
    required this.teamExhibitSetCount,
    required this.collaboratorCount,
    required this.recentActivityCount,
  });

  final String caseId;
  final bool hasOrganization;
  final String? organizationId;
  final int teamExhibitSetCount;
  final int collaboratorCount;
  final int recentActivityCount;

  factory AttorneyCollaborationAnalytics.fromMap(Map<String, dynamic> m) {
    final orgId = m['organizationId'];
    return AttorneyCollaborationAnalytics(
      caseId: _asString(m['caseId']),
      hasOrganization: _asBool(m['hasOrganization']),
      organizationId: orgId == null ? null : _asString(orgId),
      teamExhibitSetCount: _asInt(m['teamExhibitSetCount']),
      collaboratorCount: _asInt(m['collaboratorCount']),
      recentActivityCount: _asInt(m['recentActivityCount']),
    );
  }
}

/// Result of `generateAttorneyAnalyticsReport` — a persisted manifest summary.
class AttorneyAnalyticsReport {
  const AttorneyAnalyticsReport({
    required this.reportId,
    required this.caseId,
    required this.readiness,
    required this.disclaimer,
  });

  final String reportId;
  final String caseId;
  final AttorneyCaseReadiness? readiness;
  final String disclaimer;

  factory AttorneyAnalyticsReport.fromMap(Map<String, dynamic> m) {
    final readinessMap = (m['readiness'] as Map?)?.cast<String, dynamic>();
    return AttorneyAnalyticsReport(
      reportId: _asString(m['reportId']),
      caseId: _asString(m['caseId']),
      readiness:
          readinessMap == null ? null : AttorneyCaseReadiness.fromMap(readinessMap),
      disclaimer: _asString(m['disclaimer']),
    );
  }
}
