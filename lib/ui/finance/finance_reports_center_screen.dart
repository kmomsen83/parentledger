import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/finance_extended_services.dart';
import '../widgets/trust_elements.dart';

/// Attorney / co-parent financial report export (metadata package).
class FinanceReportsCenterScreen extends StatefulWidget {
  const FinanceReportsCenterScreen({super.key, required this.caseId});

  final String caseId;

  @override
  State<FinanceReportsCenterScreen> createState() =>
      _FinanceReportsCenterScreenState();
}

class _FinanceReportsCenterScreenState
    extends State<FinanceReportsCenterScreen> {
  bool _busy = false;
  Map<String, dynamic>? _lastExport;

  Future<void> _export(String reportType) async {
    FeatureFlagsService.instance.ensureStarted();
    if (!FeatureFlagsService.instance.flags.financialReportsEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Financial reports are not enabled.')),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      final result = await FinanceReportService.exportReport(
        caseId: widget.caseId,
        reportType: reportType,
      );
      if (!mounted) return;
      setState(() => _lastExport = result);
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            'Export queued: ${result['exportId'] ?? result['status'] ?? 'ok'}',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Export failed: $e')),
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
        title: const Text('Financial reports'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const TrustNote(
              text: 'Exports are informational packages for your records or '
                  'counsel. They are not court filings and not legal advice.',
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy
                  ? null
                  : () => _export('attorney_review_package'),
              child: const Text('Attorney review package'),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy ? null : () => _export('expense_ledger_summary'),
              child: const Text('Expense ledger summary'),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy ? null : () => _export('payment_history'),
              child: const Text('Payment history'),
            ),
            if (_lastExport != null) ...[
              const SizedBox(height: 24),
              Text('Last export', style: PLDesign.sectionTitle),
              const SizedBox(height: 8),
              Text(_lastExport.toString(), style: PLDesign.caption),
            ],
          ],
        ),
      ),
    );
  }
}
