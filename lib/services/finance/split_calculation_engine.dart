import 'package:parentledger/models/finance/expense_split.dart';
import 'package:parentledger/models/finance/finance_enums.dart';
import 'package:parentledger/models/finance/money.dart';

/// Pure integer split calculator. Never uses floating-point money math.
class SplitCalculationEngine {
  const SplitCalculationEngine({
    this.rounding = MoneyRounding.halfUp,
  });

  final MoneyRounding rounding;

  /// Computes eligible shared amount and requester reimbursement.
  ///
  /// Formula:
  /// eligible = original - insurance - discounts - credits - amountAlreadyPaid
  /// (floored at 0; negatives in inputs are rejected).
  SplitBreakdown calculate({
    required Money original,
    required ExpenseSplit split,
    Money? insuranceReimbursement,
    Money? discounts,
    Money? credits,
    Money? amountAlreadyPaid,
  }) {
    _assertNonNegative(original, 'original');
    final insurance = insuranceReimbursement ??
        Money(amountMinor: 0, currency: original.currency);
    final disc =
        discounts ?? Money(amountMinor: 0, currency: original.currency);
    final cred = credits ?? Money(amountMinor: 0, currency: original.currency);
    final prior =
        amountAlreadyPaid ?? Money(amountMinor: 0, currency: original.currency);

    _assertSameCurrency(original, insurance, 'insuranceReimbursement');
    _assertSameCurrency(original, disc, 'discounts');
    _assertSameCurrency(original, cred, 'credits');
    _assertSameCurrency(original, prior, 'amountAlreadyPaid');
    _assertNonNegative(insurance, 'insuranceReimbursement');
    _assertNonNegative(disc, 'discounts');
    _assertNonNegative(cred, 'credits');
    _assertNonNegative(prior, 'amountAlreadyPaid');

    final deductions = insurance + disc + cred + prior;
    if (deductions > original) {
      throw SplitCalculationException(
        'Deductions (${deductions.amountMinor}) exceed original '
        '(${original.amountMinor})',
      );
    }

    final eligible = original - deductions;
    final result = _applySplit(eligible: eligible, split: split);

    return SplitBreakdown(
      original: original,
      insuranceReimbursement: insurance,
      discounts: disc,
      credits: cred,
      amountAlreadyPaid: prior,
      eligibleShared: eligible,
      requestedPercent: result.requestedPercent,
      finalReimbursementRequested: result.amount,
      currency: original.currency,
    );
  }

  _SplitShare _applySplit({
    required Money eligible,
    required ExpenseSplit split,
  }) {
    switch (split.type) {
      case SplitType.fiftyFifty:
      case SplitType.sixtyForty:
      case SplitType.seventyThirty:
        final bp = split.requesterBasisPoints();
        return _SplitShare(
          amount: eligible.allocateBasisPoints(bp, rounding: rounding),
          requestedPercent: bp ~/ 100,
        );

      case SplitType.customPercentage:
      case SplitType.courtOrdered:
        _validatePercentagePair(split);
        final bp = split.requesterBasisPoints();
        final amount = eligible.allocateBasisPoints(bp, rounding: rounding);
        if (amount > eligible) {
          throw SplitCalculationException(
              'Reimbursement exceeds eligible shared amount');
        }
        return _SplitShare(amount: amount, requestedPercent: bp ~/ 100);

      case SplitType.fixedAmount:
        final fixed = split.fixedAmountMinor;
        if (fixed == null) {
          throw SplitCalculationException('fixedAmountMinor is required');
        }
        if (fixed < 0) {
          throw SplitCalculationException('fixedAmountMinor must be >= 0');
        }
        final money = Money(amountMinor: fixed, currency: eligible.currency);
        if (money > eligible) {
          throw SplitCalculationException(
            'Fixed amount ($fixed) exceeds eligible (${eligible.amountMinor})',
          );
        }
        return _SplitShare(amount: money, requestedPercent: null);

      case SplitType.byChild:
        return _applyByChild(eligible: eligible, split: split);
    }
  }

  _SplitShare _applyByChild({
    required Money eligible,
    required ExpenseSplit split,
  }) {
    if (split.childAllocations.isEmpty) {
      throw SplitCalculationException('childAllocations required for by_child');
    }

    var totalMinor = 0;
    var percentSum = 0;
    var hasPercent = false;
    var hasFixed = false;

    for (final child in split.childAllocations) {
      if (child.childId.trim().isEmpty) {
        throw SplitCalculationException('childId is required');
      }
      final hasP = child.percentOfEligible != null;
      final hasF = child.fixedAmountMinor != null;
      if (hasP == hasF) {
        throw SplitCalculationException(
          'Each child allocation needs exactly one of percentOfEligible or fixedAmountMinor',
        );
      }
      if (hasP) {
        hasPercent = true;
        final p = child.percentOfEligible!;
        if (p < 0 || p > 100) {
          throw SplitCalculationException('Child percent must be 0–100');
        }
        percentSum += p;
        totalMinor +=
            eligible.allocatePercent(p, rounding: rounding).amountMinor;
      } else {
        hasFixed = true;
        final f = child.fixedAmountMinor!;
        if (f < 0) {
          throw SplitCalculationException('Child fixed amount must be >= 0');
        }
        totalMinor += f;
      }
    }

    if (hasPercent && hasFixed) {
      throw SplitCalculationException(
        'Mix of percent and fixed child allocations is not supported',
      );
    }
    if (hasPercent && percentSum > 100) {
      throw SplitCalculationException(
        'Child percentages over-allocate ($percentSum > 100)',
      );
    }
    if (totalMinor > eligible.amountMinor) {
      throw SplitCalculationException(
        'Child allocations ($totalMinor) exceed eligible (${eligible.amountMinor})',
      );
    }

    return _SplitShare(
      amount: Money(amountMinor: totalMinor, currency: eligible.currency),
      requestedPercent: hasPercent ? percentSum : null,
    );
  }

  void _validatePercentagePair(ExpenseSplit split) {
    final req = split.requesterPercent;
    if (req == null) {
      throw SplitCalculationException('requesterPercent is required');
    }
    if (req < 0 || req > 100) {
      throw SplitCalculationException('requesterPercent must be 0–100');
    }
    final resp = split.respondentPercent;
    if (resp != null) {
      if (resp < 0 || resp > 100) {
        throw SplitCalculationException('respondentPercent must be 0–100');
      }
      if (req + resp != 100) {
        throw SplitCalculationException(
          'requesterPercent + respondentPercent must equal 100 (got ${req + resp})',
        );
      }
    }
  }

  void _assertNonNegative(Money m, String label) {
    if (m.amountMinor < 0) {
      throw SplitCalculationException('$label must not be negative');
    }
  }

  void _assertSameCurrency(Money base, Money other, String label) {
    if (base.currency != other.currency) {
      throw SplitCalculationException(
        '$label currency ${other.currency} != ${base.currency}',
      );
    }
  }
}

class _SplitShare {
  const _SplitShare({required this.amount, required this.requestedPercent});
  final Money amount;
  final int? requestedPercent;
}

class SplitCalculationException implements Exception {
  SplitCalculationException(this.message);
  final String message;

  @override
  String toString() => 'SplitCalculationException: $message';
}
