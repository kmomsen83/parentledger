import 'package:flutter/material.dart';
import 'package:flutter/services.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_financial_review_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

class _Palette {
  static const card = Colors.white;
  static const border = Color(0xffe2e8f0);
  static const title = Color(0xff0f172a);
  static const muted = Color(0xff64748b);
  static const success = Color(0xff059669);
  static const warning = Color(0xffb45309);
  static const info = Color(0xff1d4ed8);
  static const infoBg = Color(0xffeef4ff);
  static const infoBorder = Color(0xffc7d7f5);
  static const chipBg = Color(0xfff8fafc);
}

/// Financial Review for one matter (Phase 5, flag-gated).
///
/// Deterministic ledger from existing expense/payment references. Interest
/// defaults to not applied. Hidden unless [FeatureFlag.financialReviewEnabled]
/// is on. Parent integration wires this into Case OS / navigation.
class AttorneyFinancialReviewPanel extends StatefulWidget {
  const AttorneyFinancialReviewPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyFinancialReviewPanel> createState() =>
      _AttorneyFinancialReviewPanelState();
}

class _AttorneyFinancialReviewPanelState
    extends State<AttorneyFinancialReviewPanel> {
  bool _startedLoad = false;
  bool _busy = false;
  String? _error;

  List<AttorneyInterestScenario> _scenarios = const [];
  List<AttorneyFinancialReviewSummary> _history = const [];
  AttorneyFinancialReviewLedger? _ledger;
  String? _selectedScenarioId;
  String? _exportNote;

  final _rateController = TextEditingController(text: '500');
  final _graceController = TextEditingController(text: '0');
  final _nameController = TextEditingController(text: 'Statutory interest');
  String _method = 'simple';
  String _scenarioStatus = 'not_applied';

  @override
  void dispose() {
    _rateController.dispose();
    _graceController.dispose();
    _nameController.dispose();
    super.dispose();
  }

  Future<void> _loadMeta() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final results = await Future.wait([
        AttorneyFinancialReviewService.listInterestScenarios(
          caseId: widget.caseId,
        ),
        AttorneyFinancialReviewService.listFinancialReviews(
          caseId: widget.caseId,
        ),
      ]);
      if (!mounted) return;
      setState(() {
        _scenarios = results[0] as List<AttorneyInterestScenario>;
        _history = results[1] as List<AttorneyFinancialReviewSummary>;
        if (_selectedScenarioId == null) {
          for (final s in _scenarios) {
            if (s.isApproved) {
              _selectedScenarioId = s.scenarioId;
              break;
            }
          }
        }
      });
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _generate() async {
    setState(() {
      _busy = true;
      _error = null;
      _exportNote = null;
    });
    try {
      final ledger =
          await AttorneyFinancialReviewService.generateFinancialReview(
        caseId: widget.caseId,
        interestScenarioId: _selectedScenarioId,
      );
      if (!mounted) return;
      setState(() => _ledger = ledger);
      await _loadMeta();
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _saveScenario() async {
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      final rate = int.tryParse(_rateController.text.trim()) ?? 0;
      final grace = int.tryParse(_graceController.text.trim()) ?? 0;
      final saved =
          await AttorneyFinancialReviewService.configureInterestScenario(
        caseId: widget.caseId,
        name: _nameController.text.trim().isEmpty
            ? 'Interest scenario'
            : _nameController.text.trim(),
        status: _scenarioStatus,
        method: _method,
        annualRateBps: rate,
        gracePeriodDays: grace,
      );
      if (!mounted) return;
      setState(() => _selectedScenarioId = saved.scenarioId);
      await _loadMeta();
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _exportReport() async {
    final reviewId = _ledger?.reviewId;
    if (reviewId == null || reviewId.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
      _exportNote = null;
    });
    try {
      final art = await AttorneyFinancialReviewService.exportReviewReport(
        caseId: widget.caseId,
        reviewId: reviewId,
      );
      if (!mounted) return;
      setState(() {
        _exportNote =
            'Report manifest ${art['exportId'] ?? ''} saved. '
            'PDF bytes are not rendered server-side in Phase 5.';
      });
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _exportAffidavit() async {
    final reviewId = _ledger?.reviewId;
    if (reviewId == null || reviewId.isEmpty) return;
    setState(() {
      _busy = true;
      _error = null;
      _exportNote = null;
    });
    try {
      final art = await AttorneyFinancialReviewService.exportAffidavitWorksheet(
        caseId: widget.caseId,
        reviewId: reviewId,
      );
      if (!mounted) return;
      setState(() {
        _exportNote =
            'Affidavit worksheet ${art['exportId'] ?? ''} saved as structured '
            'manifest (pdfRendered: false).';
      });
    } catch (e) {
      if (mounted) setState(() => _error = _message(e));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  String _message(Object e) => e.toString().replaceFirst('Exception: ', '');

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    if (!flags.isEnabled(FeatureFlag.financialReviewEnabled)) {
      return const SizedBox.shrink();
    }

    if (!_startedLoad) {
      _startedLoad = true;
      WidgetsBinding.instance.addPostFrameCallback((_) => _loadMeta());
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
                    title: 'Financial review',
                    subtitle:
                        'Deterministic reimbursement ledger from existing '
                        'expense and payment references. Interest stays '
                        'not applied unless you attach an attorney-approved '
                        'scenario. Source records are never changed.',
                  ),
                ),
                IconButton(
                  tooltip: 'Refresh',
                  onPressed: _busy ? null : _loadMeta,
                  icon: _busy
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Icon(Icons.refresh_rounded, size: 20),
                ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              _ErrorBanner(message: _error!),
            ],
            const SizedBox(height: 16),
            _InterestScenarioSection(
              scenarios: _scenarios,
              selectedScenarioId: _selectedScenarioId,
              onSelect: (id) => setState(() => _selectedScenarioId = id),
              nameController: _nameController,
              rateController: _rateController,
              graceController: _graceController,
              method: _method,
              status: _scenarioStatus,
              onMethod: (v) => setState(() => _method = v),
              onStatus: (v) => setState(() => _scenarioStatus = v),
              onSave: _busy ? null : _saveScenario,
            ),
            const SizedBox(height: 14),
            Row(
              children: [
                FilledButton.icon(
                  onPressed: _busy ? null : _generate,
                  icon: const Icon(Icons.calculate_outlined, size: 18),
                  label: const Text('Generate ledger'),
                ),
                const SizedBox(width: 10),
                Text(
                  _selectedScenarioId == null
                      ? 'Interest: not applied'
                      : 'Scenario selected',
                  style: const TextStyle(fontSize: 12, color: _Palette.muted),
                ),
              ],
            ),
            if (_ledger != null) ...[
              const SizedBox(height: 16),
              _LedgerSection(ledger: _ledger!),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                runSpacing: 8,
                children: [
                  OutlinedButton.icon(
                    onPressed: _busy ? null : _exportReport,
                    icon: const Icon(Icons.description_outlined, size: 18),
                    label: const Text('Export report manifest'),
                  ),
                  OutlinedButton.icon(
                    onPressed: _busy ? null : _exportAffidavit,
                    icon: const Icon(Icons.article_outlined, size: 18),
                    label: const Text('Affidavit worksheet'),
                  ),
                ],
              ),
            ],
            if (_exportNote != null) ...[
              const SizedBox(height: 10),
              _InfoNote(text: _exportNote!),
            ],
            if (_history.isNotEmpty) ...[
              const SizedBox(height: 16),
              const _SectionTitle('Prior reviews'),
              const SizedBox(height: 8),
              ..._history.take(5).map(
                    (h) => Padding(
                      padding: const EdgeInsets.only(bottom: 6),
                      child: Text(
                        '${h.asOfDate} · ${h.lineCount} lines · '
                        '${formatMinorAsMajor(h.balanceMinor)} · '
                        'interest ${h.interestStatus}',
                        style: const TextStyle(
                          fontSize: 12.5,
                          color: _Palette.muted,
                        ),
                      ),
                    ),
                  ),
            ],
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Sections
// ---------------------------------------------------------------------------

class _InterestScenarioSection extends StatelessWidget {
  const _InterestScenarioSection({
    required this.scenarios,
    required this.selectedScenarioId,
    required this.onSelect,
    required this.nameController,
    required this.rateController,
    required this.graceController,
    required this.method,
    required this.status,
    required this.onMethod,
    required this.onStatus,
    required this.onSave,
  });

  final List<AttorneyInterestScenario> scenarios;
  final String? selectedScenarioId;
  final ValueChanged<String?> onSelect;
  final TextEditingController nameController;
  final TextEditingController rateController;
  final TextEditingController graceController;
  final String method;
  final String status;
  final ValueChanged<String> onMethod;
  final ValueChanged<String> onStatus;
  final VoidCallback? onSave;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _Palette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const _SectionTitle('Interest scenarios'),
          const SizedBox(height: 4),
          const Text(
            'Default status is not applied. Only approved structured rules '
            '(simple/compound, basis points, grace) can accrue interest.',
            style: TextStyle(fontSize: 12, height: 1.35, color: _Palette.muted),
          ),
          const SizedBox(height: 10),
          if (scenarios.isNotEmpty) ...[
            DropdownButtonFormField<String?>(
              value: selectedScenarioId,
              decoration: const InputDecoration(
                labelText: 'Apply scenario to next ledger',
                isDense: true,
                border: OutlineInputBorder(),
              ),
              items: [
                const DropdownMenuItem<String?>(
                  value: null,
                  child: Text('None (interest not applied)'),
                ),
                ...scenarios.map(
                  (s) => DropdownMenuItem<String?>(
                    value: s.scenarioId,
                    child: Text(
                      '${s.name} · ${s.rateLabel} · ${s.status}',
                      overflow: TextOverflow.ellipsis,
                    ),
                  ),
                ),
              ],
              onChanged: onSelect,
            ),
            const SizedBox(height: 12),
          ],
          TextField(
            controller: nameController,
            decoration: const InputDecoration(
              labelText: 'Scenario name',
              isDense: true,
              border: OutlineInputBorder(),
            ),
          ),
          const SizedBox(height: 8),
          Row(
            children: [
              Expanded(
                child: TextField(
                  controller: rateController,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(
                    labelText: 'Annual rate (bps)',
                    helperText: '500 = 5.00%',
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: TextField(
                  controller: graceController,
                  keyboardType: TextInputType.number,
                  inputFormatters: [FilteringTextInputFormatter.digitsOnly],
                  decoration: const InputDecoration(
                    labelText: 'Grace days',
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
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              SizedBox(
                width: 160,
                child: DropdownButtonFormField<String>(
                  value: method,
                  decoration: const InputDecoration(
                    labelText: 'Method',
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                  items: const [
                    DropdownMenuItem(value: 'simple', child: Text('Simple')),
                    DropdownMenuItem(
                      value: 'compound',
                      child: Text('Compound'),
                    ),
                  ],
                  onChanged: (v) {
                    if (v != null) onMethod(v);
                  },
                ),
              ),
              SizedBox(
                width: 180,
                child: DropdownButtonFormField<String>(
                  value: status,
                  decoration: const InputDecoration(
                    labelText: 'Status',
                    isDense: true,
                    border: OutlineInputBorder(),
                  ),
                  items: const [
                    DropdownMenuItem(
                      value: 'not_applied',
                      child: Text('Not applied'),
                    ),
                    DropdownMenuItem(
                      value: 'approved',
                      child: Text('Approved'),
                    ),
                    DropdownMenuItem(
                      value: 'disabled',
                      child: Text('Disabled'),
                    ),
                  ],
                  onChanged: (v) {
                    if (v != null) onStatus(v);
                  },
                ),
              ),
              FilledButton(
                onPressed: onSave,
                child: const Text('Save scenario'),
              ),
            ],
          ),
        ],
      ),
    );
  }
}

class _LedgerSection extends StatelessWidget {
  const _LedgerSection({required this.ledger});

  final AttorneyFinancialReviewLedger ledger;

  @override
  Widget build(BuildContext context) {
    final t = ledger.totals;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Row(
          children: [
            const Expanded(child: _SectionTitle('Financial review ledger')),
            _StatusChip(
              label: 'interest ${ledger.interestStatus}',
              tone: ledger.interestStatus == 'applied'
                  ? _ChipTone.warning
                  : _ChipTone.neutral,
            ),
          ],
        ),
        const SizedBox(height: 4),
        Text(
          'As of ${ledger.asOfDate} · ${ledger.calculationVersion}'
          '${ledger.idempotentReplay ? ' · replay' : ''}',
          style: const TextStyle(fontSize: 12, color: _Palette.muted),
        ),
        const SizedBox(height: 10),
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _KpiChip(
              label: 'Principal',
              value: formatMinorAsMajor(t.principalMinor, currency: ledger.currency),
            ),
            _KpiChip(
              label: 'Credits',
              value: formatMinorAsMajor(t.creditsMinor, currency: ledger.currency),
            ),
            _KpiChip(
              label: 'Payments',
              value: formatMinorAsMajor(t.paymentsMinor, currency: ledger.currency),
            ),
            _KpiChip(
              label: 'Interest',
              value: formatMinorAsMajor(t.interestMinor, currency: ledger.currency),
            ),
            _KpiChip(
              label: 'Balance',
              value: formatMinorAsMajor(t.balanceMinor, currency: ledger.currency),
              emphasize: true,
            ),
          ],
        ),
        const SizedBox(height: 12),
        ...ledger.lineItems.take(25).map((line) {
          return Container(
            width: double.infinity,
            margin: const EdgeInsets.only(bottom: 8),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(
              border: Border.all(color: _Palette.border),
              borderRadius: BorderRadius.circular(10),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  line.description,
                  style: const TextStyle(
                    fontSize: 13,
                    fontWeight: FontWeight.w600,
                    color: _Palette.title,
                  ),
                ),
                const SizedBox(height: 4),
                Text(
                  'Balance ${formatMinorAsMajor(line.balanceMinor)} · '
                  'paid ${formatMinorAsMajor(line.paymentsAllocatedMinor)} · '
                  'interest ${formatMinorAsMajor(line.interestMinor)} · '
                  '${line.daysOutstanding}d outstanding'
                  '${line.dueDateIso != null ? ' · due ${line.dueDateIso}' : ''}',
                  style: const TextStyle(
                    fontSize: 12,
                    height: 1.35,
                    color: _Palette.muted,
                  ),
                ),
              ],
            ),
          );
        }),
        if (ledger.lineItems.length > 25)
          Text(
            '+ ${ledger.lineItems.length - 25} more line items in export',
            style: const TextStyle(fontSize: 12, color: _Palette.muted),
          ),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Shared chrome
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

class _KpiChip extends StatelessWidget {
  const _KpiChip({
    required this.label,
    required this.value,
    this.emphasize = false,
  });

  final String label;
  final String value;
  final bool emphasize;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: emphasize ? _Palette.infoBg : _Palette.chipBg,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(
          color: emphasize ? _Palette.infoBorder : _Palette.border,
        ),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: const TextStyle(fontSize: 11, color: _Palette.muted),
          ),
          const SizedBox(height: 2),
          Text(
            value,
            style: TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w700,
              color: emphasize ? _Palette.info : _Palette.title,
            ),
          ),
        ],
      ),
    );
  }
}

