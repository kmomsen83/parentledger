import 'dart:io';
import 'dart:typed_data';

import 'package:intl/intl.dart';
import 'package:path_provider/path_provider.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;
import 'package:printing/printing.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'case_court_caption_service.dart';

class CourtPdfService {
  static const String _lastCourtSummaryPdfPathKey =
      'last_court_summary_pdf_path';

  /// Builds the standard court summary PDF as bytes (no system print/share UI).
  static Future<Uint8List> buildCourtSummaryPdfBytes({
    required int complianceScore,
    required int exchanges,
    required int violations,
    required int proposals,
    required int messages,
    required int expenses,
    required int documents,
    required List<Map<String, dynamic>> events,
    required String narrative,
  }) async {
final pdf = pw.Document();

final now = DateTime.now();
final formattedDate =
DateFormat('MM/dd/yyyy HH:mm').format(now);

pdf.addPage(
pw.MultiPage(
margin: const pw.EdgeInsets.all(32),
build: (context) => [

/// ================================
/// 🔷 HEADER
/// ================================
pw.Text(
"ParentLedger Court Summary",
style: pw.TextStyle(
fontSize: 22,
fontWeight: pw.FontWeight.bold,
),
),

pw.SizedBox(height: 4),

pw.Text(
"Generated: $formattedDate",
style: const pw.TextStyle(fontSize: 10),
),

pw.Divider(),

/// ================================
/// ⚖️ COMPLIANCE SCORE
/// ================================
pw.Container(
padding: const pw.EdgeInsets.all(14),
decoration: pw.BoxDecoration(
border: pw.Border.all(),
),
child: pw.Column(
crossAxisAlignment: pw.CrossAxisAlignment.start,
children: [
pw.Text(
"Compliance Score",
style: pw.TextStyle(
fontWeight: pw.FontWeight.bold),
),
pw.SizedBox(height: 6),
pw.Text(
"$complianceScore%",
style: pw.TextStyle(
fontSize: 26,
fontWeight: pw.FontWeight.bold,
),
),
],
),
),

pw.SizedBox(height: 20),

/// ================================
/// 📊 METRICS TABLE
/// ================================
pw.Text(
"Activity Metrics",
style: pw.TextStyle(
fontWeight: pw.FontWeight.bold),
),

pw.SizedBox(height: 10),

pw.Table(
border: pw.TableBorder.all(),
columnWidths: {
0: const pw.FlexColumnWidth(2),
1: const pw.FlexColumnWidth(1),
},
children: [
_row("Exchanges", exchanges),
_row("Violations", violations),
_row("Proposals", proposals),
_row("Messages", messages),
_row("Expenses", expenses),
_row("Documents", documents),
],
),

pw.SizedBox(height: 20),

/// ================================
/// ⚠️ EVENT TIMELINE
/// ================================
pw.Text(
"Recorded Events",
style: pw.TextStyle(
fontWeight: pw.FontWeight.bold),
),

pw.SizedBox(height: 10),

if (events.isEmpty)
pw.Text(
"No recorded events",
style: const pw.TextStyle(fontSize: 10),
),

...events.map((e) {
final type = e["type"] ?? "unknown";
final severity = e["severity"] ?? 1;
final date = e["date"] ?? "";

return pw.Container(
margin: const pw.EdgeInsets.only(bottom: 6),
child: pw.Text(
"- $type (severity: $severity) $date",
style: const pw.TextStyle(fontSize: 10),
),
);
}),

pw.SizedBox(height: 20),

/// ================================
/// 🧠 CASE SUMMARY
/// ================================
pw.Text(
"Case Summary",
style: pw.TextStyle(
fontWeight: pw.FontWeight.bold),
),

pw.SizedBox(height: 8),

pw.Text(
narrative,
style: const pw.TextStyle(fontSize: 11),
),

pw.SizedBox(height: 20),

/// ================================
/// 🔐 DISCLAIMER
/// ================================
pw.Text(
"This report is generated from recorded user-entered data and system logs. "
"It is intended for documentation purposes only and does not constitute legal advice or determination.",
style: const pw.TextStyle(fontSize: 9),
),
],
),
);

    return Uint8List.fromList(await pdf.save());
  }

  /// Writes PDF bytes to the app temp directory and flushes to disk (safe before opening a viewer).
  static Future<File> writePdfBytesToTempFile(
    Uint8List bytes, {
    String? filename,
  }) async {
    final dir = await getTemporaryDirectory();
    final name = filename ??
        'court_summary_${DateTime.now().millisecondsSinceEpoch}.pdf';
    final file = File('${dir.path}/$name');
    await file.writeAsBytes(bytes, flush: true);
    return file;
  }

  static Future<void> rememberLastGeneratedCourtSummaryPath(String path) async {
    final prefs = await SharedPreferences.getInstance();
    await prefs.setString(_lastCourtSummaryPdfPathKey, path);
  }

  /// Path to the last generated court summary PDF in temp storage, if it still exists.
  static Future<String?> getLastGeneratedCourtSummaryPath() async {
    final prefs = await SharedPreferences.getInstance();
    final p = prefs.getString(_lastCourtSummaryPdfPathKey);
    if (p != null && p.isNotEmpty && File(p).existsSync()) {
      return p;
    }
    return null;
  }

