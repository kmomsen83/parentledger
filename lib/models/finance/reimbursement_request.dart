import 'package:flutter/foundation.dart';

import 'expense_split.dart';
import 'finance_enums.dart';
import 'money.dart';

/// Reimbursement request linked to an expense under a case.
@immutable
class ReimbursementRequest {
  const ReimbursementRequest({
    required this.id,
    required this.caseId,
    required this.expenseId,
    required this.requesterUserId,
    required this.respondentUserId,
    required this.amountRequested,
    required this.split,
    required this.requestStatus,
    required this.settlementStatus,
    required this.createdAt,
    required this.updatedAt,
    this.approvedAmount,
    this.counterAmount,
    this.remainingBalance,
    this.breakdown,
    this.idempotencyKey,
  });

  static const int schemaVersion = 1;

  final String id;
  final String caseId;
  final String expenseId;
  final String requesterUserId;
  final String respondentUserId;
  final Money amountRequested;
  final Money? approvedAmount;
  final Money? counterAmount;
  final Money? remainingBalance;
  final ExpenseSplit split;
  final SplitBreakdown? breakdown;
  final ReimbursementRequestStatus requestStatus;
  final PaymentSettlementStatus settlementStatus;
  final String? idempotencyKey;
  final DateTime createdAt;
  final DateTime updatedAt;

  Map<String, dynamic> toMap() => {
        'schemaVersion': schemaVersion,
        'caseId': caseId,
        'expenseId': expenseId,
        'requesterUserId': requesterUserId,
        'respondentUserId': respondentUserId,
        'amountRequested': amountRequested.toMap(),
        if (approvedAmount != null) 'approvedAmount': approvedAmount!.toMap(),
        if (counterAmount != null) 'counterAmount': counterAmount!.toMap(),
        if (remainingBalance != null)
          'remainingBalance': remainingBalance!.toMap(),
        'split': split.toMap(),
        if (breakdown != null) 'breakdown': breakdown!.toMap(),
        'requestStatus': requestStatus.firestoreValue,
        'settlementStatus': settlementStatus.firestoreValue,
        if (idempotencyKey != null) 'idempotencyKey': idempotencyKey,
        'createdAt': createdAt.toUtc().toIso8601String(),
        'updatedAt': updatedAt.toUtc().toIso8601String(),
      };

  factory ReimbursementRequest.fromMap(String id, Map<String, dynamic> map) {
    SplitBreakdown? breakdown;
    if (map['breakdown'] is Map) {
      final b = Map<String, dynamic>.from(map['breakdown'] as Map);
      breakdown = SplitBreakdown(
        original: Money.fromMap(
          Map<String, dynamic>.from(b['original'] as Map),
        ),
        insuranceReimbursement: Money.fromMap(
          Map<String, dynamic>.from(b['insuranceReimbursement'] as Map),
        ),
        discounts: Money.fromMap(
          Map<String, dynamic>.from(b['discounts'] as Map),
        ),
        credits: Money.fromMap(
          Map<String, dynamic>.from(b['credits'] as Map),
        ),
        amountAlreadyPaid: Money.fromMap(
          Map<String, dynamic>.from(b['amountAlreadyPaid'] as Map),
        ),
        eligibleShared: Money.fromMap(
          Map<String, dynamic>.from(b['eligibleShared'] as Map),
        ),
        requestedPercent: b['requestedPercent'] as int?,
        finalReimbursementRequested: Money.fromMap(
          Map<String, dynamic>.from(b['finalReimbursementRequested'] as Map),
        ),
        currency: (b['currency'] ?? Money.defaultCurrency).toString(),
      );
    }

    return ReimbursementRequest(
      id: id,
      caseId: (map['caseId'] ?? '').toString(),
      expenseId: (map['expenseId'] ?? '').toString(),
      requesterUserId: (map['requesterUserId'] ?? '').toString(),
      respondentUserId: (map['respondentUserId'] ?? '').toString(),
      amountRequested: Money.fromMap(
        Map<String, dynamic>.from(map['amountRequested'] as Map),
      ),
      approvedAmount: map['approvedAmount'] is Map
          ? Money.fromMap(
              Map<String, dynamic>.from(map['approvedAmount'] as Map),
            )
          : null,
      counterAmount: map['counterAmount'] is Map
          ? Money.fromMap(
              Map<String, dynamic>.from(map['counterAmount'] as Map),
            )
          : null,
      remainingBalance: map['remainingBalance'] is Map
          ? Money.fromMap(
              Map<String, dynamic>.from(map['remainingBalance'] as Map),
            )
          : null,
      split: ExpenseSplit.fromMap(
        Map<String, dynamic>.from(map['split'] as Map),
      ),
      breakdown: breakdown,
      requestStatus:
          ReimbursementRequestStatus.fromFirestore(map['requestStatus']),
      settlementStatus:
          PaymentSettlementStatus.fromFirestore(map['settlementStatus']),
      idempotencyKey: map['idempotencyKey']?.toString(),
      createdAt: DateTime.parse(map['createdAt'].toString()),
      updatedAt: DateTime.parse(map['updatedAt'].toString()),
    );
  }
}
