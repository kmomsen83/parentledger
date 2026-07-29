import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Private counsel evidence folders (not visible to parents).
class AttorneyEvidenceFolder {
  const AttorneyEvidenceFolder({
    required this.id,
    required this.caseId,
    required this.name,
    required this.createdAt,
  });

  final String id;
  final String caseId;
  final String name;
  final DateTime createdAt;

  factory AttorneyEvidenceFolder.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? {};
    final t = m['createdAt'];
    return AttorneyEvidenceFolder(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      name: (m['name'] ?? '').toString(),
      createdAt: t is Timestamp ? t.toDate() : DateTime.now(),
    );
  }
}

class AttorneyEvidenceFolderService {
  AttorneyEvidenceFolderService._();

  static final _db = FirebaseFirestore.instance;

  static const suggestedNames = <String>[
    'Medical',
    'Financial',
    'School',
    'Communication',
    'Parenting Time',
    'Exchanges',
    'Transportation',
    'Hearing Preparation',
    'Trial Preparation',
  ];

  static CollectionReference<Map<String, dynamic>> _col(String uid) =>
      _db.collection('users').doc(uid).collection('attorneyEvidenceFolders');

  static Stream<List<AttorneyEvidenceFolder>> watchForCase(String caseId) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return Stream.value(const []);
    return _col(uid)
        .where('caseId', isEqualTo: caseId)
        .snapshots()
        .map((snap) {
      final list = snap.docs.map(AttorneyEvidenceFolder.fromDoc).toList();
      list.sort((a, b) => a.name.toLowerCase().compareTo(b.name.toLowerCase()));
      return list;
    });
  }

  static Future<String> create({
    required String caseId,
    required String name,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    final trimmed = name.trim();
    if (trimmed.isEmpty) throw ArgumentError('Folder name required');
    final ref = _col(uid).doc();
    await ref.set({
      'caseId': caseId,
      'name': trimmed.length > 80 ? trimmed.substring(0, 80) : trimmed,
      'createdAt': FieldValue.serverTimestamp(),
    });
    return ref.id;
  }

  static Future<void> delete(String folderId) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    await _col(uid).doc(folderId).delete();
  }

  static Future<void> assignBookmarkToFolder({
    required String bookmarkId,
    required String? folderId,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    await _db
        .collection('users')
        .doc(uid)
        .collection('attorneyBookmarks')
        .doc(bookmarkId)
        .set(
      {
        if (folderId == null)
          'folderId': FieldValue.delete()
        else
          'folderId': folderId,
        'updatedAt': FieldValue.serverTimestamp(),
      },
      SetOptions(merge: true),
    );
  }
}
