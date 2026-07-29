import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../design/design.dart';
import '../../providers/case_context.dart';
import '../../services/case_expense_service.dart';
import '../../services/finance/batch_payment_service.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/legacy_money_dual_read.dart';
import '../widgets/empty_state_panel.dart';
import 'batch_payment_selection_screen.dart';
import 'create_finance_expense_screen.dart';
import 'finance_expense_detail_screen.dart';
import 'financial_settings_screen.dart';

/// Feature-flagged expenses hub — lists all case expenses; opens v1 detail when schemaVersion==1.
class FinanceExpensesHubScreen extends StatelessWidget {
  const FinanceExpensesHubScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final session = context.watch<CaseContext>();
    final caseId = session.caseId;
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Expenses'),
        backgroundColor: PLDesign.surface,
        actions: [
          IconButton(
            tooltip: 'Financial settings',
            icon: const Icon(Icons.settings_outlined),
            onPressed: () {
              Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const FinancialSettingsScreen(),
                ),
              );
            },
          ),
          FutureBuilder(
            future: FeatureFlagsService.instance.fetchOnce(),
            builder: (context, snap) {
              final flags = snap.data;
              if (flags == null ||
                  !BatchPaymentService.isEnabled(flags)) {
                return const SizedBox.shrink();
              }
              return IconButton(
                tooltip: 'Pay multiple receipts',
                icon: const Icon(Icons.payments_outlined),
                onPressed: () {
                  Navigator.push(
                    context,
                    MaterialPageRoute(
                      builder: (_) => const BatchPaymentSelectionScreen(),
                    ),
                  );
                },
              );
            },
          ),
          IconButton(
            tooltip: 'Add expense',
            icon: const Icon(Icons.add),
            onPressed: () {
              Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const CreateFinanceExpenseScreen(),
                ),
              );
            },
          ),
        ],
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: caseId == null
            ? const Center(child: Text('No active case'))
            : StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
                stream: CaseExpenseService.watchExpenses(caseId),
                builder: (context, snap) {
                  if (snap.hasError) {
                    return Center(child: Text('Error: ${snap.error}'));
                  }
                  if (!snap.hasData) {
                    return const Center(child: CircularProgressIndicator());
                  }
                  final docs = snap.data!.docs;
                  if (docs.isEmpty) {
                    return Padding(
                      padding: const EdgeInsets.all(16),
                      child: EmptyStatePanel(
                        icon: Icons.receipt_long_outlined,
                        title: 'No expenses yet',
                        message:
                            'Create a shared expense and send a reimbursement request.',
                        actionLabel: 'Create expense',
                        onAction: () {
                          Navigator.push(
                            context,
                            MaterialPageRoute(
                              builder: (_) =>
                                  const CreateFinanceExpenseScreen(),
                            ),
                          );
                        },
                      ),
                    );
                  }
                  final uid = FirebaseAuth.instance.currentUser?.uid;
                  return ListView.separated(
                    padding: const EdgeInsets.all(16),
                    itemCount: docs.length,
                    separatorBuilder: (_, __) => const SizedBox(height: 10),
                    itemBuilder: (context, i) {
                      final doc = docs[i];
                      final m = doc.data();
                      final title =
                          (m['title'] ?? m['description'] ?? 'Expense')
                              .toString();
                      final money = LegacyMoneyDualRead.moneyFromExpenseMap(m);
                      final requestStatus =
                          (m['requestStatus'] ?? m['status'] ?? 'unpaid')
                              .toString();
                      final schema = m['schemaVersion'] as int? ?? 0;
                      final createdBy =
                          (m['createdByUserId'] ?? m['createdBy'] ?? '')
                              .toString();
                      final mine = uid != null && createdBy == uid;
                      return Material(
                        color: PLDesign.card,
                        borderRadius: BorderRadius.circular(14),
                        child: InkWell(
                          borderRadius: BorderRadius.circular(14),
                          onTap: () {
                            Navigator.push(
                              context,
                              MaterialPageRoute(
                                builder: (_) => FinanceExpenseDetailScreen(
                                  expenseId: doc.id,
                                ),
                              ),
                            );
                          },
                          child: Padding(
                            padding: const EdgeInsets.all(14),
                            child: Row(
                              children: [
                                Expanded(
                                  child: Column(
                                    crossAxisAlignment:
                                        CrossAxisAlignment.start,
                                    children: [
                                      Text(title, style: PLDesign.sectionTitle),
                                      const SizedBox(height: 4),
                                      Text(
                                        money == null
                                            ? requestStatus
                                            : '\$${money.formatMajor()} · $requestStatus'
                                                '${schema >= 1 ? '' : ' (legacy)'}'
                                                '${mine ? ' · you' : ''}',
                                        style: PLDesign.caption,
                                      ),
                                    ],
                                  ),
                                ),
                                const Icon(Icons.chevron_right,
                                    color: PLDesign.textMuted),
                              ],
                            ),
                          ),
                        ),
                      );
                    },
                  );
                },
              ),
      ),
    );
  }
}
