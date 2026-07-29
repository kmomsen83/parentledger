/// HTTPS return URLs for Stripe Connect / Checkout (must be https).
class FinancePaymentUrls {
  FinancePaymentUrls._();

  static const String _origin = 'https://parentledger.org';

  static String onboardingReturn({required String userId}) =>
      '$_origin/finance/payments/return?uid=$userId';

  static String onboardingRefresh({required String userId}) =>
      '$_origin/finance/payments/refresh?uid=$userId';

  static String checkoutSuccess({
    required String caseId,
    required String expenseId,
    required String paymentId,
  }) =>
      '$_origin/finance/payments/success'
      '?caseId=$caseId&expenseId=$expenseId&paymentId=$paymentId';

  static String checkoutCancel({
    required String caseId,
    required String expenseId,
  }) =>
      '$_origin/finance/payments/cancel'
      '?caseId=$caseId&expenseId=$expenseId';

  static String batchCheckoutSuccess({
    required String caseId,
    required String batchPaymentId,
  }) =>
      '$_origin/finance/payments/batch/success'
      '?caseId=$caseId&batchPaymentId=$batchPaymentId';

  static String batchCheckoutCancel({
    required String caseId,
    required String batchPaymentId,
  }) =>
      '$_origin/finance/payments/batch/cancel'
      '?caseId=$caseId&batchPaymentId=$batchPaymentId';
}
