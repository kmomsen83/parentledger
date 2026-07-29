import 'package:flutter/foundation.dart';

import 'expense_split.dart';
import 'finance_enums.dart';
import 'money.dart';

/// Canonical finance expense under `cases/{caseId}/expenses/{expenseId}` (schema v1).
///
/// Does not replace the legacy [CaseExpense] read model; Stage A does not write Firestore.
@immutable
class Expense {
  const Expense({
    required this.id,
    required this.caseId,
    required this.title,
    required this.total,
    required this.purchaseDate,
    required this.category,
    required this.childIds,
    required this.split,
    required this.amountRequested,
    required this.createdByUserId,
    required this.requestStatus,
    required this.settlementStatus,
    required this.createdAt,
    required this.updatedAt,
    this.description,
    this.merchant,
    this.dueDate,
    this.notes,
    this.courtOrderReference,
    this.insuranceReimbursement,
    this.discounts,
    this.credits,
    this.amountAlreadyPaidByRequester,
    this.receiptExceptionReason = ReceiptExceptionReason.none,
    this.receiptExceptionNotes,
    this.recurringScheduleId,
    this.currentRevisionId,
    this.schemaVersion = Expense.currentSchemaVersion,
  });

  static const int currentSchemaVersion = 1;

  final String id;
  final String caseId;
  final String title;
  final String? description;
  final Money total;
  final DateTime purchaseDate;
  final ExpenseCategory category;
  final List<String> childIds;
  final ExpenseSplit split;
  final Money amountRequested;
  final String? merchant;
  final DateTime? dueDate;
  final String? notes;
  final String? courtOrderReference;
  final Money? insuranceReimbursement;
  final Money? discounts;
  final Money? credits;
  final Money? amountAlreadyPaidByRequester;
  final ReceiptExceptionReason receiptExceptionReason;
  final String? receiptExceptionNotes;
  final String? recurringScheduleId;
  final String? currentRevisionId;
  final String createdByUserId;
  final ReimbursementRequestStatus requestStatus;
  final PaymentSettlementStatus settlementStatus;
  final DateTime createdAt;
  final DateTime updatedAt;
  final int schemaVersion;

  Map<String, dynamic> toMap() => {
        'schemaVersion': schemaVersion,
        'caseId': caseId,
        'title': title,
        if (description != null) 'description': description,
        'total': total.toMap(),
        'purchaseDate': purchaseDate.toUtc().toIso8601String(),
        'category': category.firestoreValue,
        'childIds': childIds,
        'split': split.toMap(),
        'amountRequested': amountRequested.toMap(),
        if (merchant != null) 'merchant': merchant,
        if (dueDate != null) 'dueDate': dueDate!.toUtc().toIso8601String(),
        if (notes != null) 'notes': notes,
        if (courtOrderReference != null)
          'courtOrderReference': courtOrderReference,
        if (insuranceReimbursement != null)
          'insuranceReimbursement': insuranceReimbursement!.toMap(),
        if (discounts != null) 'discounts': discounts!.toMap(),
        if (credits != null) 'credits': credits!.toMap(),
        if (amountAlreadyPaidByRequester != null)
          'amountAlreadyPaidByRequester': amountAlreadyPaidByRequester!.toMap(),
        'receiptExceptionReason': receiptExceptionReason.firestoreValue,
        if (receiptExceptionNotes != null)
          'receiptExceptionNotes': receiptExceptionNotes,
        if (recurringScheduleId != null)
          'recurringScheduleId': recurringScheduleId,
        if (currentRevisionId != null) 'currentRevisionId': currentRevisionId,
        'createdByUserId': createdByUserId,
        'requestStatus': requestStatus.firestoreValue,
        'settlementStatus': settlementStatus.firestoreValue,
        'createdAt': createdAt.toUtc().toIso8601String(),
        'updatedAt': updatedAt.toUtc().toIso8601String(),
      };

  factory Expense.fromMap(String id, Map<String, dynamic> map) {
    return Expense(
      id: id,
      caseId: (map['caseId'] ?? '').toString(),
      title: (map['title'] ?? '').toString(),
      description: map['description']?.toString(),
      total: Money.fromMap(Map<String, dynamic>.from(map['total'] as Map)),
      purchaseDate: DateTime.parse(map['purchaseDate'].toString()),
      category: ExpenseCategory.fromFirestore(map['category']),
      childIds: (map['childIds'] as List? ?? const [])
          .map((e) => e.toString())
          .toList(growable: false),
      split: ExpenseSplit.fromMap(
        Map<String, dynamic>.from(map['split'] as Map),
      ),
      amountRequested: Money.fromMap(
        Map<String, dynamic>.from(map['amountRequested'] as Map),
      ),
      merchant: map['merchant']?.toString(),
      dueDate: map['dueDate'] != null
          ? DateTime.parse(map['dueDate'].toString())
          : null,
      notes: map['notes']?.toString(),
      courtOrderReference: map['courtOrderReference']?.toString(),
      insuranceReimbursement: map['insuranceReimbursement'] is Map
          ? Money.fromMap(
              Map<String, dynamic>.from(map['insuranceReimbursement'] as Map),
            )
          : null,
      discounts: map['discounts'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['discounts'] as Map))
          : null,
      credits: map['credits'] is Map
          ? Money.fromMap(Map<String, dynamic>.from(map['credits'] as Map))
          : null,
      amountAlreadyPaidByRequester: map['amountAlreadyPaidByRequester'] is Map
          ? Money.fromMap(
              Map<String, dynamic>.from(
                map['amountAlreadyPaidByRequester'] as Map,
              ),
            )
          : null,
      receiptExceptionReason: ReceiptExceptionReason.fromFirestore(
        map['receiptExceptionReason'],
      ),
      receiptExceptionNotes: map['receiptExceptionNotes']?.toString(),
      recurringScheduleId: map['recurringScheduleId']?.toString(),
      currentRevisionId: map['currentRevisionId']?.toString(),
      createdByUserId: (map['createdByUserId'] ?? '').toString(),
      requestStatus:
          ReimbursementRequestStatus.fromFirestore(map['requestStatus']),
      settlementStatus:
          PaymentSettlementStatus.fromFirestore(map['settlementStatus']),
      createdAt: DateTime.parse(map['createdAt'].toString()),
      updatedAt: DateTime.parse(map['updatedAt'].toString()),
      schemaVersion: map['schemaVersion'] as int? ?? currentSchemaVersion,
    );
  }
}
