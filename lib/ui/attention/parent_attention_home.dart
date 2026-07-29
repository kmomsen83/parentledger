import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../design/design.dart';
import '../../models/exchange_model.dart';
import '../../models/negotiation_proposal.dart';
import '../../providers/case_context.dart';
import '../../services/attention/parent_attention_builder.dart';
import '../../services/case_expense_service.dart';
import '../../services/exchange_service.dart';
import '../../services/finance/feature_flags_service.dart';
import '../../services/notification_service.dart';
import '../../services/proposal_service.dart';
import '../ai_assistant_screen.dart';
import '../conversation_thread_screen.dart';
import '../finance/finance_nav.dart';
import '../messages_inbox_screen.dart';
import '../notifications_center_screen.dart';
import '../pending_expenses_detail_screen.dart';
import '../proposals_list_screen.dart';
import '../upcoming_exchanges_list_screen.dart';

/// Parent Attention Home — one composition that answers “what needs me?”
class ParentAttentionHome extends StatelessWidget {
  const ParentAttentionHome({super.key});

  @override
  Widget build(BuildContext context) {
    final caseId = context.watch<CaseContext>().caseId;
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (caseId == null || uid == null) {
      return const SizedBox.shrink();
    }

    FeatureFlagsService.instance.ensureStarted();

    return StreamBuilder<int>(
      stream: NotificationService.watchUnreadCount(uid),
      builder: (context, notifSnap) {
        return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
          stream: CaseExpenseService.watchExpenses(caseId),
          builder: (context, expSnap) {
            return StreamBuilder<ExchangeModel?>(
              stream: ExchangeService.watchNextExchange(caseId),
              builder: (context, exSnap) {
                return StreamBuilder<List<NegotiationProposal>>(
                  stream: ProposalService.watchProposalsForCase(caseId),
                  builder: (context, propSnap) {
                    final flags = FeatureFlagsService.instance.flags;
                    final unread = notifSnap.data ?? 0;
                    final expenses = expSnap.data?.docs ?? const [];
                    var openReimbursements = 0;
                    var needsReview = 0;
                    for (final d in expenses) {
                      final m = d.data();
                      final paid = m['paid'] == true ||
                          m['status'] == 'paid' ||
                          (m['settlementStatus']?.toString() == 'paid');
                      if (paid) continue;
                      openReimbursements++;
                      final schema = m['schemaVersion'] as int? ?? 0;
                      final createdBy = (m['createdByUserId'] ??
                              m['createdBy'] ??
                              '')
                          .toString();
                      final requestStatus =
                          (m['requestStatus'] ?? m['status'] ?? '')
                              .toString();
                      if (schema >= 1 &&
                          createdBy.isNotEmpty &&
                          createdBy != uid &&
                          const {
                            'submitted',
                            'viewed',
                            'needs_information',
                            'countered',
                            'pending',
                            'unpaid',
                          }.contains(requestStatus)) {
                        needsReview++;
                      } else if (schema < 1 &&
                          createdBy.isNotEmpty &&
                          createdBy != uid) {
                        needsReview++;
                      }
                    }

                    final proposals = propSnap.data ?? const [];
                    var openProposals = 0;
                    for (final p in proposals) {
                      if (p.status == ProposalStatuses.pending ||
                          p.status == ProposalStatuses.negotiating) {
                        if (p.createdBy != uid) openProposals++;
                      }
                    }

                    final next = exSnap.data;
                    String? label;
                    double? hours;
                    if (next != null) {
                      label =
                          '${DateFormat.MMMd().add_jm().format(next.scheduledTime)}'
                          '${next.locationName.trim().isNotEmpty ? ' · ${next.locationName}' : ''}';
                      hours = next.scheduledTime
                              .difference(DateTime.now())
                              .inMinutes /
                          60.0;
                    }

                    final items = const ParentAttentionBuilder().build(
                      ParentAttentionSnapshot(
                        unreadNotifications: unread,
                        openReimbursements: openReimbursements,
                        financeRequestsNeedingReview: needsReview,
                        openProposalsNeedingResponse: openProposals,
                        nextExchangeLabel: label,
                        nextExchangeWithinHours: hours,
                        nextExchangeId: next?.id,
                        askRynoAvailable: flags.mgeAiGlobalAssistantEnabled,
                      ),
                    );

                    return _AttentionSurface(items: items);
                  },
                );
              },
            );
          },
        );
      },
    );
  }
}

class _AttentionSurface extends StatelessWidget {
  const _AttentionSurface({required this.items});

  final List<ParentAttentionItem> items;

