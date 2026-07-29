import 'package:flutter/material.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_analytics_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

// ---------------------------------------------------------------------------
// Light institutional counsel-portal palette (matches attorney_firm_admin_screen
// / web attorney portal). Deliberately NOT the dark PLDesign palette — this
// panel is always presented as a framed light card, even when embedded inside
// a dark dashboard.
// ---------------------------------------------------------------------------

class _Palette {
  static const card = Colors.white;
  static const border = Color(0xffe2e8f0);
  static const title = Color(0xff0f172a);
  static const muted = Color(0xff64748b);
  static const success = Color(0xff059669);
  static const warning = Color(0xffb45309);
  static const danger = Color(0xffb91c1c);
  static const dangerBg = Color(0xfffef2f2);
  static const dangerBorder = Color(0xfffecaca);
  static const info = Color(0xff1d4ed8);
  static const infoBg = Color(0xffeef4ff);
  static const infoBorder = Color(0xffc7d7f5);
  static const chipBg = Color(0xfff8fafc);
}

/// Case Analytics dashboard for one matter (Phase 4, flag-gated).
///
/// Aggregates existing case records only — never copies message, expense,
/// calendar, or document content. Hidden entirely unless
/// [FeatureFlag.attorneyAnalyticsEnabled] is on; individual sections fall
/// back to a clean "not enabled yet" message when their own capability flag
/// is off, and to a friendly error when the server denies the request.
class AttorneyAnalyticsPanel extends StatefulWidget {
  const AttorneyAnalyticsPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyAnalyticsPanel> createState() => _AttorneyAnalyticsPanelState();
}

class _AttorneyAnalyticsPanelState extends State<AttorneyAnalyticsPanel> {
  bool _startedLoad = false;
  bool _refreshing = false;

  _Async<AttorneyCaseReadiness> _readiness = const _Async.initial();
  _Async<AttorneyCaseAnalyticsSummary> _analytics = const _Async.initial();
  _Async<AttorneyMissingEvidence> _missing = const _Async.initial();
  _Async<AttorneyEvidenceConflicts> _conflicts = const _Async.initial();
  _Async<AttorneyCollaborationAnalytics> _collab = const _Async.initial();

  bool _reportBusy = false;
  String? _reportError;
  AttorneyAnalyticsReport? _report;

  Future<void> _loadAll() async {
    if (_refreshing || !mounted) return;
    setState(() => _refreshing = true);
    final flags = FeatureFlagsService.instance.flags;
    await Future.wait([
      _loadReadiness(flags),
      _loadAnalytics(flags),
      _loadMissing(flags),
      _loadConflicts(flags),
      _loadCollaboration(flags),
    ]);
    if (mounted) setState(() => _refreshing = false);
  }

  Future<void> _loadReadiness(FeatureFlagSet flags) async {
    if (!flags.isEnabled(FeatureFlag.attorneyCaseReadinessEnabled)) {
      if (mounted) setState(() => _readiness = const _Async.initial());
      return;
    }
    if (mounted) setState(() => _readiness = _readiness.loading());
    try {
      final data = await AttorneyAnalyticsService.getCaseReadiness(
          caseId: widget.caseId);
      if (mounted) setState(() => _readiness = _Async.withData(data));
    } catch (e) {
      if (mounted) setState(() => _readiness = _Async.withError(_message(e)));
    }
  }

  Future<void> _loadAnalytics(FeatureFlagSet flags) async {
    if (!flags.isEnabled(FeatureFlag.attorneyAnalyticsDashboardEnabled)) {
      if (mounted) setState(() => _analytics = const _Async.initial());
      return;
    }
    if (mounted) setState(() => _analytics = _analytics.loading());
    try {
      final data = await AttorneyAnalyticsService.getCaseAnalytics(
          caseId: widget.caseId);
      if (mounted) setState(() => _analytics = _Async.withData(data));
    } catch (e) {
      if (mounted) setState(() => _analytics = _Async.withError(_message(e)));
    }
  }

  Future<void> _loadMissing(FeatureFlagSet flags) async {
    if (!flags.isEnabled(FeatureFlag.attorneyMissingEvidenceEnabled)) {
      if (mounted) setState(() => _missing = const _Async.initial());
      return;
    }
    if (mounted) setState(() => _missing = _missing.loading());
    try {
      final data = await AttorneyAnalyticsService.detectMissingEvidence(
        caseId: widget.caseId,
      );
      if (mounted) setState(() => _missing = _Async.withData(data));
    } catch (e) {
      if (mounted) setState(() => _missing = _Async.withError(_message(e)));
    }
  }

