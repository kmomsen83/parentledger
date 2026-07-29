import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Jurisdictional Rules Center + Recorded Parenting Activity Timeline (Phase 8).
///
/// Thin wrappers around flag-gated callables. The server enforces
/// `jurisdictionalRulesCenterEnabled` / `recordedParentingActivityEnabled`,
/// App Check, matter access, and permissions. UI should still check
/// [FeatureFlag.jurisdictionalRulesCenterEnabled] before invoking to avoid
/// needless round trips.
///
/// Hard product rules mirrored from the server:
/// - LLM never independently selects controlling law.
/// - Parenting reports cover ParentLedger-recorded activity only.
/// - Reports never determine primary caregiver or status quo.
class AttorneyJurisdictionalService {
  AttorneyJurisdictionalService._();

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

  static String _safeMessage(FirebaseFunctionsException e) {
    final msg = (e.message ?? '').trim();
    if (msg.isNotEmpty) return msg;
    switch (e.code) {
      case 'failed-precondition':
        return 'This attorney feature is not enabled.';
      case 'permission-denied':
        return 'You do not have permission for this action.';
      case 'unauthenticated':
        return 'Please sign in again.';
      case 'invalid-argument':
        return 'Invalid request. Check the inputs and try again.';
      default:
        return 'Something went wrong. Please try again.';
    }
  }

  // --- Legal content / applicability ----------------------------------------

  static Future<JurisdictionalContext> getMatterContext({
    required String caseId,
    required String jurisdiction,
  }) async {
    final data = await _call('getMatterJurisdictionalContext', {
      'caseId': caseId,
      'jurisdiction': jurisdiction,
    });
    return JurisdictionalContext.fromMap(data);
  }

  static Future<ListLegalContentResult> listCandidates({
    required String jurisdiction,
    String? caseId,
  }) async {
    final data = await _call('listLegalContentCandidatesCallable', {
      'jurisdiction': jurisdiction,
      if (caseId != null) 'caseId': caseId,
    });
    return ListLegalContentResult.fromMap(data);
  }

  static Future<ApplicabilityEvaluation> evaluateApplicability({
    required String caseId,
    required String jurisdiction,
    required String asOfDate,
    List<String> attorneyConfirmedRuleIds = const [],
  }) async {
    final data = await _call('evaluateJurisdictionalApplicability', {
      'caseId': caseId,
      'jurisdiction': jurisdiction,
      'asOfDate': asOfDate,
      if (attorneyConfirmedRuleIds.isNotEmpty)
        'attorneyConfirmedRuleIds': attorneyConfirmedRuleIds,
    });
    return ApplicabilityEvaluation.fromMap(data);
  }

  static Future<ApplicabilityEvaluation> confirmRuleSelection({
    required String caseId,
    required String jurisdiction,
    required String asOfDate,
    required List<String> confirmedRuleIds,
  }) async {
    final data = await _call('confirmJurisdictionalRuleSelection', {
      'caseId': caseId,
      'jurisdiction': jurisdiction,
      'asOfDate': asOfDate,
      'confirmedRuleIds': confirmedRuleIds,
    });
    return ApplicabilityEvaluation.fromMap(data);
  }

  static Future<DeadlineResult> computeDeadline({
    required String caseId,
    required String triggerDate,
    required int days,
    String countingMode = 'calendar',
    List<String> holidays = const [],
    List<String> appliedRuleIds = const [],
  }) async {
    final data = await _call('computeJurisdictionalDeadline', {
      'caseId': caseId,
      'triggerDate': triggerDate,
      'days': days,
      'countingMode': countingMode,
      if (holidays.isNotEmpty) 'holidays': holidays,
      if (appliedRuleIds.isNotEmpty) 'appliedRuleIds': appliedRuleIds,
    });
    return DeadlineResult.fromMap(data);
  }

  // --- Recorded parenting activity ------------------------------------------

