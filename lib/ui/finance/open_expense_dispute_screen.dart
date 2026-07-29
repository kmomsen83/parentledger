import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../design/design.dart';
import '../../models/finance/money.dart';
import '../../models/finance/payment_and_dispute_models.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/finance_extended_services.dart';
import '../widgets/trust_elements.dart';

/// Open a structured expense dispute (feature-flagged).
class OpenExpenseDisputeScreen extends StatefulWidget {
  const OpenExpenseDisputeScreen({
    super.key,
    required this.caseId,
    required this.expenseId,
  });

  final String caseId;
  final String expenseId;

  @override
  State<OpenExpenseDisputeScreen> createState() =>
      _OpenExpenseDisputeScreenState();
}

class _OpenExpenseDisputeScreenState extends State<OpenExpenseDisputeScreen> {
  DisputeReason _reason = DisputeReason.incorrectAmount;
  final _statement = TextEditingController();
  final _counter = TextEditingController();
  String? _rewritePreview;
  bool _busy = false;

  @override
  void dispose() {
    _statement.dispose();
    _counter.dispose();
    super.dispose();
  }

  Future<void> _rewrite() async {
    FeatureFlagsService.instance.ensureStarted();
    if (!FeatureFlagsService.instance.flags.mgeAiMessageRewriteEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Neutral rewrite is not enabled.')),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      final result =
          await FinanceAiAssistService.rewriteNeutral(_statement.text.trim());
      if (!mounted) return;
      setState(() => _rewritePreview = result.suggested);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Rewrite failed: $e')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _submit() async {
    final statement = (_rewritePreview ?? _statement.text).trim();
    if (statement.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Add a factual statement.')),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      int? counterMinor;
      if (_counter.text.trim().isNotEmpty) {
        counterMinor = Money.fromMajorString(_counter.text.trim()).amountMinor;
      }
      final id = await FinanceDisputeService.openDispute(
        caseId: widget.caseId,
        expenseId: widget.expenseId,
        reason: _reason.firestoreValue,
        statement: statement,
        counterAmountMinor: counterMinor,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Dispute opened ($id).')),
      );
      Navigator.pop(context, id);
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not open dispute: $e')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Open dispute'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const TrustNote(
              text: 'Disputes are for co-parent records. Ryno does not decide '
                  'who is right and does not provide legal advice.',
            ),
            const SizedBox(height: 12),
            DropdownButtonFormField<DisputeReason>(
              // ignore: deprecated_member_use
              value: _reason,
              decoration: const InputDecoration(labelText: 'Reason'),
              items: DisputeReason.values
                  .map(
                    (r) => DropdownMenuItem(
                      value: r,
                      child: Text(r.firestoreValue.replaceAll('_', ' ')),
                    ),
                  )
                  .toList(),
              onChanged: (v) => setState(() => _reason = v ?? _reason),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _statement,
              maxLines: 5,
              decoration: const InputDecoration(
                labelText: 'Statement',
                hintText: 'Stick to facts and documents…',
              ),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy ? null : _rewrite,
              child: const Text('Suggest neutral wording (Ryno)'),
            ),
            if (_rewritePreview != null) ...[
              const SizedBox(height: 8),
              Text('Suggested:', style: PLDesign.caption),
              Text(_rewritePreview!, style: PLDesign.caption),
              TextButton(
                onPressed: () {
                  setState(() {
                    _statement.text = _rewritePreview!;
                    _rewritePreview = null;
                  });
                },
                child: const Text('Use suggestion'),
              ),
            ],
            TextField(
              controller: _counter,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
              ],
              decoration: const InputDecoration(
                labelText: 'Counter amount (optional)',
              ),
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _submit,
              child: _busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Submit dispute'),
            ),
          ],
        ),
      ),
    );
  }
}