  Future<void> _loadConflicts(FeatureFlagSet flags) async {
    if (!flags.isEnabled(FeatureFlag.attorneyConflictDetectionEnabled)) {
      if (mounted) setState(() => _conflicts = const _Async.initial());
      return;
    }
    if (mounted) setState(() => _conflicts = _conflicts.loading());
    try {
      final data = await AttorneyAnalyticsService.detectEvidenceConflicts(
        caseId: widget.caseId,
      );
      if (mounted) setState(() => _conflicts = _Async.withData(data));
    } catch (e) {
      if (mounted) setState(() => _conflicts = _Async.withError(_message(e)));
    }
  }

  Future<void> _loadCollaboration(FeatureFlagSet flags) async {
    if (!flags.isEnabled(FeatureFlag.attorneyAnalyticsDashboardEnabled)) {
      if (mounted) setState(() => _collab = const _Async.initial());
      return;
    }
    if (mounted) setState(() => _collab = _collab.loading());
    try {
      final data = await AttorneyAnalyticsService.getCollaborationAnalytics(
        caseId: widget.caseId,
      );
      if (mounted) setState(() => _collab = _Async.withData(data));
    } catch (e) {
      if (mounted) setState(() => _collab = _Async.withError(_message(e)));
    }
  }

  Future<void> _generateReport() async {
    if (_reportBusy) return;
    setState(() {
      _reportBusy = true;
      _reportError = null;
    });
    try {
      final report = await AttorneyAnalyticsService.generateAnalyticsReport(
        caseId: widget.caseId,
      );
      if (mounted) setState(() => _report = report);
    } catch (e) {
      if (mounted) setState(() => _reportError = _message(e));
    } finally {
      if (mounted) setState(() => _reportBusy = false);
    }
  }

  String _message(Object e) => e.toString().replaceFirst('Exception: ', '');

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    if (!flags.isEnabled(FeatureFlag.attorneyAnalyticsEnabled)) {
      return const SizedBox.shrink();
    }

    if (!_startedLoad) {
      _startedLoad = true;
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadAll());
    }

    return CounselLightSurface(
      child: _FramedCard(
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Expanded(
                  child: _PanelHeading(
                    title: 'Case analytics',
                    subtitle:
                        'Reference counts and derived summaries from existing '
                        'case records. Nothing here duplicates source evidence.',
                  ),
                ),
                IconButton(
                  tooltip: 'Refresh',
                  onPressed: _refreshing ? null : _loadAll,
                  icon: _refreshing
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.refresh_rounded, size: 20),
                ),
              ],
            ),
            const SizedBox(height: 16),
            _ReadinessSection(state: _readiness),
            const SizedBox(height: 14),
            _KpiSection(state: _analytics),
            const SizedBox(height: 14),
            _MissingEvidenceSection(state: _missing),
            const SizedBox(height: 14),
            _ConflictsSection(state: _conflicts),
            const SizedBox(height: 14),
            _CollaborationSection(state: _collab),
            const SizedBox(height: 14),
            _ReportSection(
              enabled:
                  flags.isEnabled(FeatureFlag.attorneyAnalyticsReportsEnabled),
              busy: _reportBusy,
              error: _reportError,
              report: _report,
              onGenerate: _generateReport,
            ),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Async section state
// ---------------------------------------------------------------------------

class _Async<T> {
  const _Async._({this.data, this.error, this.isLoading = false});
  const _Async.initial() : this._();
  _Async.withData(T value) : this._(data: value);
  _Async.withError(String message) : this._(error: message);

  final T? data;
  final String? error;
  final bool isLoading;

  _Async<T> loading() => _Async<T>._(data: data, isLoading: true);

  bool get isFlagOff => data == null && error == null && !isLoading;
}

// ---------------------------------------------------------------------------
// Shared building blocks
// ---------------------------------------------------------------------------

class _FramedCard extends StatelessWidget {
  const _FramedCard({required this.child});

  final Widget child;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _Palette.card,
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: _Palette.border),
        boxShadow: const [
          BoxShadow(
            color: Color(0x0f000000),
            blurRadius: 18,
            offset: Offset(0, 8),
          ),
        ],
      ),
      child: child,
    );
  }
}

class _PanelHeading extends StatelessWidget {
  const _PanelHeading({required this.title, required this.subtitle});

