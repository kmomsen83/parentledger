import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_custodian_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

// ---------------------------------------------------------------------------
// Light institutional counsel-portal palette (matches attorney_analytics_panel
// / attorney_decision_log_panel).
// ---------------------------------------------------------------------------

class _Palette {
  static const card = Colors.white;
  static const border = Color(0xffe2e8f0);
  static const title = Color(0xff0f172a);
  static const muted = Color(0xff64748b);
  static const success = Color(0xff059669);
  static const successBg = Color(0xffecfdf5);
  static const warning = Color(0xffb45309);
  static const warningBg = Color(0xfffffbeb);
  static const danger = Color(0xffb91c1c);
  static const dangerBg = Color(0xfffef2f2);
  static const info = Color(0xff1d4ed8);
  static const chipBg = Color(0xfff8fafc);
}

/// Custodian Certification Workflow panel for one matter (Phase 9,
/// flag-gated, default OFF).
///
/// Every package is labeled explicitly as an UNSIGNED DRAFT until an
/// e-signature provider (none configured) records a signature. The server
/// enforces all role checks; this panel only surfaces actions and safe
/// error messages.
class AttorneyCustodianPanel extends StatefulWidget {
  const AttorneyCustodianPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyCustodianPanel> createState() => _AttorneyCustodianPanelState();
}

