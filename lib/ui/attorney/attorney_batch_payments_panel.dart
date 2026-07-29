import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../models/finance/batch_payment.dart';
import '../../models/finance/money.dart';
import '../../services/finance/batch_payment_export_pdf_service.dart';
import '../../services/finance/batch_payment_service.dart';
import '../../services/finance/feature_flags_service.dart';
import '../pdf_preview_screen.dart';

/// Attorney read-only view of batch payments + allocations for a case.
class AttorneyBatchPaymentsPanel extends StatelessWidget {
  const AttorneyBatchPaymentsPanel({super.key, required this.caseId});

  final String caseId;

  @override
  Widget build(BuildContext context) {
    return FutureBuilder(
      future: FeatureFlagsService.instance.fetchOnce(),
      builder: (context, flagSnap) {
        final flags = flagSnap.data;
        if (flags == null || !BatchPaymentService.isEnabled(flags)) {
          return const SizedBox.shrink();
        }
        return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
          stream: FirebaseFirestore.instance
              .collection('cases')
              .doc(caseId)
              .collection('batchPayments')
              .orderBy('createdAt', descending: true)
              .limit(30)
              .snapshots(),
          builder: (context, snap) {
            if (snap.hasError) {
              return Text('Could not load batch payments: ${snap.error}');
            }
            if (!snap.hasData) {
              return const Center(child: CircularProgressIndicator());
            }
            final docs = snap.data!.docs;
            if (docs.isEmpty) {
              return const Padding(
                padding: EdgeInsets.all(12),
                child: Text(
                  'No batch payments recorded for this matter.',
                  style: PLDesign.caption,
                ),
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text('Batch payments', style: PLDesign.sectionTitle),
                const SizedBox(height: 8),
                ...docs.map((d) {
                  final b = d.data();
                  final status =
                      BatchPaymentStatus.fromFirestore(b['status']);
                  final total = b['totalCharged'] as Map?;
                  final totalMinor = total?['amountMinor'] as int? ?? 0;
                  final currency =
                      (total?['currency'] ?? b['currency'] ?? 'USD')
                          .toString();
                  return Material(
                    color: PLDesign.card,
                    borderRadius: BorderRadius.circular(12),
                    child: ExpansionTile(
                      title: Text(
                        b['confirmationNumber']?.toString() ?? d.id,
                        style: PLDesign.sectionTitle,
                      ),
                      subtitle: Text(
                        '${status.label} · '
                        '\$${Money(amountMinor: totalMinor, currency: currency).formatMajor()} · '
                        '${b['selectedExpenseCount'] ?? 0} expenses',
                        style: PLDesign.caption,
                      ),
                      children: [
                        StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
                          stream: d.reference
                              .collection('allocations')
                              .snapshots(),
                          builder: (context, allocSnap) {
                            final allocs = allocSnap.data?.docs ?? [];
                            return Column(
                              children: [
                                ...allocs.map((a) {
                                  final row = a.data();
                                  final amount =
                                      row['amountAllocated'] as Map?;
                                  return ListTile(
                                    dense: true,
                                    title: Text(
                                      (row['title'] ?? row['expenseId'] ?? a.id)
                                          .toString(),
                                    ),
                                    subtitle: Text(
                                      'Allocated \$${Money(amountMinor: amount?['amountMinor'] as int? ?? 0).formatMajor()} · '
                                      '${row['allocationStatus'] ?? ''} · '
                                      'receipt ${row['receiptId'] ?? '—'}',
                                    ),
                                  );
                                }),
                                TextButton(
                                  onPressed: () async {
                                    try {
                                      final export = await BatchPaymentService
                                          .generateExport(
                                        caseId: caseId,
                                        batchPaymentId: d.id,
                                      );
                                      final bytes =
                                          await BatchPaymentExportPdfService
                                              .build(
                                        Map<String, dynamic>.from(
                                          export['export'] as Map? ?? {},
                                        ),
                                      );
                                      if (!context.mounted) return;
                                      await Navigator.push(
                                        context,
                                        MaterialPageRoute(
                                          builder: (_) => PDFPreviewScreen(
                                            title: 'Batch payment export',
                                            initialBytes: bytes,
                                          ),
                                        ),
                                      );
                                    } catch (e) {
                                      if (!context.mounted) return;
                                      ScaffoldMessenger.of(context)
                                          .showSnackBar(
                                        SnackBar(
                                          content: Text('Export failed: $e'),
                                        ),
                                      );
                                    }
                                  },
                                  child: const Text('Export record'),
                                ),
                              ],
                            );
                          },
                        ),
                      ],
                    ),
                  );
                }),
              ],
            );
          },
        );
      },
    );
  }
}