  @override
  Widget build(BuildContext context) {
    final actionable = items
        .where((i) => i.kind != ParentAttentionKind.aiAssist)
        .toList();
    final clear = actionable.isEmpty;

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.fromLTRB(16, 16, 16, 14),
      decoration: BoxDecoration(
        borderRadius: BorderRadius.circular(20),
        gradient: LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [
            const Color(0xff1a2740).withValues(alpha: 0.95),
            const Color(0xff0c1424),
          ],
        ),
        border: Border.all(
          color: clear
              ? PLDesign.success.withValues(alpha: 0.35)
              : PLDesign.primary.withValues(alpha: 0.35),
        ),
        boxShadow: PLDesign.softShadow,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Icon(
                clear ? Icons.check_circle_outline : Icons.bolt_rounded,
                color: clear ? PLDesign.success : PLDesign.premiumGold,
                size: 20,
              ),
              const SizedBox(width: 8),
              Text(
                clear ? 'You\'re clear' : 'Needs attention',
                style: PLDesign.sectionTitle.copyWith(fontSize: 17),
              ),
            ],
          ),
          const SizedBox(height: 6),
          Text(
            clear
                ? 'Nothing urgent right now. Your case is connected — check back before the next exchange.'
                : 'One place for what matters next. Tap any item to act.',
            style: PLDesign.caption.copyWith(height: 1.35),
          ),
          const SizedBox(height: 12),
          for (var i = 0; i < items.length; i++) ...[
            if (i > 0) const SizedBox(height: 8),
            _AttentionRow(item: items[i]),
          ],
        ],
      ),
    );
  }
}

class _AttentionRow extends StatelessWidget {
  const _AttentionRow({required this.item});

  final ParentAttentionItem item;

  IconData get _icon {
    switch (item.kind) {
      case ParentAttentionKind.messages:
        return Icons.chat_bubble_outline_rounded;
      case ParentAttentionKind.reimbursements:
        return Icons.payments_outlined;
      case ParentAttentionKind.exchange:
        return Icons.swap_horiz_rounded;
      case ParentAttentionKind.proposals:
        return Icons.handshake_outlined;
      case ParentAttentionKind.notifications:
        return Icons.notifications_none_rounded;
      case ParentAttentionKind.aiAssist:
        return Icons.auto_awesome;
    }
  }

  Color get _accent {
    switch (item.priority) {
      case ParentAttentionPriority.critical:
        return PLDesign.danger;
      case ParentAttentionPriority.high:
        return PLDesign.warning;
      case ParentAttentionPriority.medium:
        return PLDesign.info;
      case ParentAttentionPriority.low:
        return PLDesign.ai;
    }
  }

  Future<void> _open(BuildContext context) async {
    switch (item.deepLinkHint) {
      case 'pending_expenses':
        await Navigator.push(
          context,
          MaterialPageRoute(builder: (_) => const PendingExpensesDetailScreen()),
        );
        return;
      case 'expenses':
        await FinanceNav.openExpensesHub(context);
        return;
      case 'proposals':
        await Navigator.push(
          context,
          MaterialPageRoute(builder: (_) => const ProposalsListScreen()),
        );
        return;
      case 'notifications':
        await Navigator.push(
          context,
          MaterialPageRoute(builder: (_) => const NotificationsCenterScreen()),
        );
        return;
      case 'ryno':
        await Navigator.push(
          context,
          MaterialPageRoute(builder: (_) => const AiAssistantScreen()),
        );
        return;
      default:
        if (item.kind == ParentAttentionKind.exchange) {
          await Navigator.push(
            context,
            MaterialPageRoute(
              builder: (_) => const UpcomingExchangesListScreen(),
            ),
          );
          return;
        }
        if (item.kind == ParentAttentionKind.messages) {
          final caseId = context.read<CaseContext>().caseId;
          if (caseId != null && caseId.isNotEmpty) {
            await Navigator.push(
              context,
              MaterialPageRoute(
                builder: (_) => ConversationThreadScreen(
                  title: 'Messages',
                  caseId: caseId,
                ),
              ),
            );
          } else {
            await Navigator.push(
              context,
              MaterialPageRoute(builder: (_) => const MessagesInboxScreen()),
            );
          }
        }
    }
  }

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.transparent,
      child: InkWell(
        borderRadius: BorderRadius.circular(14),
        onTap: () => _open(context),
        child: Ink(
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 12),
          decoration: BoxDecoration(
            color: PLDesign.card.withValues(alpha: 0.55),
            borderRadius: BorderRadius.circular(14),
            border: Border.all(color: _accent.withValues(alpha: 0.35)),
          ),
          child: Row(
            children: [
              Container(
                width: 36,
                height: 36,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  color: _accent.withValues(alpha: 0.14),
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Icon(_icon, color: _accent, size: 18),
              ),
              const SizedBox(width: 12),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      item.title,
                      style: PLDesign.body.copyWith(
                        fontWeight: FontWeight.w600,
                        fontSize: 14,
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      item.subtitle,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: PLDesign.caption.copyWith(height: 1.3),
                    ),
                  ],
                ),
              ),
              Icon(Icons.chevron_right, color: PLDesign.textMuted, size: 20),
            ],
          ),
        ),
      ),
    );
  }
}