class _AttorneyCustodianPanelState extends State<AttorneyCustodianPanel> {
  bool _busy = false;
  bool _loaded = false;
  String? _error;
  List<CustodianPackage> _packages = const [];
  CustodianPackageDetail? _detail;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } catch (e) {
      if (!mounted) return;
      setState(() => _error = e.toString().replaceFirst('Exception: ', ''));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _refresh() => _run(() async {
        final packages =
            await AttorneyCustodianService.listPackages(caseId: widget.caseId);
        if (!mounted) return;
        setState(() {
          _packages = packages;
          _loaded = true;
          if (_detail != null) {
            final stillThere =
                packages.any((p) => p.id == _detail!.package.id);
            if (!stillThere) _detail = null;
          }
        });
        if (_detail != null) {
          final detail = await AttorneyCustodianService.getPackage(
            caseId: widget.caseId,
            packageId: _detail!.package.id,
          );
          if (mounted) setState(() => _detail = detail);
        }
      });

  Future<void> _openDetail(CustodianPackage pkg) => _run(() async {
        final detail = await AttorneyCustodianService.getPackage(
          caseId: widget.caseId,
          packageId: pkg.id,
        );
        if (mounted) setState(() => _detail = detail);
      });

  Future<void> _generateDraft() async {
    List<CustodianTemplate> templates = const [];
    try {
      templates = await AttorneyCustodianService.listTemplates();
    } catch (_) {
      // Template list failure falls back to the built-in default id.
    }
    if (!mounted) return;
    final result = await showDialog<_DraftRequest>(
      context: context,
      builder: (ctx) => _GenerateDraftDialog(
        templates: templates.where((t) => t.isApproved).toList(),
        packages: _packages,
      ),
    );
    if (result == null) return;
    await _run(() async {
      await AttorneyCustodianService.generateDraft(
        caseId: widget.caseId,
        manifestId: result.manifestId,
        checkpointIds: result.checkpointIds,
        templateId: result.templateId,
        supersedesPackageId: result.supersedesPackageId,
      );
    });
    await _refresh();
  }

  Future<void> _actionWithNote({
    required String title,
    required String actionLabel,
    required bool noteRequired,
    required Future<void> Function(String note) action,
  }) async {
    final note = await showDialog<String>(
      context: context,
      builder: (ctx) => _NoteDialog(
        title: title,
        actionLabel: actionLabel,
        noteRequired: noteRequired,
      ),
    );
    if (note == null) return;
    await _run(() => action(note));
    await _refresh();
  }

  Future<void> _approveForSignature(CustodianPackage pkg) async {
    final confirmed = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Approve for signature'),
        content: const Text(
          'You are explicitly approving this package to proceed to the '
          'signature step. The package remains UNSIGNED until a signature '
          'is recorded by a configured e-signature provider. Approval does '
          'not execute the declaration and does not guarantee admissibility '
          'or self-authentication.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Approve (stays unsigned)'),
          ),
        ],
      ),
    );
    if (confirmed != true) return;
    await _run(() async {
      await AttorneyCustodianService.approveForSignature(
        caseId: widget.caseId,
        packageId: pkg.id,
        expectedRevision: pkg.revision,
      );
    });
    await _refresh();
  }

  Future<void> _initiateSignature(CustodianPackage pkg) async {
    await _run(() async {
      await AttorneyCustodianService.initiateSignature(
        caseId: widget.caseId,
        packageId: pkg.id,
      );
    });
    await _refresh();
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    if (!flags.isEnabled(FeatureFlag.custodianCertificationWorkflowEnabled)) {
      return const SizedBox.shrink();
    }
    if (!_loaded && !_busy && _error == null) {
      WidgetsBinding.instance.addPostFrameCallback((_) => _refresh());
    }

    return CounselLightSurface(
      child: Container(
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
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            _header(),
            const SizedBox(height: 8),
            if (_error != null) _errorBanner(_error!),
            if (_busy) const LinearProgressIndicator(minHeight: 2),
            const SizedBox(height: 8),
            if (_loaded && _packages.isEmpty && !_busy) _emptyState(),
            ..._packages.map(_packageCard),
            if (_detail != null) ...[
              const SizedBox(height: 12),
              _detailCard(_detail!),
            ],
            const SizedBox(height: 12),
            _disclaimerFooter(),
          ],
        ),
      ),
    );
  }

  Widget _header() {
    return Row(
      children: [
        const Icon(Icons.verified_user_outlined, color: _Palette.info),
        const SizedBox(width: 8),
        const Expanded(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'Custodian certification',
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.w700,
                  color: _Palette.title,
                ),
              ),
              Text(
                'Evidence authentication support packages — drafts stay '
                'unsigned until a custodian reviews, approves, and signs.',
                style: TextStyle(fontSize: 12, color: _Palette.muted),
              ),
            ],
          ),
        ),
        IconButton(
          tooltip: 'Refresh',
          onPressed: _busy ? null : _refresh,
          icon: const Icon(Icons.refresh, color: _Palette.muted),
        ),
        FilledButton.icon(
          onPressed: _busy ? null : _generateDraft,
          icon: const Icon(Icons.note_add_outlined, size: 18),
          label: const Text('Generate draft'),
        ),
      ],
    );
  }

  Widget _emptyState() {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(16),
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _Palette.border),
      ),
      child: const Text(
        'No certification packages yet. Generate a draft from an existing '
        'evidence manifest to begin the custodian review workflow.',
        style: TextStyle(fontSize: 13, color: _Palette.muted),
      ),
    );
  }

  Widget _packageCard(CustodianPackage pkg) {
    final selected = _detail?.package.id == pkg.id;
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: InkWell(
        borderRadius: BorderRadius.circular(12),
        onTap: _busy ? null : () => _openDetail(pkg),
        child: Container(
          width: double.infinity,
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            color: selected ? _Palette.chipBg : _Palette.card,
            borderRadius: BorderRadius.circular(12),
            border: Border.all(
              color: selected ? _Palette.info : _Palette.border,
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                children: [
                  _executionBadge(pkg),
                  const SizedBox(width: 8),
                  _statusChip(pkg.status),
                  const Spacer(),
                  Text(
                    _formatDate(pkg.createdAt),
                    style:
                        const TextStyle(fontSize: 11, color: _Palette.muted),
                  ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                'Package ${pkg.id} — manifest ${pkg.manifestId} '
                '(${pkg.manifestEntryCount} entries, '
                '${pkg.checkpointCount} checkpoint(s)) · rev ${pkg.revision}',
                style: const TextStyle(fontSize: 12, color: _Palette.title),
              ),
              if (pkg.verificationValid == false)
                const Padding(
                  padding: EdgeInsets.only(top: 4),
                  child: Text(
                    'Verification reported INVALID at generation time.',
                    style: TextStyle(
                      fontSize: 12,
                      color: _Palette.danger,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
            ],
          ),
        ),
      ),
    );
  }

  Widget _detailCard(CustodianPackageDetail detail) {
    final pkg = detail.package;
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _Palette.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              _executionBadge(pkg),
              const SizedBox(width: 8),
              _statusChip(pkg.status),
              const Spacer(),
              IconButton(
                tooltip: 'Close details',
                onPressed: () => setState(() => _detail = null),
                icon: const Icon(Icons.close, size: 18, color: _Palette.muted),
              ),
            ],
          ),
          const SizedBox(height: 8),
          _actionRow(pkg),
          const SizedBox(height: 12),
          if (pkg.rejectionReason != null)
            _reasonBox('Rejection reason', pkg.rejectionReason!),
          if (pkg.revocationReason != null)
            _reasonBox('Revocation reason', pkg.revocationReason!),
          _sectionTitle('Declaration draft'),
          _bodyBox(pkg.declarationBody),
          if (pkg.unfilledPlaceholders.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(top: 6),
              child: Text(
                'Left blank for the custodian: '
                '${pkg.unfilledPlaceholders.join(', ')}',
                style:
                    const TextStyle(fontSize: 12, color: _Palette.warning),
              ),
            ),
          const SizedBox(height: 12),
          _sectionTitle('Integrity appendix'),
          ...pkg.appendixSections.map(
            (s) => Padding(
              padding: const EdgeInsets.only(bottom: 8),
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    s.heading,
                    style: const TextStyle(
                      fontSize: 12,
                      fontWeight: FontWeight.w700,
                      color: _Palette.title,
                    ),
                  ),
                  Text(
                    s.body,
                    style: const TextStyle(
                        fontSize: 12, color: _Palette.muted),
                  ),
                ],
              ),
            ),
          ),
          _sectionTitle('System process summary'),
          ...pkg.systemProcessParagraphs.map(
            (p) => Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(
                p,
                style: const TextStyle(fontSize: 12, color: _Palette.muted),
              ),
            ),
          ),
          const SizedBox(height: 8),
          _sectionTitle('Account authentication summary'),
          ...pkg.accountAuthParagraphs.map(
            (p) => Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Text(
                p,
                style: const TextStyle(fontSize: 12, color: _Palette.muted),
              ),
            ),
          ),
          const SizedBox(height: 8),
          _sectionTitle('Notice checklist'),
          ...pkg.noticeChecklist.map(
            (item) => Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Icon(
                  item.completed
                      ? Icons.check_box_outlined
                      : Icons.check_box_outline_blank,
                  size: 16,
                  color: item.completed ? _Palette.success : _Palette.muted,
                ),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    item.required ? '${item.label} (required)' : item.label,
                    style: const TextStyle(
                        fontSize: 12, color: _Palette.title),
                  ),
                ),
              ],
            ),
          ),
          const SizedBox(height: 12),
          _sectionTitle('Review history (append-only)'),
          ...detail.reviewEvents.map(
            (e) => Padding(
              padding: const EdgeInsets.only(bottom: 4),
              child: Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Icon(
                    e.informational
                        ? Icons.info_outline
                        : Icons.arrow_forward,
                    size: 14,
                    color: e.informational ? _Palette.muted : _Palette.info,
                  ),
                  const SizedBox(width: 6),
                  Expanded(
                    child: Text(
                      '${_formatDate(e.createdAt)} · ${e.action} '
                      '(${e.actorKind})'
                      '${e.fromStatus != null && e.fromStatus != e.toStatus ? ' — ${custodianStatusLabel(e.fromStatus!)} → ${custodianStatusLabel(e.toStatus)}' : ''}'
                      '${e.note.isNotEmpty ? ' — ${e.note}' : ''}',
                      style: const TextStyle(
                          fontSize: 12, color: _Palette.muted),
                    ),
                  ),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  /// Action buttons for the current status. The server re-checks every
  /// role/permission; unauthorized attempts surface safe errors.
  Widget _actionRow(CustodianPackage pkg) {
    final actions = <Widget>[];
    void add(String label, IconData icon, VoidCallback onTap,
        {bool destructive = false}) {
      actions.add(OutlinedButton.icon(
        onPressed: _busy ? null : onTap,
        icon: Icon(icon,
            size: 16,
            color: destructive ? _Palette.danger : _Palette.info),
        label: Text(
          label,
          style: TextStyle(
            fontSize: 12,
            color: destructive ? _Palette.danger : _Palette.info,
          ),
        ),
      ));
    }

    switch (pkg.status) {
      case 'draft_generated':
        add('Submit for custodian review', Icons.send_outlined, () async {
          await _run(() async {
            await AttorneyCustodianService.submitForReview(
              caseId: widget.caseId,
              packageId: pkg.id,
              expectedRevision: pkg.revision,
            );
          });
          await _refresh();
        });
        break;
      case 'awaiting_custodian_review':
        add('Request corrections', Icons.edit_note_outlined, () {
          _actionWithNote(
            title: 'Request corrections',
            actionLabel: 'Request corrections',
            noteRequired: true,
            action: (note) => AttorneyCustodianService.requestCorrections(
              caseId: widget.caseId,
              packageId: pkg.id,
              note: note,
              expectedRevision: pkg.revision,
            ),
          );
        });
        add('Approve for signature', Icons.task_alt_outlined,
            () => _approveForSignature(pkg));
        add('Reject', Icons.block_outlined, () {
          _actionWithNote(
            title: 'Reject package',
            actionLabel: 'Reject',
            noteRequired: true,
            action: (note) => AttorneyCustodianService.reject(
              caseId: widget.caseId,
              packageId: pkg.id,
              note: note,
              expectedRevision: pkg.revision,
            ),
          );
        }, destructive: true);
        break;
      case 'corrections_requested':
        add('Resubmit (refresh verification)', Icons.replay_outlined, () {
          _actionWithNote(
            title: 'Resubmit package',
            actionLabel: 'Resubmit',
            noteRequired: false,
            action: (note) => AttorneyCustodianService.resubmit(
              caseId: widget.caseId,
              packageId: pkg.id,
              note: note,
              expectedRevision: pkg.revision,
            ),
          );
        });
        break;
      case 'approved_for_signature':
        add('Request signature', Icons.draw_outlined,
            () => _initiateSignature(pkg));
        add('Request corrections', Icons.edit_note_outlined, () {
          _actionWithNote(
            title: 'Request corrections',
            actionLabel: 'Request corrections',
            noteRequired: true,
            action: (note) => AttorneyCustodianService.requestCorrections(
              caseId: widget.caseId,
              packageId: pkg.id,
              note: note,
              expectedRevision: pkg.revision,
            ),
          );
        });
        add('Reject', Icons.block_outlined, () {
          _actionWithNote(
            title: 'Reject package',
            actionLabel: 'Reject',
            noteRequired: true,
            action: (note) => AttorneyCustodianService.reject(
              caseId: widget.caseId,
              packageId: pkg.id,
              note: note,
              expectedRevision: pkg.revision,
            ),
          );
        }, destructive: true);
        break;
      case 'signed':
        add('Release to matter', Icons.outbox_outlined, () async {
          await _run(() async {
            await AttorneyCustodianService.release(
              caseId: widget.caseId,
              packageId: pkg.id,
              expectedRevision: pkg.revision,
            );
          });
          await _refresh();
        });
        add('Revoke', Icons.undo_outlined, () {
          _revokeAction(pkg);
        }, destructive: true);
        break;
      case 'released':
        add('Revoke', Icons.undo_outlined, () {
          _revokeAction(pkg);
        }, destructive: true);
        break;
      default:
        break;
    }

    if (actions.isEmpty) {
      return const Text(
        'No workflow actions available in this status.',
        style: TextStyle(fontSize: 12, color: _Palette.muted),
      );
    }
    return Wrap(spacing: 8, runSpacing: 8, children: actions);
  }

  void _revokeAction(CustodianPackage pkg) {
    _actionWithNote(
      title: 'Revoke package',
      actionLabel: 'Revoke',
      noteRequired: true,
      action: (note) => AttorneyCustodianService.revoke(
        caseId: widget.caseId,
        packageId: pkg.id,
        note: note,
        expectedRevision: pkg.revision,
      ),
    );
  }

  Widget _executionBadge(CustodianPackage pkg) {
    final signed = pkg.isSigned;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: signed ? _Palette.successBg : _Palette.warningBg,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(
          color: signed ? _Palette.success : _Palette.warning,
        ),
      ),
      child: Text(
        pkg.executionLabel,
        style: TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w800,
          letterSpacing: 0.4,
          color: signed ? _Palette.success : _Palette.warning,
        ),
      ),
    );
  }

  Widget _statusChip(String status) {
    final color = switch (status) {
      'signed' || 'released' => _Palette.success,
      'rejected' || 'revoked' => _Palette.danger,
      'corrections_requested' => _Palette.warning,
      'superseded' => _Palette.muted,
      _ => _Palette.info,
    };
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(6),
        border: Border.all(color: color),
      ),
      child: Text(
        custodianStatusLabel(status),
        style: TextStyle(
          fontSize: 11,
          fontWeight: FontWeight.w600,
          color: color,
        ),
      ),
    );
  }

  Widget _sectionTitle(String text) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 4),
      child: Text(
        text,
        style: const TextStyle(
          fontSize: 13,
          fontWeight: FontWeight.w700,
          color: _Palette.title,
        ),
      ),
    );
  }

  Widget _bodyBox(String body) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: _Palette.card,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _Palette.border),
      ),
      child: SelectableText(
        body,
        style: const TextStyle(
          fontSize: 12,
          height: 1.5,
          color: _Palette.title,
          fontFamily: 'monospace',
        ),
      ),
    );
  }

  Widget _reasonBox(String title, String reason) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: _Palette.dangerBg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _Palette.danger),
      ),
      child: Text(
        '$title: $reason',
        style: const TextStyle(fontSize: 12, color: _Palette.danger),
      ),
    );
  }

  Widget _errorBanner(String message) {
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: _Palette.dangerBg,
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: _Palette.danger),
      ),
      child: Text(
        message,
        style: const TextStyle(fontSize: 12, color: _Palette.danger),
      ),
    );
  }

  Widget _disclaimerFooter() {
    return const Text(
      'Certification packages support evidence authentication workflows '
      'only. They do not guarantee admissibility or self-authentication, '
      'and no draft has evidentiary effect until the custodian personally '
      'reviews, approves, and signs it. No e-signature provider is '
      'configured; signatures are never generated by this system.',
      style: TextStyle(fontSize: 11, color: _Palette.muted),
    );
  }

  String _formatDate(DateTime? d) {
    if (d == null) return '—';
    return DateFormat('MMM d, y HH:mm').format(d.toLocal());
  }
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

