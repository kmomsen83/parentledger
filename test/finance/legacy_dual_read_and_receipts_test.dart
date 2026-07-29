import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/models/finance/expense_document.dart';
import 'package:parentledger/models/finance/finance_enums.dart';
import 'package:parentledger/models/finance/money.dart';
import 'package:parentledger/services/finance/finance_receipt_upload_service.dart';
import 'package:parentledger/services/finance/legacy_money_dual_read.dart';

void main() {
  group('LegacyMoneyDualRead', () {
    test('prefers schema-v1 total.amountMinor', () {
      final minor = LegacyMoneyDualRead.amountMinorFromExpenseMap({
        'amount': 99.99,
        'total': {'amountMinor': 18462, 'currency': 'USD'},
      });
      expect(minor, 18462);
      expect(
        LegacyMoneyDualRead.currencyFromExpenseMap({
          'total': {'amountMinor': 18462, 'currency': 'USD'},
        }),
        'USD',
      );
    });

    test('falls back to amountMinor field', () {
      expect(
        LegacyMoneyDualRead.amountMinorFromExpenseMap({
          'amountMinor': 500,
          'currency': 'USD',
        }),
        500,
      );
    });

    test('converts legacy float amount via fixed decimal string', () {
      expect(
        LegacyMoneyDualRead.amountMinorFromExpenseMap({'amount': 12.34}),
        1234,
      );
      expect(
        LegacyMoneyDualRead.amountMinorFromExpenseMap({'amount': 200}),
        20000,
      );
    });

    test('legacyAmountAsDouble stays UI-compatible', () {
      expect(
        LegacyMoneyDualRead.legacyAmountAsDouble({
          'total': {'amountMinor': 9231, 'currency': 'USD'},
        }),
        92.31,
      );
    });
  });

  group('FinanceReceiptUploadService helpers', () {
    test('allows jpg jpeg png heic heif pdf', () {
      for (final name in [
        'a.jpg',
        'a.JPEG',
        'a.png',
        'a.heic',
        'a.HEIF',
        'a.pdf',
      ]) {
        expect(FinanceReceiptUploadService.isAllowedFileName(name), isTrue);
      }
      expect(FinanceReceiptUploadService.isAllowedFileName('a.gif'), isFalse);
      expect(FinanceReceiptUploadService.isAllowedFileName('a'), isFalse);
    });

    test('maps content types', () {
      expect(FinanceReceiptUploadService.contentTypeForExtension('jpg'),
          'image/jpeg');
      expect(FinanceReceiptUploadService.contentTypeForExtension('pdf'),
          'application/pdf');
      expect(
          FinanceReceiptUploadService.contentTypeForExtension('gif'), isNull);
    });
  });

  group('ExpenseDocument serialization', () {
    test('round-trips receipt metadata', () {
      final doc = ExpenseDocument(
        id: 'd1',
        expenseId: 'e1',
        kind: ExpenseDocumentKind.receipt,
        storagePath: 'cases/c1/expenses/e1/documents/d1.pdf',
        contentType: 'application/pdf',
        uploadedByUserId: 'u1',
        uploadedAt: DateTime.utc(2026, 7, 15),
        isOriginalEvidence: true,
      );
      final again = ExpenseDocument.fromMap(doc.id, doc.toMap());
      expect(again.storagePath, doc.storagePath);
      expect(again.isOriginalEvidence, isTrue);
    });
  });

  test('Money remains integer-safe for dual-read display path', () {
    final m = Money(amountMinor: 18462);
    expect(m.formatMajor(), '184.62');
    expect(Money.fromMajorString(m.formatMajor()).amountMinor, 18462);
  });
}
