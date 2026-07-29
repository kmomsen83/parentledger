import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/attention/parent_attention_builder.dart';

void main() {
  const builder = ParentAttentionBuilder();

  test('empty snapshot with Ryno shows assist only', () {
    final items = builder.build(
      const ParentAttentionSnapshot(askRynoAvailable: true),
    );
    expect(items.length, 1);
    expect(items.first.kind, ParentAttentionKind.aiAssist);
  });

  test('review reimbursements outrank open reimbursements', () {
    final items = builder.build(
      const ParentAttentionSnapshot(
        openReimbursements: 3,
        financeRequestsNeedingReview: 2,
      ),
    );
    expect(items.first.kind, ParentAttentionKind.reimbursements);
    expect(items.first.id, 'finance_review');
    expect(items.any((i) => i.id == 'reimbursements_open'), isFalse);
  });

  test('exchange within 12h is critical and sorts first among peers', () {
    final items = builder.build(
      const ParentAttentionSnapshot(
        unreadNotifications: 5,
        nextExchangeLabel: 'Tomorrow 5pm',
        nextExchangeWithinHours: 6,
      ),
    );
    expect(items.first.kind, ParentAttentionKind.exchange);
    expect(items.first.priority, ParentAttentionPriority.critical);
  });

  test('caps at maxItems', () {
    final items = builder.build(
      const ParentAttentionSnapshot(
        unreadNotifications: 2,
        openReimbursements: 1,
        financeRequestsNeedingReview: 1,
        openProposalsNeedingResponse: 1,
        nextExchangeLabel: 'Fri 3pm',
        nextExchangeWithinHours: 20,
        askRynoAvailable: true,
      ),
    );
    expect(items.length, lessThanOrEqualTo(ParentAttentionBuilder.maxItems));
  });

  test('proposal awaiting response is high priority', () {
    final items = builder.build(
      const ParentAttentionSnapshot(openProposalsNeedingResponse: 1),
    );
    expect(items.first.kind, ParentAttentionKind.proposals);
    expect(items.first.priority, ParentAttentionPriority.high);
  });
}
