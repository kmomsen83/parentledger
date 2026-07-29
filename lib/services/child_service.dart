import 'package:cloud_firestore/cloud_firestore.dart';
import '../models/child_model.dart';
import '../utils/child_age.dart';
import '../utils/child_name_normalize.dart';

/// Thrown when another child in the same case already has this normalized name.
class DuplicateChildNameException implements Exception {}

class ChildService {
static final _db = FirebaseFirestore.instance;

  /// Case-insensitive / whitespace-insensitive duplicate check (shared family).
  static Future<bool> caseHasChildNamedNormalized(
    String caseId,
    String name, {
    String? excludingChildId,
  }) async {
    final target = normalizeChildNameForDedupe(name);
    if (target.isEmpty) return false;
    final snap =
        await _db.collection('cases').doc(caseId).collection('children').get();
    for (final d in snap.docs) {
      if (excludingChildId != null && d.id == excludingChildId) continue;
      final existing = normalizeChildNameForDedupe(
        (d.data()['name'] ?? '').toString(),
      );
      if (existing == target) return true;
    }
    return false;
  }

/// 🔥 WATCH CHILDREN (REALTIME)
static Stream<List<ChildModel>> watchChildren(String caseId) {
return _db
.collection("cases")
.doc(caseId)
.collection("children")
.orderBy("createdAt")
.snapshots()
.map((snap) {
return snap.docs.map((doc) {
return ChildModel.fromMap(doc.id, doc.data());
}).toList();
});
}

/// Single child document — use on Child Profile so edits sync immediately.
static Stream<ChildModel?> watchChild(String caseId, String childId) {
  return _db
      .collection('cases')
      .doc(caseId)
      .collection('children')
      .doc(childId)
      .snapshots()
      .map((doc) {
        if (!doc.exists) return null;
        return ChildModel.fromMap(doc.id, doc.data()!);
      });
}

/// 🔥 CREATE CHILD (MAIN)
static Future<void> createChild({
required String caseId,
required String name,
required DateTime dob,
required String gender,
String? medicalNotes,
String? school,
String? grade,
String? activities,
String? allergies,
String? medications,
String? pediatrician,
String? insuranceInfo,
String? emergencyContacts,
String? schoolContact,
}) async {
    if (await caseHasChildNamedNormalized(caseId, name)) {
      throw DuplicateChildNameException();
    }
    final ref = _db
        .collection("cases")
        .doc(caseId)
        .collection("children")
        .doc();

    await ref.set({
      "name": name,
      "dob": Timestamp.fromDate(dob),
      "gender": gender,
      "school": school ?? "",
      "grade": grade ?? "",
      "activities": activities ?? "",
      "medicalNotes": medicalNotes ?? "",
      "allergies": allergies ?? "",
      "medications": medications ?? "",
      "pediatrician": pediatrician ?? "",
      "insuranceInfo": insuranceInfo ?? "",
      "emergencyContacts": emergencyContacts ?? "",
      "schoolContact": schoolContact ?? "",
      "createdAt": FieldValue.serverTimestamp(),
      "updatedAt": FieldValue.serverTimestamp(),
    });
  }

/// 🔥 SIMPLE ADD (FOR YOUR CURRENT UI)
static Future<void> addChild({
required String caseId,
required String name,
int? age,
}) async {
await createChild(
caseId: caseId,
name: name,
dob: approximateDobFromAge(age ?? 5),
gender: "unknown",
);
}

/// 🔥 UPDATE CHILD (FULL)
static Future<void> updateChild({
required String caseId,
required String childId,
required String name,
required DateTime dob,
required String gender,
required String school,
required String grade,
required String activities,
required String medicalNotes,
String? allergies,
String? medications,
String? pediatrician,
String? insuranceInfo,
String? emergencyContacts,
String? schoolContact,
}) async {
    if (await caseHasChildNamedNormalized(caseId, name, excludingChildId: childId)) {
      throw DuplicateChildNameException();
    }
    await _db
        .collection("cases")
        .doc(caseId)
        .collection("children")
        .doc(childId)
        .update({
          "name": name,
          "dob": Timestamp.fromDate(dob),
          "gender": gender,
          "school": school,
          "grade": grade,
          "activities": activities,
          "medicalNotes": medicalNotes,
          "allergies": allergies ?? "",
          "medications": medications ?? "",
          "pediatrician": pediatrician ?? "",
          "insuranceInfo": insuranceInfo ?? "",
          "emergencyContacts": emergencyContacts ?? "",
          "schoolContact": schoolContact ?? "",
          "updatedAt": FieldValue.serverTimestamp(),
        });
  }

/// 🔥 PARTIAL UPDATE (THIS FIXES YOUR ERROR)
static Future<void> updateChildPartial({
required String caseId,
required String childId,
required Map<String, dynamic> data,
}) async {
await _db
.collection("cases")
.doc(caseId)
.collection("children")
.doc(childId)
.update({
...data,
"updatedAt": FieldValue.serverTimestamp(),
});
}

/// 🔥 DELETE
static Future<void> deleteChild({
required String caseId,
required String childId,
}) async {
await _db
.collection("cases")
.doc(caseId)
.collection("children")
.doc(childId)
.delete();
}
}


