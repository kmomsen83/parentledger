import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:provider/provider.dart';

import '../../design/design.dart';
import '../../models/custody_schedule_rule.dart';
import '../../models/holiday.dart';
import '../../providers/case_context.dart';
import '../../providers/holiday_provider.dart' show holidayEmojiForName;
import '../../services/case_switcher_service.dart';
import '../../services/custody_schedule_service.dart';
import '../../services/holiday_service.dart';
import '../../services/standard_holiday_catalog.dart';
import '../../widgets/holiday_modal.dart';
import '../widgets/premium_upgrade_sheet.dart';

/// Yearly holiday schedule: main US holidays + parent-added custom days.
class CalendarHolidaysTab extends StatefulWidget {
  const CalendarHolidaysTab({super.key});

  @override
  State<CalendarHolidaysTab> createState() => _CalendarHolidaysTabState();
}

class _CalendarHolidaysTabState extends State<CalendarHolidaysTab> {
  late int _year;

  @override
  void initState() {
    super.initState();
    _year = DateTime.now().year;
  }

  Future<void> _addOrAssign({
    required String caseId,
    required CustodyScheduleRule rule,
    required bool premiumLocked,
    DateTime? initialDate,
    String? initialName,
    Holiday? existing,
  }) async {
    if (premiumLocked) {
      showPremiumUpgradeSheet(
        context,
        feature: DashboardPremiumFeature.calendarScheduling,
      );
      return;
    }
    if (existing != null) {
      await showHolidayDetailSheet(
        context: context,
        caseId: caseId,
        holiday: existing,
        rule: rule,
      );
      return;
    }
    await showCreateHolidayDialog(
      context: context,
      caseId: caseId,
      rule: rule,
      initialDate: initialDate,
      initialName: initialName,
    );
  }

  String _parentLabel(String uid, CustodyScheduleRule rule) {
    if (uid == rule.parentAUserId) return 'Parent A';
    if (uid == rule.parentBUserId) return 'Parent B';
    return 'Assigned';
  }

  Color _parentColor(String uid, CustodyScheduleRule rule) {
    if (uid == rule.parentAUserId) return PLDesign.primary;
    if (uid == rule.parentBUserId) return PLDesign.ai;
    return PLDesign.textMuted;
  }