  /// Custody Risk screen — court summary as PDF bytes (upload to Storage; no print dialog).
  static Future<Uint8List> buildCustodyRiskCourtSummaryPdfBytes({
    required int interactionScore,
    required String scoreLabel,
    required List<Map<String, dynamic>> riskEventLines,
    required List<String> recommendations,
    String? caseId,
  }) async {
    final pdf = pw.Document();
    final now = DateTime.now();
    final headerDate = DateFormat('MMMM d, y').format(now);
    final headerTime = DateFormat('MM/dd/yyyy HH:mm').format(now);
    final caption = (caseId != null && caseId.isNotEmpty)
        ? await CaseCourtCaptionService.fetch(caseId)
        : const CaseCourtCaption();
    final courtLabel = caption.hasCourtCaseNumber
        ? 'Court case no.: ${caption.courtCaseNumber}'
        : null;

    pdf.addPage(
      pw.MultiPage(
        margin: const pw.EdgeInsets.all(32),
        build: (context) => [
          pw.Text(
            'ParentLedger — Court Summary (Custody Risk)',
            style: pw.TextStyle(
              fontSize: 20,
              fontWeight: pw.FontWeight.bold,
            ),
          ),
          pw.SizedBox(height: 6),
          pw.Text(
            'Generated: $headerTime',
            style: const pw.TextStyle(fontSize: 10),
          ),
          if (courtLabel != null)
            pw.Text(
              courtLabel,
              style: const pw.TextStyle(fontSize: 9),
            ),
          pw.Divider(),
          pw.SizedBox(height: 12),
          pw.Text(
            'Interaction score',
            style: pw.TextStyle(
              fontWeight: pw.FontWeight.bold,
              fontSize: 12,
            ),
          ),
          pw.SizedBox(height: 6),
          pw.Container(
            padding: const pw.EdgeInsets.all(12),
            decoration: pw.BoxDecoration(
              border: pw.Border.all(),
            ),
            child: pw.Column(
              crossAxisAlignment: pw.CrossAxisAlignment.start,
              children: [
                pw.Text(
                  '$interactionScore',
                  style: pw.TextStyle(
                    fontSize: 28,
                    fontWeight: pw.FontWeight.bold,
                  ),
                ),
                pw.Text(
                  scoreLabel,
                  style: const pw.TextStyle(fontSize: 11),
                ),
              ],
            ),
          ),
          pw.SizedBox(height: 16),
          pw.Text(
            'Recorded risk events',
            style: pw.TextStyle(
              fontWeight: pw.FontWeight.bold,
              fontSize: 12,
            ),
          ),
          pw.SizedBox(height: 8),
          if (riskEventLines.isEmpty)
            pw.Text(
              'No recorded events in this export window.',
              style: const pw.TextStyle(fontSize: 10),
            )
          else
            ...riskEventLines.map((e) {
              final type = e['type'] ?? 'unknown';
              final severity = e['severity'] ?? 1;
              final ts = e['timestampLabel'] ?? '';
              return pw.Padding(
                padding: const pw.EdgeInsets.only(bottom: 6),
                child: pw.Text(
                  '- $type (severity: $severity) $ts',
                  style: const pw.TextStyle(fontSize: 10),
                ),
              );
            }),
          pw.SizedBox(height: 16),
          pw.Text(
            'Suggested documentation practices',
            style: pw.TextStyle(
              fontWeight: pw.FontWeight.bold,
              fontSize: 12,
            ),
          ),
          pw.SizedBox(height: 8),
          if (recommendations.isEmpty)
            pw.Text(
              '—',
              style: const pw.TextStyle(fontSize: 10),
            )
          else
            ...recommendations.map(
              (r) => pw.Padding(
                padding: const pw.EdgeInsets.only(bottom: 4),
                child: pw.Text(
                  '• $r',
                  style: const pw.TextStyle(fontSize: 10),
                ),
              ),
            ),
          pw.SizedBox(height: 20),
          pw.Text(
            'Report date (cover): $headerDate',
            style: const pw.TextStyle(fontSize: 9),
          ),
          pw.SizedBox(height: 12),
          pw.Text(
            'This report is generated from recorded user-entered data and system logs. '
            'It is intended for documentation purposes only and does not constitute legal advice or a legal determination.',
            style: const pw.TextStyle(fontSize: 9),
          ),
        ],
      ),
    );

    return Uint8List.fromList(await pdf.save());
  }

/// Legal communication log (messages) for court documentation.
static Future<Uint8List> buildCommunicationLogBytes({
  required String conversationTitle,
  required String generatedAtLabel,
  required List<Map<String, String>> entries,
  String? caseId,
}) async {
  final pdf = pw.Document();
  final caption = (caseId != null && caseId.isNotEmpty)
      ? await CaseCourtCaptionService.fetch(caseId)
      : const CaseCourtCaption();
  final courtRef = caption.hasCourtCaseNumber
      ? 'Court case no. ${caption.courtCaseNumber}'
      : 'ParentLedger matter record';

  pdf.addPage(
    pw.MultiPage(
      pageFormat: PdfPageFormat.letter,
      margin: const pw.EdgeInsets.all(72),
      header: (ctx) => pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.start,
        children: [
          pw.Text(
            'PARENTLEDGER COMMUNICATION LOG',
            style: pw.TextStyle(
              fontSize: 11,
              fontWeight: pw.FontWeight.bold,
              letterSpacing: 0.4,
            ),
          ),
          pw.SizedBox(height: 2),
          pw.Text(
            conversationTitle,
            style: const pw.TextStyle(fontSize: 9, color: PdfColors.grey700),
          ),
          pw.Divider(thickness: 0.8, color: PdfColors.grey600),
          pw.SizedBox(height: 8),
        ],
      ),
      footer: (ctx) => pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.stretch,
        children: [
          pw.Divider(thickness: 0.5, color: PdfColors.grey400),
          pw.SizedBox(height: 4),
          pw.Row(
            mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
            children: [
              pw.Text(
                'Neutral system record · $courtRef',
                style: const pw.TextStyle(fontSize: 8, color: PdfColors.grey700),
              ),
              pw.Text(
                'Page ${ctx.pageNumber} of ${ctx.pagesCount}',
                style: const pw.TextStyle(fontSize: 8, color: PdfColors.grey700),
              ),
            ],
          ),
        ],
      ),
      build: (context) => [
        pw.Text(
          'Communication log',
          style: pw.TextStyle(
            fontSize: 18,
            fontWeight: pw.FontWeight.bold,
          ),
        ),
        pw.SizedBox(height: 6),
        pw.Text(
          'Neutral record of immutable ParentLedger messages',
          style: pw.TextStyle(
            fontSize: 10,
            fontWeight: pw.FontWeight.bold,
          ),
        ),
        pw.SizedBox(height: 4),
        pw.Text(
          'Generated: $generatedAtLabel',
          style: const pw.TextStyle(fontSize: 10),
        ),
        pw.SizedBox(height: 2),
        pw.Text(
          'Messages included: ${entries.length}',
          style: const pw.TextStyle(fontSize: 10),
        ),
        pw.SizedBox(height: 12),
        if (entries.isEmpty)
          pw.Text(
            'No messages in this export.',
            style: const pw.TextStyle(fontSize: 10),
          )
        else
          ...entries.map((e) {
            final date = e['date'] ?? e['header'] ?? '';
            final sender = (e['senderName'] ?? '').trim().isNotEmpty
                ? e['senderName']!
                : 'Participant';
            final message = e['message'] ?? e['body'] ?? '';
            return pw.Container(
              margin: const pw.EdgeInsets.only(bottom: 10),
              padding: const pw.EdgeInsets.all(12),
              decoration: pw.BoxDecoration(
                border: pw.Border.all(width: 0.6, color: PdfColors.grey500),
                borderRadius: pw.BorderRadius.circular(4),
              ),
              child: pw.Column(
                crossAxisAlignment: pw.CrossAxisAlignment.start,
                children: [
                  pw.Text(
                    date,
                    style: pw.TextStyle(
                      fontSize: 9,
                      fontWeight: pw.FontWeight.bold,
                      color: PdfColors.grey700,
                    ),
                  ),
                  pw.SizedBox(height: 2),
                  pw.Text(
                    'From: $sender',
                    style: pw.TextStyle(
                      fontSize: 10,
                      fontWeight: pw.FontWeight.bold,
                    ),
                  ),
                  pw.SizedBox(height: 8),
                  pw.Text(
                    message,
                    style: const pw.TextStyle(fontSize: 10, lineSpacing: 2.2),
                  ),
                ],
              ),
            );
          }),
        pw.SizedBox(height: 16),
        pw.Text(
          'This document is a neutral, system-generated summary of recorded '
          'communications. No interpretation or modification has been applied. '
          'Generated by ParentLedger · $generatedAtLabel',
          style: const pw.TextStyle(fontSize: 8, lineSpacing: 2, color: PdfColors.grey700),
        ),
      ],
    ),
  );

  return Uint8List.fromList(await pdf.save());
}

/// Opens the system print dialog. Prefer [buildCommunicationLogBytes] + in-app preview.
static Future<void> generateCommunicationLog({
  required String conversationTitle,
  required String generatedAtLabel,
  required List<Map<String, String>> entries,
  String? caseId,
}) async {
  final bytes = await buildCommunicationLogBytes(
    conversationTitle: conversationTitle,
    generatedAtLabel: generatedAtLabel,
    entries: entries,
    caseId: caseId,
  );
  await Printing.layoutPdf(onLayout: (format) async => bytes);
}

/// ================================
/// 📊 TABLE ROW HELPER
/// ================================
static pw.TableRow _row(String label, int value) {
return pw.TableRow(
children: [
pw.Padding(
padding: const pw.EdgeInsets.all(6),
child: pw.Text(label),
),
pw.Padding(
padding: const pw.EdgeInsets.all(6),
child: pw.Text(value.toString()),
),
],
);
}
}
