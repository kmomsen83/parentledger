import 'package:flutter/foundation.dart';

/// Integer minor-unit money (e.g. cents). Never use floating-point for calculations.
@immutable
class Money {
  const Money({
    required this.amountMinor,
    this.currency = defaultCurrency,
  });

  static const String defaultCurrency = 'USD';
  static const int schemaVersion = 1;

  /// Amount in the currency's minor units (cents for USD).
  final int amountMinor;

  /// ISO 4217 currency code.
  final String currency;

  static const Money zeroUsd = Money(amountMinor: 0);

  bool get isZero => amountMinor == 0;
  bool get isNegative => amountMinor < 0;
  bool get isPositive => amountMinor > 0;

  void _assertSameCurrency(Money other) {
    if (currency != other.currency) {
      throw ArgumentError(
        'Currency mismatch: $currency vs ${other.currency}',
      );
    }
  }

  Money operator +(Money other) {
    _assertSameCurrency(other);
    return Money(
      amountMinor: amountMinor + other.amountMinor,
      currency: currency,
    );
  }

  Money operator -(Money other) {
    _assertSameCurrency(other);
    return Money(
      amountMinor: amountMinor - other.amountMinor,
      currency: currency,
    );
  }

  Money operator -() => Money(amountMinor: -amountMinor, currency: currency);

  bool operator <(Money other) {
    _assertSameCurrency(other);
    return amountMinor < other.amountMinor;
  }

  bool operator <=(Money other) {
    _assertSameCurrency(other);
    return amountMinor <= other.amountMinor;
  }

  bool operator >(Money other) {
    _assertSameCurrency(other);
    return amountMinor > other.amountMinor;
  }

  bool operator >=(Money other) {
    _assertSameCurrency(other);
    return amountMinor >= other.amountMinor;
  }

  Money abs() => Money(amountMinor: amountMinor.abs(), currency: currency);

  Money min(Money other) {
    _assertSameCurrency(other);
    return amountMinor <= other.amountMinor ? this : other;
  }

  Money max(Money other) {
    _assertSameCurrency(other);
    return amountMinor >= other.amountMinor ? this : other;
  }

  /// Allocates [basisPoints] / 10_000 of this amount (10000 = 100%).
  Money allocateBasisPoints(
    int basisPoints, {
    MoneyRounding rounding = MoneyRounding.halfUp,
  }) {
    if (basisPoints < 0) {
      throw ArgumentError.value(basisPoints, 'basisPoints', 'must be >= 0');
    }
    return Money(
      amountMinor: _scale(amountMinor, basisPoints, 10000, rounding),
      currency: currency,
    );
  }

  /// Allocates [percent] of this amount (0–100). Uses basis-point precision.
  Money allocatePercent(
    int percent, {
    MoneyRounding rounding = MoneyRounding.halfUp,
  }) {
    if (percent < 0 || percent > 100) {
      throw ArgumentError.value(percent, 'percent', 'must be 0–100');
    }
    return allocateBasisPoints(percent * 100, rounding: rounding);
  }

  /// Parses major units without float: `"12.34"` → 1234 minor for 2-decimal currency.
  factory Money.fromMajorString(
    String major, {
    String currency = defaultCurrency,
    int fractionDigits = 2,
  }) {
    final trimmed = major.trim();
    if (trimmed.isEmpty) {
      throw FormatException('Empty money string');
    }
    final negative = trimmed.startsWith('-');
    final raw = negative ? trimmed.substring(1) : trimmed;
    final parts = raw.split('.');
    if (parts.length > 2) {
      throw FormatException('Invalid money string: $major');
    }
    final whole = int.tryParse(parts[0].isEmpty ? '0' : parts[0]);
    if (whole == null || whole < 0) {
      throw FormatException('Invalid money string: $major');
    }
    var frac = '';
    if (parts.length == 2) {
      frac = parts[1];
      if (frac.length > fractionDigits) {
        throw FormatException(
          'Too many fractional digits (max $fractionDigits): $major',
        );
      }
      if (!RegExp(r'^\d*$').hasMatch(frac)) {
        throw FormatException('Invalid money string: $major');
      }
    }
    frac = frac.padRight(fractionDigits, '0');
    final fracInt = frac.isEmpty ? 0 : int.parse(frac);
    var scale = 1;
    for (var i = 0; i < fractionDigits; i++) {
      scale *= 10;
    }
    final minor = whole * scale + fracInt;
    return Money(
      amountMinor: negative ? -minor : minor,
      currency: currency,
    );
  }

  /// Display helper only — not used for calculations.
  String formatMajor({int fractionDigits = 2}) {
    final sign = amountMinor < 0 ? '-' : '';
    final abs = amountMinor.abs();
    var scale = 1;
    for (var i = 0; i < fractionDigits; i++) {
      scale *= 10;
    }
    final whole = abs ~/ scale;
    final frac = (abs % scale).toString().padLeft(fractionDigits, '0');
    return '$sign$whole.$frac';
  }

  Map<String, dynamic> toMap() => {
        'amountMinor': amountMinor,
        'currency': currency,
        'schemaVersion': schemaVersion,
      };

  factory Money.fromMap(Map<String, dynamic>? map) {
    if (map == null) {
      throw ArgumentError('Money map is null');
    }
    final raw = map['amountMinor'];
    if (raw is! int) {
      throw FormatException('amountMinor must be int, got $raw');
    }
    return Money(
      amountMinor: raw,
      currency: (map['currency'] ?? defaultCurrency).toString(),
    );
  }

  @override
  bool operator ==(Object other) =>
      identical(this, other) ||
      other is Money &&
          amountMinor == other.amountMinor &&
          currency == other.currency;

  @override
  int get hashCode => Object.hash(amountMinor, currency);

  @override
  String toString() => 'Money($currency $amountMinor)';
}

enum MoneyRounding {
  /// Toward zero.
  towardZero,

  /// Away from zero when fractional part != 0.
  awayFromZero,

  /// Floor (toward -∞).
  floor,

  /// Ceiling (toward +∞).
  ceil,

  /// Round half away from zero (commercial half-up for positives).
  halfUp,
}

int _scale(int value, int numerator, int denominator, MoneyRounding rounding) {
  if (denominator <= 0) {
    throw ArgumentError.value(denominator, 'denominator', 'must be > 0');
  }
  if (numerator == 0 || value == 0) return 0;

  final negative = (value < 0) != (numerator < 0);
  final v = value.abs();
  final n = numerator.abs();

  final product = v * n;
  final quot = product ~/ denominator;
  final rem = product % denominator;

  if (rem == 0) {
    return negative ? -quot : quot;
  }

  int adjusted;
  switch (rounding) {
    case MoneyRounding.towardZero:
      adjusted = quot;
    case MoneyRounding.awayFromZero:
      adjusted = quot + 1;
    case MoneyRounding.floor:
      adjusted = negative ? quot + 1 : quot;
    case MoneyRounding.ceil:
      adjusted = negative ? quot : quot + 1;
    case MoneyRounding.halfUp:
      adjusted = (rem * 2 >= denominator) ? quot + 1 : quot;
  }
  return negative ? -adjusted : adjusted;
}
