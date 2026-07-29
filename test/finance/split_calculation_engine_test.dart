import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/models/finance/expense_split.dart';
import 'package:parentledger/models/finance/finance_enums.dart';
import 'package:parentledger/models/finance/money.dart';
import 'package:parentledger/services/finance/split_calculation_engine.dart';

void main() {
  const engine = SplitCalculationEngine();

  group('preset splits', () {
    test('50/50 on \$200.00', () {
      final result = engine.calculate(
        original: const Money(amountMinor: 20000),
        split: const ExpenseSplit(type: SplitType.fiftyFifty),
      );
      expect(result.eligibleShared.amountMinor, 20000);
      expect(result.requestedPercent, 50);
      expect(result.finalReimbursementRequested.amountMinor, 10000);
    });

    test('60/40', () {
      final result = engine.calculate(
        original: const Money(amountMinor: 10000),
        split: const ExpenseSplit(type: SplitType.sixtyForty),
      );
      expect(result.finalReimbursementRequested.amountMinor, 6000);
      expect(result.requestedPercent, 60);
    });

    test('70/30', () {
      final result = engine.calculate(
        original: const Money(amountMinor: 10000),
        split: const ExpenseSplit(type: SplitType.seventyThirty),
      );
      expect(result.finalReimbursementRequested.amountMinor, 7000);
      expect(result.requestedPercent, 70);
    });
  });

  group('custom and court-ordered percentages', () {
    test('custom 45/55', () {
      final result = engine.calculate(
        original: const Money(amountMinor: 10000),
        split: const ExpenseSplit(
          type: SplitType.customPercentage,
          requesterPercent: 45,
          respondentPercent: 55,
        ),
      );
      expect(result.finalReimbursementRequested.amountMinor, 4500);
    });

    test('court-ordered 65%', () {
      final result = engine.calculate(
        original: const Money(amountMinor: 20000),
        split: const ExpenseSplit(
          type: SplitType.courtOrdered,
          requesterPercent: 65,
          respondentPercent: 35,
          courtOrderReference: 'Order-12',
        ),
      );
      expect(result.finalReimbursementRequested.amountMinor, 13000);
      expect(result.requestedPercent, 65);
    });

    test('invalid percent rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 1000),
          split: const ExpenseSplit(
            type: SplitType.customPercentage,
            requesterPercent: 101,
          ),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });

    test('percent pair not summing to 100 rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 1000),
          split: const ExpenseSplit(
            type: SplitType.customPercentage,
            requesterPercent: 40,
            respondentPercent: 40,
          ),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });
  });

  group('fixed amount', () {
    test('fixed within eligible', () {
      final result = engine.calculate(
        original: const Money(amountMinor: 20000),
        split: const ExpenseSplit(
          type: SplitType.fixedAmount,
          fixedAmountMinor: 7500,
        ),
      );
      expect(result.finalReimbursementRequested.amountMinor, 7500);
      expect(result.requestedPercent, isNull);
    });

    test('fixed over eligible rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 5000),
          split: const ExpenseSplit(
            type: SplitType.fixedAmount,
            fixedAmountMinor: 5001,
          ),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });
  });

  group('insurance and prior contributions', () {
    test('insurance reduces eligible then splits 50/50', () {
      // 200.00 - 40.00 insurance = 160.00 eligible → 80.00
      final result = engine.calculate(
        original: const Money(amountMinor: 20000),
        insuranceReimbursement: const Money(amountMinor: 4000),
        split: const ExpenseSplit(type: SplitType.fiftyFifty),
      );
      expect(result.eligibleShared.amountMinor, 16000);
      expect(result.finalReimbursementRequested.amountMinor, 8000);
    });

    test('prior contribution and discounts', () {
      // 100.00 - 10 discount - 5 credit - 20 prior = 65.00 → 50% = 32.50
      final result = engine.calculate(
        original: const Money(amountMinor: 10000),
        discounts: const Money(amountMinor: 1000),
        credits: const Money(amountMinor: 500),
        amountAlreadyPaid: const Money(amountMinor: 2000),
        split: const ExpenseSplit(type: SplitType.fiftyFifty),
      );
      expect(result.eligibleShared.amountMinor, 6500);
      expect(result.finalReimbursementRequested.amountMinor, 3250);
    });

    test('deductions exceeding original rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 1000),
          insuranceReimbursement: const Money(amountMinor: 600),
          amountAlreadyPaid: const Money(amountMinor: 500),
          split: const ExpenseSplit(type: SplitType.fiftyFifty),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });
  });

  group('negative and over-allocation', () {
    test('negative original rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: -1),
          split: const ExpenseSplit(type: SplitType.fiftyFifty),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });

    test('negative insurance rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 1000),
          insuranceReimbursement: const Money(amountMinor: -1),
          split: const ExpenseSplit(type: SplitType.fiftyFifty),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });

    test('by-child percent over-allocation rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 10000),
          split: const ExpenseSplit(
            type: SplitType.byChild,
            childAllocations: [
              ChildSplitAllocation(childId: 'c1', percentOfEligible: 60),
              ChildSplitAllocation(childId: 'c2', percentOfEligible: 50),
            ],
          ),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });

    test('by-child fixed over-allocation rejected', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 10000),
          split: const ExpenseSplit(
            type: SplitType.byChild,
            childAllocations: [
              ChildSplitAllocation(childId: 'c1', fixedAmountMinor: 6000),
              ChildSplitAllocation(childId: 'c2', fixedAmountMinor: 5000),
            ],
          ),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });
  });

  group('by child', () {
    test('sums child percentages', () {
      final result = engine.calculate(
        original: const Money(amountMinor: 10000),
        split: const ExpenseSplit(
          type: SplitType.byChild,
          childAllocations: [
            ChildSplitAllocation(childId: 'c1', percentOfEligible: 30),
            ChildSplitAllocation(childId: 'c2', percentOfEligible: 20),
          ],
        ),
      );
      expect(result.finalReimbursementRequested.amountMinor, 5000);
      expect(result.requestedPercent, 50);
    });
  });

  group('currency mismatch', () {
    test('rejects mixed currencies', () {
      expect(
        () => engine.calculate(
          original: const Money(amountMinor: 1000, currency: 'USD'),
          insuranceReimbursement:
              const Money(amountMinor: 100, currency: 'CAD'),
          split: const ExpenseSplit(type: SplitType.fiftyFifty),
        ),
        throwsA(isA<SplitCalculationException>()),
      );
    });
  });
}
