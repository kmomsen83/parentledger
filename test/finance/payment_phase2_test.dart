import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/config/feature_flags.dart';
import 'package:parentledger/models/finance/money.dart';
import 'package:parentledger/models/finance/payment_and_dispute_models.dart';
import 'package:parentledger/services/finance/finance_payment_urls.dart';

void main() {
  group('payment remaining-balance math', () {
    test('partial payment cannot exceed remaining', () {
      const remaining = Money(amountMinor: 5000);
      const attempted = Money(amountMinor: 6000);
      expect(attempted.amountMinor > remaining.amountMinor, isTrue);
      final charge = attempted.amountMinor > remaining.amountMinor
          ? remaining
          : attempted;
      expect(charge.amountMinor, 5000);
    });

    test('webhook-style remaining reduction never goes negative', () {
      const remaining = 1200;
      const paid = 500;
      final next = (remaining - paid).clamp(0, remaining);
      expect(next, 700);
      final overpay = (remaining - 5000).clamp(0, remaining);
      expect(overpay, 0);
    });

    test('fully paid when remaining hits zero', () {
      var remaining = 2500;
      remaining = (remaining - 2500).clamp(0, 2500);
      expect(remaining, 0);
      final settlement = remaining == 0 ? 'paid' : 'partially_paid';
      expect(settlement, 'paid');
    });
  });

  group('payment / dispute models', () {
    test('PaymentRecord.fromMap', () {
      final p = PaymentRecord.fromMap('pay1', {
        'caseId': 'c1',
        'expenseId': 'e1',
        'payerUserId': 'u1',
        'payeeUserId': 'u2',
        'amount': {'amountMinor': 1000, 'currency': 'USD'},
        'status': 'paid',
        'provider': 'stripe',
        'webhookConfirmedAt': '2026-07-15T12:00:00.000Z',
      });
      expect(p.status, PaymentRecordStatus.paid);
      expect(p.isWebhookConfirmed, isTrue);
      expect(p.amount.amountMinor, 1000);
    });

    test('ConnectedPaymentAccount requires terms for receiving', () {
      final inactive = ConnectedPaymentAccount.fromMap('u1', {
        'status': 'active',
        'provider': 'stripe',
      });
      expect(inactive.canReceivePayments, isFalse);

      final active = ConnectedPaymentAccount.fromMap('u1', {
        'status': 'active',
        'provider': 'stripe',
        'termsAcceptedAt': '2026-07-15T12:00:00.000Z',
      });
      expect(active.canReceivePayments, isTrue);
    });

    test('DisputeReason firestore values are stable', () {
      expect(DisputeReason.alreadyPaid.firestoreValue, 'already_paid');
      expect(DisputeReason.other.firestoreValue, 'other');
    });
  });

  group('payment URLs', () {
    test('checkout URLs are https parentledger.org', () {
      final success = FinancePaymentUrls.checkoutSuccess(
        caseId: 'c',
        expenseId: 'e',
        paymentId: 'p',
      );
      final cancel = FinancePaymentUrls.checkoutCancel(
        caseId: 'c',
        expenseId: 'e',
      );
      expect(success.startsWith('https://parentledger.org/'), isTrue);
      expect(cancel.startsWith('https://parentledger.org/'), isTrue);
    });
  });

  group('production payment gate', () {
    test('sandbox never implies live payments', () {
      final flags = FeatureFlagSet.fromStringMap({
        'payments_sandbox_enabled': true,
        'payments_production_enabled': true,
      });
      expect(flags.livePaymentsAllowed, isFalse);
      expect(flags.paymentsProductionEnabled, isFalse);
    });
  });
}
