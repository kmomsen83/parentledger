import 'package:cloud_functions/cloud_functions.dart';

import '../../config/feature_flags.dart';
import '../../models/finance/expense_split.dart';
import '../../models/finance/finance_enums.dart';
import '../../models/finance/money.dart';
import 'finance_receipt_upload_service.dart';
import 'split_calculation_engine.dart';

/// Client API for schema-v1 finance expenses (Cloud Functions).
///
/// Existing [CaseExpenseService] / UI remain on `createCaseExpense` until Stage C.
class FinanceExpenseService {
  FinanceExpenseService._();

  static FirebaseFunctions get _functions =>
      FirebaseFunctions.instanceFor(region: 'us-central1');

  /// Local gate mirroring server `financial_expenses_enabled` (defaults off).
  static bool isClientEnabled(FeatureFlagSet flags) =>
      flags.financialExpensesEnabled;

  /// Creates a finance expense when the feature flag is enabled server-side.
  static Future<CreateFinanceExpenseResult> createExpense({
    required String caseId,
    required String title,
    required Money total,
    required DateTime purchaseDate,
    required ExpenseCategory category,
    required ExpenseSplit split,
    required List<String> childIds,
    String? description,
    String? merchant,
    String? notes,
    String? courtOrderReference,
    DateTime? dueDate,
    Money? insuranceReimbursement,
    Money? discounts,
    Money? credits,
    Money? amountAlreadyPaidByRequester,
    ReceiptExceptionReason receiptExceptionReason = ReceiptExceptionReason.none,
    String? receiptExceptionNotes,
    bool submit = false,
    String? idempotencyKey,
  }) async {
    // Client-side pre-validation (server recalculates authoritatively).
    const SplitCalculationEngine().calculate(
      original: total,
      split: split,
      insuranceReimbursement: insuranceReimbursement,
      discounts: discounts,
      credits: credits,
      amountAlreadyPaid: amountAlreadyPaidByRequester,
    );

    final callable = _functions.httpsCallable('createFinanceExpense');
    final result = await callable.call(<String, dynamic>{
      'caseId': caseId,
      'title': title,
      if (description != null) 'description': description,
      'total': total.toMap(),
      'purchaseDate': purchaseDate.toUtc().toIso8601String(),
      'category': category.firestoreValue,
      'childIds': childIds,
      'split': split.toMap(),
      if (merchant != null) 'merchant': merchant,
      if (notes != null) 'notes': notes,
      if (courtOrderReference != null)
        'courtOrderReference': courtOrderReference,
      if (dueDate != null) 'dueDate': dueDate.toUtc().toIso8601String(),
      if (insuranceReimbursement != null)
        'insuranceReimbursement': insuranceReimbursement.toMap(),
      if (discounts != null) 'discounts': discounts.toMap(),
      if (credits != null) 'credits': credits.toMap(),
      if (amountAlreadyPaidByRequester != null)
        'amountAlreadyPaidByRequester': amountAlreadyPaidByRequester.toMap(),
      // Receipts are mandatory — never send exception bypasses.
      'receiptExceptionReason': ReceiptExceptionReason.none.firestoreValue,
      // Always create as draft; call [submitExpense] after receipt upload.
      'submit': false,
      if (idempotencyKey != null) 'idempotencyKey': idempotencyKey,
    });

    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
    final expenseId = (map['expenseId'] ?? '').toString();
    if (expenseId.isEmpty) {
      throw StateError('createFinanceExpense did not return expenseId');
    }
    return CreateFinanceExpenseResult(
      expenseId: expenseId,
      reimbursementRequestId: (map['reimbursementRequestId'] ?? '').toString(),
      amountRequestedMinor: map['amountRequestedMinor'] as int? ?? 0,
      currency: (map['currency'] ?? Money.defaultCurrency).toString(),
      requestStatus: (map['requestStatus'] ?? 'draft').toString(),
      deduped: map['deduped'] == true,
    );
  }

