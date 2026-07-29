import 'dart:async';

import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../models/child_model.dart';
import '../../services/attorney_bookmarks_service.dart';
import '../../services/attorney_case_priority.dart';
import '../../services/attorney_case_status_service.dart';
import '../../services/attorney_private_notes_service.dart';
import '../../services/attorney_ryno_service.dart';
import '../../config/feature_flags.dart';
import '../../services/attorney_case_review_service.dart';
import '../../services/case_court_caption_service.dart';
import '../../services/child_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'attorney_analytics_panel.dart';
import 'attorney_custodian_panel.dart';
import 'attorney_decision_log_panel.dart';
import 'attorney_deposition_panel.dart';
import 'attorney_evidence_folders_panel.dart';
import 'attorney_evidence_integrity_panel.dart';
import 'attorney_exhibit_builder_panel.dart';
import 'attorney_financial_review_panel.dart';
import 'attorney_jurisdictional_panel.dart';
import 'attorney_what_changed_sheet.dart';
import '../attorney_missed_exchanges_screen.dart';
import '../attorney_unpaid_expenses_screen.dart';
import '../case_unified_timeline_screen.dart';
import '../conversation_thread_screen.dart';
import '../finance/finance_nav.dart';
import '../legal_export_center_screen.dart';
import 'attorney_court_packet_sheet.dart';
import 'attorney_evidence_search_sheet.dart';
import 'attorney_export_case_sheet.dart';
import 'attorney_hearing_prep_sheet.dart';
import 'attorney_priority_badge.dart';

/// Case OS Dashboard — counsel home for one matter (hours-saving ops surface).
class CaseOsDashboardTab extends StatefulWidget {
  const CaseOsDashboardTab({
    super.key,
    required this.caseId,
    this.onOpenTab,
  });

  final String caseId;

  /// Optional: switch parent TabController (0=Dashboard,1=Timeline,...)
  final void Function(int tabIndex)? onOpenTab;

  @override
  State<CaseOsDashboardTab> createState() => _CaseOsDashboardTabState();
}

class _CaseOsDashboardTabState extends State<CaseOsDashboardTab> {
  bool _briefLoading = false;
  String? _briefPreview;
  String? _briefError;
  final _noteController = TextEditingController();
  bool _noteBusy = false;

  @override
  void dispose() {
    _noteController.dispose();
    super.dispose();
  }

  Future<void> _loadBrief() async {
    if (_briefLoading) return;
    setState(() {
      _briefLoading = true;
      _briefError = null;
    });
    try {
      final brief =
          await AttorneyRynoService.getCaseBrief(caseId: widget.caseId);
      if (!mounted) return;
      final preview = brief.briefText.length > 1200
          ? '${brief.briefText.substring(0, 1200)}…'
          : brief.briefText;
      setState(() => _briefPreview = preview);
    } catch (e) {
      if (!mounted) return;
      setState(() => _briefError = e.toString());
    } finally {
      if (mounted) setState(() => _briefLoading = false);
    }
  }

