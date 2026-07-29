import 'dart:async';

import 'package:cloud_firestore/cloud_firestore.dart';

import 'counsel_portal_cache.dart';

class AttorneyCaseStatus {
  const AttorneyCaseStatus({
    required this.needsAttention,
    required this.issueCount,
    required this.lastActivityAt,
    required this.missedExchangeCount,
    required this.flaggedMessageCount,
    required this.unpaidExpenseCount,
    required this.healthScore,
    required this.riskScore,
    required this.riskLevel,
    required this.riskTrend,
  });

  final bool needsAttention;
  final int issueCount;
  final DateTime? lastActivityAt;
  final int missedExchangeCount;
  final int flaggedMessageCount;
  final int unpaidExpenseCount;
  final double healthScore;
  final int? riskScore;
  final String? riskLevel;
  final String riskTrend;

  String get keyStatSummary {
    final parts = <String>[];
    if (missedExchangeCount > 0) {
      parts.add(
        '$missedExchangeCount missed exchange${missedExchangeCount == 1 ? '' : 's'}',
      );
    }
    if (flaggedMessageCount > 0) {
      parts.add(
        '$flaggedMessageCount flagged msg${flaggedMessageCount == 1 ? '' : 's'}',
      );
    }
    if (unpaidExpenseCount > 0) {
      parts.add(
        '$unpaidExpenseCount unpaid expense${unpaidExpenseCount == 1 ? '' : 's'}',
      );
    }
    if (parts.isEmpty) return 'No open flags';
    return parts.take(3).join(' · ');
  }

  static double _deriveHealthScore({
    double? complianceScore,
    required int missedExchangeCount,
    required int flaggedMessageCount,
    required int unpaidExpenseCount,
    required int issueCount,
  }) {
    if (complianceScore != null &&
        complianceScore.isFinite &&
        complianceScore >= 0) {
      return complianceScore.clamp(0.0, 100.0);
    }
    var s = 100.0;
    s -= missedExchangeCount * 14;
    s -= flaggedMessageCount * 8;
    if (unpaidExpenseCount > 0) s -= 12;
    if (issueCount > 0) s -= 6;
    return s.clamp(0.0, 100.0);
  }
}

class AttorneyCaseStatusService {
  AttorneyCaseStatusService._();

  static final _db = FirebaseFirestore.instance;

  static Future<AttorneyCaseStatus> compute(
    String caseId, {
    Map<String, dynamic>? caseData,
  }) async {
    final cacheKey =
        CounselPortalCache.instance.keyFor('status', caseId: caseId);
    final hit =
        CounselPortalCache.instance.get<AttorneyCaseStatus>(cacheKey);
    if (hit != null) return hit;
    try {
      final status = await _computeInner(caseId, caseData: caseData);
      CounselPortalCache.instance.set(
        cacheKey,
        status,
        ttl: CounselPortalCache.statusTtl,
      );
      return status;
    } catch (_) {
      return const AttorneyCaseStatus(
        needsAttention: false,
        issueCount: 0,
        lastActivityAt: null,
        missedExchangeCount: 0,
        flaggedMessageCount: 0,
        unpaidExpenseCount: 0,
        healthScore: 100,
        riskScore: null,
        riskLevel: null,
        riskTrend: 'stable',
      );
    }
  }