  /// Uploads a file then registers it via [attachFinanceExpenseDocument].
  static Future<String> uploadAndAttachDocument({
    required String caseId,
    required String expenseId,
    required FinanceReceiptUploadResult upload,
  }) async {
    final callable = _functions.httpsCallable('attachFinanceExpenseDocument');
    final result = await callable.call(<String, dynamic>{
      'caseId': caseId,
      'expenseId': expenseId,
      'storagePath': upload.storagePath,
      'contentType': upload.contentType,
      'fileName': upload.fileName,
      'kind': upload.kind.firestoreValue,
      'downloadUrl': upload.downloadUrl,
      'byteSize': upload.byteSize,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
    final documentId = (map['documentId'] ?? '').toString();
    if (documentId.isEmpty) {
      throw StateError(
          'attachFinanceExpenseDocument did not return documentId');
    }
    return documentId;
  }

  static Future<ReviseFinanceExpenseResult> reviseExpense({
    required String caseId,
    required String expenseId,
    required Map<String, dynamic> patch,
    String? changeSummary,
  }) async {
    final callable = _functions.httpsCallable('reviseFinanceExpense');
    final result = await callable.call(<String, dynamic>{
      'caseId': caseId,
      'expenseId': expenseId,
      'patch': patch,
      if (changeSummary != null) 'changeSummary': changeSummary,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
    return ReviseFinanceExpenseResult(
      revisionId: (map['revisionId'] ?? '').toString(),
      revisionNumber: map['revisionNumber'] as int? ?? 0,
      amountRequestedMinor: map['amountRequestedMinor'] as int? ?? 0,
    );
  }

  /// Submits a draft reimbursement request. Requires a receipt already attached.
  static Future<void> submitExpense({
    required String caseId,
    required String expenseId,
  }) async {
    final callable = _functions.httpsCallable('submitFinanceExpense');
    await callable.call(<String, dynamic>{
      'caseId': caseId,
      'expenseId': expenseId,
    });
  }

  static Future<void> markViewed({
    required String caseId,
    required String expenseId,
  }) async {
    final callable = _functions.httpsCallable('markFinanceExpenseViewed');
    await callable.call(<String, dynamic>{
      'caseId': caseId,
      'expenseId': expenseId,
    });
  }

  static Future<ReviewFinanceExpenseResult> review({
    required String caseId,
    required String expenseId,
    required FinanceReviewAction action,
    int? amountMinor,
    String? note,
  }) async {
    final callable = _functions.httpsCallable('reviewFinanceExpense');
    final result = await callable.call(<String, dynamic>{
      'caseId': caseId,
      'expenseId': expenseId,
      'action': action.apiValue,
      if (amountMinor != null) 'amountMinor': amountMinor,
      if (note != null) 'note': note,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
    return ReviewFinanceExpenseResult(
      requestStatus: (map['requestStatus'] ?? '').toString(),
      action: (map['action'] ?? action.apiValue).toString(),
    );
  }
}

enum FinanceReviewAction {
  approve('approve'),
  partialApprove('partial_approve'),
  counter('counter'),
  decline('decline'),
  askQuestion('ask_question');

  const FinanceReviewAction(this.apiValue);
  final String apiValue;
}

class CreateFinanceExpenseResult {
  const CreateFinanceExpenseResult({
    required this.expenseId,
    required this.reimbursementRequestId,
    required this.amountRequestedMinor,
    required this.currency,
    required this.requestStatus,
    required this.deduped,
  });

  final String expenseId;
  final String reimbursementRequestId;
  final int amountRequestedMinor;
  final String currency;
  final String requestStatus;
  final bool deduped;
}

class ReviseFinanceExpenseResult {
  const ReviseFinanceExpenseResult({
    required this.revisionId,
    required this.revisionNumber,
    required this.amountRequestedMinor,
  });

  final String revisionId;
  final int revisionNumber;
  final int amountRequestedMinor;
}

class ReviewFinanceExpenseResult {
  const ReviewFinanceExpenseResult({
    required this.requestStatus,
    required this.action,
  });

  final String requestStatus;
  final String action;
}
