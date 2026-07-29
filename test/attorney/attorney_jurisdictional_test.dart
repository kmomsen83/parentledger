import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/attorney_jurisdictional_service.dart';

void main() {
  test('ApplicabilityEvaluation parses conflicts and LLM=false', () {
    final eval = ApplicabilityEvaluation.fromMap({
      'recordId': 'rec1',
      'applicability': {
        'asOfDate': '2026-07-26',
        'jurisdiction': 'US-TX',
        'candidateRuleIds': ['a', 'b'],
        'applicableRuleIds': ['a'],
        'pendingConfirmationRuleIds': ['b'],
        'controllingLawSelectedByLlm': false,
        'calculationVersion': 'deadline-calc-v1',
        'notes': ['no llm'],
        'conflicts': [
          {
            'conflictId': 'c1',
            'topicKey': 'exchange_location',
            'ruleIds': ['a', 'b'],
            'label': 'Possible inconsistency on topic "exchange_location"',
            'requiresAttorneyConfirmation': true,
          }
        ],
      },
    });

    expect(eval.recordId, 'rec1');
    expect(eval.controllingLawSelectedByLlm, isFalse);
    expect(eval.conflicts, hasLength(1));
    expect(eval.conflicts.first.requiresAttorneyConfirmation, isTrue);
    expect(eval.pendingConfirmationRuleIds, ['b']);
  });

  test('ParentingActivitySummary carries mandatory disclosure flags', () {
    const disclosure =
        'Percentages reflect only attributed activities recorded in ParentLedger during the selected period. Activities outside ParentLedger are not included.';
    final summary = ParentingActivitySummary.fromMap({
      'analysisPeriodStart': '2026-07-01',
      'analysisPeriodEnd': '2026-07-31',
      'includedSources': ['timeline'],
      'excludedSources': ['activities_outside_parentledger'],
      'totalRecordedActivities': 4,
      'attributedActivities': 1,
      'unattributedActivities': 1,
      'disputedActivities': 1,
      'aiSuggestedActivities': 1,
      'awaitingConfirmationCount': 1,
      'dataCompletenessScore': 42,
      'knownLimitations': ['ParentLedger only'],
      'disclosure': disclosure,
      'primaryCaregiverDetermined': false,
      'statusQuoDetermined': false,
    });

    expect(summary.disclosure, disclosure);
    expect(summary.primaryCaregiverDetermined, isFalse);
    expect(summary.statusQuoDetermined, isFalse);
    expect(summary.excludedSources, contains('activities_outside_parentledger'));
    expect(summary.dataCompletenessScore, 42);
  });

  test('DeadlineResult parses calculation version', () {
    final d = DeadlineResult.fromMap({
      'deadlineDate': '2026-07-11',
      'triggerDate': '2026-07-01',
      'days': 10,
      'countingMode': 'calendar',
      'calculationVersion': 'deadline-calc-v1',
      'appliedRuleIds': ['r1'],
    });
    expect(d.deadlineDate, '2026-07-11');
    expect(d.calculationVersion, 'deadline-calc-v1');
    expect(d.appliedRuleIds, ['r1']);
  });
}
