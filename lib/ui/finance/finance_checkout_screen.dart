import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:uuid/uuid.dart';

import '../../design/design.dart';
import '../../models/finance/money.dart';
import '../../services/finance/finance_extended_services.dart';
import '../../services/finance/finance_payment_urls.dart';
import '../widgets/trust_elements.dart';
import 'payment_confirmation_screen.dart';

/// Starts hosted Stripe Checkout for an approved reimbursement.
class FinanceCheckoutScreen extends StatefulWidget {
  const FinanceCheckoutScreen({
    super.key,
    required this.caseId,
    required this.expenseId,
    required this.remainingMinor,
    this.currency = Money.defaultCurrency,
  });

  final String caseId;
  final String expenseId;
  final int remainingMinor;
  final String currency;

  @override
  State<FinanceCheckoutScreen> createState() => _FinanceCheckoutScreenState();
}

class _FinanceCheckoutScreenState extends State<FinanceCheckoutScreen> {
  late final TextEditingController _amount;
  bool _busy = false;

  @override
  void initState() {
    super.initState();
    _amount = TextEditingController(
      text: Money(amountMinor: widget.remainingMinor).formatMajor(),
    );
  }

  @override
  void dispose() {
    _amount.dispose();
    super.dispose();
  }

  Future<void> _pay() async {
    if (_busy) return;
    setState(() => _busy = true);
    try {
      final minor = Money.fromMajorString(_amount.text.trim()).amountMinor;
      if (minor <= 0 || minor > widget.remainingMinor) {
        throw StateError(
          'Amount must be between \$0.01 and '
          '\$${Money(amountMinor: widget.remainingMinor).formatMajor()}.',
        );
      }
      final idem = const Uuid().v4();
      final session = await FinancePaymentService.createCheckout(
        caseId: widget.caseId,
        expenseId: widget.expenseId,
        amountMinor: minor,
        idempotencyKey: idem,
        successUrl: FinancePaymentUrls.checkoutSuccess(
          caseId: widget.caseId,
          expenseId: widget.expenseId,
          paymentId: 'pending',
        ),
        cancelUrl: FinancePaymentUrls.checkoutCancel(
          caseId: widget.caseId,
          expenseId: widget.expenseId,
        ),
      );
      if (!mounted) return;
      final opened =
          await FinancePaymentService.openCheckoutUrl(session.checkoutUrl);
      if (!mounted) return;
      if (!opened) {
        ScaffoldMessenger.of(context).showSnackBar(
          const SnackBar(content: Text('Could not open Checkout.')),
        );
        return;
      }
      await Navigator.pushReplacement(
        context,
        MaterialPageRoute(
          builder: (_) => PaymentConfirmationScreen(
            caseId: widget.caseId,
            expenseId: widget.expenseId,
            paymentId: session.paymentId,
            amountMinor: session.amountMinor,
            currency: session.currency,
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Checkout failed: $e')),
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
        title: const Text('Pay reimbursement'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: ListView(
          padding: const EdgeInsets.all(16),
          children: [
            const TrustNote(
              text: 'ParentLedger does not hold funds. You pay the other parent '
                  'through Stripe Checkout. Status updates after webhook confirmation.',
            ),
            const SizedBox(height: 16),
            Text(
              'Remaining balance: '
              '\$${Money(amountMinor: widget.remainingMinor).formatMajor()}',
              style: PLDesign.sectionTitle,
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _amount,
              keyboardType:
                  const TextInputType.numberWithOptions(decimal: true),
              inputFormatters: [
                FilteringTextInputFormatter.allow(RegExp(r'[0-9.]')),
              ],
              decoration: const InputDecoration(labelText: 'Amount to pay'),
            ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: _busy ? null : _pay,
              child: _busy
                  ? const SizedBox(
                      width: 20,
                      height: 20,
                      child: CircularProgressIndicator(strokeWidth: 2),
                    )
                  : const Text('Continue to Stripe Checkout'),
            ),
          ],
        ),
      ),
    );
  }
}
