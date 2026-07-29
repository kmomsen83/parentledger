import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../../design/design.dart';
import '../../models/finance/finance_enums.dart';
import '../../models/finance/money.dart';
import '../../providers/case_context.dart';
import '../../services/case_expense_service.dart';
import '../../services/case_switcher_service.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/finance_expense_service.dart';
import '../../services/finance/finance_extended_services.dart';
import '../../services/finance/legacy_money_dual_read.dart';
import '../../services/notification_service.dart';
import 'finance_checkout_screen.dart';
import 'mge_ai_review_card.dart';
import 'open_expense_dispute_screen.dart';
import 'payment_account_setup_screen.dart';

/// Expense detail + reimbursement review + financial timeline.
class FinanceExpenseDetailScreen extends StatefulWidget {
  const FinanceExpenseDetailScreen({super.key, required this.expenseId});

  final String expenseId;

  @override
  State<FinanceExpenseDetailScreen> createState() =>
      _FinanceExpenseDetailScreenState();
}

class _FinanceExpenseDetailScreenState
    extends State<FinanceExpenseDetailScreen> {
  bool _markedViewed = false;
  bool _busy = false;

  String? _resolveCaseId(BuildContext context) {
    final session = context.read<CaseContext>();
    if (session.isAttorney) {
      return context.read<CaseSwitcherService>().selectedCaseId ??
          session.caseId;
    }
    return session.caseId;
  }

  Future<void> _maybeMarkViewed(
      String caseId, Map<String, dynamic> data) async {
    if (_markedViewed) return;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;
    final createdBy =
        (data['createdByUserId'] ?? data['createdBy'] ?? '').toString();
    if (createdBy.isEmpty || createdBy == uid) return;
    final schema = data['schemaVersion'] as int? ?? 0;
    if (schema < 1) return;
    _markedViewed = true;
    try {
      await FinanceExpenseService.markViewed(
        caseId: caseId,
        expenseId: widget.expenseId,
      );
      await NotificationService.notifyFinanceRequestViewed(
        caseId: caseId,
        expenseId: widget.expenseId,
        creatorUid: createdBy,
      );
    } catch (_) {
      _markedViewed = false;
    }
  }

  Future<void> _runReview({
    required String caseId,
    required FinanceReviewAction action,
    required String creatorUid,
    int? amountMinor,
    String? note,
  }) async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final result = await FinanceExpenseService.review(
        caseId: caseId,
        expenseId: widget.expenseId,
        action: action,
        amountMinor: amountMinor,
        note: note,
      );
      await NotificationService.notifyFinanceReviewAction(
        caseId: caseId,
        expenseId: widget.expenseId,
        creatorUid: creatorUid,
        action: action.apiValue,
        requestStatus: result.requestStatus,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Updated: ${result.requestStatus}')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Review failed: $e')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _promptAmountAction({
    required String caseId,
    required String creatorUid,
    required FinanceReviewAction action,
    required String title,
    required int maxMinor,
  }) async {
    final controller = TextEditingController(
      text: Money(amountMinor: maxMinor).formatMajor(),
    );
    final noteController = TextEditingController();
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: PLDesign.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.only(
            left: 16,
            right: 16,
            top: 16,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 16,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(title, style: PLDesign.sectionTitle),
              const SizedBox(height: 12),
              TextField(
                controller: controller,
                keyboardType:
                    const TextInputType.numberWithOptions(decimal: true),
                inputFormatters: [
                  FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
                ],
                decoration: const InputDecoration(labelText: 'Amount'),
              ),
              TextField(
                controller: noteController,
                maxLines: 3,
                decoration: const InputDecoration(labelText: 'Note (optional)'),
              ),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Submit'),
              ),
            ],
          ),
        );
      },
    );
    if (ok != true || !mounted) return;
    try {
      final minor = Money.fromMajorString(controller.text.trim()).amountMinor;
      await _runReview(
        caseId: caseId,
        action: action,
        creatorUid: creatorUid,
        amountMinor: minor,
        note: noteController.text.trim().isEmpty
            ? null
            : noteController.text.trim(),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Invalid amount: $e')),
      );
    }
  }

  Future<void> _promptQuestion({
    required String caseId,
    required String creatorUid,
  }) async {
    final controller = TextEditingController();
    final ok = await showModalBottomSheet<bool>(
      context: context,
      isScrollControlled: true,
      backgroundColor: PLDesign.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(20)),
      ),
      builder: (ctx) {
        return Padding(
          padding: EdgeInsets.only(
            left: 16,
            right: 16,
            top: 16,
            bottom: MediaQuery.of(ctx).viewInsets.bottom + 16,
          ),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text('Ask a question', style: PLDesign.sectionTitle),
              const SizedBox(height: 12),
              TextField(
                controller: controller,
                maxLines: 4,
                decoration: const InputDecoration(
                  labelText: 'Question',
                  hintText: 'Request clarification factually…',
                ),
              ),
              const SizedBox(height: 12),
              FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Send question'),
              ),
            ],
          ),
        );
      },
    );
    if (ok != true || !mounted) return;
    final q = controller.text.trim();
    if (q.isEmpty) return;
    await _runReview(
      caseId: caseId,
      action: FinanceReviewAction.askQuestion,
      creatorUid: creatorUid,
      note: q,
    );
  }

  @override
  Widget build(BuildContext context) {
    final caseId = _resolveCaseId(context);
    if (caseId == null) {
      return const Scaffold(body: Center(child: Text('No active case')));
    }

    final docRef = CaseExpenseService.expensesCol(caseId).doc(widget.expenseId);

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Expense detail'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
          stream: docRef.snapshots(),
          builder: (context, snap) {
            if (snap.hasError) {
              return Center(child: Text('Error: ${snap.error}'));
            }
            if (!snap.hasData || !snap.data!.exists) {
              return const Center(child: CircularProgressIndicator());
            }
            final data = snap.data!.data()!;
            WidgetsBinding.instance.addPostFrameCallback((_) {
              _maybeMarkViewed(caseId, data);
            });

            final uid = FirebaseAuth.instance.currentUser?.uid;
            final createdBy =
                (data['createdByUserId'] ?? data['createdBy'] ?? '').toString();
            final respondentId =
                (data['respondentUserId'] ?? '').toString().trim();
            final isRespondent = uid != null &&
                (respondentId.isNotEmpty
                    ? respondentId == uid
                    : createdBy.isNotEmpty && createdBy != uid);
            final schema = data['schemaVersion'] as int? ?? 0;
            final title =
                (data['title'] ?? data['description'] ?? 'Expense').toString();
            final total = LegacyMoneyDualRead.moneyFromExpenseMap(data) ??
                const Money(amountMinor: 0);
            final requestedRaw = data['amountRequested'];
            final requested = requestedRaw is Map
                ? Money.fromMap(Map<String, dynamic>.from(requestedRaw))
                : total.allocatePercent(50);
            final requestStatus =
                (data['requestStatus'] ?? data['status'] ?? '').toString();
            final settlement = (data['settlementStatus'] ?? 'none').toString();
            final remainingRaw = data['remainingBalance'];
            final remaining = remainingRaw is Map
                ? Money.fromMap(Map<String, dynamic>.from(remainingRaw))
                : requested;
            final split = data['split'];
            final splitLabel = split is Map
                ? (split['type'] ?? 'split').toString().replaceAll('_', ' ')
                : '50/50';
            final receiptUrl = CaseExpenseService.receiptImageUrlFrom(data);
            final category = ExpenseCategory.fromFirestore(data['category']);
            final childIds = (data['childIds'] as List?)
                    ?.map((e) => e.toString())
                    .where((e) => e.isNotEmpty)
                    .toList() ??
                const <String>[];
            FeatureFlagsService.instance.ensureStarted();
            final flags = FeatureFlagsService.instance.flags;
            final financeOn = flags.financialExpensesEnabled;
            final paymentsOn = FinancePaymentService.sandboxEnabled(flags) ||
                flags.livePaymentsAllowed;
            final canPay = isRespondent &&
                financeOn &&
                paymentsOn &&
                remaining.amountMinor > 0 &&
                const {
                  'approved',
                  'partially_approved',
                  'payment_pending',
                  'partially_paid',
                }.contains(requestStatus);

            return ListView(
              padding: const EdgeInsets.all(16),
              children: [
                Text(title, style: PLDesign.heroTitle.copyWith(fontSize: 22)),
                const SizedBox(height: 8),
                Text(
                  '\$${total.formatMajor()} · $requestStatus'
                  '${settlement != 'none' ? ' · settlement: $settlement' : ''}',
                  style: PLDesign.caption,
                ),
                if ((data['merchant'] ?? '').toString().isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text('Merchant: ${data['merchant']}',
                      style: PLDesign.caption),
                ],
                if (childIds.isNotEmpty) ...[
                  const SizedBox(height: 4),
                  Text(
                    'Children linked: ${childIds.length}',
                    style: PLDesign.caption,
                  ),
                ],
                const SizedBox(height: 16),
                if (receiptUrl != null)
                  ClipRRect(
                    borderRadius: BorderRadius.circular(12),
                    child: Image.network(
                      receiptUrl,
                      height: 180,
                      width: double.infinity,
                      fit: BoxFit.cover,
                      errorBuilder: (_, __, ___) => Container(
                        height: 80,
                        color: PLDesign.card,
                        alignment: Alignment.center,
                        child: const Text('Receipt preview unavailable'),
                      ),
                    ),
                  ),
                const SizedBox(height: 16),
                MgeAiReviewCard(
                  caseId: caseId,
                  expenseId: widget.expenseId,
                  enteredTotal: total,
                  requestedReimbursement: requested,
                  splitLabel: splitLabel,
                  suggestedCategory: category,
                  duplicateDetected: (() {
                    final analysis = data['rynoReceiptAnalysis'];
                    if (analysis is! Map) return false;
                    final flags = analysis['flags'];
                    if (flags is! List) return false;
                    return flags
                        .map((e) => e.toString())
                        .any((f) => f.contains('duplicate'));
                  })(),
                  reviewState: MgeAiReviewState.manualReviewRequired,
                  onConfirm: () {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('Details confirmed for your records.'),
                      ),
                    );
                  },
                  onCorrect: () {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text(
                          'Use revise from a future edit flow, or contact support.',
                        ),
                      ),
                    );
                  },
                ),
                const SizedBox(height: 20),
                Text('Reimbursement', style: PLDesign.sectionTitle),
                const SizedBox(height: 8),
                Text(
                  'Requested: \$${requested.formatMajor()}',
                  style: PLDesign.caption,
                ),
                Text(
                  'Remaining: \$${remaining.formatMajor()}',
                  style: PLDesign.caption,
                ),
                if (schema >= 1 && isRespondent && financeOn) ...[
                  const SizedBox(height: 12),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      FilledButton(
                        onPressed: _busy
                            ? null
                            : () => _runReview(
                                  caseId: caseId,
                                  action: FinanceReviewAction.approve,
                                  creatorUid: createdBy,
                                ),
                        child: const Text('Approve'),
                      ),
                      OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () => _promptAmountAction(
                                  caseId: caseId,
                                  creatorUid: createdBy,
                                  action: FinanceReviewAction.partialApprove,
                                  title: 'Approve partial amount',
                                  maxMinor: requested.amountMinor,
                                ),
                        child: const Text('Partial'),
                      ),
                      OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () => _promptAmountAction(
                                  caseId: caseId,
                                  creatorUid: createdBy,
                                  action: FinanceReviewAction.counter,
                                  title: 'Submit counteroffer',
                                  maxMinor: requested.amountMinor,
                                ),
                        child: const Text('Counter'),
                      ),
                      OutlinedButton(
                        onPressed: _busy
                            ? null
                            : () => _promptQuestion(
                                  caseId: caseId,
                                  creatorUid: createdBy,
                                ),
                        child: const Text('Question'),
                      ),
                      OutlinedButton(
                        style: OutlinedButton.styleFrom(
                          foregroundColor: PLDesign.danger,
                        ),
                        onPressed: _busy
                            ? null
                            : () => _runReview(
                                  caseId: caseId,
                                  action: FinanceReviewAction.decline,
                                  creatorUid: createdBy,
                                ),
                        child: const Text('Decline'),
                      ),
                    ],
                  ),
                  const SizedBox(height: 8),
                  Text(
                    'Approval does not move money. Pay only after approval '
                    'when sandbox payments are enabled.',
                    style: PLDesign.caption.copyWith(fontSize: 11),
                  ),
                ],
                if (schema >= 1 && financeOn) ...[
                  const SizedBox(height: 16),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      if (canPay)
                        FilledButton.icon(
                          onPressed: () {
                            Navigator.push(
                              context,
                              MaterialPageRoute(
                                builder: (_) => FinanceCheckoutScreen(
                                  caseId: caseId,
                                  expenseId: widget.expenseId,
                                  remainingMinor: remaining.amountMinor,
                                  currency: remaining.currency,
                                ),
                              ),
                            );
                          },
                          icon: const Icon(Icons.payments_outlined),
                          label: const Text('Pay now'),
                        ),
                      if (paymentsOn &&
                          uid != null &&
                          createdBy == uid)
                        OutlinedButton(
                          onPressed: () {
                            Navigator.push(
                              context,
                              MaterialPageRoute(
                                builder: (_) =>
                                    const PaymentAccountSetupScreen(),
                              ),
                            );
                          },
                          child: const Text('Receiving account'),
                        ),
                      if (flags.disputeCenterEnabled && isRespondent)
                        OutlinedButton(
                          onPressed: () {
                            Navigator.push(
                              context,
                              MaterialPageRoute(
                                builder: (_) => OpenExpenseDisputeScreen(
                                  caseId: caseId,
                                  expenseId: widget.expenseId,
                                ),
                              ),
                            );
                          },
                          child: const Text('Dispute'),
                        ),
                    ],
                  ),
                ],
                if (schema >= 1 && !financeOn) ...[
                  const SizedBox(height: 12),
                  Text(
                    'Finance workflow is currently disabled. Review and payment '
                    'actions are unavailable until financial expenses are enabled.',
                    style: PLDesign.caption.copyWith(fontSize: 11),
                  ),
                ],
                const SizedBox(height: 24),
                Text('Financial timeline', style: PLDesign.sectionTitle),
                const SizedBox(height: 8),
                _ExpenseTimeline(caseId: caseId, expenseId: widget.expenseId),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _ExpenseTimeline extends StatelessWidget {
  const _ExpenseTimeline({required this.caseId, required this.expenseId});

  final String caseId;
  final String expenseId;

  @override
  Widget build(BuildContext context) {
    final col = FirebaseFirestore.instance
        .collection('cases')
        .doc(caseId)
        .collection('expenses')
        .doc(expenseId)
        .collection('timeline')
        .orderBy('serverTimestamp', descending: true);

    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: col.snapshots(),
      builder: (context, snap) {
        if (snap.hasError) {
          return Text('Timeline unavailable', style: PLDesign.caption);
        }
        if (!snap.hasData) {
          return const Padding(
            padding: EdgeInsets.all(8),
            child: CircularProgressIndicator(),
          );
        }
        final docs = snap.data!.docs;
        if (docs.isEmpty) {
          return Text(
            'No timeline events yet.',
            style: PLDesign.caption,
          );
        }
        return Column(
          children: docs.map((d) {
            final m = d.data();
            final desc = (m['displayDescription'] ?? m['eventType'] ?? 'Event')
                .toString();
            final status = (m['newRequestStatus'] ?? '').toString();
            return ListTile(
              contentPadding: EdgeInsets.zero,
              dense: true,
              leading: const Icon(Icons.timeline, color: PLDesign.info),
              title: Text(desc,
                  style: PLDesign.caption.copyWith(
                    color: PLDesign.textPrimary,
                  )),
              subtitle:
                  status.isEmpty ? null : Text(status, style: PLDesign.caption),
            );
          }).toList(),
        );
      },
    );
  }
}