  final String title;
  final String subtitle;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          title,
          style: const TextStyle(
            fontSize: 17,
            fontWeight: FontWeight.w700,
            color: _Palette.title,
          ),
        ),
        const SizedBox(height: 4),
        Text(
          subtitle,
          style: const TextStyle(
            fontSize: 12.5,
            height: 1.4,
            color: _Palette.muted,
          ),
        ),
      ],
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.title);

  final String title;

  @override
  Widget build(BuildContext context) {
    return Text(
      title,
      style: const TextStyle(
        fontSize: 13.5,
        fontWeight: FontWeight.w700,
        color: _Palette.title,
      ),
    );
  }
}

class _NotEnabledNote extends StatelessWidget {
  const _NotEnabledNote();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: _Palette.border),
      ),
      child: const Text(
        'This capability is not enabled for this matter yet.',
        style: TextStyle(fontSize: 12.5, color: _Palette.muted),
      ),
    );
  }
}

class _ErrorNote extends StatelessWidget {
  const _ErrorNote(this.message);

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 10),
      decoration: BoxDecoration(
        color: _Palette.dangerBg,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: _Palette.dangerBorder),
      ),
      child: Text(
        message,
        style: const TextStyle(
            fontSize: 12.5, color: _Palette.danger, height: 1.35),
      ),
    );
  }
}

class _LoadingNote extends StatelessWidget {
  const _LoadingNote();

  @override
  Widget build(BuildContext context) {
    return const Padding(
      padding: EdgeInsets.symmetric(vertical: 6),
      child: LinearProgressIndicator(minHeight: 3),
    );
  }
}

Widget _sectionBody<T>({
  required _Async<T> state,
  required Widget Function(T data) builder,
}) {
  if (state.isFlagOff) return const _NotEnabledNote();
  if (state.error != null) return _ErrorNote(state.error!);
  if (state.data == null) return const _LoadingNote();
  final content = builder(state.data as T);
  if (state.isLoading) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [const _LoadingNote(), const SizedBox(height: 4), content],
    );
  }
  return content;
}

// ---------------------------------------------------------------------------
// Case readiness score
// ---------------------------------------------------------------------------

class _ReadinessSection extends StatelessWidget {
  const _ReadinessSection({required this.state});

  final _Async<AttorneyCaseReadiness> state;

  Color _levelColor(String level) {
    switch (level) {
      case 'strong':
        return _Palette.success;
      case 'developing':
        return _Palette.warning;
      default:
        return _Palette.danger;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const _SectionTitle('Case readiness'),
        const SizedBox(height: 8),
        _sectionBody<AttorneyCaseReadiness>(
          state: state,
          builder: (readiness) {
            final color = _levelColor(readiness.level);
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.end,
                  children: [
                    Text(
                      '${readiness.score}',
                      style: TextStyle(
                        fontSize: 34,
                        fontWeight: FontWeight.w800,
                        color: color,
                        height: 1,
                      ),
                    ),
                    const Padding(
                      padding: EdgeInsets.only(bottom: 4, left: 2),
                      child: Text(
                        '/100',
                        style: TextStyle(fontSize: 14, color: _Palette.muted),
                      ),
                    ),
                    const SizedBox(width: 10),
                    Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: _Pill(
                        label: readiness.level.toUpperCase(),
                        color: color,
                      ),
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                ...readiness.components.map(
                  (c) => Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        SizedBox(
                          width: 140,
                          child: Text(
                            c.label,
                            style: const TextStyle(
                              fontSize: 12.5,
                              fontWeight: FontWeight.w600,
                              color: _Palette.title,
                            ),
                          ),
                        ),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              ClipRRect(
                                borderRadius: BorderRadius.circular(4),
                                child: LinearProgressIndicator(
                                  value: c.score / 100,
                                  minHeight: 6,
                                  backgroundColor: _Palette.chipBg,
                                  color: _levelColor(
                                    c.score >= 75
                                        ? 'strong'
                                        : c.score >= 45
                                            ? 'developing'
                                            : 'low',
                                  ),
                                ),
                              ),
                              const SizedBox(height: 3),
                              Text(
                                c.detail,
                                style: const TextStyle(
                                  fontSize: 11,
                                  color: _Palette.muted,
                                  height: 1.3,
                                ),
                              ),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              ],
            );
          },
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// KPI cards (case analytics summary)
// ---------------------------------------------------------------------------

class _KpiSection extends StatelessWidget {
  const _KpiSection({required this.state});

  final _Async<AttorneyCaseAnalyticsSummary> state;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const _SectionTitle('Matter overview'),
        const SizedBox(height: 8),
        _sectionBody<AttorneyCaseAnalyticsSummary>(
          state: state,
          builder: (a) {
            final cards = [
              _Kpi('Messages', '${a.messageTotal}',
                  a.messageFlagged > 0 ? '${a.messageFlagged} flagged' : null),
              _Kpi('Expenses', '${a.expenseTotal}',
                  a.expenseUnpaid > 0 ? '${a.expenseUnpaid} unpaid' : null),
              _Kpi(
                'Timeline events',
                '${a.timelineTotal}',
                a.missedExchanges > 0 ? '${a.missedExchanges} missed' : null,
              ),
              _Kpi('Documents', '${a.documentTotal}', null),
              _Kpi('Integrity events', '${a.integrityEventTotal}', null),
              _Kpi(
                'Exhibits',
                '${a.exhibitSetCount}',
                a.exhibitItemCount > 0 ? '${a.exhibitItemCount} items' : null,
              ),
              _Kpi('Decision logs', '${a.decisionLogTotal}', null),
            ];
            return Wrap(
              spacing: 10,
              runSpacing: 10,
              children: cards.map((k) => _KpiCard(kpi: k)).toList(),
            );
          },
        ),
      ],
    );
  }
}

class _Kpi {
  const _Kpi(this.label, this.value, this.footnote);
  final String label;
  final String value;
  final String? footnote;
}

class _KpiCard extends StatelessWidget {
  const _KpiCard({required this.kpi});

