import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../models/family_calendar_plan.dart';
import 'family_plan_notification_hooks.dart';

/// Shared co-parent plans under `cases/{caseId}/family_plans`.
class FamilyCalendarPlanService {
  FamilyCalendarPlanService._();

  static final _db = FirebaseFirestore.instance;

  static CollectionReference<Map<String, dynamic>> _col(String caseId) =>
      _db.collection('cases').doc(caseId).collection('family_plans');

  static String dateKeyForLocalDay(DateTime d) =>
      '${d.year.toString().padLeft(4, '0')}-'
      '${d.month.toString().padLeft(2, '0')}-'
      '${d.day.toString().padLeft(2, '0')}';

  static Stream<List<FamilyCalendarPlan>> watchPlansForDay({
    required String caseId,
    required DateTime localDay,
  }) {
    final key = dateKeyForLocalDay(localDay);
    return _col(caseId)
        .where('dateKey', isEqualTo: key)
        .orderBy('startAt')
        .snapshots()
        .map((s) => s.docs.map(FamilyCalendarPlan.fromDoc).toList());
  }

  /// Month range for calendar markers (inclusive local month bounds).
  static Stream<List<FamilyCalendarPlan>> watchPlansForMonth({
    required String caseId,
    required DateTime month,
  }) {
    final start = DateTime(month.year, month.month, 1);
    final end = DateTime(month.year, month.month + 1, 0);
    final startKey = dateKeyForLocalDay(start);
    final endKey = dateKeyForLocalDay(end);
    return _col(caseId)
        .where('dateKey', isGreaterThanOrEqualTo: startKey)
        .where('dateKey', isLessThanOrEqualTo: endKey)
        .snapshots()
        .map((s) => s.docs.map(FamilyCalendarPlan.fromDoc).toList());
  }

  static Future<void> createPlan({
    required String caseId,
    required DateTime localDay,
    required FamilyCalendarPlan draft,
  }) async {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) throw StateError('Not signed in');
    final name = (user.displayName ?? '').trim();
    final doc = _col(caseId).doc();
    final dateKey = dateKeyForLocalDay(localDay);
    await doc.set(
      draft.toCreateMap(
        caseId: caseId,
        dateKey: dateKey,
        createdByUid: user.uid,
        createdByName:
            name.isNotEmpty ? name : (user.email ?? 'Co-parent').split('@').first,
      ),
    );
    FamilyPlanNotificationHooks.onPlanCreated(
      FamilyCalendarPlan.fromDoc(await doc.get()),
    );
  }

  static Future<void> updatePlan({
    required String caseId,
    required String planId,
    required FamilyCalendarPlan updated,
  }) async {
    final ref = _col(caseId).doc(planId);
    final beforeSnap = await ref.get();
    if (!beforeSnap.exists) return;
    final before = FamilyCalendarPlan.fromDoc(beforeSnap);
    await ref.update(updated.toUpdateMap());
    final after = FamilyCalendarPlan.fromDoc(await ref.get());
    FamilyPlanNotificationHooks.onPlanUpdated(before, after);
  }

  static Future<void> cancelPlan({
    required String caseId,
    required FamilyCalendarPlan plan,
  }) async {
    final ref = _col(caseId).doc(plan.id);
    await ref.update(<String, dynamic>{
      'status': 'cancelled',
      'cancelledAt': FieldValue.serverTimestamp(),
      'updatedAt': FieldValue.serverTimestamp(),
    });
    FamilyPlanNotificationHooks.onPlanCancelled(plan);
  }

  static Future<void> deletePlan({
    required String caseId,
    required String planId,
  }) async {
    await _col(caseId).doc(planId).delete();
  }
}
