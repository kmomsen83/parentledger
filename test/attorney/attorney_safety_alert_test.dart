import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/attorney_safety_alert_service.dart';

void main() {
  group('safety alert vocabulary', () {
    test('categories match the master spec exactly and in order', () {
      expect(kSafetyAlertCategories, [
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
      ]);
    });

    test('every category has a human label', () {
      for (final c in kSafetyAlertCategories) {
        expect(safetyCategoryLabel(c), isNotEmpty);
        expect(safetyCategoryLabel(c), isNot(contains('_')));
      }
    });

    test('severity ranking orders the queue', () {
      expect(safetySeverityRank('critical'), greaterThan(safetySeverityRank('high')));
      expect(safetySeverityRank('high'), greaterThan(safetySeverityRank('elevated')));
      expect(
        safetySeverityRank('elevated'),
        greaterThan(safetySeverityRank('informational')),
      );
      expect(safetySeverityRank('nonsense'), 0);
    });

    test('no disposition implies a legal conclusion or filing', () {
      for (final d in kSafetyDispositions) {
        expect(d, isNot(contains('ex_parte')));
        expect(d, isNot(contains('petition')));
        expect(d, isNot(contains('threshold')));
        expect(safetyDispositionLabel(d), isNotEmpty);
      }
    });
  });

  group('SafetyAlert.fromMap', () {
    final raw = <String, dynamic>{
      'alertId': 'a1',
      'caseId': 'case1',
      'category': 'possible_weapon_reference',
      'severity': 'high',
      'confidence': 0.82,
      'confidenceBand': 'high',
      'detectionMethod': 'deterministic',
      'signalSummary': 'Deterministic review matched 2 indicators.',
      'triggerRuleIds': ['weapon.firearm', 'weapon.other'],
      'matchedSignalCount': 2,
      'status': 'needs_review',
      'urgentReview': true,
      'priorityRank': 1018,
      'suppressedOccurrenceCount': 3,
      'legalThresholdDetermination': 'not_performed',
      'sourceRef': {
        'recordType': 'message',
        'recordId': 'm1',
        'recordPath': 'cases/case1/conversations/primary/messages/m1',
        'occurredAt': '2026-07-26T10:00:00.000Z',
        'position': 'source',
      },
      'contextRefs': [
        {'recordType': 'message', 'recordId': 'm0', 'position': 'before'},
        {'recordType': 'message', 'recordId': 'm2', 'position': 'after'},
      ],
      'aiClassification': {'invoked': false, 'skipReason': 'provider_not_configured'},
      'externalNotification': null,
      'lastDetectedAt': '2026-07-26T10:05:00.000Z',
    };

    test('parses queue fields', () {
      final alert = SafetyAlert.fromMap(raw);
      expect(alert.alertId, 'a1');
      expect(alert.category, 'possible_weapon_reference');
      expect(alert.severity, 'high');
      expect(alert.confidence, closeTo(0.82, 0.001));
      expect(alert.urgentReview, isTrue);
      expect(alert.suppressedOccurrenceCount, 3);
      expect(alert.triggerRuleIds, hasLength(2));
      expect(alert.lastDetectedAt, isNotNull);
    });

    test('keeps references without copying evidence', () {
      final alert = SafetyAlert.fromMap(raw);
      expect(alert.sourceRef?.recordId, 'm1');
      expect(alert.sourceRef?.position, 'source');
      expect(alert.contextRefs, hasLength(2));
      expect(alert.contextRefs.first.position, 'before');
      expect(alert.contextRefs.last.position, 'after');
    });

    test('always reports that no legal threshold was determined', () {
      expect(SafetyAlert.fromMap(raw).legalThresholdDetermination, 'not_performed');
      expect(
        SafetyAlert.fromMap(const <String, dynamic>{}).legalThresholdDetermination,
        'not_performed',
      );
    });

    test('missing fields degrade to safe defaults', () {
      final alert = SafetyAlert.fromMap(const <String, dynamic>{});
      expect(alert.category, 'other_urgent_safety_concern');
      expect(alert.severity, 'informational');
      expect(alert.confidence, 0);
      expect(alert.urgentReview, isFalse);
      expect(alert.contextRefs, isEmpty);
      expect(alert.sourceRef, isNull);
    });

    test('flags AI corroboration only when the model actually ran', () {
      expect(SafetyAlert.fromMap(raw).aiInvoked, isFalse);
      final withAi = SafetyAlert.fromMap({
        ...raw,
        'detectionMethod': 'deterministic_plus_ai',
        'aiClassification': {'invoked': true},
      });
      expect(withAi.aiInvoked, isTrue);
    });
  });

  group('SafetyAlertQueue.fromMap', () {
    test('parses counts and alerts', () {
      final queue = SafetyAlertQueue.fromMap({
        'caseId': 'case1',
        'alerts': [
          {'alertId': 'a1', 'severity': 'critical', 'urgentReview': true},
        ],
        'urgentCount': 1,
        'needsReviewCount': 1,
        'totalMatched': 1,
        'scanCapped': false,
      });
      expect(queue.caseId, 'case1');
      expect(queue.alerts, hasLength(1));
      expect(queue.urgentCount, 1);
      expect(queue.scanCapped, isFalse);
    });

    test('empty payload yields an empty queue', () {
      final queue = SafetyAlertQueue.fromMap(const <String, dynamic>{});
      expect(queue.alerts, isEmpty);
      expect(queue.totalMatched, 0);
    });
  });

  group('SafetyAlertPolicy', () {
    test('defaults keep external notifications and AI off', () {
      final result = SafetyPolicyResult.fromMap(const <String, dynamic>{});
      expect(result.policy.externalAlertMode, 'disabled');
      expect(result.policy.externalAlertsConfigured, isFalse);
      expect(result.policy.aiClassificationEnabled, isFalse);
      expect(result.externalAlertsFlagEnabled, isFalse);
    });

    test('parses a configured policy', () {
      final result = SafetyPolicyResult.fromMap({
        'policy': {
          'organizationId': 'org1',
          'enabledCategories': ['police_involvement'],
          'externalAlertMode': 'severity_only',
          'minimumExternalSeverity': 'critical',
          'externalRecipientUserIds': ['u1', 'u2'],
          'aiClassificationEnabled': true,
          'dedupeWindowHours': 12,
        },
        'externalAlertsFlagEnabled': true,
        'triggerRuleCount': 22,
      });
      expect(result.policy.organizationId, 'org1');
      expect(result.policy.enabledCategories, ['police_involvement']);
      expect(result.policy.externalAlertsConfigured, isTrue);
      expect(result.policy.externalRecipientUserIds, hasLength(2));
      expect(result.policy.dedupeWindowHours, 12);
      expect(result.triggerRuleCount, 22);
    });
  });

  group('SafetyAlertDetail', () {
    test('parses the append-only review history', () {
      final detail = SafetyAlertDetail.fromMap({
        'alert': {'alertId': 'a1'},
        'reviewEvents': [
          {
            'reviewEventId': 'r1',
            'disposition': 'acknowledged',
            'status': 'in_review',
            'note': 'Called client.',
            'actorUserId': 'att1',
            'createdAt': '2026-07-26T11:00:00.000Z',
          },
        ],
      });
      expect(detail.alert?.alertId, 'a1');
      expect(detail.reviewEvents, hasLength(1));
      expect(detail.reviewEvents.first.disposition, 'acknowledged');
      expect(detail.reviewEvents.first.createdAt, isNotNull);
    });
  });
}
