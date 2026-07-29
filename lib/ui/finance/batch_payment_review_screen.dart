import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../models/finance/batch_payment.dart';
import '../../models/finance/money.dart';
import '../../services/finance/batch_payment_service.dart';
import '../../services/finance/finance_payment_urls.dart';
import '../widgets/trust_elements.dart';
import 'batch_payment_confirmation_screen.dart';

/// Review allocations, fees, and confirm before Stripe Checkout.
class BatchPaymentReviewScreen extends StatefulWidget {
  const BatchPaymentReviewScreen({
    super.key,
    required this.caseId,
    required this.batchPaymentId,
    this.initialDraft,
  });

  final String caseId;
  final String batchPaymentId;
  final BatchPaymentDraft? initialDraft;

  @override
  State<BatchPaymentReviewScreen> createState() =>
      _BatchPaymentReviewScreenState();
}

class _BatchPaymentReviewScreenState extends State<BatchPaymentReviewScreen> {
  BatchPaymentDraft? _draft;
  bool _loading = true;
  bool _busy = false;
  bool _confirmed = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _draft = widget.initialDraft;
    _refresh();
  }

  Future<void> _refresh() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final draft = await BatchPaymentService.getDraft(
        caseId: widget.caseId,
        batchPaymentId: widget.batchPaymentId,
      );
      if (!mounted) return;
      setState(() {
        _draft = draft;
        _loading = false;
      });
      if (draft.removed.isNotEmpty) {
        final msg = draft.removed
            .map((r) => '${r['expenseId']}: ${r['reason']}')
            .join('\n');
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Updated selection:\n$msg')),
        );
      }
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString();
      });
    }
  }

  Future<void> _remove(String expenseId) async {
    setState(() => _busy = true);
    try {
      await BatchPaymentService.updateLine(
        caseId: widget.caseId,
        batchPaymentId: widget.batchPaymentId,
        expenseId: expenseId,
        op: 'remove',
      );
      await _refresh();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not remove: $e')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _pay() async {
    final draft = _draft;
    if (draft == null || _busy) return;
    if (!_confirmed) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Confirm you reviewed the payment details.'),
        ),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      final result = await BatchPaymentService.confirmCheckout(
        caseId: widget.caseId,
        batchPaymentId: widget.batchPaymentId,
        expectedTotalMinor: draft.totalChargedMinor,
        successUrl: FinancePaymentUrls.batchCheckoutSuccess(
          caseId: widget.caseId,
          batchPaymentId: widget.batchPaymentId,
        ),
        cancelUrl: FinancePaymentUrls.batchCheckoutCancel(
          caseId: widget.caseId,
          batchPaymentId: widget.batchPaymentId,
        ),
      );
      if (!mounted) return;
      if (result.removed.isNotEmpty) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Some expenses became ineligible and were removed. Total updated.',
            ),
          ),
        );
        await _refresh();
        setState(() => _busy = false);
        return;
      }
      final opened =
          await BatchPaymentService.openCheckoutUrl(result.checkoutUrl);
      if (!mounted) return;
      if (!opened) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not open Checkout.')),
        );
        setState(() => _busy = false);
        return;
      }
      await Navigator.pushReplacement(
        context,
        MaterialPageRoute(
          builder: (_) => BatchPaymentConfirmationScreen(
            caseId: widget.caseId,
            batchPaymentId: result.batchPaymentId,
            amountMinor: result.amountMinor,
            currency: result.currency,
            confirmationNumber: result.confirmationNumber,
            expenseCount: result.selectedExpenseCount,
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Checkout failed: $e')),
      );
      setState(() => _busy = false);
      await _refresh();
    }
  }

  @override
  Widget build(BuildContext context) {
    final draft = _draft;
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Review batch payment'),
        backgroundColor: PLDesign.surface,
        actions: [
          IconButton(
            tooltip: 'Refresh totals',
            onPressed: _busy ? null : _refresh,
            icon: const Icon(Icons.refresh),
          ),
        ],
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: _loading && draft == null
            ? const Center(child: CircularProgressIndicator())
            : _error != null && draft == null
                ? Center(child: Text(_error!))
                : ListView(
                    padding: const EdgeInsets.all(16),
                    children: [
                      const TrustNote(
                        text:
                            'ParentLedger does not hold funds. Stripe processes this payment and transfers to your co-parent’s connected account. Amounts are recalculated server-side before checkout.',
                      ),
                      const SizedBox(height: 12),
                      Text(
                        '${draft!.selectedExpenseCount} expenses · Recipient payment',
                        style: PLDesign.sectionTitle,
                      ),
                      if (draft.confirmationNumber != null)
                        Text(
                          'Draft ${draft.confirmationNumber}',
                          style: PLDesign.caption,
                        ),
                      const SizedBox(height: 12),
                      ...draft.allocations.map((a) {
                        return Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Material(
                            color: PLDesign.card,
                            borderRadius: BorderRadius.circular(12),
                            child: ListTile(
                              title: Text(a.title ?? a.expenseId),
                              subtitle: Text(
                                [
                                  if (a.childId != null) 'Child: ${a.childId}',
                                  if (a.category != null) a.category!,
                                  if (a.remainingBalanceMinor != null)
                                    'Remaining before: \$${Money(amountMinor: a.remainingBalanceMinor!, currency: draft.currency).formatMajor()}',
                                ].where((s) => s.isNotEmpty).join(' · '),
                              ),
                              trailing: Row(
                                mainAxisSize: MainAxisSize.min,
                                children: [
                                  Text(
                                    '\$${Money(amountMinor: a.amountAllocatedMinor, currency: draft.currency).formatMajor()}',
                                    style: PLDesign.sectionTitle,
                                  ),
                                  IconButton(
                                    tooltip: 'Remove from batch',
                                    onPressed: _busy
                                        ? null
                                        : () => _remove(a.expenseId),
                                    icon: const Icon(Icons.close),
                                  ),
                                ],
                              ),
                            ),
                          ),
                        );
                      }),
                      const Divider(),
                      _kv(
                        'Subtotal',
                        '\$${Money(amountMinor: draft.subtotalMinor, currency: draft.currency).formatMajor()}',
                      ),
                      _kv(
                        'Processing fee',
                        '\$${Money(amountMinor: draft.processingFeeMinor, currency: draft.currency).formatMajor()}',
                      ),
                      _kv(
                        'Total charged',
                        '\$${Money(amountMinor: draft.totalChargedMinor, currency: draft.currency).formatMajor()}',
                        bold: true,
                      ),
                      _kv('Allocation method', 'Full remaining balance (default)'),
                      _kv('Payment method', 'Stripe Checkout (card / bank as offered)'),
                      const SizedBox(height: 8),
                      CheckboxListTile(
                        value: _confirmed,
                        onChanged: _busy
                            ? null
                            : (v) => setState(() => _confirmed = v == true),
                        title: const Text(
                          'I reviewed the expenses, amounts, and recipient. Continue to Stripe to pay.',
                        ),
                        controlAffinity: ListTileControlAffinity.leading,
                      ),
                      const SizedBox(height: 12),
                      FilledButton(
                        onPressed: _busy || draft.allocations.isEmpty
                            ? null
                            : _pay,
                        child: _busy
                            ? const SizedBox(
                                height: 20,
                                width: 20,
                                child: CircularProgressIndicator(strokeWidth: 2),
                              )
                            : Text(
                                'Pay \$${Money(amountMinor: draft.totalChargedMinor, currency: draft.currency).formatMajor()}',
                              ),
                      ),
                      TextButton(
                        onPressed: _busy
                            ? null
                            : () async {
                                await BatchPaymentService.cancel(
                                  caseId: widget.caseId,
                                  batchPaymentId: widget.batchPaymentId,
                                );
                                if (context.mounted) Navigator.pop(context);
                              },
                        child: const Text('Cancel batch'),
                      ),
                    ],
                  ),
      ),
    );
  }

  Widget _kv(String k, String v, {bool bold = false}) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(
        children: [
          Expanded(child: Text(k, style: PLDesign.caption)),
          Text(
            v,
            style: bold ? PLDesign.sectionTitle : PLDesign.caption,
          ),
        ],
      ),
    );
  }
}
