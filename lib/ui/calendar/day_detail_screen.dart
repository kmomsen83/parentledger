import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../design/design.dart';
import '../../models/case_event.dart';
import '../../models/custody_schedule_rule.dart';
import '../../models/family_calendar_plan.dart';
import '../../models/holiday.dart';
import '../../providers/case_context.dart';
import '../../providers/holiday_provider.dart' show holidayEmojiForName;
import '../../services/case_event_service.dart';
import '../../services/custody_schedule_generator.dart';
import '../../services/custody_schedule_service.dart';
import '../../services/family_calendar_plan_service.dart';
import '../../services/holiday_service.dart';
import '../../services/timeline_actor_resolver.dart';
import '../documents_library_screen.dart';
import '../proposals/create_proposal_screen.dart';
import '../widgets/premium_upgrade_sheet.dart';
import 'add_family_plan_sheet.dart';

DateTime _calendarDayOnly(DateTime d) => DateTime(d.year, d.month, d.day);

/// Shared co-parent day hub: custody context, lightweight plans, and quick links
/// to exchanges, expenses, and documents.
class DayDetailScreen extends StatelessWidget {
  const DayDetailScreen({
    super.key,
    required this.caseId,
    required this.selectedDate,
  });

  final String caseId;

  /// Local calendar date (year/month/day only).
  final DateTime selectedDate;

  static bool _sameLocalDay(CaseEvent e, DateTime day) {
    final t = e.createdAt.toLocal();
    return t.year == day.year && t.month == day.month && t.day == day.day;
  }

  static bool _isCustodyBucket(CaseEvent e) =>
      e.isScheduleLike ||
      (e.type == CaseEventTypes.statusChange &&
          (e.title.toLowerCase().contains('exchange') ||
              e.metadata['eventSubtype'] == 'exchange_checkin_completed'));

  static bool _isFinancialBucket(CaseEvent e) => e.isExpenseLike;

  static bool _isDocMessageBucket(CaseEvent e) =>
      e.isDocumentLike || e.isMessageLike;

  static List<CaseEvent> _filterDay(
    Iterable<CaseEvent> all,
    bool Function(CaseEvent e, DateTime day) sameDay,
    bool Function(CaseEvent) include,
    DateTime day,
  ) {
    return all
        .where((e) => sameDay(e, day) && include(e))
        .toList()
      ..sort((a, b) => a.createdAt.compareTo(b.createdAt));
  }

