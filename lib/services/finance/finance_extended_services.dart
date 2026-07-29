import 'package:cloud_functions/cloud_functions.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../config/feature_flags.dart';
import '../../models/finance/money.dart';

class FinancePaymentService {
  FinancePaymentService._();

  static FirebaseFunctions get _fn =>
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static bool sandboxEnabled(FeatureFlagSet flags) =>
      flags.paymentsSandboxEnabled && !flags.paymentsProductionEnabled;

  static Future<Map<String, dynamic>> startOnboarding({
    required String refreshUrl,
    required String returnUrl,
  }) async {
    final result = await _fn.httpsCallable('startPaymentAccountOnboarding').call({
      'refreshUrl': refreshUrl,
      'returnUrl': returnUrl,
    });
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
  }

  static Future<void> acceptTerms({
    String termsVersion = 'draft-placeholder',
    String privacyVersion = 'draft-placeholder',
  }) async {
    await _fn.httpsCallable('acceptPaymentTerms').call({
      'termsVersion': termsVersion,
      'privacyVersion': privacyVersion,
    });
  }

  static Future<CheckoutSessionResult> createCheckout({
    required String caseId,
    required String expenseId,
    required String successUrl,
    required String cancelUrl,
    required String idempotencyKey,
    int? amountMinor,
  }) async {
    final result = await _fn.httpsCallable('createReimbursementCheckout').call({
      'caseId': caseId,
      'expenseId': expenseId,
      'successUrl': successUrl,
      'cancelUrl': cancelUrl,
      'idempotencyKey': idempotencyKey,
      if (amountMinor != null) 'amountMinor': amountMinor,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return CheckoutSessionResult(
      paymentId: (map['paymentId'] ?? '').toString(),
      checkoutUrl: (map['checkoutUrl'] ?? '').toString(),
      amountMinor: map['amountMinor'] as int? ?? 0,
      currency: (map['currency'] ?? Money.defaultCurrency).toString(),
      deduped: map['deduped'] == true,
    );
  }

  static Future<bool> openCheckoutUrl(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) return false;
    return launchUrl(uri, mode: LaunchMode.externalApplication);
  }
}

class CheckoutSessionResult {
  const CheckoutSessionResult({
    required this.paymentId,
    required this.checkoutUrl,
    required this.amountMinor,
    required this.currency,
    required this.deduped,
  });

  final String paymentId;
  final String checkoutUrl;
  final int amountMinor;
  final String currency;
  final bool deduped;
}

class FinanceDisputeService {
  FinanceDisputeService._();

  static FirebaseFunctions get _fn =>
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static Future<String> openDispute({
    required String caseId,
    required String expenseId,
    required String reason,
    required String statement,
    int? counterAmountMinor,
  }) async {
    final result = await _fn.httpsCallable('openExpenseDispute').call({
      'caseId': caseId,
      'expenseId': expenseId,
      'reason': reason,
      'statement': statement,
      if (counterAmountMinor != null) 'counterAmountMinor': counterAmountMinor,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return (map['disputeId'] ?? '').toString();
  }

  static Future<String> summarizeNeutral({
    required String caseId,
    required String expenseId,
    required String disputeId,
  }) async {
    final result = await _fn.httpsCallable('summarizeDisputeNeutral').call({
      'caseId': caseId,
      'expenseId': expenseId,
      'disputeId': disputeId,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return (map['summary'] ?? '').toString();
  }
}

class FinanceAiAssistService {
  FinanceAiAssistService._();

  static FirebaseFunctions get _fn =>
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static Future<({String original, String suggested, String label})> rewriteNeutral(
    String original,
  ) async {
    final result = await _fn.httpsCallable('rewriteMessageNeutral').call({
      'original': original,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return (
      original: (map['original'] ?? original).toString(),
      suggested: (map['suggested'] ?? '').toString(),
      label: (map['label'] ?? 'Ryno suggestion — review before sending.')
          .toString(),
    );
  }

  /// Ryno receipt verification (vision + claim comparison).
  static Future<Map<String, dynamic>> verifyReceiptWithRyno({
    required String caseId,
    required String expenseId,
    String? documentId,
  }) async {
    final result = await _fn.httpsCallable('analyzeReceiptWithMgeAi').call({
      'caseId': caseId,
      'expenseId': expenseId,
      if (documentId != null) 'documentId': documentId,
    });
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
  }

  @Deprecated('Use verifyReceiptWithRyno')
  static Future<Map<String, dynamic>> analyzeReceiptStub({
    required String caseId,
    required String expenseId,
    String? documentId,
  }) =>
      verifyReceiptWithRyno(
        caseId: caseId,
        expenseId: expenseId,
        documentId: documentId,
      );
}

class FinanceReportService {
  FinanceReportService._();

  static FirebaseFunctions get _fn =>
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static Future<Map<String, dynamic>> exportReport({
    required String caseId,
    String reportType = 'attorney_review_package',
  }) async {
    final result = await _fn.httpsCallable('createFinancialReportExport').call({
      'caseId': caseId,
      'reportType': reportType,
    });
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
  }
}

class FinanceRecurringService {
  FinanceRecurringService._();

  static FirebaseFunctions get _fn =>
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static Future<String> createSchedule({
    required String caseId,
    required String title,
    required int amountMinor,
    required String startDate,
    String cadence = 'monthly',
    String? childId,
    bool autoCreateDraft = true,
  }) async {
    final result = await _fn.httpsCallable('createRecurringExpenseSchedule').call({
      'caseId': caseId,
      'title': title,
      'amountMinor': amountMinor,
      'startDate': startDate,
      'cadence': cadence,
      if (childId != null) 'childId': childId,
      'autoCreateDraft': autoCreateDraft,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return (map['recurringExpenseId'] ?? '').toString();
  }
}
