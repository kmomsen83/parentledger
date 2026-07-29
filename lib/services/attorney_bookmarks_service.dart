import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Attorney bookmarks into case records (message / timeline / document).
class AttorneyBookmarksService {
  AttorneyBookmarksService._();

  static final _db = FirebaseFirestore.instance;

  static CollectionReference<Map<String, dynamic>> _col(String uid) =>
      _db.collection('users').doc(uid).collection('attorneyBookmarks');

  static Stream<List<AttorneyBookmark>> watchForCase(String caseId) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return Stream.value(const []);
    return _col(uid).where('caseId', isEqualTo: caseId).snapshots().map((snap) {
      final list = snap.docs.map(AttorneyBookmark.fromDoc).toList();
      list.sort((a, b) => b.createdAt.compareTo(a.createdAt));
      return list;
    });
  }

  static Future<String> add({
    required String caseId,
    required String targetType,
    required String targetId,
    required String label,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    final ref = _col(uid).doc();
    await ref.set({
      'caseId': caseId,
      'targetType': targetType,
      'targetId': targetId,
      'label': label.trim().length > 200
          ? label.trim().substring(0, 200)
          : label.trim(),
      'createdAt': FieldValue.serverTimestamp(),
    });
    return ref.id;
  }

  static Future<void> remove(String bookmarkId) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    await _col(uid).doc(bookmarkId).delete();
  }
}

class AttorneyBookmark {
  const AttorneyBookmark({
    required this.id,
    required this.caseId,
    required this.targetType,
    required this.targetId,
    required this.label,
    required this.createdAt,
    this.folderId,
  });

  final String id;
  final String caseId;
  final String targetType;
  final String targetId;
  final String label;
  final DateTime createdAt;
  final String? folderId;

  factory AttorneyBookmark.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? {};
    final created = m['createdAt'];
    final folder = (m['folderId'] ?? '').toString().trim();
    return AttorneyBookmark(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      targetType: (m['targetType'] ?? '').toString(),
      targetId: (m['targetId'] ?? '').toString(),
      label: (m['label'] ?? '').toString(),
      createdAt: created is Timestamp ? created.toDate() : DateTime.now(),
      folderId: folder.isEmpty ? null : folder,
    );
  }
}