  @override
  Widget build(BuildContext context) {
    final dayLabel = DateFormat.yMMMd().format(selectedDate);
    final session = context.watch<CaseContext>();
    final workflowLocked =
        !session.isAttorney && !session.unlockedParentPremiumFeatures;
    final canPlan = !session.isAttorney && session.caseId == caseId;

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Day planning'),
        backgroundColor: PLDesign.surface,
        foregroundColor: PLDesign.textPrimary,
      ),
      body: StreamBuilder<List<CaseEvent>>(
        stream: CaseEventService.watchCaseEvents(caseId),
        builder: (context, evSnap) {
          if (evSnap.hasError) {
            return Center(
              child: Text(
                'Could not load activity: ${evSnap.error}',
                style: PLDesign.body.copyWith(color: PLDesign.danger),
                textAlign: TextAlign.center,
              ),
            );
          }
          final allEvents = evSnap.data ?? [];

          return StreamBuilder<List<FamilyCalendarPlan>>(
            stream: FamilyCalendarPlanService.watchPlansForDay(
              caseId: caseId,
              localDay: _calendarDayOnly(selectedDate),
            ),
            builder: (context, planSnap) {
              if (planSnap.hasError) {
                return Center(
                  child: Padding(
                    padding: const EdgeInsets.all(24),
                    child: Text(
                      'Could not load plans: ${planSnap.error}',
                      style: PLDesign.body.copyWith(color: PLDesign.danger),
                      textAlign: TextAlign.center,
                    ),
                  ),
                );
              }
              final plans = planSnap.data ?? [];
              final activePlans = plans.where((p) => p.isScheduled).toList();
              final cancelledPlans =
                  plans.where((p) => p.status == 'cancelled').toList();

              final custodyEvents = _filterDay(
                allEvents,
                _sameLocalDay,
                _isCustodyBucket,
                selectedDate,
              );
              final financial = _filterDay(
                allEvents,
                _sameLocalDay,
                _isFinancialBucket,
                selectedDate,
              );
              final docMsg = _filterDay(
                allEvents,
                _sameLocalDay,
                _isDocMessageBucket,
                selectedDate,
              );

              return ListView(
                padding: const EdgeInsets.only(bottom: 32),
                children: [
                  Padding(
                    padding: const EdgeInsets.fromLTRB(20, 16, 20, 8),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          dayLabel,
                          style: PLDesign.sectionTitle.copyWith(
                            fontSize: 22,
                            height: 1.2,
                          ),
                        ),
                        const SizedBox(height: 6),
                        Text(
                          'Shared calendar for this day — plans sync with your co-parent.',
                          style: PLDesign.caption.copyWith(
                            color: PLDesign.textMuted,
                            fontWeight: FontWeight.w600,
                            height: 1.35,
                          ),
                        ),
                      ],
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 0, 16, 12),
                    child: _CustodyDayScheduleCard(
                      caseId: caseId,
                      selectedDate: selectedDate,
                    ),
                  ),
                  Padding(
                    padding: const EdgeInsets.symmetric(horizontal: 16),
                    child: _QuickActionsCard(
                      caseId: caseId,
                      selectedDate: selectedDate,
                      workflowLocked: workflowLocked,
                      canAddPlan: canPlan,
                    ),
                  ),
                  const SizedBox(height: 20),
                  _sectionTitle('Events & plans'),
                  Padding(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 8),
                    child: activePlans.isEmpty
                        ? _EmptyHintCard(
                            icon: Icons.event_available_outlined,
                            title: 'No plans or events for this day yet.',
                            subtitle:
                                'Add pickup times, games, appointments, sleepovers, and other household plans. Your co-parent sees them here in real time.',
                            actionLabel: canPlan ? 'Add plan' : null,
                            onAction: canPlan
                                ? () => showAddFamilyPlanSheet(
                                      context: context,
                                      caseId: caseId,
                                      localDay: _calendarDayOnly(selectedDate),
                                    )
                                : null,
                          )
                        : Column(
                            children: [
                              for (final p in activePlans)
                                Padding(
                                  padding: const EdgeInsets.only(bottom: 10),
                                  child: _FamilyPlanTile(
                                    plan: p,
                                    caseId: caseId,
                                    readOnly: !canPlan,
                                  ),
                                ),
                            ],
                          ),
                  ),
                  if (cancelledPlans.isNotEmpty) ...[
                    _sectionTitle('Cancelled'),
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
                      child: Column(
                        children: [
                          for (final p in cancelledPlans)
                            Padding(
                              padding: const EdgeInsets.only(bottom: 8),
                              child: _FamilyPlanTile(
                                plan: p,
                                caseId: caseId,
                                readOnly: true,
                              ),
                            ),
                        ],
                      ),
                    ),
                  ],
                  _sectionTitle('Custody & exchanges'),
                  if (custodyEvents.isEmpty)
                    const Padding(
                      padding: EdgeInsets.fromLTRB(20, 8, 20, 16),
                      child: Text(
                        'No custody or exchange log entries anchored to this day.',
                        style: TextStyle(height: 1.35),
                      ),
                    )
                  else
                    _DayEventList(
                      events: custodyEvents,
                      accent: PLDesign.warning,
                      bucketLabel: 'Custody',
                    ),
                  _sectionTitle('Financial'),
                  if (financial.isEmpty)
                    const Padding(
                      padding: EdgeInsets.fromLTRB(20, 8, 20, 16),
                      child: Text(
                        'No expense activity logged for this day.',
                        style: TextStyle(height: 1.35),
                      ),
                    )
                  else
                    _DayEventList(
                      events: financial,
                      accent: PLDesign.success,
                      bucketLabel: 'Expense',
                    ),
                  _sectionTitle('Documents & messages'),
                  if (docMsg.isEmpty)
                    const Padding(
                      padding: EdgeInsets.fromLTRB(20, 8, 20, 24),
                      child: Text(
                        'No document uploads or case messages logged for this day.',
                        style: TextStyle(height: 1.35),
                      ),
                    )
                  else
                    _DayEventList(
                      events: docMsg,
                      accent: PLDesign.primary,
                      bucketLabel: 'Record',
                    ),
                ],
              );
            },
          );
        },
      ),
    );
  }

  static Widget _sectionTitle(String text) {
    return Padding(
      padding: const EdgeInsets.fromLTRB(20, 12, 20, 4),
      child: Text(
        text,
        style: PLDesign.caption.copyWith(
          color: PLDesign.textMuted,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.5,
        ),
      ),
    );
  }
}

