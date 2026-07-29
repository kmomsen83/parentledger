import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:cloud_functions/cloud_functions.dart';
import 'package:firebase_auth/firebase_auth.dart';

import '../models/case_event.dart';
import '../util/subscription_limits.dart';
import 'event_logger_service.dart';
import 'custody_risk_insights_service.dart';
import 'notification_service.dart';

/// `cases/{caseId}/expenses/{expenseId}`
class CaseExpenseService {
  CaseExpenseService._();

  static final _db = FirebaseFirestore.instance;

  static CollectionReference<Map<String, dynamic>> expensesCol(String caseId) =>
      _db.collection('cases').doc(caseId).collection('expenses');

  /// HTTPS receipt image URL from expense document (supports legacy field names).
  static String? receiptImageUrlFrom(Map<String, dynamic> data) {
    for (final key in ['receiptUrl', 'receiptImageUrl', 'photoUrl']) {
      final raw = data[key];
      if (raw == null) continue;
      final s = raw.toString().trim();
      if (s.isEmpty) continue;
      if (s.startsWith('https://') || s.startsWith('http://')) return s;
    }
    return null;
  }

  /// Count of expense documents (for free-tier enforcement).
  static Future<int> expenseDocumentCount(String caseId) async {
    final agg = await expensesCol(caseId).count().get();
    return agg.count ?? 0;
  }

  /// Whether another expense row may be added for this case (aligned with [createCaseExpense]).
  static Future<bool> canAddExpense(
    String caseId, {
    required bool hasFullSubscriptionAccess,
  }) async {
    if (hasFullSubscriptionAccess) return true;
    final n = await expenseDocumentCount(caseId);
    return n < SubscriptionLimits.freeMaxExpenses;
  }

  /// Returns the new Firestore expense document id from [createCaseExpense].
  static Future<String> addExpense({
    required String caseId,
    required double amount,
    required String description,
    bool paid = false,
  }) async {
    final uid = FirebaseAuth.instance.currentUser!.uid;

    final callable = FirebaseFunctions.instanceFor(region: 'us-central1')
        .httpsCallable('createCaseExpense');
    final result = await callable.call(<String, dynamic>{
      'caseId': caseId,
      'amount': amount,
      'description': description,
      'paid': paid,
    });
    final map = Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
    final expenseId = (map['expenseId'] ?? '').toString();
    if (expenseId.isEmpty) {
      throw StateError('createCaseExpense did not return expenseId');
    }

    await NotificationService.notifyExpenseCreated(
      caseId: caseId,
      createdBy: uid,
      expenseId: expenseId,
      amount: amount,
      description: description,
    );

    await CustodyRiskInsightsService.refresh(caseId);
    return expenseId;
  }

  /// Attaches a receipt image URL to an existing expense (creator or co-parent with access).
  static Future<void> setReceiptUrl({
    required String caseId,
    required String expenseId,
    required String receiptUrl,
  }) async {
    await expensesCol(caseId).doc(expenseId).update(<String, dynamic>{
      'receiptUrl': receiptUrl,
      'updatedAt': FieldValue.serverTimestamp(),
    });
  }

  // IMPORTANT: Each call returns a new [Stream] (new Firestore listen). The dashboard uses
  // one parent [StreamBuilder] and passes [AsyncSnapshot] to children — do not add a second
  // [StreamBuilder] on [watchExpenses] for the same case on that screen.
  /// Firestore query snapshot stream — **single subscription** per returned stream.
  static Stream<QuerySnapshot<Map<String, dynamic>>> watchExpenses(String caseId) =>
      expensesCol(caseId).orderBy('createdAt', descending: true).snapshots();

  /// Net balance for [uid]. Positive = [uid] is owed money.
  ///
  /// Finance schema v1: uses approved `remainingBalance` (respondent owes requester).
  /// Legacy unpaid rows: simple 50/50 of amount until paid.
  static double netSplitBalanceForUser({
    required String uid,
    required String? coparentUid,
    required Iterable<QueryDocumentSnapshot<Map<String, dynamic>>> docs,
  }) {
    return netSplitBalanceFromMaps(
      uid: uid,
      coparentUid: coparentUid,
      expenses: docs.map((d) => d.data()),
    );
  }

