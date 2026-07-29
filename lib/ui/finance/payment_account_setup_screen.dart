import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import '../../design/design.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/finance/finance_extended_services.dart';
import '../../services/finance/finance_payment_urls.dart';
import '../widgets/trust_elements.dart';
import 'finance_compliance_disclosures_screen.dart';

/// Stripe Connect onboarding + terms acceptance (sandbox).
class PaymentAccountSetupScreen extends StatefulWidget {
  const PaymentAccountSetupScreen({super.key});

  @override
  State<PaymentAccountSetupScreen> createState() =>
      _PaymentAccountSetupScreenState();
}

class _PaymentAccountSetupScreenState extends State<PaymentAccountSetupScreen> {
  bool _busy = false;
  bool _termsAccepted = false;
  bool _privacyAccepted = false;

  Future<void> _acceptTerms() async {
    if (!_termsAccepted || !_privacyAccepted) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Accept terms and privacy to continue.')),
      );
      return;
    }
    setState(() => _busy = true);
    try {
      await FinancePaymentService.acceptTerms();
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Payment terms recorded.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not save terms: $e')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _startOnboarding() async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return;
    setState(() => _busy = true);
    try {
      final result = await FinancePaymentService.startOnboarding(
        refreshUrl: FinancePaymentUrls.onboardingRefresh(userId: uid),
        returnUrl: FinancePaymentUrls.onboardingReturn(userId: uid),
      );
      final url = (result['onboardingUrl'] ?? '').toString();
      if (url.isNotEmpty) {
        final opened = await FinancePaymentService.openCheckoutUrl(url);
        if (!opened && mounted) {
          ScaffoldMessenger.of(context).showSnackBar(
            const SnackBar(content: Text('Could not open Stripe onboarding.')),
          );
        }
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(
            content: Text(
              'Account status: ${result['status'] ?? 'unknown'}',
            ),
          ),
        );
      }
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Onboarding failed: $e')),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    final sandbox = FinancePaymentService.sandboxEnabled(flags);
    final uid = FirebaseAuth.instance.currentUser?.uid;

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Payment account'),
        backgroundColor: PLDesign.surface,
        actions: [
          IconButton(
            tooltip: 'Disclosures',
            icon: const Icon(Icons.policy_outlined),
            onPressed: () {
              Navigator.push(
                context,
                MaterialPageRoute(
                  builder: (_) => const FinanceComplianceDisclosuresScreen(),
                ),
              );
            },
          ),
        ],
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            TrustNote(
              text: sandbox
                  ? 'Sandbox mode: ParentLedger never holds your funds. '
                      'Payouts go through Stripe Connect to your linked account.'
                  : 'Payments are not enabled in this environment.',
            ),
            if (!sandbox) ...[
              const SizedBox(height: 16),
              Text(
                'Enable payments_sandbox_enabled in appConfig to test.',
                style: PLDesign.caption,
              ),
            ],
            const SizedBox(height: 16),
            if (uid != null)
              StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
                stream: FirebaseFirestore.instance
                    .collection('paymentAccounts')
                    .doc(uid)
                    .snapshots(),
                builder: (context, snap) {
                  final data = snap.data?.data();
                  final status = (data?['status'] ?? 'not_started').toString();
                  final termsAt = data?['termsAcceptedAt'];
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Text('Status: $status', style: PLDesign.sectionTitle),
                      const SizedBox(height: 8),
                      Text(
                        termsAt == null
                            ? 'Payment terms not yet accepted.'
                            : 'Payment terms accepted.',
                        style: PLDesign.caption,
                      ),
                    ],
                  );
                },
              ),
            const SizedBox(height: 16),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: _termsAccepted,
              onChanged: sandbox
                  ? (v) => setState(() => _termsAccepted = v ?? false)
                  : null,
              title: const Text('I accept the payment terms (draft)'),
            ),
            CheckboxListTile(
              contentPadding: EdgeInsets.zero,
              value: _privacyAccepted,
              onChanged: sandbox
                  ? (v) => setState(() => _privacyAccepted = v ?? false)
                  : null,
              title: const Text('I accept the privacy notice (draft)'),
            ),
            const SizedBox(height: 8),
            FilledButton(
              onPressed: (!_busy && sandbox) ? _acceptTerms : null,
              child: const Text('Record acceptance'),
            ),
            const SizedBox(height: 12),
            OutlinedButton(
              onPressed: (!_busy && sandbox) ? _startOnboarding : null,
              child: _busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Continue Stripe onboarding'),
            ),
            const SizedBox(height: 12),
            Text(
              'After Stripe finishes, return to the app. Settlement is confirmed '
              'only after Stripe webhooks — not when Checkout closes.',
              style: PLDesign.caption,
            ),
          ],
        ),
      ),
    );
  }
}
