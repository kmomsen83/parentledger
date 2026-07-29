import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/models/finance/money.dart';

void main() {
  group('Money arithmetic', () {
    test('adds and subtracts in minor units', () {
      const a = Money(amountMinor: 10050);
      const b = Money(amountMinor: 250);
      expect((a + b).amountMinor, 10300);
      expect((a - b).amountMinor, 9800);
    });

    test('rejects currency mismatch', () {
      const usd = Money(amountMinor: 100, currency: 'USD');
      const cad = Money(amountMinor: 100, currency: 'CAD');
      expect(() => usd + cad, throwsArgumentError);
    });

    test('fromMajorString parses without float', () {
      expect(Money.fromMajorString('12.34').amountMinor, 1234);
      expect(Money.fromMajorString('0.01').amountMinor, 1);
      expect(Money.fromMajorString('200.00').amountMinor, 20000);
      expect(Money.fromMajorString('-5.50').amountMinor, -550);
    });

    test('fromMajorString rejects excess fractional digits', () {
      expect(
        () => Money.fromMajorString('1.234'),
        throwsA(isA<FormatException>()),
      );
    });

    test('formatMajor is display-only', () {
      expect(const Money(amountMinor: 9231).formatMajor(), '92.31');
      expect(const Money(amountMinor: -5).formatMajor(), '-0.05');
    });

    test('equality and zero helpers', () {
      expect(const Money(amountMinor: 0), Money.zeroUsd);
      expect(const Money(amountMinor: 1).isPositive, isTrue);
      expect(const Money(amountMinor: -1).isNegative, isTrue);
    });
  });

  group('Money rounding / percent allocation', () {
    test('50% of even amount', () {
      const m = Money(amountMinor: 20000);
      expect(m.allocatePercent(50).amountMinor, 10000);
    });

    test('50% of odd amount uses half-up', () {
      const m = Money(amountMinor: 20001);
      expect(m.allocatePercent(50).amountMinor, 10001);
    });

    test('33% half-up', () {
      // 100 * 33 / 100 = 33
      expect(const Money(amountMinor: 100).allocatePercent(33).amountMinor, 33);
      // 101 * 33 / 100 = 33.33 → 33
      expect(const Money(amountMinor: 101).allocatePercent(33).amountMinor, 33);
      // 102 * 33 / 100 = 33.66 → 34
      expect(const Money(amountMinor: 102).allocatePercent(33).amountMinor, 34);
    });

    test('basis points 2550 = 25.50%', () {
      const m = Money(amountMinor: 10000);
      expect(m.allocateBasisPoints(2550).amountMinor, 2550);
    });

    test('rejects invalid percent', () {
      const m = Money(amountMinor: 100);
      expect(() => m.allocatePercent(-1), throwsArgumentError);
      expect(() => m.allocatePercent(101), throwsArgumentError);
    });

    test('towardZero vs halfUp', () {
      const m = Money(amountMinor: 100);
      // 100 * 1 / 3 = 33.333...
      expect(
        m
            .allocateBasisPoints(3333, rounding: MoneyRounding.towardZero)
            .amountMinor,
        33,
      );
      expect(
        m.allocateBasisPoints(3333, rounding: MoneyRounding.halfUp).amountMinor,
        33,
      );
      expect(
        m.allocateBasisPoints(5000, rounding: MoneyRounding.halfUp).amountMinor,
        50,
      );
    });
  });

  group('Money serialization', () {
    test('round-trips map', () {
      const m = Money(amountMinor: 9231, currency: 'USD');
      final again = Money.fromMap(m.toMap());
      expect(again, m);
    });

    test('rejects non-int amountMinor', () {
      expect(
        () => Money.fromMap({'amountMinor': 1.5, 'currency': 'USD'}),
        throwsA(isA<FormatException>()),
      );
    });
  });
}