class _DraftRequest {
  const _DraftRequest({
    required this.manifestId,
    required this.checkpointIds,
    required this.templateId,
    required this.supersedesPackageId,
  });

  final String manifestId;
  final List<String> checkpointIds;
  final String? templateId;
  final String? supersedesPackageId;
}

class _GenerateDraftDialog extends StatefulWidget {
  const _GenerateDraftDialog({
    required this.templates,
    required this.packages,
  });

  final List<CustodianTemplate> templates;
  final List<CustodianPackage> packages;

  @override
  State<_GenerateDraftDialog> createState() => _GenerateDraftDialogState();
}

class _GenerateDraftDialogState extends State<_GenerateDraftDialog> {
  final _manifestController = TextEditingController();
  final _checkpointController = TextEditingController();
  String? _templateId;
  String? _supersedesPackageId;

  @override
  void initState() {
    super.initState();
    if (widget.templates.isNotEmpty) {
      _templateId = widget.templates.first.id;
    }
  }

  @override
  void dispose() {
    _manifestController.dispose();
    _checkpointController.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final supersedable = widget.packages
        .where((p) => p.status != 'revoked' && p.status != 'superseded')
        .toList();
    return AlertDialog(
      title: const Text('Generate draft package'),
      content: SizedBox(
        width: 440,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            TextField(
              controller: _manifestController,
              decoration: const InputDecoration(
                labelText: 'Evidence manifest id (required)',
                helperText:
                    'Generate an evidence manifest in the integrity panel first.',
              ),
            ),
            const SizedBox(height: 8),
            TextField(
              controller: _checkpointController,
              decoration: const InputDecoration(
                labelText: 'Checkpoint ids (optional, comma-separated)',
              ),
            ),
            const SizedBox(height: 8),
            if (widget.templates.isNotEmpty)
              DropdownButtonFormField<String>(
                initialValue: _templateId,
                decoration:
                    const InputDecoration(labelText: 'Approved template'),
                items: widget.templates
                    .map((t) => DropdownMenuItem(
                          value: t.id,
                          child: Text(
                            t.builtIn ? '${t.title} (built-in)' : t.title,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ))
                    .toList(),
                onChanged: (v) => setState(() => _templateId = v),
              ),
            if (supersedable.isNotEmpty) ...[
              const SizedBox(height: 8),
              DropdownButtonFormField<String?>(
                initialValue: _supersedesPackageId,
                decoration: const InputDecoration(
                  labelText: 'Supersedes package (optional)',
                ),
                items: [
                  const DropdownMenuItem<String?>(
                    value: null,
                    child: Text('None'),
                  ),
                  ...supersedable.map((p) => DropdownMenuItem<String?>(
                        value: p.id,
                        child: Text(
                          '${p.id} (${custodianStatusLabel(p.status)})',
                          overflow: TextOverflow.ellipsis,
                        ),
                      )),
                ],
                onChanged: (v) => setState(() => _supersedesPackageId = v),
              ),
            ],
            const SizedBox(height: 8),
            const Text(
              'Draft fields are populated only from verified integrity data '
              'and approved template clauses. The draft is unsigned and has '
              'no evidentiary effect.',
              style: TextStyle(fontSize: 11, color: _Palette.muted),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () {
            final manifestId = _manifestController.text.trim();
            if (manifestId.isEmpty) return;
            final checkpoints = _checkpointController.text
                .split(',')
                .map((s) => s.trim())
                .where((s) => s.isNotEmpty)
                .toList();
            Navigator.pop(
              context,
              _DraftRequest(
                manifestId: manifestId,
                checkpointIds: checkpoints,
                templateId: _templateId,
                supersedesPackageId: _supersedesPackageId,
              ),
            );
          },
          child: const Text('Generate unsigned draft'),
        ),
      ],
    );
  }
}

class _NoteDialog extends StatefulWidget {
  const _NoteDialog({
    required this.title,
    required this.actionLabel,
    required this.noteRequired,
  });

  final String title;
  final String actionLabel;
  final bool noteRequired;

  @override
  State<_NoteDialog> createState() => _NoteDialogState();
}

class _NoteDialogState extends State<_NoteDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.title),
      content: SizedBox(
        width: 420,
        child: TextField(
          controller: _controller,
          maxLines: 4,
          decoration: InputDecoration(
            labelText: widget.noteRequired ? 'Note (required)' : 'Note (optional)',
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(
          onPressed: () {
            final note = _controller.text.trim();
            if (widget.noteRequired && note.isEmpty) return;
            Navigator.pop(context, note);
          },
          child: Text(widget.actionLabel),
        ),
      ],
    );
  }
}
