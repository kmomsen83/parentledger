import 'package:flutter_test/flutter_test.dart';

import 'package:parentledger/services/attorney_financial_review_service.dart';

void main() {
  group('AttorneyFinancialReviewService models', () {
    test('InterestScenario parses rate label from bps', () {
      final s = AttorneyInterestScenario.fromMap({
        'scenarioId': 'sc1',
        'caseId': 'c1',
        'name': 'Statutory',
        'status': 'approved',
        'method': 'simple',
        'annualRateBps': 500,
        'compoundingFrequency': 'annual',
        'gracePeriodDays': 10,
        'dayCountConvention': 'actual_365',
        'notes': '',
      });
      expect(s.isApproved, isTrue);
      expect(s.rateLabel, '5.00%');
    });

    test('Ledger defaults interest to not_applied when missing', () {
      final ledger = AttorneyFinancialReviewLedger.fromMap({
        'reviewId': 'r1',
        'caseId': 'c1',
        'asOfDate': '2026-07-01',
        'currency': 'USD',
        'calculationVersion': 'financial-review-engine-v1',
        'lineItems': [
          {
            'expenseId': 'e1',
            'description': 'School',
            'status': 'approved',
            'currency': 'USD',
            'principalMinor': 10000,
            'creditsMinor': 0,
            'paymentsAllocatedMinor': 2000,
            'interestMinor': 0,
            'balanceMinor': 8000,
            'daysOutstanding': 30,
            'daysForInterest': 0,
          },
        ],
        'totals': {
          'principalMinor': 10000,
          'creditsMinor': 0,
          'paymentsMinor': 2000,
          'interestMinor': 0,
          'balanceMinor': 8000,
          'lineCount': 1,
        },
      });
      expect(ledger.interestStatus, 'not_applied');
      expect(ledger.lineItems.single.interestMinor, 0);
      expect(ledger.totals.balanceMinor, 8000);
    });

    test('formatMinorAsMajor formats USD cents', () {
      expect(formatMinorAsMajor(1050), r'$10.50');
      expect(formatMinorAsMajor(-25), r'-$0.25');
      expect(formatMinorAsMajor(0), r'$0.00');
    });
  });
}
