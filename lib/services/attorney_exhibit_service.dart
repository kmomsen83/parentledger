import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Counsel Evidence Workspace (Phase 3). Reads are private (`isSelf`); all
/// mutations go through flag-gated callables. References + overlays only —
/// never copies message/document/timeline/expense content.
class AttorneyExhibitService {
  AttorneyExhibitService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');
  static final _db = FirebaseFirestore.instance;

  static CollectionReference<Map<String, dynamic>>? _setsCol() {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return null;
    return _db.collection('users').doc(uid).collection('attorneyExhibitSets');
  }

  static Stream<List<ExhibitSet>> watchSetsForCase(String caseId) {
    final col = _setsCol();
    if (col == null) return Stream.value(const []);
    return col.where('caseId', isEqualTo: caseId).snapshots().map((snap) {
      final list = snap.docs.map(ExhibitSet.fromDoc).toList();
      list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
      return list;
    });
  }

  static Stream<List<ExhibitItem>> watchItems(String exhibitSetId) {
    final col = _setsCol();
    if (col == null) return Stream.value(const []);
    return col
        .doc(exhibitSetId)
        .collection('items')
        .orderBy('sortIndex')
        .snapshots()
        .map((snap) => snap.docs.map(ExhibitItem.fromDoc).toList());
  }

  static Future<Map<String, dynamic>> _call(
    String name,
    Map<String, dynamic> data,
  ) async {
    final result = await _functions.httpsCallable(name).call(data);
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
  }

  static Future<Map<String, dynamic>> createSet({
    required String caseId,
    required String title,
    String labelScheme = 'letters',
  }) =>
      _call('createExhibitSet', {
        'caseId': caseId,
        'title': title,
        'labelScheme': labelScheme,
      });

  static Future<Map<String, dynamic>> deleteSet(String exhibitSetId) =>
      _call('deleteExhibitSet', {'exhibitSetId': exhibitSetId});

  static Future<Map<String, dynamic>> addItem({
    required String exhibitSetId,
    required String recordType,
    required String recordId,
    String? recordPath,
    String? sourceContextNote,
  }) =>
      _call('addExhibitItem', {
        'exhibitSetId': exhibitSetId,
        'recordType': recordType,
        'recordId': recordId,
        if (recordPath != null) 'recordPath': recordPath,
        if (sourceContextNote != null) 'sourceContextNote': sourceContextNote,
      });

  static Future<Map<String, dynamic>> removeItem({
    required String exhibitSetId,
    required String itemId,
  }) =>
      _call('removeExhibitItem', {
        'exhibitSetId': exhibitSetId,
        'itemId': itemId,
      });

  static Future<Map<String, dynamic>> generateManifest(String exhibitSetId) =>
      _call('generateExhibitManifest', {'exhibitSetId': exhibitSetId});
}

class ExhibitSet {
  const ExhibitSet({
    required this.id,
    required this.caseId,
    required this.title,
    required this.status,
    required this.labelScheme,
    required this.itemCount,
    required this.createdAt,
  });

  final String id;
  final String caseId;
  final String title;
  final String status;
  final String labelScheme;
  final int itemCount;
  final DateTime createdAt;

  factory ExhibitSet.fromDoc(DocumentSnapshot<Map<String, dynamic>> doc) {
    final m = doc.data() ?? {};
    final created = m['createdAt'];
    return ExhibitSet(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      title: (m['title'] ?? '').toString(),
      status: (m['status'] ?? 'draft').toString(),
      labelScheme: (m['labelScheme'] ?? 'letters').toString(),
      itemCount: (m['itemCount'] is num) ? (m['itemCount'] as num).toInt() : 0,
      createdAt: created is Timestamp ? created.toDate() : DateTime.now(),
    );
  }
}

class ExhibitItem {
  const ExhibitItem({
    required this.id,
    required this.recordType,
    required this.recordId,
    required this.exhibitLabel,
    required this.sortIndex,
    required this.redactionCount,
  });

  final String id;
  final String recordType;
  final String recordId;
  final String exhibitLabel;
  final int sortIndex;
  final int redactionCount;

  factory ExhibitItem.fromDoc(DocumentSnapshot<Map<String, dynamic>> doc) {
    final m = doc.data() ?? {};
    final redactions = m['redactionIds'];
    return ExhibitItem(
      id: doc.id,
      recordType: (m['recordType'] ?? '').toString(),
      recordId: (m['recordId'] ?? '').toString(),
      exhibitLabel: (m['exhibitLabel'] ?? '').toString(),
      sortIndex: (m['sortIndex'] is num) ? (m['sortIndex'] as num).toInt() : 0,
      redactionCount: redactions is List ? redactions.length : 0,
    );
  }
}
