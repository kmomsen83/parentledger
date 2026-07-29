import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Critical Safety Alerts for authorized professionals (Phase 10).
///
/// Alerts live at `cases/{caseId}/criticalSafetyAlerts/{alertId}` and are
/// written exclusively by server callables. Every read here goes through a
/// callable rather than a direct Firestore stream, because the server must
/// re-verify matter access, the granular `viewCriticalSafetyAlerts` permission,
/// an active client consent grant, and purpose limitation on every request —
/// a revoked client therefore disappears from the queue immediately.
///
/// What this feature is NOT: an alert never determines that a legal threshold
/// has been met and never recommends an ex parte filing or any other legal
/// action. Every response carries `legalThresholdDetermination: not_performed`.
/// Alerts are review prompts for a licensed human, and detection never blocks,
/// delays, or alters message delivery for either parent.
class AttorneySafetyAlertService {
  AttorneySafetyAlertService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');

  /// Purpose limitation tag the server requires on every safety request.
  static const String purpose = 'critical_safety_review';

  static Future<Map<String, dynamic>> _call(
    String name,
    Map<String, dynamic> data,
  ) async {
    try {
      final result = await _functions.httpsCallable(name).call({
        'purpose': purpose,
        ...data,
      });
      return Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      );
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) debugPrint('$name ${e.code} ${e.message}');
      throw Exception(_safeMessage(e));
    }
  }

  /// Urgent review queue for one matter, already prioritized server-side.
  static Future<SafetyAlertQueue> listAlerts({
    required String caseId,
    String status = 'open',
    String? category,
    String? minSeverity,
    bool urgentOnly = false,
    int? limit,
  }) async {
    final data = await _call('listCriticalSafetyAlerts', {
      'caseId': caseId,
      'status': status,
      if (category != null && category.isNotEmpty) 'category': category,
      if (minSeverity != null && minSeverity.isNotEmpty)
        'minSeverity': minSeverity,
      if (urgentOnly) 'urgentOnly': true,
      if (limit != null) 'limit': limit,
    });
    return SafetyAlertQueue.fromMap(data);
  }

  /// Full alert plus its append-only review history.
  static Future<SafetyAlertDetail> getAlert({
    required String caseId,
    required String alertId,
  }) async {
    final data = await _call('getCriticalSafetyAlert', {
      'caseId': caseId,
      'alertId': alertId,
    });
    return SafetyAlertDetail.fromMap(data);
  }

  /// Records what counsel did about an alert. Dispositions describe actions
  /// taken, never legal conclusions.
  static Future<Map<String, dynamic>> setDisposition({
    required String caseId,
    required String alertId,
    required String disposition,
    String? note,
  }) =>
      _call('setCriticalSafetyAlertDisposition', {
        'caseId': caseId,
        'alertId': alertId,
        'disposition': disposition,
        if (note != null && note.trim().isNotEmpty) 'note': note.trim(),
      });

  /// Counsel-initiated evaluation of recent thread messages. Read-only with
  /// respect to the messages themselves.
  static Future<Map<String, dynamic>> evaluateCase({
    required String caseId,
    String? threadId,
    int? limit,
  }) =>
      _call('evaluateCaseSafetySignals', {
        'caseId': caseId,
        if (threadId != null && threadId.isNotEmpty) 'threadId': threadId,
        if (limit != null) 'limit': limit,
      });

  /// Organization safety policy. Requires the `manageSafetyPolicies` grant.
  static Future<SafetyPolicyResult> getPolicy({required String caseId}) async {
    final data = await _call('getSafetyAlertPolicy', {'caseId': caseId});
    return SafetyPolicyResult.fromMap(data);
  }

  static Future<SafetyPolicyResult> updatePolicy({
    required String caseId,
    List<String>? enabledCategories,
    String? externalAlertMode,
    String? minimumExternalSeverity,
    List<String>? externalRecipientUserIds,
    bool? aiClassificationEnabled,
    int? dedupeWindowHours,
  }) async {
    final data = await _call('updateSafetyAlertPolicy', {
      'caseId': caseId,
      if (enabledCategories != null) 'enabledCategories': enabledCategories,
      if (externalAlertMode != null) 'externalAlertMode': externalAlertMode,
      if (minimumExternalSeverity != null)
        'minimumExternalSeverity': minimumExternalSeverity,
      if (externalRecipientUserIds != null)
        'externalRecipientUserIds': externalRecipientUserIds,
      if (aiClassificationEnabled != null)
        'aiClassificationEnabled': aiClassificationEnabled,
      if (dedupeWindowHours != null) 'dedupeWindowHours': dedupeWindowHours,
    });
    return SafetyPolicyResult.fromMap(data);
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty && m.length < 200 && !m.contains('Firebase')) return m;
    return switch (e.code) {
      'permission-denied' =>
        'You do not have permission to review safety alerts for this matter.',
      'failed-precondition' => 'This capability is not enabled yet.',
      'resource-exhausted' => 'Too many attempts. Please wait and try again.',
      'unauthenticated' => 'Please sign in again.',
      'not-found' => 'Not found.',
      _ => 'Something went wrong. Please try again.',
    };
  }
}

