import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_safety_alert_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

// Light institutional counsel-portal palette, matching the other attorney
// screens. Deliberately not the dark PLDesign parent palette.
class _Palette {
  static const surface = Color(0xfff8fafc);
  static const card = Colors.white;
  static const border = Color(0xffe2e8f0);
  static const title = Color(0xff0f172a);
  static const muted = Color(0xff64748b);
  static const critical = Color(0xffb91c1c);
  static const criticalBg = Color(0xfffef2f2);
  static const high = Color(0xffc2410c);
  static const highBg = Color(0xfffff7ed);
  static const elevated = Color(0xffb45309);
  static const info = Color(0xff1d4ed8);
  static const chipBg = Color(0xfff1f5f9);
}

/// Urgent safety review queue for one matter (Phase 10, flag-gated).
///
/// Renders nothing unless [FeatureFlag.criticalSafetyAlertsEnabled] is on.
///
/// Product boundaries surfaced in this UI:
///  - Alerts are review prompts for a licensed professional. The system does
///    not determine that a legal threshold is met and does not recommend an
///    ex parte filing or any other legal action.
///  - Alerts hold references only. Evidence is read from the source record,
///    never copied into the queue, so nothing here can drift from the record.
///  - Detection never blocks or delays a parent's message.
class AttorneySafetyAlertsScreen extends StatefulWidget {
  const AttorneySafetyAlertsScreen({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneySafetyAlertsScreen> createState() =>
      _AttorneySafetyAlertsScreenState();
}

class _AttorneySafetyAlertsScreenState
    extends State<AttorneySafetyAlertsScreen> {
  bool _loading = true;
  bool _busy = false;
  String? _error;
  SafetyAlertQueue _queue = SafetyAlertQueue.empty;

  String _statusFilter = 'open';
  String _categoryFilter = 'all';
  bool _urgentOnly = false;

  static const _statusFilters = <String, String>{
    'open': 'Open',
    'needs_review': 'Needs review',
    'in_review': 'In review',
    'closed': 'Closed',
    'all': 'All',
  };

  @override
  void initState() {
    super.initState();
    _reload();
  }

  Future<void> _reload() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final queue = await AttorneySafetyAlertService.listAlerts(
        caseId: widget.caseId,
        status: _statusFilter,
        category: _categoryFilter == 'all' ? null : _categoryFilter,
        urgentOnly: _urgentOnly,
      );
      if (!mounted) return;
      setState(() {
        _queue = queue;
        _loading = false;
      });
    } catch (e) {
      if (!mounted) return;
      setState(() {
        _loading = false;
        _error = e.toString().replaceFirst('Exception: ', '');
      });
    }
  }

