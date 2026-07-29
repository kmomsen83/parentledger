import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/config/feature_flags.dart';
import 'package:parentledger/models/finance/expense.dart';
import 'package:parentledger/models/finance/expense_document.dart';
import 'package:parentledger/models/finance/expense_revision.dart';
import 'package:parentledger/models/finance/expense_split.dart';
import 'package:parentledger/models/finance/finance_enums.dart';
import 'package:parentledger/models/finance/financial_timeline_event.dart';
import 'package:parentledger/models/finance/mge_ai_receipt_analysis.dart';
import 'package:parentledger/models/finance/money.dart';
import 'package:parentledger/models/finance/reimbursement_request.dart';

void main() {
  group('FeatureFlagSet', () {
    test('defaults enable finance assist; live card payments stay off', () {
      const flags = FeatureFlagSet.defaults;
      expect(flags.financialExpensesEnabled, isTrue);
      expect(flags.paymentsSandboxEnabled, isTrue);
      expect(flags.paymentsProductionEnabled, isFalse);
      expect(flags.livePaymentsAllowed, isFalse);
      expect(flags.mgeAiReceiptsEnabled, isTrue);
      expect(flags.disputeCenterEnabled, isTrue);
      expect(flags.financialReportsEnabled, isTrue);
      expect(flags.mgeAiGlobalAssistantEnabled, isTrue);
      expect(flags.isEnabled(FeatureFlag.attorneyWhatChanged), isTrue);
      expect(flags.isEnabled(FeatureFlag.rynoGlobalEntry), isTrue);
    });

    test('fromStringMap merges known keys', () {
      final flags = FeatureFlagSet.fromStringMap({
        'financial_expenses_enabled': true,
        'mge_ai_receipts_enabled': 'true',
        'unknown_flag': true,
      });
      expect(flags.financialExpensesEnabled, isTrue);
      expect(flags.mgeAiReceiptsEnabled, isTrue);
      expect(flags.paymentsProductionEnabled, isFalse);
    });

    test('sandbox forces production off', () {
      final flags = FeatureFlagSet.fromStringMap({
        'payments_sandbox_enabled': true,
        'payments_production_enabled': true,
      });
      expect(flags.paymentsSandboxEnabled, isTrue);
      expect(flags.paymentsProductionEnabled, isFalse);
      expect(flags.livePaymentsAllowed, isFalse);
    });

    test('all required keys exist on FeatureFlag enum', () {
      final keys = FeatureFlag.values.map((e) => e.key).toSet();
      expect(
        keys.containsAll({
          'financial_expenses_enabled',
          'mge_ai_receipts_enabled',
          'mge_ai_message_rewrite_enabled',
          'payments_sandbox_enabled',
          'payments_production_enabled',
          'dispute_center_enabled',
          'financial_reports_enabled',
          'mge_ai_global_assistant_enabled',
          'mge_ai_exact_search_enabled',
          'mge_ai_semantic_search_enabled',
          'mge_ai_timeline_builder_enabled',
          'mge_ai_report_builder_enabled',
          'mge_ai_attorney_workspace_enabled',
          'batch_receipt_payments_v1',
          'ryno_batch_payment_assistant_v1',
        }),
        isTrue,
      );
    });
  });

  group('model round-trips', () {
    final now = DateTime.utc(2026, 7, 15, 12);

    test('Expense map round-trip', () {
      final expense = Expense(
        id: 'e1',
        caseId: 'case1',
        title: 'Therapy',
        total: const Money(amountMinor: 18462),
        purchaseDate: now,
        category: ExpenseCategory.therapy,
        childIds: const ['child1'],
        split: const ExpenseSplit(type: SplitType.fiftyFifty),
        amountRequested: const Money(amountMinor: 9231),
        createdByUserId: 'u1',
        requestStatus: ReimbursementRequestStatus.draft,
        settlementStatus: PaymentSettlementStatus.none,
        createdAt: now,
        updatedAt: now,
        merchant: 'Clinic',
      );
      final again = Expense.fromMap(expense.id, expense.toMap());
      expect(again.title, 'Therapy');
      expect(again.total.amountMinor, 18462);
      expect(again.requestStatus, ReimbursementRequestStatus.draft);
      expect(again.settlementStatus, PaymentSettlementStatus.none);
      expect(again.split.type, SplitType.fiftyFifty);
    });

    test('ExpenseRevision / Document / Request / Timeline / AI analysis', () {
      final rev = ExpenseRevision(
        id: 'r1',
        expenseId: 'e1',
        revisionNumber: 1,
        createdByUserId: 'u1',
        createdAt: now,
        snapshot: const {'title': 'Therapy'},
      );
      expect(ExpenseRevision.fromMap(rev.id, rev.toMap()).revisionNumber, 1);

      final doc = ExpenseDocument(
        id: 'd1',
        expenseId: 'e1',
        kind: ExpenseDocumentKind.receipt,
        storagePath: 'cases/case1/expenses/e1/documents/d1.pdf',
        contentType: 'application/pdf',
        uploadedByUserId: 'u1',
        uploadedAt: now,
      );
      expect(
        ExpenseDocument.fromMap(doc.id, doc.toMap()).kind,
        ExpenseDocumentKind.receipt,
      );

      final req = ReimbursementRequest(
        id: 'req1',
        caseId: 'case1',
        expenseId: 'e1',
        requesterUserId: 'u1',
        respondentUserId: 'u2',
        amountRequested: const Money(amountMinor: 9231),
        split: const ExpenseSplit(type: SplitType.fiftyFifty),
        requestStatus: ReimbursementRequestStatus.submitted,
        settlementStatus: PaymentSettlementStatus.none,
        createdAt: now,
        updatedAt: now,
      );
      expect(
        ReimbursementRequest.fromMap(req.id, req.toMap()).amountRequested,
        const Money(amountMinor: 9231),
      );

      final evt = FinancialTimelineEvent(
        id: 't1',
        caseId: 'case1',
        expenseId: 'e1',
        eventType: FinancialTimelineEventType.expenseDraftCreated,
        actorUserId: 'u1',
        serverTimestamp: now,
        displayDescription: 'Expense draft created',
        auditReference: 'audit-1',
      );
      expect(
        FinancialTimelineEvent.fromMap(evt.id, evt.toMap()).eventType,
        FinancialTimelineEventType.expenseDraftCreated,
      );

      final ai = MgeAiReceiptAnalysis(
        id: 'ai1',
        expenseId: 'e1',
        documentId: 'd1',
        reviewState: MgeAiReviewState.aiReviewReady,
        modelVersion: 'mge-receipt-v0',
        processedAt: now,
        total: const Money(amountMinor: 18462),
        flags: const [MgeAiReceiptFlag.amountMismatch],
      );
      final ai2 = MgeAiReceiptAnalysis.fromMap(ai.id, ai.toMap());
      expect(ai2.total?.amountMinor, 18462);
      expect(ai2.flags, contains(MgeAiReceiptFlag.amountMismatch));
    });

    test('request and settlement statuses stay separate', () {
      expect(
        ReimbursementRequestStatus.approved.firestoreValue,
        isNot(PaymentSettlementStatus.paid.firestoreValue),
      );
      expect(PaymentSettlementStatus.none.firestoreValue, 'none');
      expect(ReimbursementRequestStatus.paid.firestoreValue, 'paid');
    });
  });
}
