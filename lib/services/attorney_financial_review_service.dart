import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Attorney Financial Review (Phase 5) — deterministic ledger + affidavit
/// worksheet exports. Never mutates source expenses/receipts/payments; the
/// server stores references and snapshots only. Interest defaults to
/// `not_applied` unless an attorney-approved scenario is applied.
///
/// Every method wraps a flag-gated callable. UI should still check
/// [FeatureFlag.financialReviewEnabled] before invoking to avoid needless
/// round trips. Server also enforces `interestScenariosEnabled` for
/// configure flows, matter access, and granular permissions
/// (`generateFinancialReview` / `configureInterestScenarios` / `exportReports`).
class AttorneyFinancialReviewService {
  AttorneyFinancialReviewService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static Future<Map<String, dynamic>> _call(
    String name,
    Map<String, dynamic> data,
  ) async {
    try {
      final result = await _functions.httpsCallable(name).call(data);
      return Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      );
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) debugPrint('$name ${e.code} ${e.message}');
      throw Exception(_safeMessage(e));
    }
  }

  static Future<AttorneyInterestScenario> configureInterestScenario({
    required String caseId,
    String? scenarioId,
    required String name,
    required String status,
    required String method,
    required int annualRateBps,
    String compoundingFrequency = 'annual',
    int gracePeriodDays = 0,
    String dayCountConvention = 'actual_365',
    String notes = '',
  }) async {
    final data = await _call('configureAttorneyInterestScenario', {
      'caseId': caseId,
      if (scenarioId != null && scenarioId.isNotEmpty) 'scenarioId': scenarioId,
      'name': name,
      'status': status,
      'method': method,
      'annualRateBps': annualRateBps,
      'compoundingFrequency': compoundingFrequency,
      'gracePeriodDays': gracePeriodDays,
      'dayCountConvention': dayCountConvention,
      'notes': notes,
    });
    return AttorneyInterestScenario.fromMap(data);
  }

  static Future<List<AttorneyInterestScenario>> listInterestScenarios({
    required String caseId,
  }) async {
    final data =
        await _call('listAttorneyInterestScenarios', {'caseId': caseId});
    final raw = data['scenarios'];
    if (raw is! List) return const [];
    return raw
        .whereType<Object?>()
        .map((e) => AttorneyInterestScenario.fromMap(
              e is Map ? e.cast<String, dynamic>() : const {},
            ))
        .toList();
  }

  static Future<AttorneyFinancialReviewLedger> generateFinancialReview({
    required String caseId,
    String? asOfDate,
    String? interestScenarioId,
    String? idempotencyKey,
  }) async {
    final data = await _call('generateAttorneyFinancialReview', {
      'caseId': caseId,
      if (asOfDate != null) 'asOfDate': asOfDate,
      if (interestScenarioId != null && interestScenarioId.isNotEmpty)
        'interestScenarioId': interestScenarioId,
      if (idempotencyKey != null) 'idempotencyKey': idempotencyKey,
    });
    return AttorneyFinancialReviewLedger.fromMap(data);
  }

  static Future<AttorneyFinancialReviewLedger> getFinancialReview({
    required String caseId,
    required String reviewId,
  }) async {
    final data = await _call('getAttorneyFinancialReview', {
      'caseId': caseId,
      'reviewId': reviewId,
    });
    return AttorneyFinancialReviewLedger.fromMap(data);
  }

  static Future<List<AttorneyFinancialReviewSummary>> listFinancialReviews({
    required String caseId,
    int limit = 20,
  }) async {
    final data = await _call('listAttorneyFinancialReviews', {
      'caseId': caseId,
      'limit': limit,
    });
    final raw = data['reviews'];
    if (raw is! List) return const [];
    return raw
        .whereType<Object?>()
        .map((e) => AttorneyFinancialReviewSummary.fromMap(
              e is Map ? e.cast<String, dynamic>() : const {},
            ))
        .toList();
  }

  static Future<Map<String, dynamic>> exportReviewReport({
    required String caseId,
    required String reviewId,
    String? idempotencyKey,
  }) =>
      _call('exportAttorneyFinancialReviewReport', {
        'caseId': caseId,
        'reviewId': reviewId,
        if (idempotencyKey != null) 'idempotencyKey': idempotencyKey,
      });

  static Future<Map<String, dynamic>> exportAffidavitWorksheet({
    required String caseId,
    required String reviewId,
    String? idempotencyKey,
  }) =>
      _call('exportAttorneyFinancialAffidavitWorksheet', {
        'caseId': caseId,
        'reviewId': reviewId,
        if (idempotencyKey != null) 'idempotencyKey': idempotencyKey,
      });

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty && m.length < 200 && !m.contains('Firebase')) return m;
    return switch (e.code) {
      'permission-denied' => 'You do not have permission for this action.',
      'failed-precondition' => 'This capability is not enabled yet.',
      'resource-exhausted' => 'Too many attempts. Please wait and try again.',
      'unauthenticated' => 'Please sign in again.',
      'not-found' => 'Not found.',
      'invalid-argument' => 'Invalid request. Check the inputs and try again.',
      _ => 'Something went wrong. Please try again.',
    };
  }
}