  Future<void> _runScan() async {
    setState(() => _busy = true);
    try {
      final result = await AttorneySafetyAlertService.evaluateCase(
        caseId: widget.caseId,
      );
      if (!mounted) return;
      final created = (result['createdAlertIds'] as List?)?.length ?? 0;
      final suppressed = (result['suppressedAlertIds'] as List?)?.length ?? 0;
      _toast(
        created == 0 && suppressed == 0
            ? 'Review complete. No new signals found.'
            : 'Review complete. $created new, $suppressed folded into existing alerts.',
      );
      await _reload();
    } catch (e) {
      if (!mounted) return;
      _toast(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _disposition(SafetyAlert alert) async {
    final result = await showDialog<_DispositionChoice>(
      context: context,
      builder: (_) => _DispositionDialog(alert: alert),
    );
    if (result == null || !mounted) return;

    setState(() => _busy = true);
    try {
      await AttorneySafetyAlertService.setDisposition(
        caseId: widget.caseId,
        alertId: alert.alertId,
        disposition: result.disposition,
        note: result.note,
      );
      if (!mounted) return;
      _toast('Disposition recorded.');
      await _reload();
    } catch (e) {
      if (!mounted) return;
      _toast(e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  void _toast(String message) {
    ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(message)));
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final enabled = FeatureFlagsService.instance.flags
        .isEnabled(FeatureFlag.criticalSafetyAlertsEnabled);
    if (!enabled) return const SizedBox.shrink();

    return CounselLightSurface(
      child: ColoredBox(
        color: _Palette.surface,
        child: RefreshIndicator(
          onRefresh: _reload,
          child: ListView(
            padding: const EdgeInsets.fromLTRB(24, 20, 24, 40),
            children: [
              _header(),
              const SizedBox(height: 16),
              const _BoundaryNotice(),
              const SizedBox(height: 16),
              _filters(),
              const SizedBox(height: 20),
              if (_loading)
                const Padding(
                  padding: EdgeInsets.all(40),
                  child: Center(child: CircularProgressIndicator()),
                )
              else if (_error != null)
                _EmptyState(
                  icon: Icons.lock_outline,
                  title: 'Unable to load safety alerts',
                  body: _error!,
                )
              else if (_queue.alerts.isEmpty)
                const _EmptyState(
                  icon: Icons.shield_outlined,
                  title: 'No alerts in this view',
                  body:
                      'Flagged safety signals for this matter will appear here, '
                      'ordered by urgency. Nothing here has been evaluated '
                      'against any legal standard.',
                )
              else
                ..._queue.alerts.map(
                  (a) => _AlertCard(
                    alert: a,
                    busy: _busy,
                    onDisposition: () => _disposition(a),
                  ),
                ),
              if (_queue.scanCapped) ...[
                const SizedBox(height: 12),
                const Text(
                  'Showing the most recent alerts for this matter. Narrow the '
                  'filters to review older items.',
                  style: TextStyle(color: _Palette.muted, fontSize: 12),
                ),
              ],
            ],
          ),
        ),
      ),
    );
  }

  Widget _header() {
    return Row(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              const Text(
                'Urgent safety review',
                style: TextStyle(
                  fontSize: 22,
                  fontWeight: FontWeight.w800,
                  color: _Palette.title,
                ),
              ),
              const SizedBox(height: 6),
              Text(
                '${_queue.urgentCount} urgent · ${_queue.needsReviewCount} awaiting review · '
                '${_queue.totalMatched} matching this filter',
                style: const TextStyle(color: _Palette.muted, height: 1.4),
              ),
            ],
          ),
        ),
        TextButton.icon(
          onPressed: _busy || _loading ? null : _runScan,
          icon: const Icon(Icons.manage_search, size: 18),
          label: const Text('Review recent messages'),
        ),
        IconButton(
          onPressed: _busy || _loading ? null : _reload,
          icon: const Icon(Icons.refresh),
          tooltip: 'Refresh',
        ),
      ],
    );
  }

  Widget _filters() {
    return Wrap(
      spacing: 12,
      runSpacing: 12,
      crossAxisAlignment: WrapCrossAlignment.center,
      children: [
        _dropdown<String>(
          value: _statusFilter,
          items: [
            for (final entry in _statusFilters.entries)
              DropdownMenuItem(value: entry.key, child: Text(entry.value)),
          ],
          onChanged: (v) {
            if (v == null) return;
            setState(() => _statusFilter = v);
            _reload();
          },
        ),
        _dropdown<String>(
          value: _categoryFilter,
          items: [
            const DropdownMenuItem(value: 'all', child: Text('All categories')),
            for (final c in kSafetyAlertCategories)
              DropdownMenuItem(value: c, child: Text(safetyCategoryLabel(c))),
          ],
          onChanged: (v) {
            if (v == null) return;
            setState(() => _categoryFilter = v);
            _reload();
          },
        ),
        FilterChip(
          label: const Text('Urgent only'),
          selected: _urgentOnly,
          onSelected: (v) {
            setState(() => _urgentOnly = v);
            _reload();
          },
        ),
      ],
    );
  }

  Widget _dropdown<T>({
    required T value,
    required List<DropdownMenuItem<T>> items,
    required ValueChanged<T?> onChanged,
  }) {
    return DropdownButtonHideUnderline(
      child: Container(
        padding: const EdgeInsets.symmetric(horizontal: 12),
        decoration: BoxDecoration(
          color: _Palette.card,
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: _Palette.border),
        ),
        child: DropdownButton<T>(
          value: value,
          items: items,
          onChanged: _loading ? null : onChanged,
        ),
      ),
    );
  }
}

