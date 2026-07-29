import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_decision_log_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

// ---------------------------------------------------------------------------
// Light institutional counsel-portal palette (matches attorney_firm_admin_screen
// / attorney_analytics_panel). Deliberately not the dark PLDesign palette.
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
  static const chipBg = Color(0xfff8fafc);
}

enum _Workspace { decisionLog, strategyNotes }

/// Private Decision Log + Strategy Workspace for one matter (Phase 4, flag-gated).
///
/// Work product under `users/{uid}/attorneyDecisionLogs` and
/// `users/{uid}/attorneyStrategyNotes` — never visible to co-parents or other
/// firm members. Hidden entirely unless at least one of
/// [FeatureFlag.attorneyDecisionLogEnabled] or
/// [FeatureFlag.attorneyStrategyWorkspaceEnabled] is on.
class AttorneyDecisionLogPanel extends StatefulWidget {
  const AttorneyDecisionLogPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyDecisionLogPanel> createState() =>
      _AttorneyDecisionLogPanelState();
}

class _AttorneyDecisionLogPanelState extends State<AttorneyDecisionLogPanel> {
  _Workspace _workspace = _Workspace.decisionLog;
  bool _busy = false;
  String? _error;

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

  Future<void> _createDecisionLog() async {
    final result = await showDialog<_DecisionLogDraft>(
      context: context,
      builder: (ctx) => const _DecisionLogEditorDialog(),
    );
    if (result == null) return;
    await _run(() => AttorneyDecisionLogService.createDecisionLog(
          caseId: widget.caseId,
          title: result.title,
          category: result.category,
          decisionDate: result.decisionDate,
          body: result.body,
          tags: result.tags,
        ));
  }

  Future<void> _appendEntry(AttorneyDecisionLog log,
      {required bool resolve}) async {
    final result = await showDialog<_DecisionLogEntryDraft>(
      context: context,
      builder: (ctx) => _DecisionLogEntryDialog(resolve: resolve),
    );
    if (result == null) return;
    await _run(() => AttorneyDecisionLogService.appendDecisionLogEntry(
          decisionLogId: log.id,
          body: result.body,
          decisionDate: result.decisionDate,
          entryType: resolve ? 'resolution' : 'update',
        ));
  }

  Future<void> _changeStatus(AttorneyDecisionLog log, String status) async {
    await _run(() => AttorneyDecisionLogService.updateDecisionLogMeta(
          decisionLogId: log.id,
          status: status,
        ));
  }

