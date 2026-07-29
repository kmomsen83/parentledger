import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/case_expense_service.dart';

void main() {
  test('v1 remainingBalance: requester is owed, respondent owes', () {
    final expenses = [
      {
        'schemaVersion': 1,
        'requestStatus': 'approved',
        'settlementStatus': 'none',
        'createdByUserId': 'parentA',
        'respondentUserId': 'parentB',
        'remainingBalance': {'amountMinor': 4218, 'currency': 'USD'},
      },
    ];
    final netA = CaseExpenseService.netSplitBalanceFromMaps(
      uid: 'parentA',
      coparentUid: 'parentB',
      expenses: expenses,
    );
    final netB = CaseExpenseService.netSplitBalanceFromMaps(
      uid: 'parentB',
      coparentUid: 'parentA',
      expenses: expenses,
    );
    expect(netA, closeTo(42.18, 0.001));
    expect(netB, closeTo(-42.18, 0.001));
  });

  test('legacy unpaid uses half amount', () {
    final expenses = [
      {
        'amount': 100.0,
        'paid': false,
        'createdBy': 'parentA',
      },
    ];
    final netA = CaseExpenseService.netSplitBalanceFromMaps(
      uid: 'parentA',
      coparentUid: 'parentB',
      expenses: expenses,
    );
    expect(netA, closeTo(50.0, 0.001));
  });
}