class _EmptyHintCard extends StatelessWidget {
  const _EmptyHintCard({
    required this.icon,
    required this.title,
    required this.subtitle,
    this.actionLabel,
    this.onAction,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final String? actionLabel;
  final VoidCallback? onAction;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: PLDesign.surface,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PLDesign.border),
      ),
      child: Column(
        children: [
          Icon(icon, size: 42, color: PLDesign.textMuted),
          const SizedBox(height: 12),
          Text(
            title,
            style: PLDesign.sectionTitle.copyWith(fontSize: 17),
            textAlign: TextAlign.center,
          ),
          const SizedBox(height: 8),
          Text(
            subtitle,
            style: PLDesign.caption.copyWith(height: 1.45),
            textAlign: TextAlign.center,
          ),
          if (actionLabel != null && onAction != null) ...[
            const SizedBox(height: 14),
            FilledButton.icon(
              onPressed: onAction,
              icon: const Icon(Icons.add_rounded, size: 20),
              label: Text(actionLabel!),
            ),
          ],
        ],
      ),
    );
  }
}

class _FamilyPlanTile extends StatelessWidget {
  const _FamilyPlanTile({
    required this.plan,
    required this.caseId,
    required this.readOnly,
  });

  final FamilyCalendarPlan plan;
  final String caseId;
  final bool readOnly;