enum _ChipTone { neutral, warning, success }

class _StatusChip extends StatelessWidget {
  const _StatusChip({required this.label, required this.tone});
  final String label;
  final _ChipTone tone;

  @override
  Widget build(BuildContext context) {
    final Color fg;
    final Color bg;
    switch (tone) {
      case _ChipTone.warning:
        fg = _Palette.warning;
        bg = const Color(0xfffff7ed);
      case _ChipTone.success:
        fg = _Palette.success;
        bg = const Color(0xffecfdf5);
      case _ChipTone.neutral:
        fg = _Palette.muted;
        bg = _Palette.chipBg;
    }
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: bg,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: _Palette.border),
      ),
      child: Text(
        label,
        style: TextStyle(fontSize: 11, fontWeight: FontWeight.w600, color: fg),
      ),
    );
  }
}

class _ErrorBanner extends StatelessWidget {
  const _ErrorBanner({required this.message});
  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: const Color(0xfffef2f2),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: const Color(0xfffecaca)),
      ),
      child: Text(
        message,
        style: const TextStyle(fontSize: 12.5, color: Color(0xffb91c1c)),
      ),
    );
  }
}

class _InfoNote extends StatelessWidget {
  const _InfoNote({required this.text});
  final String text;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: _Palette.infoBg,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: _Palette.infoBorder),
      ),
      child: Text(
        text,
        style: const TextStyle(fontSize: 12.5, color: _Palette.info),
      ),
    );
  }
}