  Future<void> _addNote() async {
    final body = _noteController.text.trim();
    if (body.isEmpty || _noteBusy) return;
    setState(() => _noteBusy = true);
    try {
      await AttorneyPrivateNotesService.addNote(
        caseId: widget.caseId,
        body: body,
      );
      _noteController.clear();
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not save note: $e')),
      );
    } finally {
      if (mounted) setState(() => _noteBusy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<AttorneyCaseStatus>(
      stream: AttorneyCaseStatusService.watch(widget.caseId),
      builder: (context, stSnap) {
        final status = stSnap.data;
        return ListView(
          padding: const EdgeInsets.fromLTRB(16, 14, 16, 28),
          children: [
            Row(
              children: [
                Text('Matter overview', style: PLDesign.sectionTitle.copyWith(fontSize: 18)),
                const Spacer(),
                if (status != null)
                  AttorneyPriorityBadge(priority: status.priority, compact: true),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              'Prepare for hearings faster — Ryno cites documented records only.',
              style: PLDesign.caption.copyWith(height: 1.35),
            ),
            const SizedBox(height: 12),
            StreamBuilder<List<ChildModel>>(
              stream: ChildService.watchChildren(widget.caseId),
              builder: (context, childSnap) {
                final names = (childSnap.data ?? const <ChildModel>[])
                    .map((c) => c.name.trim())
                    .where((n) => n.isNotEmpty)
                    .toList();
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
                      Text(
                        'Children involved',
                        style: PLDesign.sectionTitle.copyWith(fontSize: 14),
                      ),
                      const SizedBox(height: 6),
                      if (names.isEmpty)
                        Text(
                          childSnap.connectionState == ConnectionState.waiting
                              ? 'Loading…'
                              : 'No children listed on this matter yet.',
                          style: PLDesign.caption,
                        )
                      else
                        Text(
                          names.join(' · '),
                          style: PLDesign.body.copyWith(
                            fontWeight: FontWeight.w600,
                            height: 1.35,
                          ),
                        ),
                    ],
                  ),
                );
              },
            ),
            const SizedBox(height: 14),
            _CourtCaptionCard(caseId: widget.caseId),
            const SizedBox(height: 14),
            if (status != null) _kpiRow(status),
            const SizedBox(height: 14),
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.attorneyWhatChanged))
              _WhatChangedCard(caseId: widget.caseId),
            const SizedBox(height: 14),
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.evidenceIntegrityEnabled))
              _LazyCaseOsPanel(
                title: 'Evidence integrity',
                child: AttorneyEvidenceIntegrityPanel(caseId: widget.caseId),
              ),
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.attorneyExhibitBuilder)) ...[
              const SizedBox(height: 14),
              _LazyCaseOsPanel(
                title: 'Exhibit builder',
                child: AttorneyExhibitBuilderPanel(caseId: widget.caseId),
              ),
            ],
            const SizedBox(height: 14),
            _LazyCaseOsPanel(
              title: 'Evidence folders',
              child: AttorneyEvidenceFoldersPanel(caseId: widget.caseId),
            ),
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.attorneyAnalyticsEnabled)) ...[
              const SizedBox(height: 14),
              _LazyCaseOsPanel(
                title: 'Analytics',
                child: AttorneyAnalyticsPanel(caseId: widget.caseId),
              ),
            ],
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.attorneyDecisionLogEnabled) ||
                FeatureFlagsService.instance.flags
                    .isEnabled(FeatureFlag.jointDecisionLogEnabled)) ...[
              const SizedBox(height: 14),
              _LazyCaseOsPanel(
                title: 'Decision log',
                child: AttorneyDecisionLogPanel(caseId: widget.caseId),
              ),
            ],
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.financialReviewEnabled)) ...[
              const SizedBox(height: 14),
              _LazyCaseOsPanel(
                title: 'Financial review',
                child: AttorneyFinancialReviewPanel(caseId: widget.caseId),
              ),
            ],
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.depositionPreparationEnabled)) ...[
              const SizedBox(height: 14),
              _LazyCaseOsPanel(
                title: 'Deposition prep',
                child: AttorneyDepositionPanel(caseId: widget.caseId),
              ),
            ],
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.jurisdictionalRulesCenterEnabled)) ...[
              const SizedBox(height: 14),
              _LazyCaseOsPanel(
                title: 'Jurisdictional tools',
                child: AttorneyJurisdictionalPanel(caseId: widget.caseId),
              ),
            ],
            if (FeatureFlagsService.instance.flags
                .isEnabled(FeatureFlag.custodianCertificationWorkflowEnabled)) ...[
              const SizedBox(height: 14),
              _LazyCaseOsPanel(
                title: 'Custodian packages',
                child: AttorneyCustodianPanel(caseId: widget.caseId),
              ),
            ],
            const SizedBox(height: 16),
            Text(
              'Prepare for hearing',
              style: PLDesign.sectionTitle.copyWith(fontSize: 15),
            ),
            const SizedBox(height: 6),
            Text(
              'Build a brief, gather exhibits, and export a court-ready package in minutes.',
              style: PLDesign.caption.copyWith(height: 1.35),
            ),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _ActionChip(
                  icon: Icons.auto_awesome,
                  label: 'Hearing prep (Ryno)',
                  onTap: () => AttorneyHearingPrepSheet.open(
                    context,
                    caseId: widget.caseId,
                  ),
                ),
                _ActionChip(
                  icon: Icons.notes_outlined,
                  label: 'Ryno case brief',
                  onTap: _loadBrief,
                ),
                _ActionChip(
                  icon: Icons.search_rounded,
                  label: 'Evidence search',
                  onTap: () => AttorneyEvidenceSearchSheet.open(
                    context,
                    caseId: widget.caseId,
                  ),
                ),
                _ActionChip(
                  icon: Icons.gavel_outlined,
                  label: 'Court package',
                  onTap: () => AttorneyCourtPacketSheet.open(
                    context,
                    caseId: widget.caseId,
                  ),
                ),
                _ActionChip(
                  icon: Icons.picture_as_pdf_outlined,
                  label: 'Hearing export',
                  onTap: () => showAttorneyExportCaseSheet(
                    context,
                    caseId: widget.caseId,
                  ),
                ),
                _ActionChip(
                  icon: Icons.folder_special_outlined,
                  label: 'Export center',
                  onTap: () => Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => const LegalExportCenterScreen(),
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 16),
            Text('Counsel actions', style: PLDesign.sectionTitle.copyWith(fontSize: 15)),
            const SizedBox(height: 8),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                _ActionChip(
                  icon: Icons.timeline_outlined,
                  label: 'Full timeline',
                  onTap: () {
                    if (widget.onOpenTab != null) {
                      widget.onOpenTab!(1);
                      return;
                    }
                    Navigator.push<void>(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => CaseUnifiedTimelineScreen(
                          caseId: widget.caseId,
                        ),
                      ),
                    );
                  },
                ),
                _ActionChip(
                  icon: Icons.chat_bubble_outline,
                  label: 'Messages',
                  onTap: () => widget.onOpenTab?.call(2),
                ),
                _ActionChip(
                  icon: Icons.description_outlined,
                  label: 'Documents',
                  onTap: () => widget.onOpenTab?.call(3),
                ),
              ],
            ),
            if (_briefLoading) ...[
              const SizedBox(height: 12),
              const LinearProgressIndicator(),
            ],
            if (_briefError != null) ...[
              const SizedBox(height: 10),
              Text(
                _briefError!,
                style: PLDesign.caption.copyWith(color: PLDesign.danger),
              ),
            ],
            if (_briefPreview != null) ...[
              const SizedBox(height: 12),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(12),
                decoration: BoxDecoration(
                  color: PLDesign.card,
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(color: PLDesign.border),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      'Grounded case brief (documented records)',
                      style: PLDesign.caption.copyWith(
                        fontWeight: FontWeight.w700,
                        color: PLDesign.primary,
                      ),
                    ),
                    const SizedBox(height: 8),
                    SelectableText(
                      _briefPreview!,
                      style: PLDesign.caption.copyWith(height: 1.4),
                    ),
                  ],
                ),
              ),
            ],
            const SizedBox(height: 18),
            Text('Review queues', style: PLDesign.sectionTitle.copyWith(fontSize: 15)),
            const SizedBox(height: 8),
            _QueueTile(
              icon: Icons.payments_outlined,
              title: 'Expense & payment review',
              subtitle: status == null
                  ? 'Open shared ledger (read-only for counsel)'
                  : '${status.unpaidExpenseCount} unpaid · open ledger',
              onTap: () => Navigator.push<void>(
                context,
                MaterialPageRoute<void>(
                  builder: (_) => AttorneyUnpaidExpensesScreen(
                    caseId: widget.caseId,
                  ),
                ),
              ),
            ),
            _QueueTile(
              icon: Icons.receipt_long_outlined,
              title: 'Full expense ledger',
              subtitle: 'All reimbursements for this matter',
              onTap: () => unawaited(FinanceNav.openExpensesHub(context)),
            ),
            _QueueTile(
              icon: Icons.swap_horiz_rounded,
              title: 'Missed exchanges',
              subtitle: status == null
                  ? 'Review documented non-completions'
                  : '${status.missedExchangeCount} missed in recent window',
              onTap: () => Navigator.push<void>(
                context,
                MaterialPageRoute<void>(
                  builder: (_) =>
                      AttorneyMissedExchangesScreen(caseId: widget.caseId),
                ),
              ),
            ),
            _QueueTile(
              icon: Icons.timeline_rounded,
              title: 'Timeline evidence',
              subtitle: 'Mark exhibits · export selections',
              onTap: () {
                if (widget.onOpenTab != null) {
                  widget.onOpenTab!(1);
                } else {
                  Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => CaseUnifiedTimelineScreen(
                        caseId: widget.caseId,
                      ),
                    ),
                  );
                }
              },
            ),
            _QueueTile(
              icon: Icons.forum_outlined,
              title: 'Messages',
              subtitle: status != null && status.flaggedMessageCount > 0
                  ? '${status.flaggedMessageCount} flagged recently'
                  : 'Open matter thread',
              onTap: () {
                if (widget.onOpenTab != null) {
                  widget.onOpenTab!(2);
                } else {
                  Navigator.push<void>(
                    context,
                    MaterialPageRoute<void>(
                      builder: (_) => ConversationThreadScreen(
                        title: 'Messages',
                        caseId: widget.caseId,
                      ),
                    ),
                  );
                }
              },
            ),
            const SizedBox(height: 18),
            Text(
              'Private attorney notes',
              style: PLDesign.sectionTitle.copyWith(fontSize: 15),
            ),
            const SizedBox(height: 4),
            Text(
              'Work product — visible only to your account, not co-parents.',
              style: PLDesign.caption,
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _noteController,
              maxLines: 3,
              decoration: const InputDecoration(
                hintText: 'Add a private note for this matter…',
              ),
            ),
            const SizedBox(height: 8),
            Align(
              alignment: Alignment.centerRight,
              child: FilledButton(
                onPressed: _noteBusy ? null : _addNote,
                child: const Text('Save note'),
              ),
            ),
            const SizedBox(height: 10),
            StreamBuilder<List<AttorneyPrivateNote>>(
              stream: AttorneyPrivateNotesService.watchForCase(widget.caseId),
              builder: (context, noteSnap) {
                final notes = noteSnap.data ?? const [];
                if (notes.isEmpty) {
                  return Text(
                    'No private notes yet.',
                    style: PLDesign.caption,
                  );
                }
                return Column(
                  children: notes.take(8).map((n) {
                    return Container(
                      width: double.infinity,
                      margin: const EdgeInsets.only(bottom: 8),
                      padding: const EdgeInsets.all(12),
                      decoration: BoxDecoration(
                        color: PLDesign.card,
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: PLDesign.border),
                      ),
                      child: Column(
                        crossAxisAlignment: CrossAxisAlignment.start,
                        children: [
                          Text(
                            DateFormat.yMMMd().add_jm().format(n.updatedAt),
                            style: PLDesign.caption.copyWith(
                              color: PLDesign.textMuted,
                              fontSize: 11,
                            ),
                          ),
                          const SizedBox(height: 4),
                          Text(n.body, style: PLDesign.body.copyWith(fontSize: 14)),
                          Align(
                            alignment: Alignment.centerRight,
                            child: TextButton(
                              onPressed: () =>
                                  AttorneyPrivateNotesService.deleteNote(n.id),
                              child: Text(
                                'Delete',
                                style: PLDesign.caption
                                    .copyWith(color: PLDesign.danger),
                              ),
                            ),
                          ),
                        ],
                      ),
                    );
                  }).toList(),
                );
              },
            ),
            const SizedBox(height: 16),
            Text('Bookmarks', style: PLDesign.sectionTitle.copyWith(fontSize: 15)),
            const SizedBox(height: 6),
            StreamBuilder<List<AttorneyBookmark>>(
              stream: AttorneyBookmarksService.watchForCase(widget.caseId),
              builder: (context, bmSnap) {
                final marks = bmSnap.data ?? const [];
                if (marks.isEmpty) {
                  return Text(
                    'Bookmark messages from Evidence search (long-press citation) — coming next; '
                    'timeline evidence flags remain the primary exhibit path.',
                    style: PLDesign.caption.copyWith(height: 1.35),
                  );
                }
                return Column(
                  children: marks.map((b) {
                    return ListTile(
                      contentPadding: EdgeInsets.zero,
                      dense: true,
                      leading: const Icon(Icons.bookmark_outline,
                          color: PLDesign.primary),
                      title: Text(b.label, style: PLDesign.body.copyWith(fontSize: 14)),
                      subtitle: Text(
                        '${b.targetType} · ${b.targetId}',
                        style: PLDesign.caption,
                      ),
                      trailing: IconButton(
                        icon: const Icon(Icons.close, size: 18),
                        onPressed: () => AttorneyBookmarksService.remove(b.id),
                      ),
                    );
                  }).toList(),
                );
              },
            ),
          ],
        );
      },
    );
  }

  Widget _kpiRow(AttorneyCaseStatus status) {
    final df = status.lastActivityAt != null
        ? DateFormat.MMMd().add_jm().format(status.lastActivityAt!)
        : '—';
    return Wrap(
      spacing: 8,
      runSpacing: 8,
      children: [
        _KpiChip(
          label: 'Health',
          value: status.healthScore.round().toString(),
          color: PLDesign.success,
        ),
        _KpiChip(
          label: 'Unpaid',
          value: '${status.unpaidExpenseCount}',
          color: PLDesign.warning,
        ),
        _KpiChip(
          label: 'Missed',
          value: '${status.missedExchangeCount}',
          color: PLDesign.danger,
        ),
        _KpiChip(
          label: 'Flagged',
          value: '${status.flaggedMessageCount}',
          color: PLDesign.info,
        ),
        _KpiChip(
          label: 'Activity',
          value: df,
          color: PLDesign.textMuted,
        ),
      ],
    );
  }
}

