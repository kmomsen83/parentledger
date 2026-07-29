import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../models/finance/finance_enums.dart';
import '../../models/finance/money.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/finance_extended_services.dart';

/// Advisory Ryno receipt review card (vision verify via MGE orchestrator).
class MgeAiReviewCard extends StatefulWidget {
  const MgeAiReviewCard({
    super.key,
    required this.enteredTotal,
    required this.requestedReimbursement,
    required this.splitLabel,
    this.caseId,
    this.expenseId,
    this.receiptTotal,
    this.suggestedCategory,
    this.duplicateDetected = false,
    this.dateMatches,
    this.reviewState = MgeAiReviewState.manualReviewRequired,
    this.onConfirm,
    this.onCorrect,
    this.onAddDocument,
    this.onContinueWithExplanation,
  });

  final String? caseId;
  final String? expenseId;
  final Money enteredTotal;
  final Money requestedReimbursement;
  final String splitLabel;
  final Money? receiptTotal;
  final ExpenseCategory? suggestedCategory;
  final bool duplicateDetected;
  final bool? dateMatches;
  final MgeAiReviewState reviewState;
  final VoidCallback? onConfirm;
  final VoidCallback? onCorrect;
  final VoidCallback? onAddDocument;
  final VoidCallback? onContinueWithExplanation;

  @override
  State<MgeAiReviewCard> createState() => _MgeAiReviewCardState();
}

class _MgeAiReviewCardState extends State<MgeAiReviewCard> {
  bool _analyzing = false;
  String? _stubNote;

  Future<void> _runRynoVerify() async {
    final caseId = widget.caseId;
    final expenseId = widget.expenseId;
    if (caseId == null || expenseId == null) return;
    setState(() => _analyzing = true);
    try {
      final result = await FinanceAiAssistService.verifyReceiptWithRyno(
        caseId: caseId,
        expenseId: expenseId,
      );
      if (!mounted) return;
      setState(() {
        _stubNote = (result['message'] ??
                result['status'] ??
                result['reviewState'] ??
                result.toString())
            .toString();
      });
    } catch (e) {
      if (!mounted) return;
      setState(() => _stubNote = 'Ryno could not verify yet: $e');
    } finally {
      if (mounted) setState(() => _analyzing = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final aiOn = FeatureFlagsService.instance.flags.mgeAiReceiptsEnabled;
    final mismatch = widget.receiptTotal != null &&
        widget.receiptTotal!.amountMinor != widget.enteredTotal.amountMinor;
    final title = !aiOn
        ? 'Ryno receipt check'
        : (mismatch ? 'Ryno: review needed' : 'Ryno receipt check');

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: PLDesign.card,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(
          color: mismatch ? PLDesign.warning : PLDesign.border,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(Icons.auto_awesome, color: PLDesign.ai, size: 20),
              const SizedBox(width: 8),
              Text(title, style: PLDesign.sectionTitle),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            'Ask Ryno to read the receipt and compare it to this expense. '
            'Confirm amounts yourself before submitting.',
            style: PLDesign.caption,
          ),
          if (widget.caseId != null && widget.expenseId != null) ...[
            const SizedBox(height: 8),
            OutlinedButton.icon(
              onPressed: _analyzing ? null : _runRynoVerify,
              icon: _analyzing
                  ? const SizedBox(
                      width: 16,
                      height: 16,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Icon(Icons.auto_awesome, size: 18),
              label: Text(_analyzing ? 'Ryno is checking…' : 'Ask Ryno to verify'),
            ),
          ],
          if (widget.duplicateDetected) ...[
            const SizedBox(height: 10),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(10),
              decoration: BoxDecoration(
                color: PLDesign.warning.withValues(alpha: 0.12),
                borderRadius: BorderRadius.circular(10),
                border: Border.all(
                  color: PLDesign.warning.withValues(alpha: 0.45),
                ),
              ),
              child: Text(
                'This may match a receipt already submitted. '
                'Please verify before continuing — ParentLedger does not accuse fraud.',
                style: PLDesign.caption.copyWith(height: 1.35),
              ),
            ),
          ],
          if (aiOn) ...[
            const SizedBox(height: 10),
            _line('Entered amount', '\$${widget.enteredTotal.formatMajor()}'),
            _line(
              'Receipt total',
              widget.receiptTotal == null
                  ? 'Not verified yet'
                  : '\$${widget.receiptTotal!.formatMajor()}',
            ),
            if (mismatch && widget.receiptTotal != null)
              _line(
                'Difference',
                '\$${Money(amountMinor: (widget.enteredTotal.amountMinor - widget.receiptTotal!.amountMinor).abs(), currency: widget.enteredTotal.currency).formatMajor()}',
              ),
            _line(
              'Purchase date',
              widget.dateMatches == null
                  ? 'Not verified yet'
                  : (widget.dateMatches!
                      ? 'matches'
                      : 'Possible mismatch detected'),
            ),
            _line(
              'Likely category',
              widget.suggestedCategory?.firestoreValue.replaceAll('_', ' ') ??
                  'Not suggested yet',
            ),
            _line('Requested split', widget.splitLabel),
            _line(
              'Requested reimbursement',
              '\$${widget.requestedReimbursement.formatMajor()}',
            ),
          ],
          if (_stubNote != null) ...[
            const SizedBox(height: 8),
            Text(_stubNote!, style: PLDesign.caption),
          ],
          const SizedBox(height: 8),
          Text(
            'Ryno analysis is informational. Users must verify receipt data. '
            'ParentLedger does not determine legal responsibility.',
            style: PLDesign.caption.copyWith(fontSize: 11),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              if (widget.onConfirm != null)
                FilledButton(
                  onPressed: widget.onConfirm,
                  child: const Text('Confirm details'),
                ),
              if (widget.onCorrect != null)
                OutlinedButton(
                  onPressed: widget.onCorrect,
                  child: const Text('Correct information'),
                ),
              if (widget.onAddDocument != null)
                OutlinedButton(
                  onPressed: widget.onAddDocument,
                  child: const Text('Add another document'),
                ),
              if (widget.onContinueWithExplanation != null)
                TextButton(
                  onPressed: widget.onContinueWithExplanation,
                  child: const Text('Continue with explanation'),
                ),
            ],
          ),
        ],
      ),
    );
  }

  Widget _line(String label, String value) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: RichText(
        text: TextSpan(
          style: PLDesign.caption.copyWith(color: PLDesign.textPrimary),
          children: [
            TextSpan(
              text: '$label: ',
              style: const TextStyle(fontWeight: FontWeight.w600),
            ),
            TextSpan(text: value),
          ],
        ),
      ),
    );
  }
}