// ---------------------------------------------------------------------------
// Category / severity / disposition vocabularies (mirror the server enums)
// ---------------------------------------------------------------------------

/// Exactly the master-spec category set. Order matches the server.
const List<String> kSafetyAlertCategories = [
  'possible_abduction_or_concealment',
  'possible_physical_threat',
  'possible_child_safety_danger',
  'possible_weapon_reference',
  'possible_protection_order_contact',
  'police_involvement',
  'possible_intoxicated_exchange',
  'possible_medical_emergency',
  'possible_self_harm',
  'possible_stalking',
  'possible_abandonment',
  'possible_imminent_relocation',
  'emergency_exchange_failure',
  'other_urgent_safety_concern',
];

const List<String> kSafetySeverities = [
  'informational',
  'elevated',
  'high',
  'critical',
];

const List<String> kSafetyDispositions = [
  'acknowledged',
  'monitoring',
  'client_contacted',
  'escalated_internally',
  'no_further_action',
  'not_a_safety_concern',
  'duplicate',
];

String safetyCategoryLabel(String category) {
  switch (category) {
    case 'possible_abduction_or_concealment':
      return 'Possible abduction or concealment';
    case 'possible_physical_threat':
      return 'Possible physical threat';
    case 'possible_child_safety_danger':
      return 'Possible child safety danger';
    case 'possible_weapon_reference':
      return 'Possible weapon reference';
    case 'possible_protection_order_contact':
      return 'Possible protection order contact';
    case 'police_involvement':
      return 'Police involvement';
    case 'possible_intoxicated_exchange':
      return 'Possible intoxicated exchange';
    case 'possible_medical_emergency':
      return 'Possible medical emergency';
    case 'possible_self_harm':
      return 'Possible self-harm';
    case 'possible_stalking':
      return 'Possible stalking';
    case 'possible_abandonment':
      return 'Possible abandonment';
    case 'possible_imminent_relocation':
      return 'Possible imminent relocation';
    case 'emergency_exchange_failure':
      return 'Emergency exchange failure';
    case 'other_urgent_safety_concern':
      return 'Other urgent safety concern';
    default:
      return 'Other urgent safety concern';
  }
}

String safetySeverityLabel(String severity) {
  switch (severity) {
    case 'critical':
      return 'Critical';
    case 'high':
      return 'High';
    case 'elevated':
      return 'Elevated';
    default:
      return 'Informational';
  }
}

int safetySeverityRank(String severity) {
  switch (severity) {
    case 'critical':
      return 3;
    case 'high':
      return 2;
    case 'elevated':
      return 1;
    default:
      return 0;
  }
}

String safetyDispositionLabel(String disposition) {
  switch (disposition) {
    case 'acknowledged':
      return 'Acknowledged';
    case 'monitoring':
      return 'Monitoring';
    case 'client_contacted':
      return 'Client contacted';
    case 'escalated_internally':
      return 'Escalated internally';
    case 'no_further_action':
      return 'No further action';
    case 'not_a_safety_concern':
      return 'Not a safety concern';
    case 'duplicate':
      return 'Duplicate';
    default:
      return disposition;
  }
}

