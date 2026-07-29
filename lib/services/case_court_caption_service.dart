import 'package:cloud_firestore/cloud_firestore.dart';

/// Court-facing matter labels stored on `cases/{caseId}` (not the Firestore doc id).
class CaseCourtCaption {
  const CaseCourtCaption({
    this.courtCaseNumber = '',
    this.courtCaption = '',
    this.courtVenue = '',
  });

  final String courtCaseNumber;
  final String courtCaption;
  final String courtVenue;

  bool get hasCourtCaseNumber => courtCaseNumber.trim().isNotEmpty;

  /// Label for PDF headers: court number first, else caption, else parties-only fallback.
  String displayCaseLabel({String fallback = 'Matter record'}) {
    final n = courtCaseNumber.trim();
    if (n.isNotEmpty) return n;
    final c = courtCaption.trim();
    if (c.isNotEmpty) return c;
    return fallback;
  }

  factory CaseCourtCaption.fromMap(Map<String, dynamic>? data) {
    if (data == null) return const CaseCourtCaption();
    return CaseCourtCaption(
      courtCaseNumber: (data['courtCaseNumber'] ?? '').toString().trim(),
      courtCaption: (data['courtCaption'] ?? '').toString().trim(),
      courtVenue: (data['courtVenue'] ?? '').toString().trim(),
    );
  }
}

class CaseCourtCaptionService {
  CaseCourtCaptionService._();

  static final _db = FirebaseFirestore.instance;

  static Future<CaseCourtCaption> fetch(String caseId) async {
    final snap = await _db.collection('cases').doc(caseId).get();
    return CaseCourtCaption.fromMap(snap.data());
  }

  static Stream<CaseCourtCaption> watch(String caseId) {
    return _db.collection('cases').doc(caseId).snapshots().map(
          (s) => CaseCourtCaption.fromMap(s.data()),
        );
  }

  static Future<void> save({
    required String caseId,
    required String courtCaseNumber,
    String courtCaption = '',
    String courtVenue = '',
  }) async {
    await _db.collection('cases').doc(caseId).set(
      <String, dynamic>{
        'courtCaseNumber': courtCaseNumber.trim(),
        'courtCaption': courtCaption.trim(),
        'courtVenue': courtVenue.trim(),
        'updatedAt': FieldValue.serverTimestamp(),
      },
      SetOptions(merge: true),
    );
  }
}
