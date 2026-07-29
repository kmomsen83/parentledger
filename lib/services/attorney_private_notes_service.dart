import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

/// Attorney-only private notes (work product). Never shared with co-parents.
class AttorneyPrivateNotesService {
  AttorneyPrivateNotesService._();

  static final _db = FirebaseFirestore.instance;

  static CollectionReference<Map<String, dynamic>> _col(String uid) =>
      _db.collection('users').doc(uid).collection('attorneyMatterNotes');

  static Stream<List<AttorneyPrivateNote>> watchForCase(String caseId) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      return Stream.value(const []);
    }
    return _col(uid)
        .where('caseId', isEqualTo: caseId)
        .snapshots()
        .map((snap) {
      final list = snap.docs.map(AttorneyPrivateNote.fromDoc).toList();
      list.sort((a, b) => b.updatedAt.compareTo(a.updatedAt));
      return list;
    });
  }

  static Future<String> addNote({
    required String caseId,
    required String body,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    final trimmed = body.trim();
    if (trimmed.isEmpty) throw ArgumentError('Note is empty');
    if (trimmed.length > 8000) {
      throw ArgumentError('Note is too long (max 8000 characters)');
    }
    final ref = _col(uid).doc();
    final now = FieldValue.serverTimestamp();
    await ref.set({
      'caseId': caseId,
      'body': trimmed,
      'createdAt': now,
      'updatedAt': now,
    });
    return ref.id;
  }

  static Future<void> updateNote({
    required String noteId,
    required String body,
  }) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    final trimmed = body.trim();
    if (trimmed.isEmpty) throw ArgumentError('Note is empty');
    await _col(uid).doc(noteId).update({
      'body': trimmed,
      'updatedAt': FieldValue.serverTimestamp(),
    });
  }

  static Future<void> deleteNote(String noteId) async {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) throw StateError('Not signed in');
    await _col(uid).doc(noteId).delete();
  }
}

class AttorneyPrivateNote {
  const AttorneyPrivateNote({
    required this.id,
    required this.caseId,
    required this.body,
    required this.updatedAt,
  });

  final String id;
  final String caseId;
  final String body;
  final DateTime updatedAt;

  factory AttorneyPrivateNote.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? {};
    final updated = m['updatedAt'];
    return AttorneyPrivateNote(
      id: doc.id,
      caseId: (m['caseId'] ?? '').toString(),
      body: (m['body'] ?? '').toString(),
      updatedAt: updated is Timestamp ? updated.toDate() : DateTime.now(),
    );
  }
}