  /// Cheaper status for list/search surfaces — fewer reads, capped windows.
  static Future<AttorneyCaseStatus> computeLight(
    String caseId, {
    Map<String, dynamic>? caseData,
  }) async {
    final cacheKey = CounselPortalCache.instance
        .keyFor('status', caseId: caseId, extra: 'light');
    final hit =
        CounselPortalCache.instance.get<AttorneyCaseStatus>(cacheKey);
    if (hit != null) return hit;
    try {
      final caseRef = _db.collection('cases').doc(caseId);
      final caseMap = caseData ??
          (await caseRef.get()).data() ??
          <String, dynamic>{};
      final complianceRaw = caseMap['complianceScore'];
      final complianceScore =
          complianceRaw is num ? complianceRaw.toDouble() : null;

      final timelineFut = caseRef
          .collection('timeline')
          .orderBy('timestamp', descending: true)
          .limit(40)
          .get();
      final expensesFut = () async {
        try {
          return await caseRef
              .collection('expenses')
              .where('paid', isEqualTo: false)
              .limit(30)
              .get();
        } catch (_) {
          return await caseRef.collection('expenses').limit(40).get();
        }
      }();
      final riskFut = caseRef.collection('insights').doc('risk').get();

      final timelineSnap = await timelineFut;
      final expensesSnap = await expensesFut;
      final riskSnap = await riskFut;

      DateTime? lastActivity;
      var missedExchangeCount = 0;
      var newViolation = false;
      for (final d in timelineSnap.docs) {
        final m = d.data();
        final ts = m['timestamp'];
        if (lastActivity == null && ts is Timestamp) {
          lastActivity = ts.toDate();
        }
        final type = (m['type'] ?? '').toString();
        if (type == 'exchange_missed') missedExchangeCount++;
        if (type == 'violation_flagged' || type == 'exchange_missed') {
          newViolation = true;
        }
      }

      var unpaidExpenseCount = 0;
      for (final d in expensesSnap.docs) {
        final m = d.data();
        final paid = m['paid'] == true || m['status'] == 'paid';
        if (!paid) unpaidExpenseCount++;
      }

      final risk = riskSnap.data();
      final riskTrendRaw = (risk?['riskTrend'] ?? 'stable').toString();
      final riskTrend = riskTrendRaw.isEmpty ? 'stable' : riskTrendRaw;
      final issueCount = (newViolation ? 1 : 0) +
          (unpaidExpenseCount > 0 ? 1 : 0) +
          (riskTrend == 'up' ? 1 : 0);

      final status = AttorneyCaseStatus(
        needsAttention: issueCount > 0,
        issueCount: issueCount,
        lastActivityAt: lastActivity,
        missedExchangeCount: missedExchangeCount,
        flaggedMessageCount: 0,
        unpaidExpenseCount: unpaidExpenseCount,
        healthScore: AttorneyCaseStatus._deriveHealthScore(
          complianceScore: complianceScore,
          missedExchangeCount: missedExchangeCount,
          flaggedMessageCount: 0,
          unpaidExpenseCount: unpaidExpenseCount,
          issueCount: issueCount,
        ),
        riskScore: risk?['riskScore'] is num
            ? (risk!['riskScore'] as num).round()
            : null,
        riskLevel: risk?['riskLevel']?.toString().trim().isEmpty == true
            ? null
            : risk?['riskLevel']?.toString().trim(),
        riskTrend: riskTrend,
      );
      CounselPortalCache.instance.set(
        cacheKey,
        status,
        ttl: CounselPortalCache.statusTtl,
      );
      return status;
    } catch (_) {
      return const AttorneyCaseStatus(
        needsAttention: false,
        issueCount: 0,
        lastActivityAt: null,
        missedExchangeCount: 0,
        flaggedMessageCount: 0,
        unpaidExpenseCount: 0,
        healthScore: 100,
        riskScore: null,
        riskLevel: null,
        riskTrend: 'stable',
      );
    }
  }