  @override
  Widget build(BuildContext context) {
    final session = context.watch<CaseContext>();
    final switcher = context.watch<CaseSwitcherService>();
    final caseId = session.isAttorney
        ? (switcher.selectedCaseId ?? session.caseId)
        : session.caseId;
    final premiumLocked =
        !session.isAttorney && !session.unlockedParentPremiumFeatures;

    if (caseId == null || caseId.isEmpty) {
      return Center(
        child: Text(
          'No case loaded',
          style: PLDesign.body.copyWith(color: PLDesign.textMuted),
        ),
      );
    }

    final dateFmt = DateFormat('EEE, MMM d');
    final templates = StandardHolidayCatalog.forYear(_year);
    final standardKeys = StandardHolidayCatalog.dateKeysForYear(_year);

    return StreamBuilder<CustodyScheduleRule>(
      stream: CustodyScheduleService.watchRule(caseId),
      builder: (context, ruleSnap) {
        final rule = ruleSnap.data ?? CustodyScheduleRule.empty;
        return StreamBuilder<List<Holiday>>(
          stream: HolidayService.watchHolidaysForYear(caseId, _year),
          builder: (context, holSnap) {
            final caseHolidays = holSnap.data ?? const <Holiday>[];
            final byDateKey = <String, Holiday>{
              for (final h in caseHolidays) Holiday.dateKeyFor(h.dateLocal): h,
            };
            final custom = caseHolidays
                .where((h) => !standardKeys.contains(Holiday.dateKeyFor(h.dateLocal)))
                .toList();

            return Column(
              children: [
                Padding(
                  padding: const EdgeInsets.fromLTRB(16, 12, 16, 8),
                  child: Row(
                    children: [
                      IconButton(
                        tooltip: 'Previous year',
                        onPressed: () => setState(() => _year -= 1),
                        icon: const Icon(Icons.chevron_left),
                      ),
                      Expanded(
                        child: Text(
                          '$_year holiday schedule',
                          textAlign: TextAlign.center,
                          style: PLDesign.sectionTitle,
                        ),
                      ),
                      IconButton(
                        tooltip: 'Next year',
                        onPressed: () => setState(() => _year += 1),
                        icon: const Icon(Icons.chevron_right),
                      ),
                    ],
                  ),
                ),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: Text(
                    'Assign each main holiday to a parent, or add your own '
                    '(birthdays, school breaks, religious days).',
                    style: PLDesign.caption.copyWith(height: 1.35),
                    textAlign: TextAlign.center,
                  ),
                ),
                const SizedBox(height: 8),
                Padding(
                  padding: const EdgeInsets.symmetric(horizontal: 16),
                  child: SizedBox(
                    width: double.infinity,
                    child: FilledButton.icon(
                      onPressed: () => _addOrAssign(
                        caseId: caseId,
                        rule: rule,
                        premiumLocked: premiumLocked,
                        initialDate: DateTime(_year, DateTime.now().month, DateTime.now().day),
                      ),
                      icon: const Icon(Icons.add),
                      label: const Text('Add custom holiday'),
                    ),
                  ),
                ),
                const SizedBox(height: 8),
                Expanded(
                  child: ListView(
                    padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                    children: [
                      Text('Main holidays', style: PLDesign.sectionTitle),
                      const SizedBox(height: 8),
                      ...templates.map((t) {
                        final existing = byDateKey[t.dateKey];
                        final assigned = existing?.assignedParentId;
                        final emoji = holidayEmojiForName(t.name);
                        return _HolidayRow(
                          emoji: emoji,
                          title: t.name,
                          subtitle: [
                            dateFmt.format(t.dateLocal),
                            if (t.subtitle != null) t.subtitle!,
                          ].join(' · '),
                          trailing: existing == null
                              ? Text(
                                  'Not assigned',
                                  style: PLDesign.caption.copyWith(
                                    color: PLDesign.warning,
                                  ),
                                )
                              : Text(
                                  _parentLabel(assigned!, rule),
                                  style: PLDesign.caption.copyWith(
                                    color: _parentColor(assigned, rule),
                                    fontWeight: FontWeight.w700,
                                  ),
                                ),
                          onTap: () => _addOrAssign(
                            caseId: caseId,
                            rule: rule,
                            premiumLocked: premiumLocked,
                            initialDate: t.dateLocal,
                            initialName: t.name,
                            existing: existing,
                          ),
                          actionLabel: existing == null ? 'Assign' : 'View',
                          onAction: () => _addOrAssign(
                            caseId: caseId,
                            rule: rule,
                            premiumLocked: premiumLocked,
                            initialDate: t.dateLocal,
                            initialName: t.name,
                            existing: existing,
                          ),
                        );
                      }),
                      const SizedBox(height: 20),
                      Row(
                        children: [
                          Expanded(
                            child: Text(
                              'Custom holidays',
                              style: PLDesign.sectionTitle,
                            ),
                          ),
                          Text(
                            '${custom.length}',
                            style: PLDesign.caption,
                          ),
                        ],
                      ),
                      const SizedBox(height: 8),
                      if (custom.isEmpty)
                        Container(
                          width: double.infinity,
                          padding: const EdgeInsets.all(16),
                          decoration: BoxDecoration(
                            color: PLDesign.card,
                            borderRadius: BorderRadius.circular(14),
                            border: Border.all(color: PLDesign.border),
                          ),
                          child: Text(
                            'No custom holidays for $_year yet. '
                            'Add birthdays, school breaks, or other days that matter for your family.',
                            style: PLDesign.caption.copyWith(height: 1.4),
                          ),
                        )
                      else
                        ...custom.map((h) {
                          final emoji = holidayEmojiForName(h.name);
                          return _HolidayRow(
                            emoji: emoji,
                            title: h.name,
                            subtitle: dateFmt.format(h.dateLocal),
                            trailing: Text(
                              _parentLabel(h.assignedParentId, rule),
                              style: PLDesign.caption.copyWith(
                                color: _parentColor(h.assignedParentId, rule),
                                fontWeight: FontWeight.w700,
                              ),
                            ),
                            onTap: () => _addOrAssign(
                              caseId: caseId,
                              rule: rule,
                              premiumLocked: premiumLocked,
                              existing: h,
                            ),
                            actionLabel: 'View',
                            onAction: () => _addOrAssign(
                              caseId: caseId,
                              rule: rule,
                              premiumLocked: premiumLocked,
                              existing: h,
                            ),
                          );
                        }),
                    ],
                  ),
                ),
              ],
            );
          },
        );
      },
    );
  }
}

class _HolidayRow extends StatelessWidget {
  const _HolidayRow({
    required this.emoji,
    required this.title,
    required this.subtitle,
    required this.trailing,
    required this.onTap,
    required this.actionLabel,
    required this.onAction,
  });

  final String emoji;
  final String title;
  final String subtitle;
  final Widget trailing;
  final VoidCallback onTap;
  final String actionLabel;
  final VoidCallback onAction;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Material(
        color: PLDesign.card,
        borderRadius: BorderRadius.circular(14),
        child: InkWell(
          borderRadius: BorderRadius.circular(14),
          onTap: onTap,
          child: Container(
            padding: const EdgeInsets.fromLTRB(12, 12, 8, 12),
            decoration: BoxDecoration(
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: PLDesign.border),
            ),
            child: Row(
              children: [
                Text(emoji, style: const TextStyle(fontSize: 22)),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(title, style: PLDesign.body.copyWith(fontWeight: FontWeight.w600)),
                      const SizedBox(height: 2),
                      Text(subtitle, style: PLDesign.caption),
                      const SizedBox(height: 4),
                      trailing,
                    ],
                  ),
                ),
                TextButton(
                  onPressed: onAction,
                  child: Text(actionLabel),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
