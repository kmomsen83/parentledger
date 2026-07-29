import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/finance/finance_expense_service.dart';

void main() {
  test('FinanceReviewAction api values match Cloud Functions', () {
    expect(FinanceReviewAction.approve.apiValue, 'approve');
    expect(FinanceReviewAction.partialApprove.apiValue, 'partial_approve');
    expect(FinanceReviewAction.counter.apiValue, 'counter');
    expect(FinanceReviewAction.decline.apiValue, 'decline');
    expect(FinanceReviewAction.askQuestion.apiValue, 'ask_question');
  });
}
