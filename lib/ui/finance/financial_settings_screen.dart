import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:provider/provider.dart';

import '../../design/design.dart';
import '../../models/finance/money.dart';
import '../../providers/case_context.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/finance_extended_services.dart';
import '../widgets/trust_elements.dart';
import 'finance_compliance_disclosures_screen.dart';
import 'finance_reports_center_screen.dart';
import 'payment_account_setup_screen.dart';

/// Financial settings: payments, reports, recurring drafts, disclosures.
class FinancialSettingsScreen extends StatefulWidget {
  const FinancialSettingsScreen({super.key});

  @override
  State<FinancialSettingsScreen> createState() =>
      _FinancialSettingsScreenState();
}

class _FinancialSettingsScreenState extends State<FinancialSettingsScreen> {
  final _title = TextEditingController();
  final _amount = TextEditingController();
  String _cadence = 'monthly';
  bool _busy = false;

  @override
  void dispose() {
    _title.dispose();
    _amount.dispose();
    super.dispose();
  }

  Future<void> _createRecurring() async {
    final caseId = context.read<CaseContext>().caseId;
    if (caseId == null) return;
    if (_title.text.trim().isEmpty || _amount.text.trim().isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Title and amount are required.')),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      final minor = Money.fromMajorString(_amount.text.trim()).amountMinor;
      final now = DateTime.now();
      final start =
          '${now.year}-${now.month.toString().padLeft(2, '0')}-${now.day.toString().padLeft(2, '0')}';
      final id = await FinanceRecurringService.createSchedule(
        caseId: caseId,
        title: _title.text.trim(),
        amountMinor: minor,
        startDate: start,
        cadence: _cadence,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Recurring schedule created ($id).')),
      );
      _title.clear();
      _amount.clear();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not create schedule: $e')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    final caseId = context.watch<CaseContext>().caseId;

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Financial settings'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const TrustNote(
              text: 'ParentLedger never holds user funds. Peer reimbursements '
                  'use a third-party provider when payments are enabled.',
            ),
            const SizedBox(height: 12),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.account_balance),
              title: const Text('Payment account setup'),
              subtitle: Text(
                flags.paymentsSandboxEnabled
                    ? 'Sandbox available'
                    : 'Payments disabled',
              ),
              onTap: () {
                Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => const PaymentAccountSetupScreen(),
                  ),
                );
              },
            ),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.summarize_outlined),
              title: const Text('Financial reports'),
              enabled: caseId != null && flags.financialReportsEnabled,
              onTap: caseId == null
                  ? null
                  : () {
                      Navigator.push(
                        context,
                        MaterialPageRoute(
                          builder: (_) =>
                              FinanceReportsCenterScreen(caseId: caseId),
                        ),
                      );
                    },
            ),
            ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.policy_outlined),
              title: const Text('Compliance disclosures'),
              onTap: () {
                Navigator.push(
                  context,
                  MaterialPageRoute(
                    builder: (_) => const FinanceComplianceDisclosuresScreen(),
                  ),
                );
              },
            ),
            const SizedBox(height: 20),
            Text('Recurring expense draft', style: PLDesign.sectionTitle),
            const SizedBox(height: 8),
            TextField(
              controller: _title,
              decoration: const InputDecoration(labelText: 'Title'),
            ),
            TextField(
              controller: _amount,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
              ],
              decoration: const InputDecoration(labelText: 'Amount'),
            ),
            DropdownButtonFormField<String>(
              // ignore: deprecated_member_use
              value: _cadence,
              decoration: const InputDecoration(labelText: 'Cadence'),
              items: const [
                DropdownMenuItem(value: 'weekly', child: Text('Weekly')),
                DropdownMenuItem(value: 'monthly', child: Text('Monthly')),
                DropdownMenuItem(value: 'yearly', child: Text('Yearly')),
              ],
              onChanged: (v) => setState(() => _cadence = v ?? _cadence),
            ),
            const SizedBox(height: 8),
            OutlinedButton(
              onPressed: _busy || caseId == null ? null : _createRecurring,
              child: const Text('Create recurring schedule'),
            ),
          ],
        ),
      ),
    );
  }
}