/// Standing disclosure shown above the queue.
class _BoundaryNotice extends StatelessWidget {
  const _BoundaryNotice();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: const Color(0xffeff6ff),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffbfdbfe)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.info_outline, size: 20, color: _Palette.info),
          const SizedBox(width: 12),
          Expanded(
            child: RichText(
              text: const TextSpan(
                style: TextStyle(
                  color: Color(0xff1e3a8a),
                  height: 1.45,
                  fontSize: 13,
                ),
                children: [
                  TextSpan(
                    text: 'These are review prompts, not legal conclusions. ',
                    style: TextStyle(fontWeight: FontWeight.w700),
                  ),
                  TextSpan(
                    text:
                        'The system flags language patterns for a licensed professional to '
                        'review. It does not determine whether any legal threshold is met and '
                        'does not recommend emergency filings. Detection never blocks or delays '
                        'a message. Open the referenced records to review the original evidence.',
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _AlertCard extends StatelessWidget {
  const _AlertCard({
    required this.alert,
    required this.busy,
    required this.onDisposition,
  });

  final SafetyAlert alert;
  final bool busy;
  final VoidCallback onDisposition;

  Color get _severityColor => switch (alert.severity) {
        'critical' => _Palette.critical,
        'high' => _Palette.high,
        'elevated' => _Palette.elevated,
        _ => _Palette.muted,
      };

  Color get _severityBg => switch (alert.severity) {
        'critical' => _Palette.criticalBg,
        'high' => _Palette.highBg,
        _ => _Palette.chipBg,
      };

  @override
  Widget build(BuildContext context) {
    final detected = alert.lastDetectedAt;
    final when = detected == null
        ? 'Unknown time'
        : DateFormat.yMMMd().add_jm().format(detected);

    return Container(
      margin: const EdgeInsets.only(bottom: 12),
      padding: const EdgeInsets.all(18),
      decoration: BoxDecoration(
        color: _Palette.card,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(
          color: alert.urgentReview ? _severityColor.withValues(alpha: 0.35) : _Palette.border,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Expanded(
                child: Text(
                  safetyCategoryLabel(alert.category),
                  style: const TextStyle(
                    fontSize: 16,
                    fontWeight: FontWeight.w800,
                    color: _Palette.title,
                  ),
                ),
              ),
              _Chip(
                label: safetySeverityLabel(alert.severity),
                color: _severityColor,
                background: _severityBg,
              ),
            ],
          ),
          const SizedBox(height: 10),
          Text(
            alert.signalSummary,
            style: const TextStyle(color: _Palette.muted, height: 1.45),
          ),
          const SizedBox(height: 12),
          Wrap(
            spacing: 8,
            runSpacing: 8,
            children: [
              _Chip(label: safetyStatusLabel(alert.status)),
              _Chip(
                label:
                    'Confidence ${alert.confidenceBand} (${(alert.confidence * 100).round()}%)',
              ),
              _Chip(
                label: alert.detectionMethod == 'deterministic_plus_ai'
                    ? 'Rules + structured classification'
                    : 'Deterministic rules',
              ),
              if (alert.suppressedOccurrenceCount > 0)
                _Chip(
                  label:
                      '${alert.suppressedOccurrenceCount} repeat signal(s) folded in',
                ),
              if (alert.externalNotified)
                const _Chip(label: 'External notice sent (minimized)'),
              _Chip(label: when),
            ],
          ),
          if (alert.contextRefs.isNotEmpty || alert.sourceRef != null) ...[
            const SizedBox(height: 14),
            const Text(
              'Referenced records',
              style: TextStyle(
                fontWeight: FontWeight.w700,
                fontSize: 13,
                color: _Palette.title,
              ),
            ),
            const SizedBox(height: 6),
            Text(
              _referenceSummary(),
              style: const TextStyle(
                color: _Palette.muted,
                fontSize: 12,
                height: 1.4,
              ),
            ),
          ],
          if (alert.disposition != null) ...[
            const SizedBox(height: 14),
            Container(
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: _Palette.chipBg,
                borderRadius: BorderRadius.circular(10),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Disposition: ${safetyDispositionLabel(alert.disposition!)}',
                    style: const TextStyle(
                      fontWeight: FontWeight.w700,
                      fontSize: 13,
                      color: _Palette.title,
                    ),
                  ),
                  if ((alert.dispositionNote ?? '').isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Text(
                      alert.dispositionNote!,
                      style: const TextStyle(
                        color: _Palette.muted,
                        fontSize: 12,
                        height: 1.4,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
          const SizedBox(height: 14),
          Align(
            alignment: Alignment.centerRight,
            child: FilledButton.tonal(
              onPressed: busy ? null : onDisposition,
              child: Text(
                alert.disposition == null
                    ? 'Record disposition'
                    : 'Update disposition',
              ),
            ),
          ),
        ],
      ),
    );
  }

  String _referenceSummary() {
    final before =
        alert.contextRefs.where((r) => r.position == 'before').length;
    final after = alert.contextRefs.where((r) => r.position == 'after').length;
    final source = alert.sourceRef;
    final parts = <String>[
      if (source != null) '1 source ${source.recordType}',
      if (before > 0) '$before preceding',
      if (after > 0) '$after following',
    ];
    return '${parts.join(' · ')}. Content is not copied into this alert — '
        'open the source record to review it.';
  }
}

class _Chip extends StatelessWidget {
  const _Chip({required this.label, this.color, this.background});

  final String label;
  final Color? color;
  final Color? background;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 5),
      decoration: BoxDecoration(
        color: background ?? _Palette.chipBg,
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 12,
          fontWeight: FontWeight.w600,
          color: color ?? _Palette.muted,
        ),
      ),
    );
  }
}

class _DispositionChoice {
  const _DispositionChoice(this.disposition, this.note);

  final String disposition;
  final String? note;
}

class _DispositionDialog extends StatefulWidget {
  const _DispositionDialog({required this.alert});

  final SafetyAlert alert;

  @override
  State<_DispositionDialog> createState() => _DispositionDialogState();
}

class _DispositionDialogState extends State<_DispositionDialog> {
  late String _disposition = widget.alert.disposition ?? 'acknowledged';
  final _note = TextEditingController();

  @override
  void dispose() {
    _note.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('Record disposition'),
      content: SizedBox(
        width: 420,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              safetyCategoryLabel(widget.alert.category),
              style: const TextStyle(
                fontWeight: FontWeight.w700,
                color: _Palette.title,
              ),
            ),
            const SizedBox(height: 4),
            const Text(
              'Record the action you took. Dispositions are an append-only '
              'record and do not represent a legal determination.',
              style: TextStyle(
                color: _Palette.muted,
                fontSize: 12,
                height: 1.4,
              ),
            ),
            const SizedBox(height: 16),
            DropdownButtonFormField<String>(
              initialValue: _disposition,
              decoration: const InputDecoration(
                labelText: 'Disposition',
                border: OutlineInputBorder(),
              ),
              items: [
                for (final d in kSafetyDispositions)
                  DropdownMenuItem(
                    value: d,
                    child: Text(safetyDispositionLabel(d)),
                  ),
              ],
              onChanged: (v) => setState(() => _disposition = v ?? _disposition),
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _note,
              minLines: 2,
              maxLines: 4,
              maxLength: 1000,
              decoration: const InputDecoration(
                labelText: 'Note (optional)',
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.of(context).pop(),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () => Navigator.of(context).pop(
            _DispositionChoice(_disposition, _note.text.trim()),
          ),
          child: const Text('Save'),
        ),
      ],
    );
  }
}

class _EmptyState extends StatelessWidget {
  const _EmptyState({
    required this.icon,
    required this.title,
    required this.body,
  });

  final IconData icon;
  final String title;
  final String body;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(28),
      decoration: BoxDecoration(
        color: _Palette.card,
        borderRadius: BorderRadius.circular(14),
        border: Border.all(color: _Palette.border),
      ),
      child: Column(
        children: [
          Icon(icon, size: 36, color: const Color(0xff94a3b8)),
          const SizedBox(height: 12),
          Text(
            title,
            style: const TextStyle(
              fontWeight: FontWeight.w700,
              fontSize: 16,
              color: _Palette.title,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            body,
            textAlign: TextAlign.center,
            style: const TextStyle(color: _Palette.muted, height: 1.4),
          ),
        ],
      ),
    );
  }
}