  static Future<ParentingActivityTimelineResult> getParentingActivityTimeline({
    required String caseId,
    required String periodStart,
    required String periodEnd,
  }) async {
    final data = await _call('getRecordedParentingActivityTimeline', {
      'caseId': caseId,
      'periodStart': periodStart,
      'periodEnd': periodEnd,
    });
    return ParentingActivityTimelineResult.fromMap(data);
  }

  static Future<Map<String, dynamic>> confirmParentingActivity({
    required String caseId,
    required String activityId,
    String confirmationLevel = 'attorney_confirmed',
  }) =>
      _call('confirmParentingActivityEvidenceCallable', {
        'caseId': caseId,
        'activityId': activityId,
        'confirmationLevel': confirmationLevel,
      });
}

// --- Models -----------------------------------------------------------------

class LegalContentRuleSummary {
  LegalContentRuleSummary({
    required this.legalRuleId,
    required this.jurisdiction,
    required this.authorityType,
    required this.citation,
    required this.title,
    required this.reviewStatus,
    required this.topicKeys,
  });

  final String legalRuleId;
  final String jurisdiction;
  final String authorityType;
  final String citation;
  final String title;
  final String reviewStatus;
  final List<String> topicKeys;

  factory LegalContentRuleSummary.fromMap(Map<String, dynamic> m) {
    return LegalContentRuleSummary(
      legalRuleId: '${m['legalRuleId'] ?? ''}',
      jurisdiction: '${m['jurisdiction'] ?? ''}',
      authorityType: '${m['authorityType'] ?? ''}',
      citation: '${m['citation'] ?? ''}',
      title: '${m['title'] ?? ''}',
      reviewStatus: '${m['reviewStatus'] ?? ''}',
      topicKeys: (m['topicKeys'] as List?)
              ?.map((e) => '$e')
              .where((s) => s.isNotEmpty)
              .toList() ??
          const [],
    );
  }
}

class JurisdictionalContext {
  JurisdictionalContext({
    required this.jurisdiction,
    required this.candidates,
    required this.caseSpecificRules,
    required this.controllingLawSelectedByLlm,
  });

  final String jurisdiction;
  final List<LegalContentRuleSummary> candidates;
  final List<LegalContentRuleSummary> caseSpecificRules;
  final bool controllingLawSelectedByLlm;

  factory JurisdictionalContext.fromMap(Map<String, dynamic> m) {
    List<LegalContentRuleSummary> rules(dynamic raw) {
      if (raw is! List) return const [];
      return raw
          .whereType<Map>()
          .map((e) => LegalContentRuleSummary.fromMap(
                Map<String, dynamic>.from(e),
              ))
          .toList();
    }

    return JurisdictionalContext(
      jurisdiction: '${m['jurisdiction'] ?? ''}',
      candidates: rules(m['candidates']),
      caseSpecificRules: rules(m['caseSpecificRules']),
      controllingLawSelectedByLlm: m['controllingLawSelectedByLlm'] == true,
    );
  }
}

class ListLegalContentResult {
  ListLegalContentResult({
    required this.jurisdiction,
    required this.rules,
  });

  final String jurisdiction;
  final List<LegalContentRuleSummary> rules;

  factory ListLegalContentResult.fromMap(Map<String, dynamic> m) {
    final raw = m['rules'];
    final rules = raw is List
        ? raw
            .whereType<Map>()
            .map((e) => LegalContentRuleSummary.fromMap(
                  Map<String, dynamic>.from(e),
                ))
            .toList()
        : <LegalContentRuleSummary>[];
    return ListLegalContentResult(
      jurisdiction: '${m['jurisdiction'] ?? ''}',
      rules: rules,
    );
  }
}

class RuleConflictSummary {
  RuleConflictSummary({
    required this.conflictId,
    required this.topicKey,
    required this.ruleIds,
    required this.label,
    required this.requiresAttorneyConfirmation,
  });

  final String conflictId;
  final String topicKey;
  final List<String> ruleIds;
  final String label;
  final bool requiresAttorneyConfirmation;