  final _Kpi kpi;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: 132,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _Palette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            kpi.label.toUpperCase(),
            style: const TextStyle(
              fontSize: 9.5,
              fontWeight: FontWeight.w800,
              letterSpacing: 0.8,
              color: _Palette.muted,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            kpi.value,
            style: const TextStyle(
              fontSize: 20,
              fontWeight: FontWeight.w700,
              color: _Palette.title,
            ),
          ),
          if (kpi.footnote != null) ...[
            const SizedBox(height: 2),
            Text(
              kpi.footnote!,
              style: const TextStyle(fontSize: 10.5, color: _Palette.warning),
            ),
          ],
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Missing evidence checklist
// ---------------------------------------------------------------------------

class _MissingEvidenceSection extends StatelessWidget {
  const _MissingEvidenceSection({required this.state});

  final _Async<AttorneyMissingEvidence> state;

  Color _severityColor(String severity) {
    switch (severity) {
      case 'important':
        return _Palette.danger;
      case 'advisory':
        return _Palette.warning;
      default:
        return _Palette.info;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const _SectionTitle('Missing evidence checklist'),
        const SizedBox(height: 8),
        _sectionBody<AttorneyMissingEvidence>(
          state: state,
          builder: (m) {
            if (m.findings.isEmpty) {
              return const Text(
                'No checklist items available yet.',
                style: TextStyle(fontSize: 12.5, color: _Palette.muted),
              );
            }
            return Column(
              children: m.findings.map((f) {
                final color =
                    f.present ? _Palette.success : _severityColor(f.severity);
                return Padding(
                  padding: const EdgeInsets.only(bottom: 8),
                  child: Row(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Icon(
                        f.present
                            ? Icons.check_circle_rounded
                            : Icons.error_outline_rounded,
                        size: 18,
                        color: color,
                      ),
                      const SizedBox(width: 10),
                      Expanded(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              f.label,
                              style: const TextStyle(
                                fontSize: 13,
                                fontWeight: FontWeight.w600,
                                color: _Palette.title,
                              ),
                            ),
                            Text(
                              f.detail,
                              style: const TextStyle(
                                fontSize: 11.5,
                                color: _Palette.muted,
                                height: 1.3,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                );
              }).toList(),
            );
          },
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Evidence conflicts
// ---------------------------------------------------------------------------

class _ConflictsSection extends StatelessWidget {
  const _ConflictsSection({required this.state});

  final _Async<AttorneyEvidenceConflicts> state;

  Color _severityColor(String severity) {
    switch (severity) {
      case 'high':
        return _Palette.danger;
      case 'medium':
        return _Palette.warning;
      default:
        return _Palette.muted;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const _SectionTitle('Evidence conflicts'),
        const SizedBox(height: 8),
        _sectionBody<AttorneyEvidenceConflicts>(
          state: state,
          builder: (c) {
            if (c.findings.isEmpty) {
              return const Text(
                'No contradictions or documentation gaps detected.',
                style: TextStyle(fontSize: 12.5, color: _Palette.muted),
              );
            }
            return Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Wrap(
                  spacing: 8,
                  children: [
                    _Pill(
                      label: '${c.counselFlaggedCount} counsel-flagged',
                      color: _Palette.warning,
                    ),
                    _Pill(
                      label: '${c.heuristicGapCount} heuristic gap(s)',
                      color: _Palette.muted,
                    ),
                  ],
                ),
                const SizedBox(height: 10),
                ...c.findings.take(10).map((f) {
                  return Padding(
                    padding: const EdgeInsets.only(bottom: 8),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Container(
                          margin: const EdgeInsets.only(top: 4),
                          width: 8,
                          height: 8,
                          decoration: BoxDecoration(
                            color: _severityColor(f.severity),
                            shape: BoxShape.circle,
                          ),
                        ),
                        const SizedBox(width: 10),
                        Expanded(
                          child: Text(
                            f.note,
                            style: const TextStyle(
                              fontSize: 12.5,
                              color: _Palette.title,
                              height: 1.35,
                            ),
                          ),
                        ),
                      ],
                    ),
                  );
                }),
              ],
            );
          },
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Collaboration analytics
// ---------------------------------------------------------------------------

class _CollaborationSection extends StatelessWidget {
  const _CollaborationSection({required this.state});

  final _Async<AttorneyCollaborationAnalytics> state;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const _SectionTitle('Firm collaboration'),
        const SizedBox(height: 8),
        _sectionBody<AttorneyCollaborationAnalytics>(
          state: state,
          builder: (c) {
            if (!c.hasOrganization) {
              return const Text(
                'No firm workspace linked — collaboration analytics apply '
                'once your firm shares exhibit sets on this matter.',
                style: TextStyle(
                    fontSize: 12.5, color: _Palette.muted, height: 1.35),
              );
            }
            return Wrap(
              spacing: 10,
              runSpacing: 10,
              children: [
                _KpiCard(
                    kpi: _Kpi(
                        'Team exhibit sets', '${c.teamExhibitSetCount}', null)),
                _KpiCard(
                    kpi: _Kpi('Collaborators', '${c.collaboratorCount}', null)),
                _KpiCard(
                    kpi: _Kpi(
                        'Recent activity', '${c.recentActivityCount}', null)),
              ],
            );
          },
        ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Analytics report
// ---------------------------------------------------------------------------

class _ReportSection extends StatelessWidget {
  const _ReportSection({
    required this.enabled,
    required this.busy,
    required this.error,
    required this.report,
    required this.onGenerate,
  });

  final bool enabled;
  final bool busy;
  final String? error;
  final AttorneyAnalyticsReport? report;
  final VoidCallback onGenerate;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        const _SectionTitle('Analytics report'),
        const SizedBox(height: 8),
        if (!enabled)
          const _NotEnabledNote()
        else ...[
          Row(
            children: [
              FilledButton.icon(
                onPressed: busy ? null : onGenerate,
                icon: busy
                    ? const SizedBox(
                        width: 16,
                        height: 16,
                        child: CircularProgressIndicator(
                          strokeWidth: 2,
                          color: Colors.white,
                        ),
                      )
                    : const Icon(Icons.description_outlined, size: 18),
                label: Text(busy ? 'Generating…' : 'Generate report'),
                style: FilledButton.styleFrom(
                  backgroundColor: _Palette.title,
                ),
              ),
            ],
          ),
          if (error != null) ...[
            const SizedBox(height: 10),
            _ErrorNote(error!),
          ],
          if (report != null) ...[
            const SizedBox(height: 12),
            Container(
              width: double.infinity,
              padding: const EdgeInsets.all(12),
              decoration: BoxDecoration(
                color: _Palette.infoBg,
                borderRadius: BorderRadius.circular(10),
                border: Border.all(color: _Palette.infoBorder),
              ),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    'Report ${report!.reportId} saved'
                    '${report!.readiness != null ? ' — readiness ${report!.readiness!.score}/100' : ''}.',
                    style: const TextStyle(
                      fontSize: 12.5,
                      fontWeight: FontWeight.w600,
                      color: _Palette.info,
                    ),
                  ),
                  if (report!.disclaimer.isNotEmpty) ...[
                    const SizedBox(height: 4),
                    Text(
                      report!.disclaimer,
                      style: const TextStyle(
                        fontSize: 11,
                        color: _Palette.muted,
                        height: 1.35,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        ],
      ],
    );
  }
}

class _Pill extends StatelessWidget {
  const _Pill({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.1),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10.5,
          fontWeight: FontWeight.w700,
          color: color,
        ),
      ),
    );
  }
}
