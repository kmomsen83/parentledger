import 'package:flutter/foundation.dart';

/// What a parent should act on next — one linked operating-system surface.
enum ParentAttentionKind {
  messages,
  reimbursements,
  exchange,
  proposals,
  notifications,
  aiAssist,
}

enum ParentAttentionPriority {
  critical(0),
  high(1),
  medium(2),
  low(3);

  const ParentAttentionPriority(this.sortRank);
  final int sortRank;
}

@immutable
class ParentAttentionItem {
  const ParentAttentionItem({
    required this.id,
    required this.kind,
    required this.priority,
    required this.title,
    required this.subtitle,
    this.count = 0,
    this.deepLinkHint,
  });

  final String id;
  final ParentAttentionKind kind;
  final ParentAttentionPriority priority;
  final String title;
  final String subtitle;
  final int count;

  /// Stable hint for UI routing (e.g. expenseId, exchangeId).
  final String? deepLinkHint;
}

/// Inputs collected from existing ParentLedger streams / counts.
@immutable
class ParentAttentionSnapshot {
  const ParentAttentionSnapshot({
    this.unreadNotifications = 0,
    this.openReimbursements = 0,
    this.financeRequestsNeedingReview = 0,
    this.openProposalsNeedingResponse = 0,
    this.nextExchangeLabel,
    this.nextExchangeWithinHours,
    this.nextExchangeId,
    this.askRynoAvailable = false,
  });

  final int unreadNotifications;
  final int openReimbursements;
  final int financeRequestsNeedingReview;
  final int openProposalsNeedingResponse;
  final String? nextExchangeLabel;
  final double? nextExchangeWithinHours;
  final String? nextExchangeId;
  final bool askRynoAvailable;
}

/// Pure builder — priority ranking for the parent Attention Home.
class ParentAttentionBuilder {
  const ParentAttentionBuilder();

  static const int maxItems = 5;

  List<ParentAttentionItem> build(ParentAttentionSnapshot snap) {
    final items = <ParentAttentionItem>[];

    if (snap.financeRequestsNeedingReview > 0) {
      final n = snap.financeRequestsNeedingReview;
      items.add(
        ParentAttentionItem(
          id: 'finance_review',
          kind: ParentAttentionKind.reimbursements,
          priority: ParentAttentionPriority.critical,
          title: n == 1
              ? 'Reimbursement needs your review'
              : '$n reimbursements need review',
          subtitle: 'Approve, counter, or ask a question — approval is not payment.',
          count: n,
          deepLinkHint: 'pending_expenses',
        ),
      );
    }

    if (snap.openReimbursements > 0 && snap.financeRequestsNeedingReview == 0) {
      final n = snap.openReimbursements;
      items.add(
        ParentAttentionItem(
          id: 'reimbursements_open',
          kind: ParentAttentionKind.reimbursements,
          priority: ParentAttentionPriority.high,
          title: n == 1
              ? 'Outstanding reimbursement'
              : '$n outstanding reimbursements',
          subtitle: 'Track requests, receipts, and settlement status.',
          count: n,
          deepLinkHint: 'expenses',
        ),
      );
    }

    final hours = snap.nextExchangeWithinHours;
    if (hours != null && hours >= 0 && hours <= 48) {
      final urgent = hours <= 12;
      items.add(
        ParentAttentionItem(
          id: 'exchange_soon',
          kind: ParentAttentionKind.exchange,
          priority: urgent
              ? ParentAttentionPriority.critical
              : ParentAttentionPriority.high,
          title: urgent ? 'Exchange coming up soon' : 'Upcoming exchange',
          subtitle: snap.nextExchangeLabel ?? 'Review time and location.',
          count: 1,
          deepLinkHint: snap.nextExchangeId,
        ),
      );
    } else if (snap.nextExchangeLabel != null &&
        snap.nextExchangeLabel!.trim().isNotEmpty) {
      items.add(
        ParentAttentionItem(
          id: 'exchange_next',
          kind: ParentAttentionKind.exchange,
          priority: ParentAttentionPriority.medium,
          title: 'Next exchange',
          subtitle: snap.nextExchangeLabel!,
          count: 1,
          deepLinkHint: snap.nextExchangeId,
        ),
      );
    }

    if (snap.openProposalsNeedingResponse > 0) {
      final n = snap.openProposalsNeedingResponse;
      items.add(
        ParentAttentionItem(
          id: 'proposals',
          kind: ParentAttentionKind.proposals,
          priority: ParentAttentionPriority.high,
          title: n == 1 ? 'Proposal awaiting response' : '$n proposals awaiting response',
          subtitle: 'Review schedule, expense, or location proposals.',
          count: n,
          deepLinkHint: 'proposals',
        ),
      );
    }

    if (snap.unreadNotifications > 0) {
      final n = snap.unreadNotifications;
      items.add(
        ParentAttentionItem(
          id: 'notifications',
          kind: ParentAttentionKind.notifications,
          priority: ParentAttentionPriority.medium,
          title: n == 1 ? 'New notification' : '$n new notifications',
          subtitle: 'Case updates waiting for you.',
          count: n,
          deepLinkHint: 'notifications',
        ),
      );
    }

    if (snap.askRynoAvailable && items.isNotEmpty) {
      items.add(
        const ParentAttentionItem(
          id: 'ryno',
          kind: ParentAttentionKind.aiAssist,
          priority: ParentAttentionPriority.low,
          title: 'Ask Ryno',
          subtitle: 'Find what you need across your case records.',
          deepLinkHint: 'ryno',
        ),
      );
    } else if (snap.askRynoAvailable && items.isEmpty) {
      items.add(
        const ParentAttentionItem(
          id: 'ryno_idle',
          kind: ParentAttentionKind.aiAssist,
          priority: ParentAttentionPriority.low,
          title: 'Ask Ryno',
          subtitle: 'Not sure where to start? Ryno can help you navigate.',
          deepLinkHint: 'ryno',
        ),
      );
    }

    items.sort((a, b) {
      final byPri = a.priority.sortRank.compareTo(b.priority.sortRank);
      if (byPri != 0) return byPri;
      return a.id.compareTo(b.id);
    });

    if (items.length <= maxItems) return items;
    return items.sublist(0, maxItems);
  }
}