  /// Pure balance helper (unit-testable).
  static double netSplitBalanceFromMaps({
    required String uid,
    required String? coparentUid,
    required Iterable<Map<String, dynamic>> expenses,
  }) {
    if (coparentUid == null || coparentUid.isEmpty) return 0;
    var netMinor = 0;
    for (final e in expenses) {
      final schema = e['schemaVersion'] as int? ?? 0;
      if (schema >= 1) {
        final settlement = (e['settlementStatus'] ?? '').toString();
        if (settlement == 'paid' ||
            settlement == 'refunded' ||
            settlement == 'cancelled') {
          continue;
        }
        final requestStatus = (e['requestStatus'] ?? '').toString();
        const payable = {
          'approved',
          'partially_approved',
          'payment_pending',
          'partially_paid',
        };
        if (!payable.contains(requestStatus) && settlement != 'partially_paid') {
          continue;
        }
        final rem = e['remainingBalance'];
        var remainingMinor = 0;
        if (rem is Map) {
          final m = rem['amountMinor'];
          if (m is num) remainingMinor = m.round();
        }
        if (remainingMinor <= 0) continue;
        final requester =
            (e['createdByUserId'] ?? e['createdBy'] ?? '').toString();
        final respondent = (e['respondentUserId'] ?? '').toString();
        if (requester == uid) {
          netMinor += remainingMinor;
        } else if (respondent == uid ||
            (respondent.isEmpty && requester == coparentUid)) {
          netMinor -= remainingMinor;
        }
        continue;
      }

      final paid = e['paid'] == true || e['status'] == 'paid';
      if (paid) continue;
      final amount = (e['amount'] is num)
          ? (e['amount'] as num).toDouble()
          : double.tryParse('${e['amount']}') ?? 0.0;
      final halfMinor = (amount * 100).round() ~/ 2;
      final createdBy = e['createdBy']?.toString();
      if (createdBy == uid) {
        netMinor += halfMinor;
      } else if (createdBy == coparentUid) {
        netMinor -= halfMinor;
      }
    }
    return netMinor / 100.0;
  }

  static Future<void> setPaid({
    required String caseId,
    required String expenseId,
    required bool paid,
  }) async {
    if (paid) {
      throw StateError(
        'Expenses can only be marked paid after a Stripe payment is recorded.',
      );
    }
    await setStatus(
      caseId: caseId,
      expenseId: expenseId,
      status: 'unpaid',
    );
  }

  static Future<void> setStatus({
    required String caseId,
    required String expenseId,
    required String status,
  }) async {
    final expenseRef = expensesCol(caseId).doc(expenseId);
    final snap = await expenseRef.get();
    if (!snap.exists) throw StateError('Expense not found');
    final data = snap.data() ?? const <String, dynamic>{};
    final schema = data['schemaVersion'] as int? ?? 0;
    if (schema >= 1) {
      throw StateError(
        'Use the finance review and Stripe checkout flow for this expense. '
        'Paid status is set only after payment is recorded.',
      );
    }
    final uid = FirebaseAuth.instance.currentUser!.uid;
    final creatorUid = (data['createdBy'] ?? '').toString();
    if (creatorUid.isNotEmpty && creatorUid == uid) {
      throw StateError(
        'Only the co-parent who received this request can review it.',
      );
    }
    final normalized = status.toLowerCase().trim();
    if (normalized == 'paid') {
      throw StateError(
        'Expenses can only be marked paid after a Stripe payment is recorded.',
      );
    }
    final paid = false;

    final priorCopy = Map<String, dynamic>.from(data);

    await expenseRef.update(<String, dynamic>{
      'paid': paid,
      'status': normalized,
      'updatedAt': FieldValue.serverTimestamp(),
    });

    final expenseAmount = (data['amount'] is num)
        ? (data['amount'] as num).toDouble()
        : double.tryParse('${data['amount']}') ?? 0.0;
    final expenseTitle = (data['description'] ?? '').toString();

    try {
      if (normalized == 'paid') {
        await EventLoggerService.logEventForActor(
          caseId: caseId,
          type: CaseEventTypes.expenseApproved,
          title: 'Expense approved',
          description: expenseTitle.isEmpty
              ? 'Expense marked approved (\$${expenseAmount.toStringAsFixed(2)}).'
              : expenseTitle,
          actorId: uid,
          metadata: <String, dynamic>{
            'expenseId': expenseId,
            'amount': expenseAmount,
            'title': expenseTitle,
            'status': normalized,
          },
        );
      } else if (normalized == 'denied') {
        await EventLoggerService.logEventForActor(
          caseId: caseId,
          type: CaseEventTypes.expenseDenied,
          title: 'Expense denied',
          description: expenseTitle.isEmpty
              ? 'Expense was denied (\$${expenseAmount.toStringAsFixed(2)}).'
              : expenseTitle,
          actorId: uid,
          metadata: <String, dynamic>{
            'expenseId': expenseId,
            'amount': expenseAmount,
            'title': expenseTitle,
            'status': normalized,
          },
        );
      }
    } catch (_) {
      await expenseRef.set(priorCopy);
      rethrow;
    }

    if (creatorUid.isNotEmpty && creatorUid != uid) {
      await NotificationService.notifyExpenseStatusChanged(
        caseId: caseId,
        expenseId: expenseId,
        creatorUid: creatorUid,
        approved: paid,
      );
    }

    await CustodyRiskInsightsService.refresh(caseId);
  }
}
