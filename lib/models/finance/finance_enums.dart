/// Finance domain enums for `cases/{caseId}/expenses` schema v1.
///
/// Request workflow and settlement are intentionally separate so "approved"
/// never silently means "paid".
library;

/// Workflow status of a reimbursement request (not settlement).
enum ReimbursementRequestStatus {
  draft('draft'),
  submitted('submitted'),
  delivered('delivered'),
  viewed('viewed'),
  needsInformation('needs_information'),
  countered('countered'),
  partiallyApproved('partially_approved'),
  approved('approved'),
  declined('declined'),
  disputed('disputed'),
  paymentPending('payment_pending'),
  partiallyPaid('partially_paid'),
  paid('paid'),
  canceled('canceled'),
  refunded('refunded'),
  paymentFailed('payment_failed'),
  chargebackReview('chargeback_review'),
  archived('archived');

  const ReimbursementRequestStatus(this.firestoreValue);
  final String firestoreValue;

  static ReimbursementRequestStatus fromFirestore(Object? raw) {
    final s = raw?.toString() ?? '';
    for (final v in ReimbursementRequestStatus.values) {
      if (v.firestoreValue == s) return v;
    }
    throw FormatException('Unknown ReimbursementRequestStatus: $raw');
  }
}

/// Settlement / money-movement status (independent of approval workflow).
enum PaymentSettlementStatus {
  none('none'),
  paymentPending('payment_pending'),
  partiallyPaid('partially_paid'),
  paid('paid'),
  paymentFailed('payment_failed'),
  refunded('refunded'),
  chargebackReview('chargeback_review');

  const PaymentSettlementStatus(this.firestoreValue);
  final String firestoreValue;

  static PaymentSettlementStatus fromFirestore(Object? raw) {
    final s = raw?.toString() ?? 'none';
    for (final v in PaymentSettlementStatus.values) {
      if (v.firestoreValue == s) return v;
    }
    throw FormatException('Unknown PaymentSettlementStatus: $raw');
  }
}

enum ExpenseCategory {
  medical('medical'),
  dental('dental'),
  vision('vision'),
  pharmacy('pharmacy'),
  therapy('therapy'),
  school('school'),
  tuition('tuition'),
  childcare('childcare'),
  sports('sports'),
  extracurricular('extracurricular'),
  camp('camp'),
  clothing('clothing'),
  food('food'),
  transportation('transportation'),
  travel('travel'),
  insurance('insurance'),
  technology('technology'),
  courtOrderedExpense('court_ordered_expense'),
  other('other');

  const ExpenseCategory(this.firestoreValue);
  final String firestoreValue;

  static ExpenseCategory fromFirestore(Object? raw) {
    final s = raw?.toString() ?? '';
    for (final v in ExpenseCategory.values) {
      if (v.firestoreValue == s) return v;
    }
    return ExpenseCategory.other;
  }
}

enum SplitType {
  fiftyFifty('fifty_fifty'),
  sixtyForty('sixty_forty'),
  seventyThirty('seventy_thirty'),
  customPercentage('custom_percentage'),
  fixedAmount('fixed_amount'),
  courtOrdered('court_ordered'),
  byChild('by_child');

  const SplitType(this.firestoreValue);
  final String firestoreValue;

  static SplitType fromFirestore(Object? raw) {
    final s = raw?.toString() ?? '';
    for (final v in SplitType.values) {
      if (v.firestoreValue == s) return v;
    }
    throw FormatException('Unknown SplitType: $raw');
  }
}

/// Who the percentage / fixed amount applies to for reimbursement.
enum SplitParty {
  /// The parent who created / submitted the expense (typically payee).
  requester('requester'),

  /// The other co-parent (typically payer).
  respondent('respondent');

  const SplitParty(this.firestoreValue);
  final String firestoreValue;

  static SplitParty fromFirestore(Object? raw) {
    final s = raw?.toString() ?? 'requester';
    for (final v in SplitParty.values) {
      if (v.firestoreValue == s) return v;
    }
    return SplitParty.requester;
  }
}

enum ReceiptExceptionReason {
  none('none'),
  receiptUnavailable('receipt_unavailable'),
  recurringCourtOrdered('recurring_court_ordered'),
  schoolIssuedFee('school_issued_fee'),
  insuranceStatementPending('insurance_statement_pending'),
  other('other');

  const ReceiptExceptionReason(this.firestoreValue);
  final String firestoreValue;

  static ReceiptExceptionReason fromFirestore(Object? raw) {
    final s = raw?.toString() ?? 'none';
    for (final v in ReceiptExceptionReason.values) {
      if (v.firestoreValue == s) return v;
    }
    return ReceiptExceptionReason.none;
  }
}

enum ExpenseDocumentKind {
  receipt('receipt'),
  supportingDocument('supporting_document'),
  insuranceStatement('insurance_statement'),
  courtOrderReference('court_order_reference'),
  other('other');

  const ExpenseDocumentKind(this.firestoreValue);
  final String firestoreValue;

  static ExpenseDocumentKind fromFirestore(Object? raw) {
    final s = raw?.toString() ?? 'other';
    for (final v in ExpenseDocumentKind.values) {
      if (v.firestoreValue == s) return v;
    }
    return ExpenseDocumentKind.other;
  }
}

enum MgeAiReviewState {
  aiProcessing('ai_processing'),
  aiReviewReady('ai_review_ready'),
  userConfirmed('user_confirmed'),
  userCorrected('user_corrected'),
  aiUnavailable('ai_unavailable'),
  manualReviewRequired('manual_review_required');

  const MgeAiReviewState(this.firestoreValue);
  final String firestoreValue;

  static MgeAiReviewState fromFirestore(Object? raw) {
    final s = raw?.toString() ?? '';
    for (final v in MgeAiReviewState.values) {
      if (v.firestoreValue == s) return v;
    }
    throw FormatException('Unknown MgeAiReviewState: $raw');
  }
}

enum FinancialTimelineEventType {
  expenseDraftCreated('expense_draft_created'),
  receiptUploaded('receipt_uploaded'),
  receiptAnalyzed('receipt_analyzed'),
  expenseSubmitted('expense_submitted'),
  requestDelivered('request_delivered'),
  requestViewed('request_viewed'),
  questionSubmitted('question_submitted'),
  responseSubmitted('response_submitted'),
  counterofferCreated('counteroffer_created'),
  approvalRecorded('approval_recorded'),
  paymentInitiated('payment_initiated'),
  paymentProcessing('payment_processing'),
  paymentCompleted('payment_completed'),
  partialPaymentCompleted('partial_payment_completed'),
  paymentFailed('payment_failed'),
  refundInitiated('refund_initiated'),
  refundCompleted('refund_completed'),
  disputeOpened('dispute_opened'),
  disputeResponseAdded('dispute_response_added'),
  disputeResolved('dispute_resolved'),
  reportExported('report_exported'),
  revisionCreated('revision_created');

  const FinancialTimelineEventType(this.firestoreValue);
  final String firestoreValue;

  static FinancialTimelineEventType fromFirestore(Object? raw) {
    final s = raw?.toString() ?? '';
    for (final v in FinancialTimelineEventType.values) {
      if (v.firestoreValue == s) return v;
    }
    throw FormatException('Unknown FinancialTimelineEventType: $raw');
  }
}
