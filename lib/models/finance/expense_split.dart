import 'package:flutter/foundation.dart';

import 'finance_enums.dart';
import 'money.dart';

/// How an eligible shared amount is split for reimbursement.
@immutable
class ExpenseSplit {
  const ExpenseSplit({
    required this.type,
    this.requesterPercent,
    this.respondentPercent,
    this.fixedAmountMinor,
    this.courtOrderReference,
    this.childAllocations = const [],
    this.notes,
  });

  static const int schemaVersion = 1;

  final SplitType type;

  /// Requester share 0–100 when using percentage-based types.
  final int? requesterPercent;

  /// Respondent share 0–100; must sum with [requesterPercent] to 100 when both set.
  final int? respondentPercent;

  /// Fixed reimbursement amount in minor units (requester share) for [SplitType.fixedAmount].
  final int? fixedAmountMinor;

  final String? courtOrderReference;

  /// Optional per-child allocations for [SplitType.byChild].
  final List<ChildSplitAllocation> childAllocations;

  final String? notes;

  /// Basis points of eligible amount owed to the requester (payee).
  int requesterBasisPoints() {
    switch (type) {
      case SplitType.fiftyFifty:
        return 5000;
      case SplitType.sixtyForty:
        return 6000;
      case SplitType.seventyThirty:
        return 7000;
      case SplitType.customPercentage:
      case SplitType.courtOrdered:
        final p = requesterPercent;
        if (p == null) {
          throw StateError('requesterPercent required for $type');
        }
        return p * 100;
      case SplitType.fixedAmount:
        throw StateError('Use fixedAmountMinor for fixed splits');
      case SplitType.byChild:
        throw StateError('Use childAllocations for by-child splits');
    }
  }

  Map<String, dynamic> toMap() => {
        'schemaVersion': schemaVersion,
        'type': type.firestoreValue,
        if (requesterPercent != null) 'requesterPercent': requesterPercent,
        if (respondentPercent != null) 'respondentPercent': respondentPercent,
        if (fixedAmountMinor != null) 'fixedAmountMinor': fixedAmountMinor,
        if (courtOrderReference != null)
          'courtOrderReference': courtOrderReference,
        if (childAllocations.isNotEmpty)
          'childAllocations':
              childAllocations.map((e) => e.toMap()).toList(growable: false),
        if (notes != null) 'notes': notes,
      };

  factory ExpenseSplit.fromMap(Map<String, dynamic> map) {
    final kids = map['childAllocations'];
    return ExpenseSplit(
      type: SplitType.fromFirestore(map['type']),
      requesterPercent: map['requesterPercent'] as int?,
      respondentPercent: map['respondentPercent'] as int?,
      fixedAmountMinor: map['fixedAmountMinor'] as int?,
      courtOrderReference: map['courtOrderReference']?.toString(),
      childAllocations: kids is List
          ? kids
              .whereType<Map>()
              .map(
                (e) => ChildSplitAllocation.fromMap(
                  Map<String, dynamic>.from(e),
                ),
              )
              .toList(growable: false)
          : const [],
      notes: map['notes']?.toString(),
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is ExpenseSplit &&
          type == other.type &&
          requesterPercent == other.requesterPercent &&
          respondentPercent == other.respondentPercent &&
          fixedAmountMinor == other.fixedAmountMinor &&
          courtOrderReference == other.courtOrderReference &&
          listEquals(childAllocations, other.childAllocations) &&
          notes == other.notes;

  @override
  int get hashCode => Object.hash(
        type,
        requesterPercent,
        respondentPercent,
        fixedAmountMinor,
        courtOrderReference,
        Object.hashAll(childAllocations),
        notes,
      );
}

@immutable
class ChildSplitAllocation {
  const ChildSplitAllocation({
    required this.childId,
    this.percentOfEligible,
    this.fixedAmountMinor,
  });

  final String childId;

  /// Share of the eligible shared amount for this child (0–100).
  final int? percentOfEligible;

  final int? fixedAmountMinor;

  Map<String, dynamic> toMap() => {
        'childId': childId,
        if (percentOfEligible != null) 'percentOfEligible': percentOfEligible,
        if (fixedAmountMinor != null) 'fixedAmountMinor': fixedAmountMinor,
      };

  factory ChildSplitAllocation.fromMap(Map<String, dynamic> map) {
    return ChildSplitAllocation(
      childId: (map['childId'] ?? '').toString(),
      percentOfEligible: map['percentOfEligible'] as int?,
      fixedAmountMinor: map['fixedAmountMinor'] as int?,
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is ChildSplitAllocation &&
          childId == other.childId &&
          percentOfEligible == other.percentOfEligible &&
          fixedAmountMinor == other.fixedAmountMinor;

  @override
  int get hashCode => Object.hash(childId, percentOfEligible, fixedAmountMinor);
}

/// Immutable snapshot of split math for UI and audit.
@immutable
class SplitBreakdown {
  const SplitBreakdown({
    required this.original,
    required this.insuranceReimbursement,
    required this.discounts,
    required this.credits,
    required this.amountAlreadyPaid,
    required this.eligibleShared,
    required this.requestedPercent,
    required this.finalReimbursementRequested,
    required this.currency,
  });

  final Money original;
  final Money insuranceReimbursement;
  final Money discounts;
  final Money credits;
  final Money amountAlreadyPaid;
  final Money eligibleShared;
  final int? requestedPercent;
  final Money finalReimbursementRequested;
  final String currency;

  Map<String, dynamic> toMap() => {
        'original': original.toMap(),
        'insuranceReimbursement': insuranceReimbursement.toMap(),
        'discounts': discounts.toMap(),
        'credits': credits.toMap(),
        'amountAlreadyPaid': amountAlreadyPaid.toMap(),
        'eligibleShared': eligibleShared.toMap(),
        if (requestedPercent != null) 'requestedPercent': requestedPercent,
        'finalReimbursementRequested': finalReimbursementRequested.toMap(),
        'currency': currency,
      };
}
