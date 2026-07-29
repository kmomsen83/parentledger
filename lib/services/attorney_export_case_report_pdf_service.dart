import 'dart:typed_data';

import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:intl/intl.dart';
import 'package:pdf/pdf.dart';
import 'package:pdf/widgets.dart' as pw;

import '../models/case_event.dart';
import 'ai_service.dart';
import 'attorney_pdf_branding_service.dart';
import 'case_court_caption_service.dart';
import 'case_document_service.dart';
import 'case_event_service.dart';
import 'case_messaging_service.dart';
import 'timeline_actor_resolver.dart';

/// Counsel-configured export: date range + section picks, court-grade PDF.
class AttorneyExportCaseReportConfig {
  AttorneyExportCaseReportConfig({
    required this.rangeStartInclusive,
    required this.rangeEndInclusive,
    this.includeSummary = true,
    this.includeTimeline = true,
    this.includeMessages = true,
    this.includeDocuments = true,
  });

  final DateTime rangeStartInclusive;
  final DateTime rangeEndInclusive;
  final bool includeSummary;
  final bool includeTimeline;
  final bool includeMessages;
  final bool includeDocuments;

  DateTime get _startDay => DateTime(
        rangeStartInclusive.year,
        rangeStartInclusive.month,
        rangeStartInclusive.day,
      );

  DateTime get _endDay => DateTime(
        rangeEndInclusive.year,
        rangeEndInclusive.month,
        rangeEndInclusive.day,
        23,
        59,
        59,
        999,
      );

  bool _inRange(DateTime t) =>
      !t.isBefore(_startDay) && !t.isAfter(_endDay);

  bool get hasAnySection =>
      includeSummary ||
      includeTimeline ||
      includeMessages ||
      includeDocuments;
}

/// Builds a court-grade printable record scoped to [caseId] and [config]:
/// formal caption page, table of contents, numbered exhibits-style sections,
/// and a closing certification of records page.
class AttorneyExportCaseReportPdfService {
  AttorneyExportCaseReportPdfService._();

  static final _dateFmt = DateFormat('MMMM d, yyyy');
  static final _dateTimeFmt = DateFormat('MMMM d, yyyy · h:mm a');
  static final _isoFmt = DateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'");
  static const double _margin = 72; // 1-inch court margins

  static Future<void> _ensureEvents(String caseId) async {
    var list = await CaseEventService.fetchCaseEvents(caseId);
    if (list.isEmpty) {
      await CaseEventService.backfillCaseEvents(caseId);
    }
  }

  static String _childNamesLineFromLegacy(Map<String, dynamic>? caseMap) {
    final raw = caseMap?['children'];
    if (raw is! List) return '';
    final names = <String>[];
    for (final item in raw) {
      if (item is Map) {
        final m = Map<String, dynamic>.from(item);
        final n = (m['name'] ??
                m['displayName'] ??
                m['firstName'] ??
                '')
            .toString()
            .trim();
        if (n.isNotEmpty) names.add(n);
      } else if (item is String && item.trim().isNotEmpty) {
        names.add(item.trim());
      }
    }
    return names.join(', ');
  }

  static Future<String> _childNamesLine(String caseId, Map<String, dynamic>? caseMap) async {
    try {
      final snap = await FirebaseFirestore.instance
          .collection('cases')
          .doc(caseId)
          .collection('children')
          .get();
      final names = snap.docs
          .map((d) => (d.data()['name'] ?? '').toString().trim())
          .where((n) => n.isNotEmpty)
          .toList();
      if (names.isNotEmpty) return names.join(', ');
    } catch (_) {
      // Fall through to legacy array.
    }
    final legacy = _childNamesLineFromLegacy(caseMap);
    return legacy.isEmpty ? 'Not specified on file' : legacy;
  }

  static (String, String) _partyNames(
    List<String> memberIds,
    Map<String, TimelineActor> actors,
  ) {
    final a = memberIds.isNotEmpty
        ? (actors[memberIds.first]?.fullName ?? 'Parent A')
        : 'Parent A';
    final b = memberIds.length > 1
        ? (actors[memberIds[1]]?.fullName ?? 'Parent B')
        : 'Parent B';
    return (a, b);
  }