  factory RuleConflictSummary.fromMap(Map<String, dynamic> m) {
    return RuleConflictSummary(
      conflictId: '${m['conflictId'] ?? ''}',
      topicKey: '${m['topicKey'] ?? ''}',
      ruleIds: (m['ruleIds'] as List?)?.map((e) => '$e').toList() ?? const [],
      label: '${m['label'] ?? ''}',
      requiresAttorneyConfirmation:
          m['requiresAttorneyConfirmation'] != false,
    );
  }
}

class ApplicabilityEvaluation {
  ApplicabilityEvaluation({
    required this.recordId,
    required this.asOfDate,
    required this.jurisdiction,
    required this.candidateRuleIds,
    required this.applicableRuleIds,
    required this.pendingConfirmationRuleIds,
    required this.conflicts,
    required this.controllingLawSelectedByLlm,
    required this.notes,
    required this.calculationVersion,
  });

  final String recordId;
  final String asOfDate;
  final String jurisdiction;
  final List<String> candidateRuleIds;
  final List<String> applicableRuleIds;
  final List<String> pendingConfirmationRuleIds;
  final List<RuleConflictSummary> conflicts;
  final bool controllingLawSelectedByLlm;
  final List<String> notes;
  final String calculationVersion;

  factory ApplicabilityEvaluation.fromMap(Map<String, dynamic> m) {
    final app = Map<String, dynamic>.from(
      (m['applicability'] as Map?)?.cast<String, dynamic>() ?? m,
    );
    final conflictsRaw = app['conflicts'];
    final conflicts = conflictsRaw is List
        ? conflictsRaw
            .whereType<Map>()
            .map((e) => RuleConflictSummary.fromMap(
                  Map<String, dynamic>.from(e),
                ))
            .toList()
        : <RuleConflictSummary>[];
    List<String> ids(dynamic raw) =>
        (raw as List?)?.map((e) => '$e').toList() ?? const [];

    return ApplicabilityEvaluation(
      recordId: '${m['recordId'] ?? ''}',
      asOfDate: '${app['asOfDate'] ?? ''}',
      jurisdiction: '${app['jurisdiction'] ?? ''}',
      candidateRuleIds: ids(app['candidateRuleIds']),
      applicableRuleIds: ids(app['applicableRuleIds']),
      pendingConfirmationRuleIds: ids(app['pendingConfirmationRuleIds']),
      conflicts: conflicts,
      controllingLawSelectedByLlm: app['controllingLawSelectedByLlm'] == true,
      notes: ids(app['notes']),
      calculationVersion: '${app['calculationVersion'] ?? ''}',
    );
  }
}

class DeadlineResult {
  DeadlineResult({
    required this.deadlineDate,
    required this.triggerDate,
    required this.days,
    required this.countingMode,
    required this.calculationVersion,
    required this.appliedRuleIds,
  });

  final String deadlineDate;
  final String triggerDate;
  final int days;
  final String countingMode;
  final String calculationVersion;
  final List<String> appliedRuleIds;

  factory DeadlineResult.fromMap(Map<String, dynamic> m) {
    return DeadlineResult(
      deadlineDate: '${m['deadlineDate'] ?? ''}',
      triggerDate: '${m['triggerDate'] ?? ''}',
      days: (m['days'] is num) ? (m['days'] as num).round() : 0,
      countingMode: '${m['countingMode'] ?? 'calendar'}',
      calculationVersion: '${m['calculationVersion'] ?? ''}',
      appliedRuleIds:
          (m['appliedRuleIds'] as List?)?.map((e) => '$e').toList() ??
              const [],
    );
  }
}

class ParentingActivitySummary {
  ParentingActivitySummary({
    required this.analysisPeriodStart,
    required this.analysisPeriodEnd,
    required this.includedSources,
    required this.excludedSources,
    required this.totalRecordedActivities,
    required this.attributedActivities,
    required this.unattributedActivities,
    required this.disputedActivities,
    required this.aiSuggestedActivities,
    required this.awaitingConfirmationCount,
    required this.dataCompletenessScore,
    required this.knownLimitations,
    required this.disclosure,
    required this.primaryCaregiverDetermined,
    required this.statusQuoDetermined,
  });

