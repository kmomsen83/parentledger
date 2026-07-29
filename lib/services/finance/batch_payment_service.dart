import 'package:cloud_functions/cloud_functions.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../config/feature_flags.dart';
import '../../models/finance/batch_payment.dart';
import '../../models/finance/money.dart';

/// Client for batch receipt payment Cloud Functions.
class BatchPaymentService {
  BatchPaymentService._();

  static FirebaseFunctions get _fn =>
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static bool isEnabled(FeatureFlagSet flags) =>
      flags.isEnabled(FeatureFlag.batchReceiptPaymentsV1);

  static bool rynoAssistantEnabled(FeatureFlagSet flags) =>
      flags.isEnabled(FeatureFlag.rynoBatchPaymentAssistantV1) &&
      isEnabled(flags);

  static Future<List<EligibleBatchExpense>> listEligible({
    required String caseId,
    int limit = 50,
  }) async {
    final result = await _fn.httpsCallable('listEligibleBatchExpenses').call({
      'caseId': caseId,
      'limit': limit,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    final list = (map['eligible'] as List? ?? [])
        .map(
          (e) => EligibleBatchExpense.fromMap(
            Map<String, dynamic>.from(e as Map),
          ),
        )
        .toList();
    return list;
  }

  static Future<BatchPaymentDraft> createDraft({
    required String caseId,
    required List<Map<String, dynamic>> lines,
    required String idempotencyKey,
    bool rynoAssisted = false,
    String source = 'app',
  }) async {
    final result = await _fn.httpsCallable('createBatchPaymentDraft').call({
      'caseId': caseId,
      'lines': lines,
      'idempotencyKey': idempotencyKey,
      'rynoAssisted': rynoAssisted,
      'source': source,
    });
    return BatchPaymentDraft.fromMap(
      Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ?? {},
      ),
    );
  }

  static Future<BatchPaymentDraft> getDraft({
    required String caseId,
    required String batchPaymentId,
  }) async {
    final result = await _fn.httpsCallable('getBatchPaymentDraft').call({
      'caseId': caseId,
      'batchPaymentId': batchPaymentId,
    });
    return BatchPaymentDraft.fromMap(
      Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ?? {},
      ),
    );
  }

  static Future<void> updateLine({
    required String caseId,
    required String batchPaymentId,
    required String expenseId,
    String op = 'set',
    int? amountAllocatedMinor,
  }) async {
    await _fn.httpsCallable('updateBatchPaymentDraftLines').call({
      'caseId': caseId,
      'batchPaymentId': batchPaymentId,
      'expenseId': expenseId,
      'op': op,
      if (amountAllocatedMinor != null)
        'amountAllocatedMinor': amountAllocatedMinor,
    });
  }

  static Future<BatchCheckoutResult> confirmCheckout({
    required String caseId,
    required String batchPaymentId,
    required String successUrl,
    required String cancelUrl,
    required int expectedTotalMinor,
  }) async {
    final result =
        await _fn.httpsCallable('confirmBatchPaymentCheckout').call({
      'caseId': caseId,
      'batchPaymentId': batchPaymentId,
      'successUrl': successUrl,
      'cancelUrl': cancelUrl,
      'expectedTotalMinor': expectedTotalMinor,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return BatchCheckoutResult(
      batchPaymentId: (map['batchPaymentId'] ?? batchPaymentId).toString(),
      checkoutUrl: (map['checkoutUrl'] ?? '').toString(),
      amountMinor: map['amountMinor'] as int? ?? 0,
      currency: (map['currency'] ?? Money.defaultCurrency).toString(),
      confirmationNumber: map['confirmationNumber']?.toString(),
      selectedExpenseCount: map['selectedExpenseCount'] as int? ?? 0,
      deduped: map['deduped'] == true,
      removed: (map['removed'] as List? ?? [])
          .map((e) => Map<String, dynamic>.from(e as Map))
          .toList(),
    );
  }

  static Future<void> cancel({
    required String caseId,
    required String batchPaymentId,
  }) async {
    await _fn.httpsCallable('cancelBatchPayment').call({
      'caseId': caseId,
      'batchPaymentId': batchPaymentId,
    });
  }

  static Future<Map<String, dynamic>> generateExport({
    required String caseId,
    required String batchPaymentId,
  }) async {
    final result = await _fn.httpsCallable('generateBatchPaymentExport').call({
      'caseId': caseId,
      'batchPaymentId': batchPaymentId,
    });
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
  }

  static Future<List<Map<String, dynamic>>> listPast({
    required String caseId,
    int limit = 20,
  }) async {
    final result = await _fn.httpsCallable('listBatchPayments').call({
      'caseId': caseId,
      'limit': limit,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ?? {},
    );
    return (map['items'] as List? ?? [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();
  }

  static Future<bool> openCheckoutUrl(String url) async {
    final uri = Uri.tryParse(url);
    if (uri == null) return false;
    return launchUrl(uri, mode: LaunchMode.externalApplication);
  }
}

class BatchCheckoutResult {
  const BatchCheckoutResult({
    required this.batchPaymentId,
    required this.checkoutUrl,
    required this.amountMinor,
    required this.currency,
    required this.selectedExpenseCount,
    this.confirmationNumber,
    this.deduped = false,
    this.removed = const [],
  });

  final String batchPaymentId;
  final String checkoutUrl;
  final int amountMinor;
  final String currency;
  final int selectedExpenseCount;
  final String? confirmationNumber;
  final bool deduped;
  final List<Map<String, dynamic>> removed;
}
