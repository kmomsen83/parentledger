import 'package:flutter/foundation.dart';

import 'money.dart';

enum PaymentRecordStatus {
  checkoutCreated('checkout_created'),
  processing('processing'),
  paid('paid'),
  failed('failed'),
  refunded('refunded'),
  chargebackReview('chargeback_review');

  const PaymentRecordStatus(this.firestoreValue);
  final String firestoreValue;

  static PaymentRecordStatus fromFirestore(Object? raw) {
    final s = raw?.toString() ?? '';
    for (final v in PaymentRecordStatus.values) {
      if (v.firestoreValue == s) return v;
    }
    return PaymentRecordStatus.checkoutCreated;
  }
}

@immutable
class PaymentRecord {
  const PaymentRecord({
    required this.id,
    required this.caseId,
    required this.expenseId,
    required this.payerUserId,
    required this.payeeUserId,
    required this.amount,
    required this.status,
    required this.provider,
    this.providerPaymentId,
    this.checkoutUrl,
    this.webhookConfirmedAt,
    this.paidAt,
  });

  final String id;
  final String caseId;
  final String expenseId;
  final String payerUserId;
  final String payeeUserId;
  final Money amount;
  final PaymentRecordStatus status;
  final String provider;
  final String? providerPaymentId;
  final String? checkoutUrl;
  final DateTime? webhookConfirmedAt;
  final DateTime? paidAt;

  bool get isWebhookConfirmed => webhookConfirmedAt != null;

  factory PaymentRecord.fromMap(String id, Map<String, dynamic> map) {
    return PaymentRecord(
      id: id,
      caseId: (map['caseId'] ?? '').toString(),
      expenseId: (map['expenseId'] ?? '').toString(),
      payerUserId: (map['payerUserId'] ?? '').toString(),
      payeeUserId: (map['payeeUserId'] ?? '').toString(),
      amount: Money.fromMap(Map<String, dynamic>.from(map['amount'] as Map)),
      status: PaymentRecordStatus.fromFirestore(map['status']),
      provider: (map['provider'] ?? 'stripe').toString(),
      providerPaymentId: map['providerPaymentId']?.toString(),
      checkoutUrl: map['checkoutUrl']?.toString(),
      webhookConfirmedAt: map['webhookConfirmedAt'] != null
          ? DateTime.tryParse(map['webhookConfirmedAt'].toString())
          : null,
      paidAt: map['paidAt'] != null
          ? DateTime.tryParse(map['paidAt'].toString())
          : null,
    );
  }
}

enum ConnectedAccountStatus {
  notStarted('not_started'),
  onboarding('onboarding'),
  restricted('restricted'),
  active('active'),
  disabled('disabled');

  const ConnectedAccountStatus(this.firestoreValue);
  final String firestoreValue;

  static ConnectedAccountStatus fromFirestore(Object? raw) {
    final s = raw?.toString() ?? 'not_started';
    for (final v in ConnectedAccountStatus.values) {
      if (v.firestoreValue == s) return v;
    }
    return ConnectedAccountStatus.notStarted;
  }
}

@immutable
class ConnectedPaymentAccount {
  const ConnectedPaymentAccount({
    required this.userId,
    required this.provider,
    required this.status,
    this.providerAccountId,
    this.termsAcceptedAt,
    this.privacyAcceptedAt,
  });

  final String userId;
  final String provider;
  final ConnectedAccountStatus status;
  final String? providerAccountId;
  final DateTime? termsAcceptedAt;
  final DateTime? privacyAcceptedAt;

  bool get canReceivePayments =>
      status == ConnectedAccountStatus.active && termsAcceptedAt != null;

  factory ConnectedPaymentAccount.fromMap(
    String userId,
    Map<String, dynamic> map,
  ) {
    return ConnectedPaymentAccount(
      userId: userId,
      provider: (map['provider'] ?? 'stripe').toString(),
      status: ConnectedAccountStatus.fromFirestore(map['status']),
      providerAccountId: map['providerAccountId']?.toString(),
      termsAcceptedAt: map['termsAcceptedAt'] != null
          ? DateTime.tryParse(map['termsAcceptedAt'].toString())
          : null,
      privacyAcceptedAt: map['privacyAcceptedAt'] != null
          ? DateTime.tryParse(map['privacyAcceptedAt'].toString())
          : null,
    );
  }
}

enum DisputeReason {
  incorrectAmount('incorrect_amount'),
  receiptDoesNotMatch('receipt_does_not_match'),
  expenseNotAgreedUpon('expense_not_agreed_upon'),
  incorrectSplit('incorrect_split'),
  duplicateRequest('duplicate_request'),
  alreadyPaid('already_paid'),
  wrongChild('wrong_child'),
  insuranceReimbursementMissing('insurance_reimbursement_missing'),
  courtOrderDisagreement('court_order_disagreement'),
  other('other');

  const DisputeReason(this.firestoreValue);
  final String firestoreValue;
}

@immutable
class ExpenseDispute {
  const ExpenseDispute({
    required this.id,
    required this.caseId,
    required this.expenseId,
    required this.openedByUserId,
    required this.reason,
    required this.statement,
    required this.status,
    this.counterAmount,
  });

  final String id;
  final String caseId;
  final String expenseId;
  final String openedByUserId;
  final String reason;
  final String statement;
  final String status;
  final Money? counterAmount;

  factory ExpenseDispute.fromMap(String id, Map<String, dynamic> map) {
    return ExpenseDispute(
      id: id,
      caseId: (map['caseId'] ?? '').toString(),
      expenseId: (map['expenseId'] ?? '').toString(),
      openedByUserId: (map['openedByUserId'] ?? '').toString(),
      reason: (map['reason'] ?? '').toString(),
      statement: (map['statement'] ?? '').toString(),
      status: (map['status'] ?? 'open').toString(),
      counterAmount: map['counterAmount'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['counterAmount'] as Map))
          : null,
    );
  }
}
