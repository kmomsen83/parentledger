import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/config/feature_flags.dart';
import 'package:parentledger/models/finance/batch_payment.dart';
import 'package:parentledger/models/finance/money.dart';

void main() {
  group('batch payment feature flags', () {
    test('default off', () {
      const flags = FeatureFlagSet.defaults;
      expect(flags.batchReceiptPaymentsV1, isFalse);
      expect(flags.rynoBatchPaymentAssistantV1, isFalse);
    });

    test('can enable via map', () {
      final flags = FeatureFlagSet.fromStringMap({
        'batch_receipt_payments_v1': true,
        'ryno_batch_payment_assistant_v1': true,
      });
      expect(flags.batchReceiptPaymentsV1, isTrue);
      expect(flags.rynoBatchPaymentAssistantV1, isTrue);
    });
  });

  group('BatchPayment models', () {
    test('status labels', () {
      expect(
        BatchPaymentStatus.fromFirestore('reconciliation_required').label,
        'Needs reconciliation',
      );
      expect(BatchPaymentStatus.fromFirestore('paid').label, 'Paid');
    });

    test('draft parse', () {
      final draft = BatchPaymentDraft.fromMap({
        'batchPaymentId': 'b1',
        'status': 'draft',
        'currency': 'USD',
        'subtotalMinor': 31450,
        'processingFeeMinor': 0,
        'totalChargedMinor': 31450,
        'recipientUserId': 'payee',
        'selectedExpenseCount': 3,
        'confirmationNumber': 'PL-BP-20260728-ABCDEF',
        'allocations': [
          {
            'expenseId': 'e1',
            'amountAllocatedMinor': 10000,
            'title': 'Therapy',
          },
          {
            'expenseId': 'e2',
            'amountAllocatedMinor': 21450,
            'title': 'Soccer',
          },
        ],
        'removed': [
          {'expenseId': 'e3', 'reason': 'Disputed', 'code': 'status'},
        ],
      });
      expect(draft.selectedExpenseCount, 3);
      expect(draft.allocations.length, 2);
      expect(draft.removed.single['code'], 'status');
      expect(
        Money(amountMinor: draft.totalChargedMinor).formatMajor(),
        '314.50',
      );
    });

    test('eligible expense parse', () {
      final e = EligibleBatchExpense.fromMap({
        'expenseId': 'e1',
        'title': 'Therapy',
        'currency': 'USD',
        'originalExpenseAmountMinor': 20000,
        'payerShareMinor': 10000,
        'amountPreviouslyPaidMinor': 0,
        'remainingBalanceMinor': 10000,
        'payeeUserId': 'payee',
        'requestStatus': 'approved',
        'hasReceipt': true,
        'childId': 'child1',
        'category': 'medical',
      });
      expect(e.hasReceipt, isTrue);
      expect(e.remaining.amountMinor, 10000);
    });
  });
}