  final String analysisPeriodStart;
  final String analysisPeriodEnd;
  final List<String> includedSources;
  final List<String> excludedSources;
  final int totalRecordedActivities;
  final int attributedActivities;
  final int unattributedActivities;
  final int disputedActivities;
  final int aiSuggestedActivities;
  final int awaitingConfirmationCount;
  final int dataCompletenessScore;
  final List<String> knownLimitations;
  final String disclosure;
  final bool primaryCaregiverDetermined;
  final bool statusQuoDetermined;

  factory ParentingActivitySummary.fromMap(Map<String, dynamic> m) {
    List<String> strs(dynamic raw) =>
        (raw as List?)?.map((e) => '$e').toList() ?? const [];
    int n(dynamic raw) => raw is num ? raw.round() : 0;
    return ParentingActivitySummary(
      analysisPeriodStart: '${m['analysisPeriodStart'] ?? ''}',
      analysisPeriodEnd: '${m['analysisPeriodEnd'] ?? ''}',
      includedSources: strs(m['includedSources']),
      excludedSources: strs(m['excludedSources']),
      totalRecordedActivities: n(m['totalRecordedActivities']),
      attributedActivities: n(m['attributedActivities']),
      unattributedActivities: n(m['unattributedActivities']),
      disputedActivities: n(m['disputedActivities']),
      aiSuggestedActivities: n(m['aiSuggestedActivities']),
      awaitingConfirmationCount: n(m['awaitingConfirmationCount']),
      dataCompletenessScore: n(m['dataCompletenessScore']),
      knownLimitations: strs(m['knownLimitations']),
      disclosure: '${m['disclosure'] ?? ''}',
      primaryCaregiverDetermined: m['primaryCaregiverDetermined'] == true,
      statusQuoDetermined: m['statusQuoDetermined'] == true,
    );
  }
}

class ParentingActivityItem {
  ParentingActivityItem({
    required this.activityId,
    required this.activityType,
    required this.evidenceLevel,
    required this.confirmationRequired,
    required this.confirmed,
    required this.occurredAt,
  });

  final String activityId;
  final String activityType;
  final String evidenceLevel;
  final bool confirmationRequired;
  final bool confirmed;
  final String? occurredAt;

  factory ParentingActivityItem.fromMap(Map<String, dynamic> m) {
    return ParentingActivityItem(
      activityId: '${m['activityId'] ?? ''}',
      activityType: '${m['activityType'] ?? ''}',
      evidenceLevel: '${m['evidenceLevel'] ?? 'unattributed'}',
      confirmationRequired: m['confirmationRequired'] == true,
      confirmed: m['confirmed'] == true,
      occurredAt: m['occurredAt']?.toString(),
    );
  }
}

class ParentingActivityTimelineResult {
  ParentingActivityTimelineResult({
    required this.reportId,
    required this.summary,
    required this.activities,
  });

  final String reportId;
  final ParentingActivitySummary summary;
  final List<ParentingActivityItem> activities;

  factory ParentingActivityTimelineResult.fromMap(Map<String, dynamic> m) {
    final summaryMap = Map<String, dynamic>.from(
      (m['summary'] as Map?)?.cast<String, dynamic>() ?? const {},
    );
    final activitiesRaw = m['activities'];
    final activities = activitiesRaw is List
        ? activitiesRaw
            .whereType<Map>()
            .map((e) => ParentingActivityItem.fromMap(
                  Map<String, dynamic>.from(e),
                ))
            .toList()
        : <ParentingActivityItem>[];
    return ParentingActivityTimelineResult(
      reportId: '${m['reportId'] ?? ''}',
      summary: ParentingActivitySummary.fromMap(summaryMap),
      activities: activities,
    );
  }
}