  Future<void> _createOrEditNote({AttorneyStrategyNote? existing}) async {
    final result = await showDialog<_StrategyNoteDraft>(
      context: context,
      builder: (ctx) => _StrategyNoteEditorDialog(existing: existing),
    );
    if (result == null) return;
    await _run(() => AttorneyDecisionLogService.upsertStrategyNote(
          caseId: widget.caseId,
          noteId: existing?.id,
          title: result.title,
          body: result.body,
          tags: result.tags,
        ));
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    final logEnabled = flags.isEnabled(FeatureFlag.attorneyDecisionLogEnabled);
    final notesEnabled =
        flags.isEnabled(FeatureFlag.attorneyStrategyWorkspaceEnabled);
    if (!logEnabled && !notesEnabled) return const SizedBox.shrink();

    if (!logEnabled && _workspace == _Workspace.decisionLog) {
      _workspace = _Workspace.strategyNotes;
    } else if (!notesEnabled && _workspace == _Workspace.strategyNotes) {
      _workspace = _Workspace.decisionLog;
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
            const Text(
              'Decision log & strategy',
              style: TextStyle(
                fontSize: 17,
                fontWeight: FontWeight.w700,
                color: _Palette.title,
              ),
            ),
            const SizedBox(height: 4),
            const Text(
              'Private work product for your account — never visible to '
              'co-parents or other firm members. Entries are append-only.',
              style:
                  TextStyle(fontSize: 12.5, height: 1.4, color: _Palette.muted),
            ),
            const SizedBox(height: 14),
            if (logEnabled && notesEnabled)
              SegmentedButton<_Workspace>(
                segments: const [
                  ButtonSegment(
                    value: _Workspace.decisionLog,
                    label: Text('Decision log'),
                    icon: Icon(Icons.fact_check_outlined, size: 15),
                  ),
                  ButtonSegment(
                    value: _Workspace.strategyNotes,
                    label: Text('Strategy notes'),
                    icon: Icon(Icons.psychology_alt_outlined, size: 15),
                  ),
                ],
                selected: {_workspace},
                onSelectionChanged: (s) => setState(() => _workspace = s.first),
              )
            else
              Text(
                _workspace == _Workspace.decisionLog
                    ? 'Decision log'
                    : 'Strategy notes',
                style: const TextStyle(
                  fontSize: 13.5,
                  fontWeight: FontWeight.w700,
                  color: _Palette.title,
                ),
              ),
            const SizedBox(height: 12),
            if (_error != null) ...[
              _ErrorNote(_error!),
              const SizedBox(height: 10),
            ],
            if (_workspace == _Workspace.decisionLog)
              _DecisionLogList(
                caseId: widget.caseId,
                busy: _busy,
                onCreate: _createDecisionLog,
                onAppendEntry: _appendEntry,
                onChangeStatus: _changeStatus,
              )
            else
              _StrategyNotesList(
                caseId: widget.caseId,
                busy: _busy,
                onCreate: () => _createOrEditNote(),
                onEdit: (n) => _createOrEditNote(existing: n),
              ),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Decision log list
// ---------------------------------------------------------------------------

class _DecisionLogList extends StatelessWidget {
  const _DecisionLogList({
    required this.caseId,
    required this.busy,
    required this.onCreate,
    required this.onAppendEntry,
    required this.onChangeStatus,
  });

  final String caseId;
  final bool busy;
  final VoidCallback onCreate;
  final void Function(AttorneyDecisionLog log, {required bool resolve})
      onAppendEntry;
  final void Function(AttorneyDecisionLog log, String status) onChangeStatus;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: OutlinedButton.icon(
            onPressed: busy ? null : onCreate,
            icon: const Icon(Icons.add, size: 16),
            label: const Text('New decision'),
            style: OutlinedButton.styleFrom(
              foregroundColor: _Palette.title,
              side: const BorderSide(color: _Palette.border),
            ),
          ),
        ),
        const SizedBox(height: 10),
        StreamBuilder<List<AttorneyDecisionLog>>(
          stream: AttorneyDecisionLogService.watchDecisionLogs(caseId),
          builder: (context, snap) {
            if (snap.connectionState == ConnectionState.waiting) {
              return const LinearProgressIndicator(minHeight: 3);
            }
            final logs = snap.data ?? const <AttorneyDecisionLog>[];
            if (logs.isEmpty) {
              return const Text(
                'No decision log entries yet. Record why a custody, '
                'financial, or communication decision was made — future you '
                '(and the record) will thank you.',
                style: TextStyle(
                    fontSize: 12.5, color: _Palette.muted, height: 1.4),
              );
            }
            return Column(
              children: logs
                  .map(
                    (log) => Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: _DecisionLogTile(
                        log: log,
                        busy: busy,
                        onAppendEntry: (resolve) =>
                            onAppendEntry(log, resolve: resolve),
                        onChangeStatus: (s) => onChangeStatus(log, s),
                      ),
                    ),
                  )
                  .toList(),
            );
          },
        ),
      ],
    );
  }
}

class _DecisionLogTile extends StatelessWidget {
  const _DecisionLogTile({
    required this.log,
    required this.busy,
    required this.onAppendEntry,
    required this.onChangeStatus,
  });

  final AttorneyDecisionLog log;
  final bool busy;
  final void Function(bool resolve) onAppendEntry;
  final void Function(String status) onChangeStatus;