  static Future<Uint8List> buildPdfBytes({
    required String caseId,
    required AttorneyExportCaseReportConfig config,
  }) async {
    if (!config.hasAnySection) {
      throw ArgumentError('Select at least one section to export.');
    }

    await _ensureEvents(caseId);

    final db = FirebaseFirestore.instance;
    final caseSnap = await db.collection('cases').doc(caseId).get();
    final caseMap = caseSnap.data();
    final caption = CaseCourtCaption.fromMap(caseMap);
    final memberIds =
        List<String>.from(caseMap?['memberIds'] ?? caseMap?['members'] ?? []);

    final actors = await TimelineActor.loadMany(memberIds);
    final (partyA, partyB) = _partyNames(memberIds, actors);
    final partiesLine = '$partyA and $partyB';
    final childrenLine = await _childNamesLine(caseId, caseMap);
    final rangeLabel =
        '${_dateFmt.format(config._startDay)} through ${_dateFmt.format(config._endDay)}';
    final generatedAt = DateTime.now();

    // Counsel letterhead (firm, bar number) for the caption + certification.
    AttorneyPdfBrandData? brand;
    try {
      brand = await AttorneyPdfBrandingService.loadForCurrentUser();
    } catch (_) {
      brand = null;
    }

    final messages = config.includeMessages
        ? await CaseMessagingService.fetchMessagesChronological(
            caseId: caseId,
            conversationId: CaseMessagingService.defaultConversationId,
            limit: 500,
            rangeStartInclusive: config._startDay,
            rangeEndInclusive: config._endDay,
          )
        : <Map<String, dynamic>>[];

    final senderIds =
        messages.map((m) => (m['senderId'] ?? '').toString()).toSet();
    final senderActors =
        senderIds.isEmpty ? <String, TimelineActor>{} : await TimelineActor.loadMany(senderIds);

    List<CaseEvent> eventsInRange = [];
    if (config.includeTimeline) {
      final all = await CaseEventService.fetchCaseEvents(caseId);
      eventsInRange = all.where((e) => config._inRange(e.createdAt)).toList()
        ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
    }

    final missedInPeriod = eventsInRange
        .where((e) => e.type.toLowerCase() == 'exchange_missed')
        .length;
    final flaggedInPeriod = messages
        .where((m) =>
            ((m['legalFlag'] ?? '') as Object).toString().trim().isNotEmpty)
        .length;

    List<QueryDocumentSnapshot<Map<String, dynamic>>> documentRows = [];
    Map<String, TimelineActor> docActors = {};
    if (config.includeDocuments) {
      final documentsSnap =
          await CaseDocumentService.documentsCol(caseId).get();
      documentRows = documentsSnap.docs.where((d) {
        final m = d.data();
        if (m['deleted'] == true || m['superseded'] == true) return false;
        final ta = m['uploadedAt'] ?? m['createdAt'];
        if (ta is! Timestamp) return false;
        return config._inRange(ta.toDate());
      }).toList()
        ..sort((a, b) {
          final ta = a.data()['uploadedAt'] ?? a.data()['createdAt'];
          final tb = b.data()['uploadedAt'] ?? b.data()['createdAt'];
          final da = ta is Timestamp
              ? ta.toDate()
              : DateTime.fromMillisecondsSinceEpoch(0);
          final db_ = tb is Timestamp
              ? tb.toDate()
              : DateTime.fromMillisecondsSinceEpoch(0);
          return da.compareTo(db_);
        });
      final uploaderIds = documentRows
          .map((d) => (d.data()['uploadedBy'] ?? '').toString())
          .toSet();
      docActors = uploaderIds.isEmpty
          ? {}
          : await TimelineActor.loadMany(uploaderIds);
    }

    String summaryText = '';
    if (config.includeSummary) {
      final lines = messages
          .map((m) => (m['text'] ?? '').toString().trim())
          .where((s) => s.isNotEmpty)
          .toList();
      final metrics = StringBuffer()
        ..writeln(
          'Reporting period counts (system-computed):\n'
          '•  Documented timeline entries in period: ${eventsInRange.length}\n'
          '•  Missed exchange events recorded: $missedInPeriod\n'
          '•  Messages bearing legal flags: $flaggedInPeriod\n',
        );
      if (lines.isEmpty) {
        summaryText =
            '${metrics.toString().trim()}\n\nNo message text falls within the selected range; a narrative summary cannot be generated from transcripts.';
      } else {
        try {
          final ai = await AiService.generateCourtSummary(lines);
          summaryText =
              '${metrics.toString().trim()}\n\nNarrative summary (neutral tone; AI-assisted, for reference only):\n\n$ai';
        } catch (_) {
          summaryText =
              '${metrics.toString().trim()}\n\n${AiService.insightsUnavailableMessage}';
        }
      }
    }

    // Serif theme — court filings convention.
    final theme = pw.ThemeData.withFont(
      base: pw.Font.times(),
      bold: pw.Font.timesBold(),
      italic: pw.Font.timesItalic(),
      boldItalic: pw.Font.timesBoldItalic(),
    );

    // Section plan (Roman numerals) drives TOC + headings.
    final sections = <(String, String)>[
      if (config.includeSummary)
        ('I', 'Summary of Reporting Period'),
      if (config.includeTimeline)
        (_roman(1 + (config.includeSummary ? 1 : 0)), 'Chronological Record of Events'),
      if (config.includeMessages)
        (
          _roman(1 +
              (config.includeSummary ? 1 : 0) +
              (config.includeTimeline ? 1 : 0)),
          'Communication Log (Verbatim)'
        ),
      if (config.includeDocuments)
        (
          _roman(1 +
              (config.includeSummary ? 1 : 0) +
              (config.includeTimeline ? 1 : 0) +
              (config.includeMessages ? 1 : 0)),
          'Index of Documents on File'
        ),
    ];
    final certNumeral = _roman(sections.length + 1);

    final pdf = pw.Document(theme: theme);

    // ---------------------------------------------------------------- caption
    pdf.addPage(
      pw.Page(
        pageFormat: PdfPageFormat.letter,
        margin: const pw.EdgeInsets.all(_margin),
        build: (_) => _captionPage(
          partyA: partyA,
          partyB: partyB,
          childrenLine: childrenLine,
          rangeLabel: rangeLabel,
          caption: caption,
          generatedAt: generatedAt,
          brand: brand,
          sections: sections,
          certNumeral: certNumeral,
        ),
      ),
    );

    // ---------------------------------------------------------------- body
    pdf.addPage(
      pw.MultiPage(
        pageFormat: PdfPageFormat.letter,
        margin: const pw.EdgeInsets.all(_margin),
        maxPages: 8000,
        header: (_) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Row(
              mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
              children: [
                pw.Text(
                  'In re: $partiesLine',
                  style: pw.TextStyle(
                      fontSize: 9, fontWeight: pw.FontWeight.bold),
                ),
                pw.Text(
                  'Co-Parenting Record Report',
                  style: const pw.TextStyle(
                      fontSize: 8, color: PdfColors.grey800),
                ),
              ],
            ),
            pw.Text(
              'Reporting period: $rangeLabel',
              style: const pw.TextStyle(fontSize: 8, color: PdfColors.grey800),
            ),
            pw.Divider(thickness: 0.5, color: PdfColors.grey600),
          ],
        ),
        footer: (ctx) => _buildFooter(ctx, caption, generatedAt),
        build: (_) {
          final w = <pw.Widget>[];
          var si = 0;

          if (config.includeSummary) {
            final (n, t) = sections[si++];
            w.addAll([
              _sectionHeading(n, t),
              pw.SizedBox(height: 10),
              pw.Text(
                summaryText,
                style: const pw.TextStyle(
                  fontSize: 11,
                  lineSpacing: 2.4,
                ),
              ),
              _sectionDivider(),
            ]);
          }

          if (config.includeTimeline) {
            final (n, t) = sections[si++];
            w.addAll([
              _sectionHeading(n, t),
              pw.SizedBox(height: 6),
              pw.Text(
                'Chronological ledger entries recorded by the ParentLedger system '
                'within the reporting period. Entries are numbered for citation.',
                style: _meta(),
              ),
              pw.SizedBox(height: 12),
              ..._timelineBlocks(eventsInRange, actors),
              _sectionDivider(),
            ]);
          }

          if (config.includeMessages) {
            final (n, t) = sections[si++];
            w.addAll([
              _sectionHeading(n, t),
              pw.SizedBox(height: 6),
              pw.Text(
                'Primary conversation transcript, reproduced verbatim as stored. '
                'Sender names resolved from account profiles. Entries are numbered for citation.',
                style: _meta(),
              ),
              pw.SizedBox(height: 12),
              ..._messageBlocks(messages, senderActors),
              _sectionDivider(),
            ]);
          }

          if (config.includeDocuments) {
            final (n, t) = sections[si++];
            w.addAll([
              _sectionHeading(n, t),
              pw.SizedBox(height: 6),
              pw.Text(
                'Index of document library entries with recorded timestamps within the period. '
                'Binary files are stored separately; this index lists titles and metadata of record.',
                style: _meta(),
              ),
              pw.SizedBox(height: 12),
              _documentsTable(documentRows, docActors),
            ]);
          }

          return w;
        },
      ),
    );

    // ---------------------------------------------------------- certification
    pdf.addPage(
      pw.Page(
        pageFormat: PdfPageFormat.letter,
        margin: const pw.EdgeInsets.all(_margin),
        build: (_) => _certificationPage(
          numeral: certNumeral,
          partiesLine: partiesLine,
          rangeLabel: rangeLabel,
          caption: caption,
          generatedAt: generatedAt,
          brand: brand,
          counts: (
            timeline: eventsInRange.length,
            messages: messages.length,
            documents: documentRows.length,
          ),
          included: config,
        ),
      ),
    );

    return Uint8List.fromList(await pdf.save());
  }

  static String _roman(int n) {
    const numerals = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII'];
    return (n >= 1 && n <= numerals.length) ? numerals[n - 1] : '$n';
  }

  // -------------------------------------------------------------- caption pg

  static pw.Widget _captionPage({
    required String partyA,
    required String partyB,
    required String childrenLine,
    required String rangeLabel,
    required CaseCourtCaption caption,
    required DateTime generatedAt,
    required AttorneyPdfBrandData? brand,
    required List<(String, String)> sections,
    required String certNumeral,
  }) {
    pw.Widget kv(String k, String v) => pw.Padding(
          padding: const pw.EdgeInsets.only(bottom: 6),
          child: pw.Row(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.SizedBox(
                width: 170,
                child: pw.Text(
                  '$k:',
                  style: pw.TextStyle(
                      fontSize: 10.5, fontWeight: pw.FontWeight.bold),
                ),
              ),
              pw.Expanded(
                child: pw.Text(v, style: const pw.TextStyle(fontSize: 10.5)),
              ),
            ],
          ),
        );

    return pw.Column(
      crossAxisAlignment: pw.CrossAxisAlignment.stretch,
      children: [
        pw.SizedBox(height: 8),
        pw.Center(
          child: pw.Text(
            'CO-PARENTING RECORD REPORT',
            style: pw.TextStyle(
              fontSize: 15,
              fontWeight: pw.FontWeight.bold,
              letterSpacing: 1.6,
            ),
          ),
        ),
        pw.SizedBox(height: 4),
        pw.Center(
          child: pw.Text(
            'Certified System Record — ParentLedger',
            style: pw.TextStyle(
              fontSize: 10,
              fontStyle: pw.FontStyle.italic,
              color: PdfColors.grey800,
            ),
          ),
        ),
        pw.SizedBox(height: 24),
        // Formal caption box
        pw.Container(
          decoration: pw.BoxDecoration(
            border: pw.Border.all(color: PdfColors.black, width: 1),
          ),
          padding: const pw.EdgeInsets.all(18),
          child: pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Center(
                child: pw.Text(
                  'IN THE MATTER OF THE PARENTING RECORDS OF',
                  style: pw.TextStyle(
                    fontSize: 10,
                    letterSpacing: 1.1,
                    color: PdfColors.grey800,
                  ),
                ),
              ),
              pw.SizedBox(height: 12),
              pw.Center(
                child: pw.Text(
                  partyA.toUpperCase(),
                  style: pw.TextStyle(
                      fontSize: 13, fontWeight: pw.FontWeight.bold),
                ),
              ),
              pw.SizedBox(height: 4),
              pw.Center(
                child: pw.Text(
                  '— and —',
                  style: const pw.TextStyle(
                      fontSize: 10, color: PdfColors.grey800),
                ),
              ),
              pw.SizedBox(height: 4),
              pw.Center(
                child: pw.Text(
                  partyB.toUpperCase(),
                  style: pw.TextStyle(
                      fontSize: 13, fontWeight: pw.FontWeight.bold),
                ),
              ),
              pw.SizedBox(height: 16),
              pw.Divider(thickness: 0.5, color: PdfColors.grey600),
              pw.SizedBox(height: 10),
              kv('Minor child(ren)', childrenLine),
              kv('Reporting period', rangeLabel),
              if (caption.courtCaseNumber.trim().isNotEmpty)
                kv('Court case no.', caption.courtCaseNumber.trim())
              else
                kv('Court case no.', 'Not set (add in Case OS)'),
              if (caption.courtCaption.trim().isNotEmpty)
                kv('Caption', caption.courtCaption.trim()),
              if (caption.courtVenue.trim().isNotEmpty)
                kv('Venue', caption.courtVenue.trim()),
              kv('Report generated', _dateTimeFmt.format(generatedAt.toLocal())),
            ],
          ),
        ),
        pw.SizedBox(height: 22),
        // Prepared-by block (counsel letterhead)
        if (brand != null) ...[
          pw.Text(
            'PREPARED FOR / BY COUNSEL',
            style: pw.TextStyle(
              fontSize: 9,
              fontWeight: pw.FontWeight.bold,
              letterSpacing: 1.2,
              color: PdfColors.grey800,
            ),
          ),
          pw.SizedBox(height: 6),
          pw.Text(
            brand.attorneyName,
            style:
                pw.TextStyle(fontSize: 11, fontWeight: pw.FontWeight.bold),
          ),
          if (brand.firmName.isNotEmpty)
            pw.Text(brand.firmName, style: const pw.TextStyle(fontSize: 10)),
          if (brand.barNumber.isNotEmpty)
            pw.Text('Bar No. ${brand.barNumber}',
                style: const pw.TextStyle(fontSize: 10)),
          if (brand.jurisdiction.isNotEmpty)
            pw.Text(brand.jurisdiction,
                style: const pw.TextStyle(fontSize: 10)),
          if (brand.email.isNotEmpty || brand.phone.isNotEmpty)
            pw.Text(
              [brand.email, brand.phone]
                  .where((s) => s.isNotEmpty)
                  .join('  ·  '),
              style:
                  const pw.TextStyle(fontSize: 9.5, color: PdfColors.grey800),
            ),
          pw.SizedBox(height: 18),
        ],
        // Table of contents
        pw.Text(
          'CONTENTS',
          style: pw.TextStyle(
            fontSize: 9,
            fontWeight: pw.FontWeight.bold,
            letterSpacing: 1.2,
            color: PdfColors.grey800,
          ),
        ),
        pw.SizedBox(height: 6),
        ...sections.map(
          (s) => pw.Padding(
            padding: const pw.EdgeInsets.only(bottom: 4),
            child: pw.Text(
              '${s.$1}.   ${s.$2}',
              style: const pw.TextStyle(fontSize: 10.5),
            ),
          ),
        ),
        pw.Padding(
          padding: const pw.EdgeInsets.only(bottom: 4),
          child: pw.Text(
            '$certNumeral.   Certification of Records',
            style: const pw.TextStyle(fontSize: 10.5),
          ),
        ),
        pw.Spacer(),
        pw.Center(
          child: pw.Text(
            'CONFIDENTIAL — Prepared for legal review. '
            'Factual system record generated without manual alteration.',
            style: pw.TextStyle(
              fontSize: 8,
              fontStyle: pw.FontStyle.italic,
              color: PdfColors.grey700,
            ),
            textAlign: pw.TextAlign.center,
          ),
        ),
      ],
    );
  }

  // ----------------------------------------------------------- certification

  static pw.Widget _certificationPage({
    required String numeral,
    required String partiesLine,
    required String rangeLabel,
    required CaseCourtCaption caption,
    required DateTime generatedAt,
    required AttorneyPdfBrandData? brand,
    required ({int timeline, int messages, int documents}) counts,
    required AttorneyExportCaseReportConfig included,
  }) {
    final courtRef = caption.courtCaseNumber.trim().isNotEmpty
        ? ' (Court case no. ${caption.courtCaseNumber.trim()})'
        : '';
    final body = StringBuffer()
      ..write(
          'I hereby certify that this report was generated directly from the '
          'ParentLedger electronic record-keeping system for the matter of '
          '$partiesLine$courtRef, covering the reporting '
          'period of $rangeLabel. ')
      ..write(
          'The contents of this report were produced by automated export on '
          '${_dateTimeFmt.format(generatedAt.toLocal())} without manual '
          'alteration of the underlying records. ')
      ..write('The export includes: ');
    final parts = <String>[
      if (included.includeTimeline)
        '${counts.timeline} chronological timeline entr${counts.timeline == 1 ? 'y' : 'ies'}',
      if (included.includeMessages)
        '${counts.messages} message record${counts.messages == 1 ? '' : 's'} reproduced verbatim',
      if (included.includeDocuments)
        '${counts.documents} document index entr${counts.documents == 1 ? 'y' : 'ies'}',
      if (included.includeSummary)
        'a system-computed summary of period activity',
    ];
    body
      ..write(parts.join('; '))
      ..write('. ')
      ..write(
          'Timestamps reflect the moment each record was committed to the '
          'system and are preserved in both local time and UTC where noted.');

    pw.Widget sigLine(String label) => pw.Column(
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Container(
              width: 280,
              height: 0.8,
              color: PdfColors.black,
            ),
            pw.SizedBox(height: 4),
            pw.Text(label, style: const pw.TextStyle(fontSize: 9.5)),
          ],
        );

    return pw.Column(
      crossAxisAlignment: pw.CrossAxisAlignment.start,
      children: [
        _sectionHeading(numeral, 'Certification of Records'),
        pw.SizedBox(height: 16),
        pw.Text(
          body.toString(),
          style: const pw.TextStyle(fontSize: 11, lineSpacing: 3.2),
          textAlign: pw.TextAlign.justify,
        ),
        pw.SizedBox(height: 14),
        pw.Text(
          'This certification describes the mechanical integrity of the export '
          'process. It is not testimony as to the truth of any statement '
          'contained within the records themselves.',
          style: pw.TextStyle(
            fontSize: 10,
            fontStyle: pw.FontStyle.italic,
            lineSpacing: 2.6,
            color: PdfColors.grey800,
          ),
        ),
        pw.SizedBox(height: 48),
        sigLine('Signature'),
        pw.SizedBox(height: 28),
        sigLine('Printed name and title'),
        pw.SizedBox(height: 28),
        sigLine('Date'),
        if (brand != null) ...[
          pw.SizedBox(height: 36),
          pw.Text(
            'Prepared in connection with the counsel account of '
            '${brand.attorneyName}'
            '${brand.firmName.isNotEmpty ? ', ${brand.firmName}' : ''}'
            '${brand.barNumber.isNotEmpty ? ' (Bar No. ${brand.barNumber})' : ''}.',
            style: const pw.TextStyle(fontSize: 9.5, color: PdfColors.grey800),
          ),
        ],
        pw.Spacer(),
        pw.Center(
          child: pw.Text(
            'End of report.',
            style: pw.TextStyle(
              fontSize: 9,
              fontStyle: pw.FontStyle.italic,
              color: PdfColors.grey700,
            ),
          ),
        ),
      ],
    );
  }

  // ------------------------------------------------------------------ shared

  static pw.Widget _buildFooter(
    pw.Context ctx,
    CaseCourtCaption caption,
    DateTime generatedAt,
  ) {
    final courtNo = caption.courtCaseNumber.trim();
    final refLine = courtNo.isNotEmpty
        ? 'Court case no. $courtNo · Generated ${_dateTimeFmt.format(generatedAt.toLocal())}'
        : 'Generated ${_dateTimeFmt.format(generatedAt.toLocal())}';
    return pw.Column(
      crossAxisAlignment: pw.CrossAxisAlignment.start,
      children: [
        pw.Divider(thickness: 0.5, color: PdfColors.grey600),
        pw.SizedBox(height: 6),
        pw.Row(
          mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
          crossAxisAlignment: pw.CrossAxisAlignment.start,
          children: [
            pw.Expanded(
              child: pw.Column(
                crossAxisAlignment: pw.CrossAxisAlignment.start,
                children: [
                  pw.Text(
                    refLine,
                    style: const pw.TextStyle(
                        fontSize: 8, color: PdfColors.grey800),
                  ),
                  pw.Text(
                    'Certified system record · ParentLedger · Confidential',
                    style: const pw.TextStyle(
                        fontSize: 8, color: PdfColors.grey800),
                  ),
                ],
              ),
            ),
            pw.Text(
              'Page ${ctx.pageNumber} of ${ctx.pagesCount}',
              style: const pw.TextStyle(fontSize: 9),
            ),
          ],
        ),
      ],
    );
  }

  static pw.Widget _sectionHeading(String numeral, String title) => pw.Column(
        crossAxisAlignment: pw.CrossAxisAlignment.start,
        children: [
          pw.Text(
            '$numeral.  ${title.toUpperCase()}',
            style: pw.TextStyle(
              fontSize: 12.5,
              fontWeight: pw.FontWeight.bold,
              letterSpacing: 0.6,
            ),
          ),
          pw.SizedBox(height: 3),
          pw.Container(width: 120, height: 1.2, color: PdfColors.black),
        ],
      );

  static pw.Widget _sectionDivider() => pw.Padding(
        padding: const pw.EdgeInsets.symmetric(vertical: 18),
        child: pw.Divider(color: PdfColors.grey500, thickness: 0.5),
      );

  static pw.TextStyle _meta() => const pw.TextStyle(
        fontSize: 9,
        color: PdfColors.grey800,
        lineSpacing: 1.6,
      );

  static List<pw.Widget> _timelineBlocks(
    List<CaseEvent> events,
    Map<String, TimelineActor> actors,
  ) {
    if (events.isEmpty) {
      return [
        pw.Text(
          'No ledger events recorded in this period.',
          style: pw.TextStyle(
            fontSize: 10.5,
            fontStyle: pw.FontStyle.italic,
            color: PdfColors.grey700,
          ),
        ),
      ];
    }
    final out = <pw.Widget>[];
    var i = 0;
    for (final e in events) {
      i++;
      final actorName = e.actorName.isNotEmpty
          ? e.actorName
          : (actors[e.actorId]?.fullName ?? e.actorId);
      final desc = e.description.isNotEmpty ? e.description : '(no description)';
      out.add(
        pw.Container(
          margin: const pw.EdgeInsets.only(bottom: 10),
          padding: const pw.EdgeInsets.fromLTRB(10, 8, 10, 8),
          decoration: const pw.BoxDecoration(
            border: pw.Border(
              left: pw.BorderSide(color: PdfColors.black, width: 1.4),
              top: pw.BorderSide(color: PdfColors.grey400, width: 0.4),
              right: pw.BorderSide(color: PdfColors.grey400, width: 0.4),
              bottom: pw.BorderSide(color: PdfColors.grey400, width: 0.4),
            ),
          ),
          child: pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Row(
                mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                children: [
                  pw.Text(
                    'Entry $i — ${_dateTimeFmt.format(e.createdAt.toLocal())}',
                    style: pw.TextStyle(
                        fontSize: 9.5, fontWeight: pw.FontWeight.bold),
                  ),
                  pw.Text(
                    e.type,
                    style: const pw.TextStyle(
                        fontSize: 8.5, color: PdfColors.grey800),
                  ),
                ],
              ),
              pw.SizedBox(height: 3),
              pw.Text(
                e.title.isNotEmpty ? e.title : 'Event',
                style: pw.TextStyle(
                    fontSize: 10.5, fontWeight: pw.FontWeight.bold),
              ),
              pw.SizedBox(height: 3),
              pw.Text(
                desc,
                style: const pw.TextStyle(fontSize: 10, lineSpacing: 2),
              ),
              if (actorName.isNotEmpty)
                pw.Padding(
                  padding: const pw.EdgeInsets.only(top: 4),
                  child: pw.Text(
                    'Recorded by: $actorName',
                    style: const pw.TextStyle(
                        fontSize: 8.5, color: PdfColors.grey800),
                  ),
                ),
            ],
          ),
        ),
      );
    }
    return out;
  }

  static List<pw.Widget> _messageBlocks(
    List<Map<String, dynamic>> messages,
    Map<String, TimelineActor> senderActors,
  ) {
    if (messages.isEmpty) {
      return [
        pw.Text(
          'No messages in the selected period.',
          style: pw.TextStyle(
            fontSize: 10.5,
            fontStyle: pw.FontStyle.italic,
            color: PdfColors.grey700,
          ),
        ),
      ];
    }
    final out = <pw.Widget>[];
    var i = 0;
    for (final m in messages) {
      i++;
      final sid = (m['senderId'] ?? '').toString();
      final ts = m['createdAt'];
      final dt = ts is Timestamp ? ts.toDate().toLocal() : DateTime.now();
      final iso = ts is Timestamp ? _isoFmt.format(ts.toDate().toUtc()) : '';
      final body = (m['text'] ?? '').toString();
      final flag = m['legalFlag']?.toString();
      final name = sid.isEmpty
          ? 'Unknown'
          : (senderActors[sid]?.fullName ?? sid);
      out.add(
        pw.Container(
          margin: const pw.EdgeInsets.only(bottom: 10),
          padding: const pw.EdgeInsets.fromLTRB(10, 8, 10, 8),
          decoration: pw.BoxDecoration(
            border: pw.Border.all(color: PdfColors.grey400, width: 0.4),
          ),
          child: pw.Column(
            crossAxisAlignment: pw.CrossAxisAlignment.start,
            children: [
              pw.Row(
                mainAxisAlignment: pw.MainAxisAlignment.spaceBetween,
                children: [
                  pw.Text(
                    'Msg $i — $name',
                    style: pw.TextStyle(
                        fontSize: 9.5, fontWeight: pw.FontWeight.bold),
                  ),
                  pw.Text(
                    _dateTimeFmt.format(dt),
                    style: const pw.TextStyle(
                        fontSize: 8.5, color: PdfColors.grey800),
                  ),
                ],
              ),
              pw.Text(
                'UTC record: $iso',
                style: const pw.TextStyle(
                    fontSize: 8, color: PdfColors.grey700),
              ),
              if (flag != null && flag.isNotEmpty)
                pw.Text(
                  'Legal flag: $flag',
                  style: pw.TextStyle(
                    fontSize: 8.5,
                    fontWeight: pw.FontWeight.bold,
                    color: PdfColors.grey900,
                  ),
                ),
              pw.SizedBox(height: 4),
              pw.Text(
                body.isEmpty ? '(empty body)' : body,
                style: const pw.TextStyle(fontSize: 10, lineSpacing: 2),
              ),
            ],
          ),
        ),
      );
    }
    return out;
  }

  static pw.Widget _documentsTable(
    List<QueryDocumentSnapshot<Map<String, dynamic>>> rows,
    Map<String, TimelineActor> uploaders,
  ) {
    if (rows.isEmpty) {
      return pw.Text(
        'No document library entries in the selected period.',
        style: pw.TextStyle(
          fontSize: 10.5,
          fontStyle: pw.FontStyle.italic,
          color: PdfColors.grey700,
        ),
      );
    }
    var i = 0;
    return pw.Table(
      border: pw.TableBorder.all(color: PdfColors.grey500, width: 0.4),
      columnWidths: {
        0: const pw.FlexColumnWidth(0.5),
        1: const pw.FlexColumnWidth(2.2),
        2: const pw.FlexColumnWidth(1.2),
        3: const pw.FlexColumnWidth(1.6),
      },
      children: [
        pw.TableRow(
          decoration: const pw.BoxDecoration(color: PdfColors.grey300),
          children: [
            _cell('No.', bold: true),
            _cell('Title / file', bold: true),
            _cell('Category', bold: true),
            _cell('Uploaded (by)', bold: true),
          ],
        ),
        ...rows.map((d) {
          i++;
          final m = d.data();
          final title = (m['title'] ?? m['fileName'] ?? 'Untitled').toString();
          final cat = (m['category'] ?? '—').toString();
          final ta = m['uploadedAt'] ?? m['createdAt'];
          final when = ta is Timestamp
              ? _dateTimeFmt.format(ta.toDate().toLocal())
              : '—';
          final uid = (m['uploadedBy'] ?? '').toString();
          final up = uid.isEmpty
              ? '—'
              : (uploaders[uid]?.fullName ?? uid);
          return pw.TableRow(
            children: [
              _cell('$i'),
              _cell('$title\ndocument id: ${d.id}'),
              _cell(cat),
              _cell('$when\n$up'),
            ],
          );
        }),
      ],
    );
  }

  static pw.Widget _cell(String text, {bool bold = false}) {
    return pw.Padding(
      padding: const pw.EdgeInsets.all(6),
      child: pw.Text(
        text,
        style: pw.TextStyle(
          fontSize: 9.5,
          lineSpacing: 1.6,
          fontWeight: bold ? pw.FontWeight.bold : pw.FontWeight.normal,
        ),
      ),
    );
  }
}
