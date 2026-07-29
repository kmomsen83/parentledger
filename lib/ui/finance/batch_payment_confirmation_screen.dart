import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../design/design.dart';
import '../../models/finance/batch_payment.dart';
import '../../models/finance/money.dart';
import '../../services/finance/batch_payment_export_pdf_service.dart';
import '../../services/finance/batch_payment_service.dart';
import '../pdf_preview_screen.dart';
import '../widgets/trust_elements.dart';

/// Post-checkout confirmation — paid only after webhook confirmation.
class BatchPaymentConfirmationScreen extends StatelessWidget {
  const BatchPaymentConfirmationScreen({
    super.key,
    required this.caseId,
    required this.batchPaymentId,
    required this.amountMinor,
    required this.expenseCount,
    this.currency = Money.defaultCurrency,
    this.confirmationNumber,
  });

  final String caseId;
  final String batchPaymentId;
  final int amountMinor;
  final int expenseCount;
  final String currency;
  final String? confirmationNumber;

  @override
  Widget build(BuildContext context) {
    final ref = FirebaseFirestore.instance
        .collection('cases')
        .doc(caseId)
        .collection('batchPayments')
        .doc(batchPaymentId);

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Batch payment status'),
        backgroundColor: PLDesign.surface,
      ),
      body: Container(
        decoration: PLDesign.screenGradient,
        child: StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
          stream: ref.snapshots(),
          builder: (context, snap) {
            final data = snap.data?.data();
            final status = BatchPaymentStatus.fromFirestore(data?['status']);
            final conf = (data?['confirmationNumber'] ?? confirmationNumber)
                ?.toString();
            final paid = status == BatchPaymentStatus.paid;
            final failed = status == BatchPaymentStatus.failed ||
                status == BatchPaymentStatus.canceled;
            final processing = status == BatchPaymentStatus.awaitingPayment ||
                status == BatchPaymentStatus.processing ||
                status == BatchPaymentStatus.reserved;

            return FutureBuilder<QuerySnapshot<Map<String, dynamic>>>(
              future: ref.collection('allocations').get(),
              builder: (context, allocSnap) {
                final allocations = allocSnap.data?.docs ?? [];
                return ListView(
                  padding: const EdgeInsets.all(16),
                  children: [
                    TrustNote(
                      text: paid
                          ? 'Payment confirmed by Stripe and allocated across the selected expenses.'
                          : failed
                              ? 'This batch payment did not complete. No charge was finalized for a failed checkout.'
                              : 'Checkout may have completed in the browser, but ParentLedger only marks paid after Stripe confirms via webhook.',
                    ),
                    const SizedBox(height: 16),
                    if (conf != null) ...[
                      Text('Confirmation #', style: PLDesign.caption),
                      Row(
                        children: [
                          Expanded(
                            child: Text(conf, style: PLDesign.sectionTitle),
                          ),
                          IconButton(
                            tooltip: 'Copy confirmation number',
                            onPressed: () {
                              Clipboard.setData(ClipboardData(text: conf));
                              ScaffoldMessenger.of(context).showSnackBar(
                                const SnackBar(content: Text('Copied')),
                              );
                            },
                            icon: const Icon(Icons.copy, size: 18),
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                    ],
                    Text(
                      'Total: \$${Money(amountMinor: amountMinor, currency: currency).formatMajor()}',
                      style: PLDesign.sectionTitle,
                    ),
                    Text(
                      'Expenses: ${data?['selectedExpenseCount'] ?? expenseCount}',
                      style: PLDesign.caption,
                    ),
                    const SizedBox(height: 8),
                    Row(
                      children: [
                        Icon(
                          paid
                              ? Icons.check_circle_outline
                              : failed
                                  ? Icons.error_outline
                                  : Icons.hourglass_bottom,
                          color: paid
                              ? Colors.green
                              : failed
                                  ? Colors.red
                                  : PLDesign.textMuted,
                          semanticLabel: status.label,
                        ),
                        const SizedBox(width: 8),
                        Text(
                          'Status: ${status.label}',
                          style: PLDesign.sectionTitle,
                        ),
                      ],
                    ),
                    if (processing)
                      const Padding(
                        padding: EdgeInsets.only(top: 8),
                        child: Text(
                          'Waiting for provider confirmation…',
                          style: PLDesign.caption,
                        ),
                      ),
                    const SizedBox(height: 16),
                    Text('Allocations', style: PLDesign.sectionTitle),
                    const SizedBox(height: 8),
                    ...allocations.map((d) {
                      final a = d.data();
                      final amount = a['amountAllocated'] as Map?;
                      final remaining = a['remainingBalanceAfter'] as Map?;
                      final amountMinorLocal =
                          amount?['amountMinor'] as int? ?? 0;
                      final remainingMinor =
                          remaining?['amountMinor'] as int? ?? 0;
                      return ListTile(
                        contentPadding: EdgeInsets.zero,
                        title: Text((a['title'] ?? a['expenseId'] ?? d.id)
                            .toString()),
                        subtitle: Text(
                          'Allocated \$${Money(amountMinor: amountMinorLocal).formatMajor()} · '
                          'Remaining \$${Money(amountMinor: remainingMinor).formatMajor()} · '
                          '${a['allocationStatus'] ?? ''}',
                        ),
                      );
                    }),
                    const SizedBox(height: 16),
                    if (paid) ...[
                      FilledButton(
                        onPressed: () async {
                          try {
                            final export =
                                await BatchPaymentService.generateExport(
                              caseId: caseId,
                              batchPaymentId: batchPaymentId,
                            );
                            final bytes =
                                await BatchPaymentExportPdfService.build(
                              Map<String, dynamic>.from(
                                export['export'] as Map? ?? {},
                              ),
                            );
                            if (!context.mounted) return;
                            await Navigator.push(
                              context,
                              MaterialPageRoute(
                                builder: (_) => PDFPreviewScreen(
                                  title: 'Batch payment receipt',
                                  initialBytes: bytes,
                                ),
                              ),
                            );
                          } catch (e) {
                            if (!context.mounted) return;
                            ScaffoldMessenger.of(context).showSnackBar(
                              SnackBar(content: Text('Export failed: $e')),
                            );
                          }
                        },
                        child: const Text('Download receipt'),
                      ),
                      const SizedBox(height: 8),
                    ],
                    OutlinedButton(
                      onPressed: () {
                        Navigator.popUntil(context, (r) => r.isFirst);
                      },
                      child: const Text('Return to expenses'),
                    ),
                  ],
                );
              },
            );
          },
        ),
      ),
    );
  }
}