  @override
  Widget build(BuildContext context) {
    final border = plan.isScheduled
        ? PLDesign.border
        : PLDesign.textMuted.withValues(alpha: 0.45);
    final timeFmt = DateFormat.jm();
    final subtitle = <String>[
      if (plan.location.isNotEmpty) plan.location,
      if (plan.childIds.isNotEmpty) 'Selected children',
      if (!plan.isScheduled) 'Cancelled',
    ].join(' · ');

    return Material(
      color: PLDesign.card,
      borderRadius: BorderRadius.circular(16),
      child: InkWell(
        borderRadius: BorderRadius.circular(16),
        onLongPress: readOnly || !plan.isScheduled
            ? null
            : () => _confirmCancel(context),
        child: Container(
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(16),
            border: Border.all(color: border),
            boxShadow: PLDesign.softShadow,
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Icon(
                    FamilyPlanCategories.iconFor(plan.category),
                    color: const Color(0xFF7C6CFD),
                    size: 22,
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      FamilyPlanCategories.label(plan.category),
                      style: PLDesign.caption.copyWith(
                        fontWeight: FontWeight.w800,
                        color: PLDesign.textMuted,
                      ),
                    ),
                  ),
                  Text(
                    timeFmt.format(plan.startAt.toLocal()),
                    style: PLDesign.caption.copyWith(
                      fontWeight: FontWeight.w700,
                      color: PLDesign.textMuted,
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 8),
              Text(
                plan.title,
                style: PLDesign.sectionTitle.copyWith(
                  fontSize: 17,
                  height: 1.2,
                  color: plan.isScheduled
                      ? PLDesign.textPrimary
                      : PLDesign.textMuted,
                ),
              ),
              if (plan.description.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(
                  plan.description,
                  style: PLDesign.body.copyWith(height: 1.35, fontSize: 14),
                ),
              ],
              if (subtitle.isNotEmpty) ...[
                const SizedBox(height: 8),
                Text(subtitle, style: PLDesign.caption),
              ],
              if (plan.endAt != null)
                Text(
                  'Ends ${timeFmt.format(plan.endAt!.toLocal())}',
                  style: PLDesign.caption,
                ),
              const SizedBox(height: 8),
              Text(
                'Added by ${plan.createdByName}',
                style: PLDesign.caption.copyWith(color: PLDesign.textMuted),
              ),
              if (!readOnly && plan.isScheduled)
                Align(
                  alignment: Alignment.centerRight,
                  child: TextButton(
                    onPressed: () => _confirmCancel(context),
                    child: const Text('Cancel plan'),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Future<void> _confirmCancel(BuildContext context) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Cancel this plan?'),
        content: const Text(
          'Your co-parent will see this as cancelled. You can add a new plan anytime.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Keep'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Cancel plan'),
          ),
        ],
      ),
    );
    if (ok != true || !context.mounted) return;
    try {
      await FamilyCalendarPlanService.cancelPlan(caseId: caseId, plan: plan);
    } catch (e) {
      if (context.mounted) {
        ScaffoldMessenger.of(context).showSnackBar(
          SnackBar(content: Text('Could not cancel: $e')),
        );
      }
    }
  }
}

class _QuickActionsCard extends StatelessWidget {
  const _QuickActionsCard({
    required this.caseId,
    required this.selectedDate,
    required this.workflowLocked,
    required this.canAddPlan,
  });

  final String caseId;
  final DateTime selectedDate;
  final bool workflowLocked;
  final bool canAddPlan;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: PLDesign.card,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: PLDesign.border),
        boxShadow: PLDesign.softShadow,
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text(
            'Quick actions',
            style: PLDesign.caption.copyWith(
              color: PLDesign.textMuted,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.4,
            ),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              _ChipAction(
                icon: Icons.swap_horiz_rounded,
                label: 'Exchange',
                onTap: () {
                  if (workflowLocked) {
                    showPremiumUpgradeSheet(
                      context,
                      feature: DashboardPremiumFeature.proposals,
                    );
                    return;
                  }
                  Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => CreateProposalScreen(
                        initialDate: selectedDate,
                        initialKind: ProposalType.schedule,
                      ),
                    ),
                  );
                },
              ),
              _ChipAction(
                icon: Icons.payments_outlined,
                label: 'Expense',
                onTap: () {
                  if (workflowLocked) {
                    showPremiumUpgradeSheet(
                      context,
                      feature: DashboardPremiumFeature.expenseLedger,
                    );
                    return;
                  }
                  Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => CreateProposalScreen(
                        initialDate: selectedDate,
                        initialKind: ProposalType.expense,
                      ),
                    ),
                  );
                },
              ),
              _ChipAction(
                icon: Icons.event_note_rounded,
                label: 'Add plan',
                onTap: () {
                  if (!canAddPlan) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text(
                          'Only parents on this case can add shared calendar plans.',
                        ),
                      ),
                    );
                    return;
                  }
                  if (workflowLocked) {
                    showPremiumUpgradeSheet(
                      context,
                      feature: DashboardPremiumFeature.calendarScheduling,
                    );
                    return;
                  }
                  showAddFamilyPlanSheet(
                    context: context,
                    caseId: caseId,
                                      localDay: _calendarDayOnly(selectedDate),
                  );
                },
              ),
              _ChipAction(
                icon: Icons.upload_file_outlined,
                label: 'Document',
                onTap: () {
                  if (workflowLocked) {
                    showPremiumUpgradeSheet(
                      context,
                      feature: DashboardPremiumFeature.documentsLibrary,
                    );
                    return;
                  }
                  Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => DocumentsLibraryScreen(caseId: caseId),
                    ),
                  );
                },
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _ChipAction extends StatelessWidget {
  const _ChipAction({
    required this.icon,
    required this.label,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return ActionChip(
      avatar: Icon(icon, size: 20, color: PLDesign.primary),
      label: Text(label),
      onPressed: onTap,
      backgroundColor: PLDesign.surface,
      side: BorderSide(color: PLDesign.border),
    );
  }
}

class _DayEventList extends StatelessWidget {
  const _DayEventList({
    required this.events,
    required this.accent,
    required this.bucketLabel,
  });

  final List<CaseEvent> events;
  final Color accent;
  final String bucketLabel;

  @override
  Widget build(BuildContext context) {
    final uids = <String>{};
    for (final e in events) {
      if (e.actorId.isNotEmpty) uids.add(e.actorId);
    }
    return FutureBuilder<Map<String, TimelineActor>>(
      future: TimelineActor.loadMany(uids),
      builder: (context, actorSnap) {
        final actors = actorSnap.data ?? {};
        final timeFmt = DateFormat.jm();
        return Padding(
          padding: const EdgeInsets.fromLTRB(16, 0, 16, 8),
          child: Column(
            children: [
              for (final ev in events)
                Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: _CompactAuditTile(
                    event: ev,
                    bucketLabel: bucketLabel,
                    accent: accent,
                    timeLabel: timeFmt.format(ev.createdAt.toLocal()),
                    fromLine: _fromLine(ev, actors),
                  ),
                ),
            ],
          ),
        );
      },
    );
  }

  static String _fromLine(CaseEvent ev, Map<String, TimelineActor> actors) {
    final actor = actors[ev.actorId];
    if (actor != null) {
      return '${actor.fullName} (${actor.roleLabel})';
    }
    return ev.actorName.isNotEmpty ? ev.actorName : 'Participant';
  }
}