  static Future<AttorneyCaseStatus> _computeInner(
    String caseId, {
    Map<String, dynamic>? caseData,
  }) async {
    final caseRef = _db.collection('cases').doc(caseId);
    final caseMap = caseData ??
        (await caseRef.get()).data() ??
        <String, dynamic>{};
    final complianceRaw = caseMap['complianceScore'];
    final complianceScore =
        complianceRaw is num ? complianceRaw.toDouble() : null;

    // Independent reads in parallel — was sequential (~4 round-trips).
    final timelineFut = caseRef
        .collection('timeline')
        .orderBy('timestamp', descending: true)
        .limit(60)
        .get();
    final expensesFut = caseRef.collection('expenses').limit(80).get();
    final flaggedFut = () async {
      try {
        return await caseRef
            .collection('conversations')
            .doc('primary')
            .collection('messages')
            .where('legalFlag', whereIn: ['hostile', 'non-compliant'])
            .limit(20)
            .get();
      } catch (_) {
        return null;
      }
    }();
    final riskFut = caseRef.collection('insights').doc('risk').get();

    final timelineSnap = await timelineFut;
    final expensesSnap = await expensesFut;
    final msgSnap = await flaggedFut;
    final riskSnap = await riskFut;

    DateTime? lastActivity;
    var missedExchangeCount = 0;
    var newViolation = false;
    for (final d in timelineSnap.docs) {
      final m = d.data();
      final ts = m['timestamp'];
      if (lastActivity == null && ts is Timestamp) {
        lastActivity = ts.toDate();
      }
      final type = (m['type'] ?? '').toString();
      if (type == 'exchange_missed') {
        missedExchangeCount++;
      }
      if (type == 'violation_flagged' || type == 'exchange_missed') {
        newViolation = true;
      }
    }

    var unpaidExpenseCount = 0;
    for (final d in expensesSnap.docs) {
      final m = d.data();
      final paid = m['paid'] == true || m['status'] == 'paid';
      if (!paid) unpaidExpenseCount++;
    }

    final flaggedMessageCount = msgSnap?.docs.length ?? 0;
    final risk = riskSnap.data();
    final riskTrendRaw = (risk?['riskTrend'] ?? 'stable').toString();
    final riskTrend = riskTrendRaw.isEmpty ? 'stable' : riskTrendRaw;
    final complianceDrop = riskTrend == 'up';
    final riskScoreRaw = risk?['riskScore'];
    final riskScore = riskScoreRaw is num ? riskScoreRaw.round() : null;
    final riskLevelRaw = risk?['riskLevel'];
    final riskLevel = riskLevelRaw?.toString().trim();

    final issueCount = (newViolation ? 1 : 0) +
        (unpaidExpenseCount > 0 ? 1 : 0) +
        (flaggedMessageCount > 0 ? 1 : 0) +
        (complianceDrop ? 1 : 0);

    return AttorneyCaseStatus(
      needsAttention: issueCount > 0,
      issueCount: issueCount,
      lastActivityAt: lastActivity,
      missedExchangeCount: missedExchangeCount,
      flaggedMessageCount: flaggedMessageCount,
      unpaidExpenseCount: unpaidExpenseCount,
      healthScore: AttorneyCaseStatus._deriveHealthScore(
        complianceScore: complianceScore,
        missedExchangeCount: missedExchangeCount,
        flaggedMessageCount: flaggedMessageCount,
        unpaidExpenseCount: unpaidExpenseCount,
        issueCount: issueCount,
      ),
      riskScore: riskScore,
      riskLevel: riskLevel?.isEmpty == true ? null : riskLevel,
      riskTrend: riskTrend,
    );
  }

  /// Live refresh when the case document or risk insight doc changes.
  /// Debounced so case+risk snapshot pairs do not double-compute.
  static Stream<AttorneyCaseStatus> watch(String caseId) {
    StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? subCase;
    StreamSubscription<DocumentSnapshot<Map<String, dynamic>>>? subRisk;
    Timer? debounce;

    late final StreamController<AttorneyCaseStatus> controller;
    controller = StreamController<AttorneyCaseStatus>(
      onListen: () {
        final db = FirebaseFirestore.instance;
        final ref = db.collection('cases').doc(caseId);
        final riskRef = ref.collection('insights').doc('risk');

        void scheduleEmit() {
          debounce?.cancel();
          debounce = Timer(const Duration(milliseconds: 120), () async {
            try {
              CounselPortalCache.instance.invalidateCase(caseId);
              final s = await compute(caseId);
              if (!controller.isClosed) controller.add(s);
            } catch (_) {}
          });
        }

        subCase = ref.snapshots().listen((_) => scheduleEmit());
        subRisk = riskRef.snapshots().listen((_) => scheduleEmit());
        scheduleEmit();
      },
      onCancel: () async {
        debounce?.cancel();
        await subCase?.cancel();
        await subRisk?.cancel();
      },
    );

    return controller.stream;
  }
}
