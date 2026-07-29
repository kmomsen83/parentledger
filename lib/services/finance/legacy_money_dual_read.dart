import 'package:parentledger/models/finance/money.dart';

/// Dual-read helpers for legacy float `amount` and schema-v1 `amountMinor` / `total`.
///
/// New calculations must use [Money] / [amountMinorFromExpenseMap]. The float
/// [legacyAmountAsDouble] path exists only for existing UI compatibility.
class LegacyMoneyDualRead {
  LegacyMoneyDualRead._();

  /// Prefer schema-v1 integer fields; fall back to legacy `amount` via decimal string.
  static int? amountMinorFromExpenseMap(Map<String, dynamic> data) {
    final total = data['total'];
    if (total is Map) {
      final raw = total['amountMinor'];
      if (raw is int) return raw;
    }
    final direct = data['amountMinor'];
    if (direct is int) return direct;

    final legacy = data['amount'];
    if (legacy is num) {
      return _minorFromLegacyMajorNumber(legacy);
    }
    if (legacy is String && legacy.trim().isNotEmpty) {
      try {
        return Money.fromMajorString(legacy.trim()).amountMinor;
      } catch (_) {
        return null;
      }
    }
    return null;
  }

  static String currencyFromExpenseMap(Map<String, dynamic> data) {
    final total = data['total'];
    if (total is Map && total['currency'] != null) {
      return total['currency'].toString();
    }
    final c = data['currency']?.toString();
    if (c != null && c.isNotEmpty) return c;
    return Money.defaultCurrency;
  }

  static Money? moneyFromExpenseMap(Map<String, dynamic> data) {
    final minor = amountMinorFromExpenseMap(data);
    if (minor == null) return null;
    return Money(
      amountMinor: minor,
      currency: currencyFromExpenseMap(data),
    );
  }

  /// Existing UI helper — do not use for new finance math.
  static double legacyAmountAsDouble(Map<String, dynamic> data) {
    final minor = amountMinorFromExpenseMap(data);
    if (minor != null) {
      return double.parse(
        Money(amountMinor: minor, currency: currencyFromExpenseMap(data))
            .formatMajor(),
      );
    }
    final raw = data['amount'];
    if (raw is num) return raw.toDouble();
    return double.tryParse('$raw') ?? 0.0;
  }

  /// Converts a legacy major-unit number without binary float scaling in the happy path.
  static int _minorFromLegacyMajorNumber(num major) {
    final negative = major < 0;
    final abs = major.abs();
    // toStringAsFixed(2) is display-stable for currency values stored as dollars.
    final fixed = abs.toStringAsFixed(2);
    final money = Money.fromMajorString(fixed);
    return negative ? -money.amountMinor : money.amountMinor;
  }
}
