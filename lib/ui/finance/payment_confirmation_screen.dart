import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../models/finance/money.dart';
import '../widgets/trust_elements.dart';

/// Post-checkout waiting room — paid only after webhook confirmation.
class PaymentConfirmationScreen extends StatelessWidget {
  const PaymentConfirmationScreen({
    super.key,
    required this.caseId,
    required this.expenseId,
    required this.paymentId,
    required this.amountMinor,
    this.currency = Money.defaultCurrency,
  });

  final String caseId;
  final String expenseId;
  final String paymentId;
  final int amountMinor;
  final String currency;

  @override
  Widget build(BuildContext context) {
    final ref = FirebaseFirestore.instance
        .collection('cases')
        .doc(caseId)
        .collection('expenses')
        .doc(expenseId)
        .collection('payments')
        .doc(paymentId);

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Payment status'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
          stream: ref.snapshots(),
          builder: (context, snap) {
            final data = snap.data?.data();
            final status = (data?['status'] ?? 'checkout_created').toString();
            final confirmed = data?['webhookConfirmedAt'] != null;
            final paid = status == 'paid' && confirmed;

            return ListView(
              padding: const EdgeInsets.all(16),
              children: [
                TrustNote(
                  text: paid
                      ? 'Payment confirmed by Stripe. Thank you.'
                      : 'Checkout may have completed in the browser, but '
                          'ParentLedger only marks paid after Stripe confirms '
                          'via webhook.',
                ),
                const SizedBox(height: 16),
                Text(
                  'Amount: \$${Money(amountMinor: amountMinor, currency: currency).formatMajor()}',
                  style: PLDesign.sectionTitle,
                ),
                const SizedBox(height: 8),
                Text('Status: $status', style: PLDesign.caption),
                Text(
                  confirmed ? 'Webhook: confirmed' : 'Webhook: pending',
                  style: PLDesign.caption,
                ),
                const SizedBox(height: 24),
                if (paid)
                  FilledButton(
                    onPressed: () => Navigator.pop(context),
                    child: const Text('Done'),
                  )
                else
                  OutlinedButton(
                    onPressed: () => Navigator.pop(context),
                    child: const Text('Back to expense'),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}
