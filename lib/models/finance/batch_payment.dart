import 'package:flutter/foundation.dart';

import 'money.dart';

enum BatchPaymentStatus {
  draft('draft', 'Draft'),
  reserved('reserved', 'Reserved'),
  awaitingPayment('awaiting_payment', 'Awaiting payment'),
  processing('processing', 'Processing'),
  paid('paid', 'Paid'),
  partiallyAllocated('partially_allocated', 'Partially allocated'),
  failed('failed', 'Failed'),
  canceled('canceled', 'Canceled'),
  refunded('refunded', 'Refunded'),
  partiallyRefunded('partially_refunded', 'Partially refunded'),
  disputed('disputed', 'Disputed'),
  reconciliationRequired('reconciliation_required', 'Needs reconciliation');

  const BatchPaymentStatus(this.firestoreValue, this.label);
  final String firestoreValue;
  final String label;

  static BatchPaymentStatus fromFirestore(Object? raw) {
    final s = raw?.toString() ?? 'draft';
    for (final v in BatchPaymentStatus.values) {
      if (v.firestoreValue == s) return v;
    }
    return BatchPaymentStatus.draft;
  }
}

@immutable
class EligibleBatchExpense {
  const EligibleBatchExpense({
    required this.expenseId,
    required this.title,
    required this.currency,
    required this.originalExpenseAmountMinor,
    required this.payerShareMinor,
    required this.amountPreviouslyPaidMinor,
    required this.remainingBalanceMinor,
    required this.payeeUserId,
    required this.requestStatus,
    this.receiptId,
    this.childId,
    this.category,
    this.dueDate,
    this.hasReceipt = false,
  });

  final String expenseId;
  final String title;
  final String currency;
  final int originalExpenseAmountMinor;
  final int payerShareMinor;
  final int amountPreviouslyPaidMinor;
  final int remainingBalanceMinor;
  final String payeeUserId;
  final String requestStatus;
  final String? receiptId;
  final String? childId;
  final String? category;
  final String? dueDate;
  final bool hasReceipt;

  Money get remaining =>
      Money(amountMinor: remainingBalanceMinor, currency: currency);

  factory EligibleBatchExpense.fromMap(Map<String, dynamic> map) {
    return EligibleBatchExpense(
      expenseId: (map['expenseId'] ?? '').toString(),
      title: (map['title'] ?? 'Expense').toString(),
      currency: (map['currency'] ?? Money.defaultCurrency).toString(),
      originalExpenseAmountMinor:
          map['originalExpenseAmountMinor'] as int? ?? 0,
      payerShareMinor: map['payerShareMinor'] as int? ?? 0,
      amountPreviouslyPaidMinor:
          map['amountPreviouslyPaidMinor'] as int? ?? 0,
      remainingBalanceMinor: map['remainingBalanceMinor'] as int? ?? 0,
      payeeUserId: (map['payeeUserId'] ?? '').toString(),
      requestStatus: (map['requestStatus'] ?? '').toString(),
      receiptId: map['receiptId']?.toString(),
      childId: map['childId']?.toString(),
      category: map['category']?.toString(),
      dueDate: map['dueDate']?.toString(),
      hasReceipt: map['hasReceipt'] == true,
    );
  }
}

@immutable
class BatchAllocationLine {
  const BatchAllocationLine({
    required this.expenseId,
    required this.amountAllocatedMinor,
    this.title,
    this.remainingBalanceMinor,
    this.childId,
    this.category,
    this.dueDate,
    this.hasReceipt = false,
  });

  final String expenseId;
  final int amountAllocatedMinor;
  final String? title;
  final int? remainingBalanceMinor;
  final String? childId;
  final String? category;
  final String? dueDate;
  final bool hasReceipt;

  factory BatchAllocationLine.fromMap(Map<String, dynamic> map) {
    return BatchAllocationLine(
      expenseId: (map['expenseId'] ?? '').toString(),
      amountAllocatedMinor: map['amountAllocatedMinor'] as int? ?? 0,
      title: map['title']?.toString(),
      remainingBalanceMinor: map['remainingBalanceMinor'] as int?,
      childId: map['childId']?.toString(),
      category: map['category']?.toString(),
      dueDate: map['dueDate']?.toString(),
      hasReceipt: map['hasReceipt'] == true,
    );
  }
}

@immutable
class BatchPaymentDraft {
  const BatchPaymentDraft({
    required this.batchPaymentId,
    required this.status,
    required this.currency,
    required this.subtotalMinor,
    required this.processingFeeMinor,
    required this.totalChargedMinor,
    required this.recipientUserId,
    required this.selectedExpenseCount,
    required this.allocations,
    this.confirmationNumber,
    this.removed = const [],
    this.checkoutUrl,
  });

  final String batchPaymentId;
  final BatchPaymentStatus status;
  final String currency;
  final int subtotalMinor;
  final int processingFeeMinor;
  final int totalChargedMinor;
  final String recipientUserId;
  final int selectedExpenseCount;
  final List<BatchAllocationLine> allocations;
  final String? confirmationNumber;
  final List<Map<String, dynamic>> removed;
  final String? checkoutUrl;

  factory BatchPaymentDraft.fromMap(Map<String, dynamic> map) {
    final allocs = (map['allocations'] as List? ?? [])
        .map((e) => BatchAllocationLine.fromMap(
              Map<String, dynamic>.from(e as Map),
            ))
        .toList();
    final removed = (map['removed'] as List? ?? [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();
    return BatchPaymentDraft(
      batchPaymentId: (map['batchPaymentId'] ?? '').toString(),
      status: BatchPaymentStatus.fromFirestore(map['status']),
      currency: (map['currency'] ?? Money.defaultCurrency).toString(),
      subtotalMinor: map['subtotalMinor'] as int? ?? 0,
      processingFeeMinor: map['processingFeeMinor'] as int? ?? 0,
      totalChargedMinor: map['totalChargedMinor'] as int? ?? 0,
      recipientUserId: (map['recipientUserId'] ?? '').toString(),
      selectedExpenseCount: map['selectedExpenseCount'] as int? ?? allocs.length,
      allocations: allocs,
      confirmationNumber: map['confirmationNumber']?.toString(),
      removed: removed,
      checkoutUrl: map['checkoutUrl']?.toString() ??
          map['providerCheckoutSessionId']?.toString(),
    );
  }
}