class _CompactAuditTile extends StatelessWidget {
  const _CompactAuditTile({
    required this.event,
    required this.bucketLabel,
    required this.accent,
    required this.timeLabel,
    required this.fromLine,
  });

  final CaseEvent event;
  final String bucketLabel;
  final Color accent;
  final String timeLabel;
  final String fromLine;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: PLDesign.card,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: PLDesign.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Container(
                width: 6,
                height: 20,
                decoration: BoxDecoration(
                  color: accent,
                  borderRadius: BorderRadius.circular(3),
                ),
              ),
              const SizedBox(width: 10),
              Text(
                bucketLabel,
                style: PLDesign.caption.copyWith(
                  fontWeight: FontWeight.w800,
                  color: PLDesign.textMuted,
                ),
              ),
              const Spacer(),
              Text(
                timeLabel,
                style: PLDesign.caption.copyWith(color: PLDesign.textMuted),
              ),
            ],
          ),
          const SizedBox(height: 8),
          Text(
            event.title.isNotEmpty ? event.title : event.type,
            style: PLDesign.sectionTitle.copyWith(fontSize: 15, height: 1.2),
          ),
          const SizedBox(height: 6),
          Text(
            fromLine,
            style: PLDesign.caption.copyWith(height: 1.3),
          ),
        ],
      ),
    );
  }
}

class _CustodyDayScheduleCard extends StatelessWidget {
  const _CustodyDayScheduleCard({
    required this.caseId,
    required this.selectedDate,
  });

  final String caseId;
  final DateTime selectedDate;

  static DateTime _dayOnly(DateTime d) =>
      DateTime(d.year, d.month, d.day);