  Color get _statusColor {
    switch (log.status) {
      case 'resolved':
        return _Palette.success;
      case 'monitoring':
        return _Palette.warning;
      default:
        return _Palette.info;
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      decoration: BoxDecoration(
        color: _Palette.chipBg,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: _Palette.border),
      ),
      child: Theme(
        data: Theme.of(context).copyWith(dividerColor: Colors.transparent),
        child: ExpansionTile(
          tilePadding: const EdgeInsets.symmetric(horizontal: 12),
          childrenPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
          title: Text(
            log.title,
            style: const TextStyle(
              fontSize: 13.5,
              fontWeight: FontWeight.w700,
              color: _Palette.title,
            ),
          ),
          subtitle: Padding(
            padding: const EdgeInsets.only(top: 4),
            child: Wrap(
              spacing: 6,
              runSpacing: 6,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                _Pill(
                    label: decisionLogCategoryLabel(log.category),
                    color: _Palette.muted),
                _Pill(
                    label: decisionLogStatusLabel(log.status),
                    color: _statusColor),
                Text(
                  '${log.entryCount} entr${log.entryCount == 1 ? 'y' : 'ies'}',
                  style: const TextStyle(fontSize: 11, color: _Palette.muted),
                ),
                if (log.latestEntryAt != null)
                  Text(
                    'Updated ${DateFormat.yMMMd().format(log.latestEntryAt!)}',
                    style: const TextStyle(fontSize: 11, color: _Palette.muted),
                  ),
              ],
            ),
          ),
          children: [
            if (log.tags.isNotEmpty) ...[
              Wrap(
                spacing: 6,
                runSpacing: 6,
                children: log.tags
                    .map((t) => _Pill(label: t, color: _Palette.info))
                    .toList(),
              ),
              const SizedBox(height: 10),
            ],
            StreamBuilder<List<AttorneyDecisionLogEntry>>(
              stream: AttorneyDecisionLogService.watchEntries(log.id),
              builder: (context, snap) {
                final entries = snap.data ?? const <AttorneyDecisionLogEntry>[];
                if (entries.isEmpty) {
                  return const Padding(
                    padding: EdgeInsets.symmetric(vertical: 4),
                    child: LinearProgressIndicator(minHeight: 2),
                  );
                }
                return Column(
                  children: entries
                      .map(
                        (e) => Padding(
                          padding: const EdgeInsets.only(bottom: 8),
                          child: Container(
                            width: double.infinity,
                            padding: const EdgeInsets.all(10),
                            decoration: BoxDecoration(
                              color: Colors.white,
                              borderRadius: BorderRadius.circular(8),
                              border: Border.all(color: _Palette.border),
                            ),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.start,
                              children: [
                                Row(
                                  children: [
                                    _Pill(
                                      label: e.entryType.toUpperCase(),
                                      color: e.entryType == 'resolution'
                                          ? _Palette.success
                                          : _Palette.info,
                                    ),
                                    const Spacer(),
                                    if (e.createdAt != null)
                                      Text(
                                        DateFormat.yMMMd()
                                            .add_jm()
                                            .format(e.createdAt!),
                                        style: const TextStyle(
                                          fontSize: 10.5,
                                          color: _Palette.muted,
                                        ),
                                      ),
                                  ],
                                ),
                                const SizedBox(height: 6),
                                Text(
                                  e.body,
                                  style: const TextStyle(
                                    fontSize: 12.5,
                                    color: _Palette.title,
                                    height: 1.35,
                                  ),
                                ),
                                if (e.decisionDate != null &&
                                    e.decisionDate!.trim().isNotEmpty) ...[
                                  const SizedBox(height: 4),
                                  Text(
                                    'Decision date: ${e.decisionDate}',
                                    style: const TextStyle(
                                      fontSize: 10.5,
                                      color: _Palette.muted,
                                    ),
                                  ),
                                ],
                              ],
                            ),
                          ),
                        ),
                      )
                      .toList(),
                );
              },
            ),
            const SizedBox(height: 4),
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: [
                OutlinedButton.icon(
                  onPressed: busy ? null : () => onAppendEntry(false),
                  icon: const Icon(Icons.add_comment_outlined, size: 15),
                  label: const Text('Add update'),
                ),
                if (log.status != 'resolved')
                  OutlinedButton.icon(
                    onPressed: busy ? null : () => onAppendEntry(true),
                    icon: const Icon(Icons.task_alt_rounded, size: 15),
                    label: const Text('Mark resolved'),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: _Palette.success,
                    ),
                  ),
                if (log.status != 'monitoring' && log.status != 'resolved')
                  TextButton(
                    onPressed: busy ? null : () => onChangeStatus('monitoring'),
                    child: const Text('Mark monitoring'),
                  ),
                if (log.status == 'resolved' || log.status == 'monitoring')
                  TextButton(
                    onPressed: busy ? null : () => onChangeStatus('open'),
                    child: const Text('Reopen'),
                  ),
              ],
            ),
          ],
        ),
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Strategy notes list
// ---------------------------------------------------------------------------

