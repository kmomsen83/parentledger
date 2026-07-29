import 'dart:typed_data';

import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

/// Court-ready batch payment export PDF.
/// Wording does not claim legal admissibility.
class BatchPaymentExportPdfService {
  BatchPaymentExportPdfService._();

  static Future<Uint8List> build(Map<String, dynamic> export) async {
    final doc = pw.Document();
    final parties = Map<String, dynamic>.from(export['parties'] as Map? ?? {});
    final totals = Map<String, dynamic>.from(export['totals'] as Map? ?? {});
    final provider = Map<String, dynamic>.from(export['provider'] as Map? ?? {});
    final allocations = (export['allocations'] as List? ?? [])
        .map((e) => Map<String, dynamic>.from(e as Map))
        .toList();

    String money(dynamic raw) {
      if (raw is Map) {
        final minor = raw['amountMinor'] as int? ?? 0;
        final cur = (raw['currency'] ?? 'USD').toString();
        final major = (minor / 100).toStringAsFixed(2);
        return cur == 'USD' ? '\$$major' : '$major $cur';
      }
      return '—';
    }

    pw.Widget cell(String text, {bool header = false}) => pw.Padding(
          padding: const pw.EdgeInsets.all(3),
          child: pw.Text(
            text,
            style: pw.TextStyle(
              fontSize: 8,
              fontWeight: header ? pw.FontWeight.bold : pw.FontWeight.normal,
            ),
          ),
        );

    doc.addPage(
      pw.MultiPage(
        pageFormat: PdfPageFormat.letter,
        margin: const pw.EdgeInsets.all(36),
        build: (context) => [
          pw.Text(
            'ParentLedger',
            style: pw.TextStyle(fontSize: 18, fontWeight: pw.FontWeight.bold),
          ),
          pw.SizedBox(height: 4),
          pw.Text(
            'Batch payment record',
            style: pw.TextStyle(fontSize: 14, fontWeight: pw.FontWeight.bold),
          ),
          pw.SizedBox(height: 8),
          pw.Text(
            (export['disclaimer'] ??
                    "Generated from ParentLedger’s recorded payment and expense history.")
                .toString(),
            style: const pw.TextStyle(fontSize: 9, color: PdfColors.grey700),
          ),
          pw.SizedBox(height: 12),
          pw.Text('Confirmation #: ${export['confirmationNumber'] ?? '—'}'),
          pw.Text('Case / household: ${export['caseId'] ?? '—'}'),
          pw.Text('Generated: ${export['generatedAt'] ?? '—'}'),
          pw.Text('Status: ${export['statusLabel'] ?? export['status'] ?? '—'}'),
          pw.Text('Payer: ${parties['payerUserId'] ?? '—'}'),
          pw.Text('Recipient: ${parties['recipientUserId'] ?? '—'}'),
          pw.Text('Provider: ${provider['name'] ?? 'stripe'}'),
          pw.Text(
            'Provider payment intent: ${provider['paymentIntentId'] ?? '—'}',
          ),
          pw.Text(
            'Checkout session: ${provider['checkoutSessionId'] ?? '—'}',
          ),
          pw.SizedBox(height: 10),
          pw.Text('Subtotal: ${money(totals['subtotal'])}'),
          pw.Text('Processing fee: ${money(totals['processingFee'])}'),
          pw.Text('Total charged: ${money(totals['totalCharged'])}'),
          pw.SizedBox(height: 14),
          pw.Text(
            'Expense allocations',
            style: pw.TextStyle(fontWeight: pw.FontWeight.bold),
          ),
          pw.SizedBox(height: 6),
          pw.Table(
            border: pw.TableBorder.all(color: PdfColors.grey400, width: 0.4),
            children: [
              pw.TableRow(
                children: [
                  cell('Expense', header: true),
                  cell('Child', header: true),
                  cell('Category', header: true),
                  cell('Original', header: true),
                  cell('Share', header: true),
                  cell('Allocated', header: true),
                  cell('Remaining', header: true),
                  cell('Receipt', header: true),
                ],
              ),
              ...allocations.map(
                (a) => pw.TableRow(
                  children: [
                    cell((a['title'] ?? a['expenseId'] ?? '').toString()),
                    cell((a['childId'] ?? '').toString()),
                    cell((a['category'] ?? '').toString()),
                    cell(money(a['originalExpenseAmount'])),
                    cell(money(a['payerShare'])),
                    cell(money(a['amountAllocated'])),
                    cell(money(a['remainingBalanceAfter'])),
                    cell((a['receiptId'] ?? '').toString()),
                  ],
                ),
              ),
            ],
          ),
          pw.SizedBox(height: 16),
          pw.Text(
            'Audit reference: ${export['auditReference'] ?? '—'}',
            style: const pw.TextStyle(fontSize: 8),
          ),
        ],
      ),
    );

    return doc.save();
  }
}