int _asInt(Object? v, [int fallback = 0]) =>
    v is num ? v.toInt() : fallback;

String _asString(Object? v, [String fallback = '']) =>
    v == null ? fallback : v.toString();

/// Attorney-approved (or draft) interest scenario rule.
class AttorneyInterestScenario {
  const AttorneyInterestScenario({
    required this.scenarioId,
    required this.caseId,
    required this.name,
    required this.status,
    required this.method,
    required this.annualRateBps,
    required this.compoundingFrequency,
    required this.gracePeriodDays,
    required this.dayCountConvention,
    required this.notes,
  });

  final String scenarioId;
  final String caseId;
  final String name;
  final String status;
  final String method;
  final int annualRateBps;
  final String compoundingFrequency;
  final int gracePeriodDays;
  final String dayCountConvention;
  final String notes;

  bool get isApproved => status == 'approved';

  String get rateLabel {
    final whole = annualRateBps ~/ 100;
    final frac = (annualRateBps % 100).abs().toString().padLeft(2, '0');
    return '$whole.$frac%';
  }

  factory AttorneyInterestScenario.fromMap(Map<String, dynamic> m) {
    return AttorneyInterestScenario(
      scenarioId: _asString(m['scenarioId']),
      caseId: _asString(m['caseId']),
      name: _asString(m['name']),
      status: _asString(m['status'], 'not_applied'),
      method: _asString(m['method'], 'simple'),
      annualRateBps: _asInt(m['annualRateBps']),
      compoundingFrequency: _asString(m['compoundingFrequency'], 'annual'),
      gracePeriodDays: _asInt(m['gracePeriodDays']),
      dayCountConvention: _asString(m['dayCountConvention'], 'actual_365'),
      notes: _asString(m['notes']),
    );
  }
}

class AttorneyFinancialReviewTotals {
  const AttorneyFinancialReviewTotals({
    required this.principalMinor,
    required this.creditsMinor,
    required this.paymentsMinor,
    required this.interestMinor,
    required this.balanceMinor,
    required this.lineCount,
  });

  final int principalMinor;
  final int creditsMinor;
  final int paymentsMinor;
  final int interestMinor;
  final int balanceMinor;
  final int lineCount;

  factory AttorneyFinancialReviewTotals.fromMap(Map<String, dynamic> m) {
    return AttorneyFinancialReviewTotals(
      principalMinor: _asInt(m['principalMinor']),
      creditsMinor: _asInt(m['creditsMinor']),
      paymentsMinor: _asInt(m['paymentsMinor']),
      interestMinor: _asInt(m['interestMinor']),
      balanceMinor: _asInt(m['balanceMinor']),
      lineCount: _asInt(m['lineCount']),
    );
  }
}

class AttorneyFinancialReviewLineItem {
  const AttorneyFinancialReviewLineItem({
    required this.expenseId,
    required this.description,
    required this.status,
    required this.currency,
    required this.principalMinor,
    required this.creditsMinor,
    required this.paymentsAllocatedMinor,
    required this.interestMinor,
    required this.balanceMinor,
    required this.daysOutstanding,
    required this.daysForInterest,
    required this.interestStatus,
    this.dueDateIso,
  });

  final String expenseId;
  final String description;
  final String status;
  final String currency;
  final int principalMinor;
  final int creditsMinor;
  final int paymentsAllocatedMinor;
  final int interestMinor;
  final int balanceMinor;
  final int daysOutstanding;
  final int daysForInterest;
  final String interestStatus;
  final String? dueDateIso;