class _StrategyNotesList extends StatelessWidget {
  const _StrategyNotesList({
    required this.caseId,
    required this.busy,
    required this.onCreate,
    required this.onEdit,
  });

  final String caseId;
  final bool busy;
  final VoidCallback onCreate;
  final void Function(AttorneyStrategyNote note) onEdit;

  @override
  Widget build(BuildContext context) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: OutlinedButton.icon(
            onPressed: busy ? null : onCreate,
            icon: const Icon(Icons.add, size: 16),
            label: const Text('New note'),
            style: OutlinedButton.styleFrom(
              foregroundColor: _Palette.title,
              side: const BorderSide(color: _Palette.border),
            ),
          ),
        ),
        const SizedBox(height: 10),
        StreamBuilder<List<AttorneyStrategyNote>>(
          stream: AttorneyDecisionLogService.watchStrategyNotes(caseId),
          builder: (context, snap) {
            if (snap.connectionState == ConnectionState.waiting) {
              return const LinearProgressIndicator(minHeight: 3);
            }
            final notes = snap.data ?? const <AttorneyStrategyNote>[];
            if (notes.isEmpty) {
              return const Text(
                'No strategy notes yet. Freeform work product private to '
                'your account — not visible to co-parents or other firm '
                'members.',
                style: TextStyle(
                    fontSize: 12.5, color: _Palette.muted, height: 1.4),
              );
            }
            return Column(
              children: notes
                  .map(
                    (n) => Padding(
                      padding: const EdgeInsets.only(bottom: 10),
                      child: _StrategyNoteTile(
                        note: n,
                        onEdit: () => onEdit(n),
                      ),
                    ),
                  )
                  .toList(),
            );
          },
        ),
      ],
    );
  }
}

class _StrategyNoteTile extends StatelessWidget {
  const _StrategyNoteTile({required this.note, required this.onEdit});

  final AttorneyStrategyNote note;
  final VoidCallback onEdit;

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
          Row(
            children: [
              Expanded(
                child: Text(
                  note.title,
                  style: const TextStyle(
                    fontSize: 13.5,
                    fontWeight: FontWeight.w700,
                    color: _Palette.title,
                  ),
                ),
              ),
              IconButton(
                tooltip: 'Edit note',
                visualDensity: VisualDensity.compact,
                onPressed: onEdit,
                icon: const Icon(Icons.edit_outlined, size: 17),
              ),
            ],
          ),
          if (note.updatedAt != null)
            Text(
              'Updated ${DateFormat.yMMMd().add_jm().format(note.updatedAt!)}',
              style: const TextStyle(fontSize: 10.5, color: _Palette.muted),
            ),
          const SizedBox(height: 6),
          Text(
            note.body,
            maxLines: 5,
            overflow: TextOverflow.ellipsis,
            style: const TextStyle(
              fontSize: 12.5,
              color: _Palette.title,
              height: 1.35,
            ),
          ),
          if (note.tags.isNotEmpty) ...[
            const SizedBox(height: 8),
            Wrap(
              spacing: 6,
              runSpacing: 6,
              children: note.tags
                  .map((t) => _Pill(label: t, color: _Palette.info))
                  .toList(),
            ),
          ],
        ],
      ),
    );
  }
}

