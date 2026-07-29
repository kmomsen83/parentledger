import 'package:flutter/material.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_jurisdictional_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

class _Palette {
  static const card = Colors.white;
  static const border = Color(0xffe2e8f0);
  static const title = Color(0xff0f172a);
  static const muted = Color(0xff64748b);
  static const warning = Color(0xffb45309);
  static const warningBg = Color(0xfffffbeb);
  static const warningBorder = Color(0xfffde68a);
  static const info = Color(0xff1d4ed8);
  static const infoBg = Color(0xffeef4ff);
  static const infoBorder = Color(0xffc7d7f5);
  static const chipBg = Color(0xfff8fafc);
  static const success = Color(0xff059669);
}

/// Jurisdictional Rules Center + Recorded Parenting Activity (Phase 8).
///
/// Flag-gated professional panel. Hidden unless
/// [FeatureFlag.jurisdictionalRulesCenterEnabled] is on. Does not select
/// controlling law via AI; conflicts require attorney confirmation. Parenting
/// timeline reports ParentLedger-recorded activity only and never determines
/// primary caregiver / status quo.
class AttorneyJurisdictionalPanel extends StatefulWidget {
  const AttorneyJurisdictionalPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyJurisdictionalPanel> createState() =>
      _AttorneyJurisdictionalPanelState();
}