  factory AttorneyFinancialReviewLineItem.fromMap(Map<String, dynamic> m) {
    return AttorneyFinancialReviewLineItem(
      expenseId: _asString(m['expenseId']),
      description: _asString(m['description'], 'Expense'),
      status: _asString(m['status']),
      currency: _asString(m['currency'], 'USD'),
      principalMinor: _asInt(m['principalMinor']),
      creditsMinor: _asInt(m['creditsMinor']),
      paymentsAllocatedMinor: _asInt(m['paymentsAllocatedMinor']),
      interestMinor: _asInt(m['interestMinor']),
      balanceMinor: _asInt(m['balanceMinor']),
      daysOutstanding: _asInt(m['daysOutstanding']),
      daysForInterest: _asInt(m['daysForInterest']),
      interestStatus: _asString(m['interestStatus'], 'not_applied'),
      dueDateIso: m['dueDateIso'] == null ? null : _asString(m['dueDateIso']),
    );
  }
}

class AttorneyFinancialReviewLedger {
  const AttorneyFinancialReviewLedger({
    required this.reviewId,
    required this.caseId,
    required this.asOfDate,
    required this.currency,
    required this.interestStatus,
    required this.calculationVersion,
    required this.lineItems,
    required this.totals,
    this.interestScenarioId,
    this.idempotentReplay = false,
  });

  final String reviewId;
  final String caseId;
  final String asOfDate;
  final String currency;
  final String interestStatus;
  final String calculationVersion;
  final List<AttorneyFinancialReviewLineItem> lineItems;
  final AttorneyFinancialReviewTotals totals;
  final String? interestScenarioId;
  final bool idempotentReplay;

  factory AttorneyFinancialReviewLedger.fromMap(Map<String, dynamic> m) {
    final items = <AttorneyFinancialReviewLineItem>[];
    final raw = m['lineItems'];
    if (raw is List) {
      for (final e in raw) {
        if (e is Map) {
          items.add(
            AttorneyFinancialReviewLineItem.fromMap(e.cast<String, dynamic>()),
          );
        }
      }
    }
    final totalsMap = (m['totals'] as Map?)?.cast<String, dynamic>() ?? {};
    return AttorneyFinancialReviewLedger(
      reviewId: _asString(m['reviewId']),
      caseId: _asString(m['caseId']),
      asOfDate: _asString(m['asOfDate']),
      currency: _asString(m['currency'], 'USD'),
      interestStatus: _asString(m['interestStatus'], 'not_applied'),
      calculationVersion: _asString(m['calculationVersion']),
      lineItems: items,
      totals: AttorneyFinancialReviewTotals.fromMap(totalsMap),
      interestScenarioId: m['interestScenarioId'] == null
          ? null
          : _asString(m['interestScenarioId']),
      idempotentReplay: m['idempotentReplay'] == true,
    );
  }
}

class AttorneyFinancialReviewSummary {
  const AttorneyFinancialReviewSummary({
    required this.reviewId,
    required this.asOfDate,
    required this.interestStatus,
    required this.balanceMinor,
    required this.lineCount,
  });

  final String reviewId;
  final String asOfDate;
  final String interestStatus;
  final int balanceMinor;
  final int lineCount;

  factory AttorneyFinancialReviewSummary.fromMap(Map<String, dynamic> m) {
    final totals = (m['totals'] as Map?)?.cast<String, dynamic>() ?? {};
    return AttorneyFinancialReviewSummary(
      reviewId: _asString(m['reviewId']),
      asOfDate: _asString(m['asOfDate']),
      interestStatus: _asString(m['interestStatus'], 'not_applied'),
      balanceMinor: _asInt(totals['balanceMinor']),
      lineCount: _asInt(totals['lineCount']),
    );
  }
}

/// Formats integer minor units as a major-unit display string (USD-style).
String formatMinorAsMajor(int amountMinor, {String currency = 'USD'}) {
  final neg = amountMinor < 0;
  final abs = amountMinor.abs();
  final whole = abs ~/ 100;
  final frac = (abs % 100).toString().padLeft(2, '0');
  final body = '$whole.$frac';
  final prefix = currency == 'USD' ? '\$' : '$currency ';
  return '${neg ? '-' : ''}$prefix$body';
}
