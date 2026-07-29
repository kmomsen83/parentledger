import 'package:flutter/material.dart';

import '../ui/ai_assistant_screen.dart';
import '../ui/attorney/attorney_client_invitations_screen.dart';
import '../ui/attorney/attorney_court_packet_sheet.dart';
import '../ui/attorney/attorney_evidence_search_sheet.dart';
import '../ui/attorney/attorney_export_case_sheet.dart';
import '../ui/attorney/attorney_hearing_prep_sheet.dart';
import '../ui/calendar_month_view_screen.dart';
import '../ui/conversation_thread_screen.dart';
import '../ui/finance/finance_expense_detail_screen.dart';
import '../ui/finance/finance_nav.dart';
import '../ui/help_center_screen.dart';
import '../ui/legal_export_center_screen.dart';
import '../ui/messages_inbox_screen.dart';
import '../ui/profile_screen.dart';
import '../ui/upcoming_exchanges_list_screen.dart';
import 'ai_service.dart';
import 'case_messaging_service.dart';
import 'case_thread_catalog.dart';

/// Opens ParentLedger screens for Ryno suggested actions (whitelist only).
class RynoActionNavigator {
  RynoActionNavigator._();

  static Future<void> open(
    BuildContext context,
    RynoSuggestedAction action, {
    String? caseId,
  }) async {
    final type = action.type.trim().toLowerCase();
    final draft = action.draft?.trim();

    Future<void> push(Widget screen) async {
      await Navigator.of(context).push<void>(
        MaterialPageRoute<void>(builder: (_) => screen),
      );
    }

    switch (type) {
      case 'messages':
      case 'compose_message':
        if (draft != null && draft.isNotEmpty && caseId != null && caseId.isNotEmpty) {
          await push(
            ConversationThreadScreen(
              title: CaseThreadCatalog.defaultTitleForId(
                CaseMessagingService.defaultConversationId,
              ),
              caseId: caseId,
              conversationId: CaseMessagingService.defaultConversationId,
              initialComposerText: draft,
            ),
          );
          return;
        }
        await push(const MessagesInboxScreen());
        return;
      case 'expenses':
      case 'pending_expenses':
        if (draft != null && draft.isNotEmpty && caseId != null && caseId.isNotEmpty) {
          await push(FinanceExpenseDetailScreen(expenseId: draft));
          return;
        }
        if (context.mounted) await FinanceNav.openExpensesHub(context);
        return;
      case 'batch_pay':
      case 'review_batch_expenses':
        if (context.mounted) {
          final ids = (draft != null && draft.isNotEmpty)
              ? draft.split(',').map((s) => s.trim()).where((s) => s.isNotEmpty).toList()
              : <String>[];
          await FinanceNav.openBatchPaymentSelection(
            context,
            preselectedExpenseIds: ids,
            rynoAssisted: true,
          );
        }
        return;
      case 'batch_payment_export':
        if (context.mounted) await FinanceNav.openExpensesHub(context);
        return;
      case 'create_expense':
        if (context.mounted) await FinanceNav.openCreateExpense(context);
        return;
      case 'verify_receipt':
        if (draft != null && draft.isNotEmpty) {
          await push(FinanceExpenseDetailScreen(expenseId: draft));
          return;
        }
        if (context.mounted) await FinanceNav.openExpensesHub(context);
        return;
      case 'calendar':
        await push(const CalendarMonthViewScreen());
        return;
      case 'exchanges':
        await push(const UpcomingExchangesListScreen());
        return;
      case 'export':
      case 'export_center':
        await push(const LegalExportCenterScreen());
        return;
      case 'profile':
      case 'invites':
        await push(const ProfileScreen());
        return;
      case 'client_invitations':
        await push(const AttorneyClientInvitationsScreen());
        return;
      case 'help':
        await push(const HelpCenterScreen());
        return;
      case 'evidence_search':
        if (caseId == null || caseId.isEmpty) return;
        await AttorneyEvidenceSearchSheet.open(context, caseId: caseId);
        return;
      case 'court_packet':
        if (caseId == null || caseId.isEmpty) return;
        await AttorneyCourtPacketSheet.open(context, caseId: caseId);
        return;
      case 'hearing_export':
        if (caseId == null || caseId.isEmpty) return;
        await showAttorneyExportCaseSheet(context, caseId: caseId);
        return;
      case 'hearing_prep':
      case 'case_brief':
        if (caseId == null || caseId.isEmpty) return;
        await AttorneyHearingPrepSheet.open(context, caseId: caseId);
        return;
      case 'timeline':
      case 'documents':
      case 'proposals':
        await push(const AiAssistantScreen());
        return;
      default:
        return;
    }
  }
}
