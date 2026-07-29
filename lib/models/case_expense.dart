import 'package:cloud_firestore/cloud_firestore.dart';

import '../services/case_expense_service.dart';
import '../services/finance/legacy_money_dual_read.dart';

/// `cases/{caseId}/expenses/{expenseId}` — read-only view of common fields.
///
/// [amount] remains a double for legacy UI. Prefer
/// [LegacyMoneyDualRead.amountMinorFromExpenseMap] for new finance math.
class CaseExpense {
  const CaseExpense({
    required this.id,
    required this.amount,
    required this.description,
    required this.paid,
    required this.status,
    this.receiptUrl,
    this.schemaVersion,
    this.amountMinor,
  });

  final String id;
  final double amount;
  final String description;
  final bool paid;
  final String status;
  final String? receiptUrl;

  /// Present on schema-v1 finance expenses.
  final int? schemaVersion;
  final int? amountMinor;

  static CaseExpense? fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    if (!doc.exists) return null;
    final m = doc.data() ?? {};
    final amountMinor = LegacyMoneyDualRead.amountMinorFromExpenseMap(m);
    final amount = LegacyMoneyDualRead.legacyAmountAsDouble(m);
    return CaseExpense(
      id: doc.id,
      amount: amount,
      description: (m['description'] ?? m['title'] ?? '').toString(),
      paid: m['paid'] == true,
      status: (m['status'] ?? 'unpaid').toString(),
      receiptUrl: CaseExpenseService.receiptImageUrlFrom(m),
      schemaVersion: m['schemaVersion'] as int?,
      amountMinor: amountMinor,
    );
  }
}