  static String _roleLabel(String? uid, CustodyScheduleRule rule) {
    if (uid == null || uid.isEmpty) return '—';
    if (uid == rule.parentAUserId) return 'Parent A';
    if (uid == rule.parentBUserId) return 'Parent B';
    return uid;
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<CaseContext>();
    final scheduleLocked =
        !session.isAttorney && !session.unlockedParentPremiumFeatures;

    return StreamBuilder<List<Holiday>>(
      stream: HolidayService.watchHolidaysForMonth(caseId, selectedDate),
      builder: (context, holSnap) {
        final holidays = holSnap.data ?? [];
        final day = _dayOnly(selectedDate);
        Holiday? holiday;
        for (final h in holidays) {
          if (_dayOnly(h.dateLocal) == day) {
            holiday = h;
            break;
          }
        }

        return StreamBuilder<CustodyScheduleRule>(
          stream: CustodyScheduleService.watchRule(caseId),
          builder: (context, rs) {
            final rule = rs.data ?? CustodyScheduleRule.empty;
            return StreamBuilder<Map<DateTime, String>>(
              stream: CustodyScheduleService.watchOverrides(caseId),
              builder: (context, os) {
                final overrides = os.data ?? {};

                if (!rule.isConfigured) {
                  return Container(
                    width: double.infinity,
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: PLDesign.surface,
                      borderRadius: BorderRadius.circular(14),
                      border: Border.all(color: PLDesign.border),
                    ),
                    child: Text(
                      'No repeating custody schedule yet. From Monthly Calendar, '
                      'tap “Set custody schedule” to define your pattern.',
                      style: PLDesign.caption.copyWith(height: 1.35),
                    ),
                  );
                }

                final scheduleEffective = CustodyScheduleGenerator.expand(
                  rule: rule,
                  rangeStart: day,
                  rangeEnd: day,
                  overrides: overrides,
                )[day];

                final effective = holiday != null
                    ? holiday.assignedParentId
                    : scheduleEffective;

                final overrideUid = overrides[day];
                String dropValue;
                if (overrideUid == null) {
                  dropValue = 'schedule';
                } else if (overrideUid == rule.parentAUserId) {
                  dropValue = 'a';
                } else if (overrideUid == rule.parentBUserId) {
                  dropValue = 'b';
                } else {
                  dropValue = 'schedule';
                }

                return Container(
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: PLDesign.card,
                    borderRadius: BorderRadius.circular(16),
                    border: Border.all(color: PLDesign.border),
                    boxShadow: PLDesign.softShadow,
                  ),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      Row(
                        children: [
                          Icon(
                            Icons.home_work_outlined,
                            color: PLDesign.primary,
                            size: 22,
                          ),
                          const SizedBox(width: 10),
                          Expanded(
                            child: Text(
                              'Custody this day',
                              style:
                                  PLDesign.sectionTitle.copyWith(fontSize: 16),
                            ),
                          ),
                          if (holiday != null)
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 4,
                              ),
                              decoration: BoxDecoration(
                                color: PLDesign.primary.withValues(alpha: 0.15),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                'Holiday',
                                style: PLDesign.caption.copyWith(
                                  color: PLDesign.primary,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            )
                          else if (overrideUid != null)
                            Container(
                              padding: const EdgeInsets.symmetric(
                                horizontal: 8,
                                vertical: 4,
                              ),
                              decoration: BoxDecoration(
                                color: PLDesign.warning.withValues(alpha: 0.2),
                                borderRadius: BorderRadius.circular(8),
                              ),
                              child: Text(
                                'Override',
                                style: PLDesign.caption.copyWith(
                                  color: PLDesign.warning,
                                  fontWeight: FontWeight.w700,
                                ),
                              ),
                            ),
                        ],
                      ),
                      const SizedBox(height: 10),
                      if (holiday != null) ...[
                        Row(
                          children: [
                            Text(
                              holidayEmojiForName(holiday.name),
                              style: const TextStyle(fontSize: 20),
                            ),
                            const SizedBox(width: 8),
                            Expanded(
                              child: Text(
                                holiday.name,
                                style: PLDesign.body.copyWith(
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 8),
                      ],
                      Text(
                        _roleLabel(effective, rule),
                        style: PLDesign.body.copyWith(
                          fontWeight: FontWeight.w700,
                          fontSize: 17,
                        ),
                      ),
                      const SizedBox(height: 12),
                      Text(
                        holiday != null
                            ? 'Holiday custody (overrides schedule & day overrides)'
                            : 'Manual override',
                        style: PLDesign.caption.copyWith(color: PLDesign.textMuted),
                      ),
                      const SizedBox(height: 8),
                      DropdownButtonFormField<String>(
                        key: ValueKey<String>(dropValue),
                        decoration: InputDecoration(
                          filled: true,
                          fillColor: PLDesign.surface,
                          border: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: BorderSide(color: PLDesign.border),
                          ),
                          enabledBorder: OutlineInputBorder(
                            borderRadius: BorderRadius.circular(12),
                            borderSide: BorderSide(color: PLDesign.border),
                          ),
                        ),
                        initialValue: dropValue,
                        items: const [
                          DropdownMenuItem(
                            value: 'schedule',
                            child: Text('Follow repeating schedule'),
                          ),
                          DropdownMenuItem(
                            value: 'a',
                            child: Text('Force Parent A'),
                          ),
                          DropdownMenuItem(
                            value: 'b',
                            child: Text('Force Parent B'),
                          ),
                        ],
                        onChanged: holiday != null
                            ? null
                            : scheduleLocked
                                ? (_) {
                                    showPremiumUpgradeSheet(
                                      context,
                                      feature: DashboardPremiumFeature
                                          .calendarScheduling,
                                    );
                                  }
                                : (v) async {
                                    if (v == null) return;
                                    try {
                                      if (v == 'schedule') {
                                        await CustodyScheduleService
                                            .clearDayOverride(
                                          caseId: caseId,
                                          localDay: day,
                                        );
                                      } else if (v == 'a') {
                                        await CustodyScheduleService
                                            .setDayOverride(
                                          caseId: caseId,
                                          localDay: day,
                                          assignedParentUserId:
                                              rule.parentAUserId,
                                        );
                                      } else {
                                        await CustodyScheduleService
                                            .setDayOverride(
                                          caseId: caseId,
                                          localDay: day,
                                          assignedParentUserId:
                                              rule.parentBUserId,
                                        );
                                      }
                                      if (!context.mounted) return;
                                      ScaffoldMessenger.of(context)
                                          .showSnackBar(
                                        const SnackBar(
                                          content: Text(
                                            'Custody preference saved',
                                          ),
                                        ),
                                      );
                                    } catch (e) {
                                      if (!context.mounted) return;
                                      ScaffoldMessenger.of(context)
                                          .showSnackBar(
                                        SnackBar(
                                          content: Text('Could not save: $e'),
                                        ),
                                      );
                                    }
                                  },
                      ),
                    ],
                  ),
                );
              },
            );
          },
        );
      },
    );
  }
}
