import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../widgets/trust_elements.dart';

/// Phase 4 compliance / disclosure placeholders (not legal advice).
class FinanceComplianceDisclosuresScreen extends StatelessWidget {
  const FinanceComplianceDisclosuresScreen({super.key});

  static const _sections = <(String, String)>[
    (
      'Funds custody',
      'ParentLedger does not hold, custody, or escrow co-parent reimbursement '
          'funds. When peer payments are enabled, money moves through a '
          'regulated third-party payment provider (Stripe Connect).',
    ),
    (
      'Not a bank or money transmitter product',
      'ParentLedger is a co-parenting coordination product. Payment rails are '
          'provided by Stripe. Availability depends on Stripe account status, '
          'geography, and risk controls.',
    ),
    (
      'Not legal advice',
      'Expense records, disputes, AI summaries, and report exports are '
          'informational tools for your records. They do not create court '
          'orders, determine liability, or replace advice from your attorney.',
    ),
    (
      'Ryno limitations',
      'Ryno suggestions (receipt review, neutral rewrite, dispute summary) '
          'can be wrong. Always verify amounts and documents before approving '
          'or paying. AI never auto-sends messages or auto-pays.',
    ),
    (
      'Production payments',
      'Live (production) peer payments stay disabled until legal, compliance, '
          'and operational review is complete. Sandbox testing does not imply '
          'production readiness.',
    ),
    (
      'Fees',
      'Platform application fees are currently configured as zero. Payment '
          'network / Stripe fees may still apply per Stripe’s pricing. Any '
          'future ParentLedger fee requires separate disclosure and legal review.',
    ),
    (
      'Privacy & audit',
      'Financial timeline events and payment metadata may be retained for '
          'dispute history and audit. Card numbers and bank credentials are '
          'never stored by ParentLedger.',
    ),
  ];

  @override
  Widget build(BuildContext context) {
    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Disclosures'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const TrustNote(
              text: 'Draft compliance copy for product transparency. Counsel '
                  'must review before production payments launch.',
            ),
            const SizedBox(height: 16),
            for (final section in _sections) ...[
              Text(section.$1, style: PLDesign.sectionTitle),
              const SizedBox(height: 6),
              Text(section.$2, style: PLDesign.caption.copyWith(height: 1.4)),
              const SizedBox(height: 16),
            ],
          ],
        ),
      ),
    );
  }
}