// ---------------------------------------------------------------------------
// Dialogs
// ---------------------------------------------------------------------------

class _DecisionLogDraft {
  const _DecisionLogDraft({
    required this.title,
    required this.category,
    required this.decisionDate,
    required this.body,
    required this.tags,
  });

  final String title;
  final String category;
  final String? decisionDate;
  final String body;
  final List<String> tags;
}

class _DecisionLogEditorDialog extends StatefulWidget {
  const _DecisionLogEditorDialog();

  @override
  State<_DecisionLogEditorDialog> createState() =>
      _DecisionLogEditorDialogState();
}

class _DecisionLogEditorDialogState extends State<_DecisionLogEditorDialog> {
  final _title = TextEditingController();
  final _body = TextEditingController();
  final _decisionDate = TextEditingController();
  final _tags = TextEditingController();
  String _category = 'other';

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    _decisionDate.dispose();
    _tags.dispose();
    super.dispose();
  }

  void _submit() {
    final title = _title.text.trim();
    final body = _body.text.trim();
    if (title.isEmpty || body.isEmpty) return;
    final tags = _tags.text
        .split(',')
        .map((t) => t.trim())
        .where((t) => t.isNotEmpty)
        .toList();
    Navigator.pop(
      context,
      _DecisionLogDraft(
        title: title,
        category: _category,
        decisionDate: _decisionDate.text.trim().isEmpty
            ? null
            : _decisionDate.text.trim(),
        body: body,
        tags: tags,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('New decision log entry'),
      content: SizedBox(
        width: 440,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: _title,
                autofocus: true,
                decoration: const InputDecoration(
                  labelText: 'Title',
                  hintText: 'e.g. Decided to switch pickup location',
                  border: OutlineInputBorder(),
                ),
                textCapitalization: TextCapitalization.sentences,
              ),
              const SizedBox(height: 12),
              DropdownButtonFormField<String>(
                initialValue: _category,
                decoration: const InputDecoration(
                  labelText: 'Category',
                  border: OutlineInputBorder(),
                ),
                items: kDecisionLogCategories
                    .map(
                      (c) => DropdownMenuItem(
                        value: c,
                        child: Text(decisionLogCategoryLabel(c)),
                      ),
                    )
                    .toList(),
                onChanged: (v) {
                  if (v != null) setState(() => _category = v);
                },
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _decisionDate,
                decoration: const InputDecoration(
                  labelText: 'Decision date (optional)',
                  hintText: 'YYYY-MM-DD',
                  border: OutlineInputBorder(),
                ),
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _body,
                maxLines: 5,
                decoration: const InputDecoration(
                  labelText: 'Reasoning / notes',
                  hintText:
                      'Why this decision was made, referencing records as needed',
                  border: OutlineInputBorder(),
                  alignLabelWithHint: true,
                ),
                textCapitalization: TextCapitalization.sentences,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _tags,
                decoration: const InputDecoration(
                  labelText: 'Tags (comma separated, optional)',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(onPressed: _submit, child: const Text('Save')),
      ],
    );
  }
}

class _DecisionLogEntryDraft {
  const _DecisionLogEntryDraft(
      {required this.body, required this.decisionDate});
  final String body;
  final String? decisionDate;
}

class _DecisionLogEntryDialog extends StatefulWidget {
  const _DecisionLogEntryDialog({required this.resolve});

  final bool resolve;

  @override
  State<_DecisionLogEntryDialog> createState() =>
      _DecisionLogEntryDialogState();
}

class _DecisionLogEntryDialogState extends State<_DecisionLogEntryDialog> {
  final _body = TextEditingController();
  final _decisionDate = TextEditingController();

  @override
  void dispose() {
    _body.dispose();
    _decisionDate.dispose();
    super.dispose();
  }

  void _submit() {
    final body = _body.text.trim();
    if (body.isEmpty) return;
    Navigator.pop(
      context,
      _DecisionLogEntryDraft(
        body: body,
        decisionDate: _decisionDate.text.trim().isEmpty
            ? null
            : _decisionDate.text.trim(),
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.resolve ? 'Resolve decision' : 'Add update'),
      content: SizedBox(
        width: 420,
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            TextField(
              controller: _body,
              autofocus: true,
              maxLines: 5,
              decoration: InputDecoration(
                labelText: widget.resolve ? 'Resolution notes' : 'Update notes',
                border: const OutlineInputBorder(),
                alignLabelWithHint: true,
              ),
              textCapitalization: TextCapitalization.sentences,
            ),
            const SizedBox(height: 12),
            TextField(
              controller: _decisionDate,
              decoration: const InputDecoration(
                labelText: 'Decision date (optional)',
                hintText: 'YYYY-MM-DD',
                border: OutlineInputBorder(),
              ),
            ),
          ],
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(onPressed: _submit, child: const Text('Save')),
      ],
    );
  }
}