class _KpiChip extends StatelessWidget {
  const _KpiChip({
    required this.label,
    required this.value,
    required this.color,
  });

  final String label;
  final String value;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: color.withValues(alpha: 0.35)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label,
            style: PLDesign.caption.copyWith(fontSize: 10, color: color),
          ),
          Text(
            value,
            style: PLDesign.body.copyWith(
              fontWeight: FontWeight.w700,
              fontSize: 13,
            ),
          ),
        ],
      ),
    );
  }
}

class _ActionChip extends StatelessWidget {
  const _ActionChip({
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
      avatar: Icon(icon, size: 16, color: PLDesign.primary),
      label: Text(label),
      onPressed: onTap,
    );
  }
}

class _QueueTile extends StatelessWidget {
  const _QueueTile({
    required this.icon,
    required this.title,
    required this.subtitle,
    required this.onTap,
  });

  final IconData icon;
  final String title;
  final String subtitle;
  final VoidCallback onTap;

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
          child: Padding(
            padding: const EdgeInsets.all(12),
            child: Row(
              children: [
                Icon(icon, color: PLDesign.premiumGold),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        title,
                        style: PLDesign.body.copyWith(
                          fontWeight: FontWeight.w600,
                          fontSize: 14,
                        ),
                      ),
                      Text(subtitle, style: PLDesign.caption),
                    ],
                  ),
                ),
                const Icon(Icons.chevron_right, color: PLDesign.textMuted),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _WhatChangedCard extends StatelessWidget {
  const _WhatChangedCard({required this.caseId});

  final String caseId;

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    return StreamBuilder<AttorneyCaseReviewState>(
      stream: AttorneyCaseReviewService.watch(caseId),
      builder: (context, snap) {
        final review = snap.data;
        final last = review?.lastReviewedAt;
        final subtitle = last == null
            ? 'See new messages, expenses, and documents for your account.'
            : 'Last reviewed for you — tap to refresh the delta.';
        return Material(
          color: PLDesign.card,
          borderRadius: BorderRadius.circular(14),
          child: InkWell(
            borderRadius: BorderRadius.circular(14),
            onTap: () => AttorneyWhatChangedSheet.open(
              context,
              caseId: caseId,
            ),
            child: Padding(
              padding: const EdgeInsets.all(14),
              child: Row(
                children: [
                  Icon(Icons.update_rounded, color: PLDesign.premiumGold),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Text(
                          'What changed?',
                          style: PLDesign.body.copyWith(
                            fontWeight: FontWeight.w600,
                            fontSize: 14,
                          ),
                        ),
                        Text(subtitle, style: PLDesign.caption),
                      ],
                    ),
                  ),
                  const Icon(Icons.chevron_right, color: PLDesign.textMuted),
                ],
              ),
            ),
          ),
        );
      },
    );
  }
}