String safetyStatusLabel(String status) {
  switch (status) {
    case 'in_review':
      return 'In review';
    case 'closed':
      return 'Closed';
    default:
      return 'Needs review';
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

Map<String, dynamic> _asMap(Object? v) {
  if (v is Map) return v.cast<String, dynamic>();
  return const <String, dynamic>{};
}

// ---------------------------------------------------------------------------
// Models
// ---------------------------------------------------------------------------

/// A reference to an existing record. Alerts never copy evidence, so opening
/// the referenced record is the only way to read the underlying content.
class SafetyRecordRef {
  const SafetyRecordRef({
    required this.recordType,
    required this.recordId,
    required this.recordPath,
    required this.occurredAt,
    required this.position,
  });

  final String recordType;
  final String recordId;
  final String recordPath;
  final DateTime? occurredAt;

  /// `before`, `source`, or `after` relative to the triggering record.
  final String position;

  factory SafetyRecordRef.fromMap(Map<String, dynamic> m) => SafetyRecordRef(
        recordType: (m['recordType'] ?? '').toString(),
        recordId: (m['recordId'] ?? '').toString(),
        recordPath: (m['recordPath'] ?? '').toString(),
        occurredAt: _asDate(m['occurredAt']),
        position: (m['position'] ?? 'after').toString(),
      );
}

class SafetyAlert {
  const SafetyAlert({
    required this.alertId,
    required this.caseId,
    required this.category,
    required this.severity,
    required this.confidence,
    required this.confidenceBand,
    required this.detectionMethod,
    required this.signalSummary,
    required this.triggerRuleIds,
    required this.matchedSignalCount,
    required this.status,
    required this.disposition,
    required this.dispositionNote,
    required this.urgentReview,
    required this.priorityRank,
    required this.suppressedOccurrenceCount,
    required this.sourceRef,
    required this.contextRefs,
    required this.aiInvoked,
    required this.externalNotified,
    required this.firstDetectedAt,
    required this.lastDetectedAt,
  });

  final String alertId;
  final String caseId;
  final String category;
  final String severity;
  final double confidence;
  final String confidenceBand;
  final String detectionMethod;

  /// Template-generated, content-free description of why this surfaced.
  final String signalSummary;
  final List<String> triggerRuleIds;
  final int matchedSignalCount;
  final String status;
  final String? disposition;
  final String? dispositionNote;
  final bool urgentReview;
  final int priorityRank;

  /// Repeat detections folded into this alert by duplicate suppression.
  final int suppressedOccurrenceCount;
  final SafetyRecordRef? sourceRef;
  final List<SafetyRecordRef> contextRefs;
  final bool aiInvoked;
  final bool externalNotified;
  final DateTime? firstDetectedAt;
  final DateTime? lastDetectedAt;

  /// The product never evaluates a legal standard; this is a fixed disclosure.
  String get legalThresholdDetermination => 'not_performed';

  factory SafetyAlert.fromMap(Map<String, dynamic> m) {
    final source = m['sourceRef'];
    final contextRaw = m['contextRefs'];
    final ai = _asMap(m['aiClassification']);
    final external = m['externalNotification'];
    return SafetyAlert(
      alertId: (m['alertId'] ?? '').toString(),
      caseId: (m['caseId'] ?? '').toString(),
      category: (m['category'] ?? 'other_urgent_safety_concern').toString(),
      severity: (m['severity'] ?? 'informational').toString(),
      confidence: (m['confidence'] is num)
          ? (m['confidence'] as num).toDouble()
          : 0,
      confidenceBand: (m['confidenceBand'] ?? 'low').toString(),
      detectionMethod: (m['detectionMethod'] ?? 'deterministic').toString(),
      signalSummary: (m['signalSummary'] ?? '').toString(),
      triggerRuleIds: _asStringList(m['triggerRuleIds']),
      matchedSignalCount: (m['matchedSignalCount'] is num)
          ? (m['matchedSignalCount'] as num).toInt()
          : 0,
      status: (m['status'] ?? 'needs_review').toString(),
      disposition: m['disposition']?.toString(),
      dispositionNote: m['dispositionNote']?.toString(),
      urgentReview: m['urgentReview'] == true,
      priorityRank: (m['priorityRank'] is num)
          ? (m['priorityRank'] as num).toInt()
          : 9999,
      suppressedOccurrenceCount: (m['suppressedOccurrenceCount'] is num)
          ? (m['suppressedOccurrenceCount'] as num).toInt()
          : 0,
      sourceRef:
          source is Map ? SafetyRecordRef.fromMap(_asMap(source)) : null,
      contextRefs: contextRaw is List
          ? contextRaw
              .whereType<Object>()
              .map((e) => SafetyRecordRef.fromMap(_asMap(e)))
              .toList()
          : const <SafetyRecordRef>[],
      aiInvoked: ai['invoked'] == true,
      externalNotified: external is Map,
      firstDetectedAt: _asDate(m['firstDetectedAt']),
      lastDetectedAt: _asDate(m['lastDetectedAt']),
    );
  }
}

class SafetyAlertQueue {
  const SafetyAlertQueue({
    required this.caseId,
    required this.alerts,
    required this.urgentCount,
    required this.needsReviewCount,
    required this.totalMatched,
    required this.scanCapped,
  });

  final String caseId;
  final List<SafetyAlert> alerts;
  final int urgentCount;
  final int needsReviewCount;
  final int totalMatched;
  final bool scanCapped;

  static const SafetyAlertQueue empty = SafetyAlertQueue(
    caseId: '',
    alerts: <SafetyAlert>[],
    urgentCount: 0,
    needsReviewCount: 0,
    totalMatched: 0,
    scanCapped: false,
  );

  factory SafetyAlertQueue.fromMap(Map<String, dynamic> m) {
    final raw = m['alerts'];
    return SafetyAlertQueue(
      caseId: (m['caseId'] ?? '').toString(),
      alerts: raw is List
          ? raw
              .whereType<Object>()
              .map((e) => SafetyAlert.fromMap(_asMap(e)))
              .toList()
          : const <SafetyAlert>[],
      urgentCount:
          (m['urgentCount'] is num) ? (m['urgentCount'] as num).toInt() : 0,
      needsReviewCount: (m['needsReviewCount'] is num)
          ? (m['needsReviewCount'] as num).toInt()
          : 0,
      totalMatched:
          (m['totalMatched'] is num) ? (m['totalMatched'] as num).toInt() : 0,
      scanCapped: m['scanCapped'] == true,
    );
  }
}

class SafetyReviewEvent {
  const SafetyReviewEvent({
    required this.reviewEventId,
    required this.disposition,
    required this.status,
    required this.note,
    required this.actorUserId,
    required this.createdAt,
  });

  final String reviewEventId;
  final String disposition;
  final String status;
  final String? note;
  final String actorUserId;
  final DateTime? createdAt;

  factory SafetyReviewEvent.fromMap(Map<String, dynamic> m) =>
      SafetyReviewEvent(
        reviewEventId: (m['reviewEventId'] ?? '').toString(),
        disposition: (m['disposition'] ?? '').toString(),
        status: (m['status'] ?? '').toString(),
        note: m['note']?.toString(),
        actorUserId: (m['actorUserId'] ?? '').toString(),
        createdAt: _asDate(m['createdAt']),
      );
}

class SafetyAlertDetail {
  const SafetyAlertDetail({required this.alert, required this.reviewEvents});

  final SafetyAlert? alert;
  final List<SafetyReviewEvent> reviewEvents;

  factory SafetyAlertDetail.fromMap(Map<String, dynamic> m) {
    final alertRaw = m['alert'];
    final eventsRaw = m['reviewEvents'];
    return SafetyAlertDetail(
      alert: alertRaw is Map ? SafetyAlert.fromMap(_asMap(alertRaw)) : null,
      reviewEvents: eventsRaw is List
          ? eventsRaw
              .whereType<Object>()
              .map((e) => SafetyReviewEvent.fromMap(_asMap(e)))
              .toList()
          : const <SafetyReviewEvent>[],
    );
  }
}

/// Organization-configurable policy. External notifications stay disabled
/// until a firm opts in *and* the `externalSafetyAlertsEnabled` flag is on.
class SafetyAlertPolicy {
  const SafetyAlertPolicy({
    required this.organizationId,
    required this.enabledCategories,
    required this.externalAlertMode,
    required this.minimumExternalSeverity,
    required this.externalRecipientUserIds,
    required this.aiClassificationEnabled,
    required this.dedupeWindowHours,
  });

  final String organizationId;

  /// Empty means every category is enabled.
  final List<String> enabledCategories;
  final String externalAlertMode;
  final String minimumExternalSeverity;
  final List<String> externalRecipientUserIds;
  final bool aiClassificationEnabled;
  final int dedupeWindowHours;

  bool get externalAlertsConfigured => externalAlertMode != 'disabled';

  factory SafetyAlertPolicy.fromMap(Map<String, dynamic> m) =>
      SafetyAlertPolicy(
        organizationId: (m['organizationId'] ?? '').toString(),
        enabledCategories: _asStringList(m['enabledCategories']),
        externalAlertMode: (m['externalAlertMode'] ?? 'disabled').toString(),
        minimumExternalSeverity:
            (m['minimumExternalSeverity'] ?? 'critical').toString(),
        externalRecipientUserIds:
            _asStringList(m['externalRecipientUserIds']),
        aiClassificationEnabled: m['aiClassificationEnabled'] == true,
        dedupeWindowHours: (m['dedupeWindowHours'] is num)
            ? (m['dedupeWindowHours'] as num).toInt()
            : 6,
      );
}

class SafetyPolicyResult {
  const SafetyPolicyResult({
    required this.policy,
    required this.externalAlertsFlagEnabled,
    required this.triggerRuleCount,
  });

  final SafetyAlertPolicy policy;
  final bool externalAlertsFlagEnabled;
  final int triggerRuleCount;

  factory SafetyPolicyResult.fromMap(Map<String, dynamic> m) =>
      SafetyPolicyResult(
        policy: SafetyAlertPolicy.fromMap(_asMap(m['policy'])),
        externalAlertsFlagEnabled: m['externalAlertsFlagEnabled'] == true,
        triggerRuleCount: (m['triggerRuleCount'] is num)
            ? (m['triggerRuleCount'] as num).toInt()
            : 0,
      );
}