class _AttorneyJurisdictionalPanelState
    extends State<AttorneyJurisdictionalPanel> {
  final _jurisdictionCtrl = TextEditingController(text: 'US-TX');
  final _asOfCtrl = TextEditingController(
    text: DateTime.now().toIso8601String().substring(0, 10),
  );
  final _triggerCtrl = TextEditingController(
    text: DateTime.now().toIso8601String().substring(0, 10),
  );
  final _daysCtrl = TextEditingController(text: '10');
  final _periodStartCtrl = TextEditingController(
    text: DateTime.now()
        .subtract(const Duration(days: 30))
        .toIso8601String()
        .substring(0, 10),
  );
  final _periodEndCtrl = TextEditingController(
    text: DateTime.now().toIso8601String().substring(0, 10),
  );

  bool _busy = false;
  String? _error;
  String _countingMode = 'calendar';

  JurisdictionalContext? _context;
  ApplicabilityEvaluation? _applicability;
  DeadlineResult? _deadline;
  ParentingActivityTimelineResult? _parenting;
  final Set<String> _selectedConfirmIds = {};

  @override
  void dispose() {
    _jurisdictionCtrl.dispose();
    _asOfCtrl.dispose();
    _triggerCtrl.dispose();
    _daysCtrl.dispose();
    _periodStartCtrl.dispose();
    _periodEndCtrl.dispose();
    super.dispose();
  }

  String _message(Object e) =>
      e.toString().replaceFirst('Exception: ', '');

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _loadContext() async {
    await _run(() async {
      final ctx = await AttorneyJurisdictionalService.getMatterContext(
        caseId: widget.caseId,
        jurisdiction: _jurisdictionCtrl.text.trim(),
      );
      if (!mounted) return;
      setState(() => _context = ctx);
    });
  }

  Future<void> _evaluate() async {
    await _run(() async {
      final result = await AttorneyJurisdictionalService.evaluateApplicability(
        caseId: widget.caseId,
        jurisdiction: _jurisdictionCtrl.text.trim(),
        asOfDate: _asOfCtrl.text.trim(),
        attorneyConfirmedRuleIds: _selectedConfirmIds.toList(),
      );
      if (!mounted) return;
      setState(() {
        _applicability = result;
        _selectedConfirmIds
          ..clear()
          ..addAll(result.pendingConfirmationRuleIds.take(0));
      });
    });
  }

  Future<void> _confirmSelection() async {
    if (_selectedConfirmIds.isEmpty) {
      setState(() => _error = 'Select at least one rule to confirm.');
      return;
    }
    await _run(() async {
      final result = await AttorneyJurisdictionalService.confirmRuleSelection(
        caseId: widget.caseId,
        jurisdiction: _jurisdictionCtrl.text.trim(),
        asOfDate: _asOfCtrl.text.trim(),
        confirmedRuleIds: _selectedConfirmIds.toList(),
      );
      if (!mounted) return;
      setState(() {
        _applicability = result;
        _selectedConfirmIds.clear();
      });
    });
  }

  Future<void> _computeDeadline() async {
    await _run(() async {
      final days = int.tryParse(_daysCtrl.text.trim()) ?? -1;
      if (days < 0) {
        throw Exception('Days must be a non-negative integer.');
      }
      final result = await AttorneyJurisdictionalService.computeDeadline(
        caseId: widget.caseId,
        triggerDate: _triggerCtrl.text.trim(),
        days: days,
        countingMode: _countingMode,
        appliedRuleIds: _applicability?.applicableRuleIds ?? const [],
      );
      if (!mounted) return;
      setState(() => _deadline = result);
    });
  }

  Future<void> _loadParenting() async {
    await _run(() async {
      final result =
          await AttorneyJurisdictionalService.getParentingActivityTimeline(
        caseId: widget.caseId,
        periodStart: _periodStartCtrl.text.trim(),
        periodEnd: _periodEndCtrl.text.trim(),
      );
      if (!mounted) return;
      setState(() => _parenting = result);
    });
  }

  Future<void> _confirmActivity(ParentingActivityItem item) async {
    await _run(() async {
      await AttorneyJurisdictionalService.confirmParentingActivity(
        caseId: widget.caseId,
        activityId: item.activityId,
      );
      await _loadParenting();
    });
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    return AnimatedBuilder(
      animation: FeatureFlagsService.instance,
      builder: (context, _) {
        final flags = FeatureFlagsService.instance.flags;
        if (!flags.isEnabled(FeatureFlag.jurisdictionalRulesCenterEnabled)) {
          return const SizedBox.shrink();
        }
        return CounselLightSurface(
          child: Container(
            decoration: BoxDecoration(
              color: _Palette.card,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: _Palette.border),
            ),
            padding: const EdgeInsets.all(16),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Row(
                  children: [
                    const Expanded(
                      child: Text(
                        'Jurisdictional Rules & Parenting Activity',
                        style: TextStyle(
                          fontSize: 16,
                          fontWeight: FontWeight.w700,
                          color: _Palette.title,
                        ),
                      ),
                    ),
                    if (_busy)
                      const SizedBox(
                        width: 18,
                        height: 18,
                        child: CircularProgressIndicator(strokeWidth: 2),
                      ),
                  ],
                ),
                const SizedBox(height: 6),
                const Text(
                  'Deterministic candidate retrieval and deadlines. Controlling '
                  'law is never selected by AI — conflicts require attorney '
                  'confirmation. Parenting activity reflects ParentLedger '
                  'records only.',
                  style: TextStyle(fontSize: 12, color: _Palette.muted),
                ),
                if (_error != null) ...[
                  const SizedBox(height: 10),
                  _Banner(
                    color: _Palette.warningBg,
                    border: _Palette.warningBorder,
                    textColor: _Palette.warning,
                    text: _error!,
                  ),
                ],
                const SizedBox(height: 14),
                _sectionTitle('Rules context'),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _jurisdictionCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Jurisdiction',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: _asOfCtrl,
                        decoration: const InputDecoration(
                          labelText: 'As of (YYYY-MM-DD)',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    FilledButton(
                      onPressed: _busy ? null : _loadContext,
                      child: const Text('Load candidates'),
                    ),
                    OutlinedButton(
                      onPressed: _busy ? null : _evaluate,
                      child: const Text('Evaluate applicability'),
                    ),
                  ],
                ),
                if (_context != null) ...[
                  const SizedBox(height: 10),
                  Text(
                    'Library candidates: ${_context!.candidates.length} · '
                    'Case-specific rules: ${_context!.caseSpecificRules.length} · '
                    'LLM controlling law: never',
                    style: const TextStyle(
                      fontSize: 12,
                      color: _Palette.muted,
                    ),
                  ),
                  ..._context!.candidates.take(5).map(_ruleTile),
                  ..._context!.caseSpecificRules.take(5).map(_ruleTile),
                ],
                if (_applicability != null) ...[
                  const SizedBox(height: 12),
                  _sectionTitle('Applicability result'),
                  const SizedBox(height: 6),
                  Text(
                    'Applicable: ${_applicability!.applicableRuleIds.length} · '
                    'Pending confirmation: '
                    '${_applicability!.pendingConfirmationRuleIds.length} · '
                    'Calc: ${_applicability!.calculationVersion}',
                    style: const TextStyle(fontSize: 12, color: _Palette.muted),
                  ),
                  if (_applicability!.conflicts.isNotEmpty) ...[
                    const SizedBox(height: 8),
                    ..._applicability!.conflicts.map(
                      (c) => Padding(
                        padding: const EdgeInsets.only(bottom: 6),
                        child: _Banner(
                          color: _Palette.warningBg,
                          border: _Palette.warningBorder,
                          textColor: _Palette.warning,
                          text: c.label,
                        ),
                      ),
                    ),
                    const Text(
                      'Select rules to confirm (attorney judgment required):',
                      style: TextStyle(fontSize: 12, color: _Palette.title),
                    ),
                    ..._applicability!.pendingConfirmationRuleIds.map((id) {
                      final selected = _selectedConfirmIds.contains(id);
                      return CheckboxListTile(
                        dense: true,
                        contentPadding: EdgeInsets.zero,
                        value: selected,
                        title: Text(id, style: const TextStyle(fontSize: 12)),
                        onChanged: _busy
                            ? null
                            : (v) {
                                setState(() {
                                  if (v == true) {
                                    _selectedConfirmIds.add(id);
                                  } else {
                                    _selectedConfirmIds.remove(id);
                                  }
                                });
                              },
                      );
                    }),
                    Align(
                      alignment: Alignment.centerLeft,
                      child: FilledButton(
                        onPressed: _busy ? null : _confirmSelection,
                        child: const Text('Confirm selected rules'),
                      ),
                    ),
                  ],
                ],
                const SizedBox(height: 16),
                _sectionTitle('Deterministic deadline'),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _triggerCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Trigger date',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    SizedBox(
                      width: 88,
                      child: TextField(
                        controller: _daysCtrl,
                        keyboardType: TextInputType.number,
                        decoration: const InputDecoration(
                          labelText: 'Days',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    DropdownButton<String>(
                      value: _countingMode,
                      items: const [
                        DropdownMenuItem(
                          value: 'calendar',
                          child: Text('Calendar'),
                        ),
                        DropdownMenuItem(
                          value: 'business',
                          child: Text('Business'),
                        ),
                      ],
                      onChanged: _busy
                          ? null
                          : (v) {
                              if (v == null) return;
                              setState(() => _countingMode = v);
                            },
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: OutlinedButton(
                    onPressed: _busy ? null : _computeDeadline,
                    child: const Text('Compute deadline'),
                  ),
                ),
                if (_deadline != null) ...[
                  const SizedBox(height: 8),
                  _Banner(
                    color: _Palette.infoBg,
                    border: _Palette.infoBorder,
                    textColor: _Palette.info,
                    text:
                        'Deadline ${_deadline!.deadlineDate} '
                        '(${_deadline!.countingMode}, '
                        '${_deadline!.calculationVersion})',
                  ),
                ],
                const SizedBox(height: 16),
                _sectionTitle('Recorded Parenting Activity Timeline'),
                const SizedBox(height: 6),
                const Text(
                  'ParentLedger-recorded activity only. Does not determine '
                  'primary caregiver or legal status quo. AI-suggested rows '
                  'require confirmation.',
                  style: TextStyle(fontSize: 12, color: _Palette.muted),
                ),
                const SizedBox(height: 8),
                Row(
                  children: [
                    Expanded(
                      child: TextField(
                        controller: _periodStartCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Period start',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                      ),
                    ),
                    const SizedBox(width: 8),
                    Expanded(
                      child: TextField(
                        controller: _periodEndCtrl,
                        decoration: const InputDecoration(
                          labelText: 'Period end',
                          isDense: true,
                          border: OutlineInputBorder(),
                        ),
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 8),
                Align(
                  alignment: Alignment.centerLeft,
                  child: FilledButton(
                    onPressed: _busy ? null : _loadParenting,
                    child: const Text('Generate report'),
                  ),
                ),
                if (_parenting != null) ...[
                  const SizedBox(height: 10),
                  _Banner(
                    color: _Palette.infoBg,
                    border: _Palette.infoBorder,
                    textColor: _Palette.info,
                    text: _parenting!.summary.disclosure,
                  ),
                  const SizedBox(height: 8),
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      _statChip(
                        'Total',
                        '${_parenting!.summary.totalRecordedActivities}',
                      ),
                      _statChip(
                        'Attributed',
                        '${_parenting!.summary.attributedActivities}',
                      ),
                      _statChip(
                        'Unattributed',
                        '${_parenting!.summary.unattributedActivities}',
                      ),
                      _statChip(
                        'Disputed',
                        '${_parenting!.summary.disputedActivities}',
                      ),
                      _statChip(
                        'AI suggested',
                        '${_parenting!.summary.aiSuggestedActivities}',
                      ),
                      _statChip(
                        'Completeness',
                        '${_parenting!.summary.dataCompletenessScore}%',
                      ),
                    ],
                  ),
                  const SizedBox(height: 6),
                  Text(
                    'Primary caregiver determined: never · Status quo determined: never',
                    style: const TextStyle(
                      fontSize: 11,
                      color: _Palette.success,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                  const SizedBox(height: 8),
                  ..._parenting!.activities.take(12).map((a) {
                    return ListTile(
                      dense: true,
                      contentPadding: EdgeInsets.zero,
                      title: Text(
                        '${a.activityType} · ${a.evidenceLevel}',
                        style: const TextStyle(fontSize: 12),
                      ),
                      subtitle: Text(
                        a.occurredAt ?? a.activityId,
                        style: const TextStyle(
                          fontSize: 11,
                          color: _Palette.muted,
                        ),
                      ),
                      trailing: a.confirmationRequired
                          ? TextButton(
                              onPressed:
                                  _busy ? null : () => _confirmActivity(a),
                              child: const Text('Confirm'),
                            )
                          : null,
                    );
                  }),
                ],
              ],
            ),
          ),
        );
      },
    );
  }

  Widget _sectionTitle(String text) {
    return Text(
      text,
      style: const TextStyle(
        fontSize: 13,
        fontWeight: FontWeight.w700,
        color: _Palette.title,
      ),
    );
  }

  Widget _ruleTile(LegalContentRuleSummary rule) {
    return ListTile(
      dense: true,
      contentPadding: EdgeInsets.zero,
      title: Text(
        rule.title.isEmpty ? rule.citation : rule.title,
        style: const TextStyle(fontSize: 12, color: _Palette.title),
      ),
      subtitle: Text(
        '${rule.authorityType} · ${rule.reviewStatus} · ${rule.legalRuleId}',
        style: const TextStyle(fontSize: 11, color: _Palette.muted),
      ),
    );
  }

  Widget _statChip(String label, String value) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _Palette.border),
      ),
      child: Text(
        '$label: $value',
        style: const TextStyle(fontSize: 11, color: _Palette.title),
      ),
    );
  }
}

class _Banner extends StatelessWidget {
  const _Banner({
    required this.color,
    required this.border,
    required this.textColor,
    required this.text,
  });

  final Color color;
  final Color border;
  final Color textColor;
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: color,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: border),
      ),
      child: Text(
        text,
        style: TextStyle(fontSize: 12, color: textColor, height: 1.35),
      ),
    );
  }
}