/// Court-facing case number / caption used on counsel PDFs (never Firestore IDs).
class _CourtCaptionCard extends StatelessWidget {
  const _CourtCaptionCard({required this.caseId});

  final String caseId;

  Future<void> _edit(BuildContext context, CaseCourtCaption current) async {
    final numberCtrl = TextEditingController(text: current.courtCaseNumber);
    final captionCtrl = TextEditingController(text: current.courtCaption);
    final venueCtrl = TextEditingController(text: current.courtVenue);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Court case information'),
        content: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Appears on counsel PDFs instead of any internal system ID.',
                style: PLDesign.caption.copyWith(height: 1.35),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: numberCtrl,
                decoration: const InputDecoration(
                  labelText: 'Court case number',
                  hintText: 'e.g. 2024-DR-001234',
                ),
                textCapitalization: TextCapitalization.characters,
              ),
              const SizedBox(height: 10),
              TextField(
                controller: captionCtrl,
                decoration: const InputDecoration(
                  labelText: 'Caption (optional)',
                  hintText: 'e.g. In re Marriage of Momsen',
                ),
                textCapitalization: TextCapitalization.sentences,
              ),
              const SizedBox(height: 10),
              TextField(
                controller: venueCtrl,
                decoration: const InputDecoration(
                  labelText: 'Venue (optional)',
                  hintText: 'e.g. Circuit Court of Cook County',
                ),
                textCapitalization: TextCapitalization.words,
              ),
            ],
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    final number = numberCtrl.text;
    final caption = captionCtrl.text;
    final venue = venueCtrl.text;
    numberCtrl.dispose();
    captionCtrl.dispose();
    venueCtrl.dispose();
    if (ok != true || !context.mounted) return;
    try {
      await CaseCourtCaptionService.save(
        caseId: caseId,
        courtCaseNumber: number,
        courtCaption: caption,
        courtVenue: venue,
      );
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Court case information saved.')),
      );
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Could not save: $e')),
      );
    }
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<CaseCourtCaption>(
      stream: CaseCourtCaptionService.watch(caseId),
      builder: (context, snap) {
        final cap = snap.data ?? const CaseCourtCaption();
        final hasNumber = cap.hasCourtCaseNumber;
        return Container(
          width: double.infinity,
          padding: const EdgeInsets.all(14),
          decoration: BoxDecoration(
            color: PLDesign.card,
            borderRadius: BorderRadius.circular(14),
            border: Border.all(
              color: hasNumber ? PLDesign.border : PLDesign.premiumGold.withValues(alpha: 0.55),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  Expanded(
                    child: Text(
                      'Court case information',
                      style: PLDesign.sectionTitle.copyWith(fontSize: 14),
                    ),
                  ),
                  TextButton(
                    onPressed: () => _edit(context, cap),
                    child: Text(hasNumber ? 'Edit' : 'Add'),
                  ),
                ],
              ),
              const SizedBox(height: 4),
              Text(
                hasNumber
                    ? 'Court case no.: ${cap.courtCaseNumber}'
                    : 'Add the court case number so PDFs show your docket info — not an internal ID.',
                style: PLDesign.body.copyWith(
                  fontWeight: hasNumber ? FontWeight.w600 : FontWeight.w400,
                  height: 1.35,
                ),
              ),
              if (cap.courtCaption.trim().isNotEmpty) ...[
                const SizedBox(height: 4),
                Text('Caption: ${cap.courtCaption}', style: PLDesign.caption),
              ],
              if (cap.courtVenue.trim().isNotEmpty) ...[
                const SizedBox(height: 2),
                Text('Venue: ${cap.courtVenue}', style: PLDesign.caption),
              ],
            ],
          ),
        );
      },
    );
  }
}

/// Expands on demand so Case OS primary content paints before heavy panels fetch.
class _LazyCaseOsPanel extends StatefulWidget {
  const _LazyCaseOsPanel({required this.title, required this.child});

  final String title;
  final Widget child;

  @override
  State<_LazyCaseOsPanel> createState() => _LazyCaseOsPanelState();
}

class _LazyCaseOsPanelState extends State<_LazyCaseOsPanel>
    with AutomaticKeepAliveClientMixin {
  bool _expanded = false;

  @override
  bool get wantKeepAlive => _expanded;

  @override
  Widget build(BuildContext context) {
    super.build(context);
    return Material(
      color: PLDesign.card,
      borderRadius: BorderRadius.circular(14),
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          initiallyExpanded: false,
          onExpansionChanged: (v) => setState(() => _expanded = v),
          title: Text(
            widget.title,
            style: PLDesign.sectionTitle.copyWith(fontSize: 14),
          ),
          subtitle: Text(
            _expanded ? 'Loaded' : 'Tap to load',
            style: PLDesign.caption,
          ),
          children: [
            if (_expanded)
              Padding(
                padding: const EdgeInsets.fromLTRB(8, 0, 8, 12),
                child: widget.child,
              ),
          ],
        ),
      ),
    );
  }
}
