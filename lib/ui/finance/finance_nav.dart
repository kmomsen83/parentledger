import 'package:flutter/material.dart';
import 'package:provider/provider.dart';

import '../../providers/case_context.dart';
import '../../services/finance/batch_payment_service.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/finance_expense_service.dart';
import '../expenses_list_screen.dart';
import '../submit_expense_screen.dart';
import 'batch_payment_selection_screen.dart';
import 'create_finance_expense_screen.dart';
import 'finance_expense_detail_screen.dart';
import 'finance_expenses_hub_screen.dart';
import 'financial_settings_screen.dart';

/// Feature-flagged navigation helpers. Legacy screens remain the default.
class FinanceNav {
  FinanceNav._();

  static Future<bool> _financeEnabled() async {
    FeatureFlagsService.instance.ensureStarted();
    final flags = await FeatureFlagsService.instance.fetchOnce();
    return FinanceExpenseService.isClientEnabled(flags);
  }

  static Future<void> openCreateExpense(BuildContext context) async {
    final session = context.read<CaseContext>();
    final caseId = session.caseId;
    if (caseId == null) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Link your case to add expenses.')),
      );
      return;
    }
    // Free parents get limited expense create (SubscriptionLimits.freeMaxExpenses);
    // create screens enforce the cap and show upgrade when exceeded.

    final financeOn = await _financeEnabled();
    if (!context.mounted) return;
    if (financeOn) {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const CreateFinanceExpenseScreen()),
      );
    } else {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const SubmitExpenseScreen()),
      );
    }
  }

  static Future<void> openExpensesHub(BuildContext context) async {
    // Free parents can list/view expenses; create path enforces free-tier caps.
    final financeOn = await _financeEnabled();
    if (!context.mounted) return;
    if (financeOn) {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const FinanceExpensesHubScreen()),
      );
    } else {
      await Navigator.push(
        context,
        MaterialPageRoute(builder: (_) => const ExpensesListScreen()),
      );
    }
  }

  static Future<void> openExpenseDetail(
    BuildContext context, {
    required String expenseId,
  }) async {
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => FinanceExpenseDetailScreen(expenseId: expenseId),
      ),
    );
  }

  static Future<void> openFinancialSettings(BuildContext context) async {
    final financeOn = await _financeEnabled();
    if (!context.mounted) return;
    if (!financeOn) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Financial features are not enabled.')),
      );
      return;
    }
    await Navigator.push(
      context,
      MaterialPageRoute(builder: (_) => const FinancialSettingsScreen()),
    );
  }

  static Future<void> openBatchPaymentSelection(
    BuildContext context, {
    List<String> preselectedExpenseIds = const [],
    bool rynoAssisted = false,
  }) async {
    FeatureFlagsService.instance.ensureStarted();
    final flags = await FeatureFlagsService.instance.fetchOnce();
    if (!context.mounted) return;
    if (!BatchPaymentService.isEnabled(flags)) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Batch payments are not enabled.')),
      );
      return;
    }
    await Navigator.push(
      context,
      MaterialPageRoute(
        builder: (_) => BatchPaymentSelectionScreen(
          preselectedExpenseIds: preselectedExpenseIds,
          rynoAssisted: rynoAssisted,
        ),
      ),
    );
  }
}