class _StrategyNoteDraft {
  const _StrategyNoteDraft({
    required this.title,
    required this.body,
    required this.tags,
  });

  final String title;
  final String body;
  final List<String> tags;
}

class _StrategyNoteEditorDialog extends StatefulWidget {
  const _StrategyNoteEditorDialog({this.existing});

  final AttorneyStrategyNote? existing;

  @override
  State<_StrategyNoteEditorDialog> createState() =>
      _StrategyNoteEditorDialogState();
}

class _StrategyNoteEditorDialogState extends State<_StrategyNoteEditorDialog> {
  late final _title = TextEditingController(text: widget.existing?.title ?? '');
  late final _body = TextEditingController(text: widget.existing?.body ?? '');
  late final _tags = TextEditingController(
      text: (widget.existing?.tags ?? const []).join(', '));

  @override
  void dispose() {
    _title.dispose();
    _body.dispose();
    _tags.dispose();
    super.dispose();
  }

  void _submit() {
    final title = _title.text.trim();
    final body = _body.text.trim();
    if (title.isEmpty || body.isEmpty) return;
    final tags = _tags.text
        .split(',')
        .map((t) => t.trim())
        .where((t) => t.isNotEmpty)
        .toList();
    Navigator.pop(
      context,
      _StrategyNoteDraft(title: title, body: body, tags: tags),
    );
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: Text(widget.existing == null ? 'New strategy note' : 'Edit note'),
      content: SizedBox(
        width: 440,
        child: SingleChildScrollView(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              TextField(
                controller: _title,
                autofocus: true,
                decoration: const InputDecoration(
                  labelText: 'Title',
                  border: OutlineInputBorder(),
                ),
                textCapitalization: TextCapitalization.sentences,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _body,
                maxLines: 6,
                decoration: const InputDecoration(
                  labelText: 'Notes',
                  border: OutlineInputBorder(),
                  alignLabelWithHint: true,
                ),
                textCapitalization: TextCapitalization.sentences,
              ),
              const SizedBox(height: 12),
              TextField(
                controller: _tags,
                decoration: const InputDecoration(
                  labelText: 'Tags (comma separated, optional)',
                  border: OutlineInputBorder(),
                ),
              ),
            ],
          ),
        ),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('Cancel'),
        ),
        FilledButton(onPressed: _submit, child: const Text('Save')),
      ],
    );
  }
}

// ---------------------------------------------------------------------------
// Shared small widgets
// ---------------------------------------------------------------------------

class _ErrorNote extends StatelessWidget {
  const _ErrorNote(this.message);

  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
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
