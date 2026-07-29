import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../config/feature_flags.dart';
import '../../services/attorney_deposition_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'counsel_light_theme.dart';

class _Colors {
  static const ink = Color(0xff0f172a);
  static const muted = Color(0xff64748b);
  static const border = Color(0xffe2e8f0);
  static const surface = Color(0xfff8fafc);
  static const accent = Color(0xff1d4ed8);
  static const warning = Color(0xffb45309);
  static const success = Color(0xff047857);
  static const error = Color(0xffb91c1c);
}

enum _Section { review, questions, worksheet }

/// Professional, neutral deposition-preparation workspace for one matter.
///
/// The panel is hidden while [FeatureFlag.depositionPreparationEnabled] is
/// off. It presents record differences for counsel review without deciding
/// truthfulness or credibility.
class AttorneyDepositionPanel extends StatefulWidget {
  const AttorneyDepositionPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyDepositionPanel> createState() =>
      _AttorneyDepositionPanelState();
}

class _AttorneyDepositionPanelState extends State<AttorneyDepositionPanel> {
  List<DepositionProject> _projects = const [];
  DepositionWorkspace? _workspace;
  _Section _section = _Section.review;
  bool _loading = true;
  bool _busy = false;
  String? _error;

  @override
  void initState() {
    super.initState();
    _refreshProjects();
  }

  Future<void> _refreshProjects({String? selectId}) async {
    setState(() {
      _loading = true;
      _error = null;
    });
    try {
      final projects =
          await AttorneyDepositionService.listProjects(widget.caseId);
      if (!mounted) return;
      setState(() => _projects = projects);
      final id = selectId ?? _workspace?.project.id;
      if (id != null && projects.any((project) => project.id == id)) {
        await _openProject(id);
      } else if (projects.isNotEmpty) {
        await _openProject(projects.first.id);
      } else {
        setState(() => _workspace = null);
      }
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      if (mounted) setState(() => _loading = false);
    }
  }

  Future<void> _openProject(String projectId) async {
    try {
      final workspace = await AttorneyDepositionService.getProject(
        caseId: widget.caseId,
        projectId: projectId,
      );
      if (mounted) setState(() => _workspace = workspace);
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    }
  }

  Future<void> _run(Future<void> Function() work) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await work();
    } catch (error) {
      if (mounted) setState(() => _error = _message(error));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _createProject() async {
    final draft = await showDialog<_ProjectDraft>(
      context: context,
      builder: (_) => const _ProjectDialog(),
    );
    if (draft == null) return;
    await _run(() async {
      final project = await AttorneyDepositionService.createProject(
        caseId: widget.caseId,
        title: draft.title,
        deponentName: draft.deponentName,
        depositionDate: draft.depositionDate,
        notes: draft.notes,
      );
      await _refreshProjects(selectId: project.id);
    });
  }

  Future<void> _addComparison() async {
    final workspace = _workspace;
    if (workspace == null) return;
    final draft = await showDialog<DepositionComparisonDraft>(
      context: context,
      builder: (_) => const _ComparisonDialog(),
    );
    if (draft == null) return;
    await _run(() async {
      await AttorneyDepositionService.analyzeRecords(
        caseId: widget.caseId,
        projectId: workspace.project.id,
        comparisons: [draft],
      );
      await _openProject(workspace.project.id);
    });
  }

  Future<void> _editQuestion([DepositionQuestion? question]) async {
    final workspace = _workspace;
    if (workspace == null || workspace.questionSets.isEmpty) return;
    final draft = await showDialog<_QuestionDraft>(
      context: context,
      builder: (_) => _QuestionDialog(question: question),
    );
    if (draft == null) return;
    await _run(() async {
      await AttorneyDepositionService.saveQuestion(
        caseId: widget.caseId,
        projectId: workspace.project.id,
        questionSetId: workspace.questionSets.first.id,
        questionId: question?.id,
        expectedVersion: question?.version,
        purpose: draft.purpose,
        text: draft.text,
        notes: draft.notes,
        sourceRefs: question?.sourceRefs ?? const [],
      );
      await _openProject(workspace.project.id);
    });
  }

  Future<void> _createWorksheet() async {
    final workspace = _workspace;
    if (workspace == null) return;
    await _run(() async {
      await AttorneyDepositionService.createWorksheetVersion(
        caseId: widget.caseId,
        projectId: workspace.project.id,
      );
      await _openProject(workspace.project.id);
    });
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    if (!FeatureFlagsService.instance.flags
        .isEnabled(FeatureFlag.depositionPreparationEnabled)) {
      return const SizedBox.shrink();
    }
    return CounselLightSurface(
      child: Container(
        width: double.infinity,
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: Colors.white,
          border: Border.all(color: _Colors.border),
          borderRadius: BorderRadius.circular(16),
        ),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Row(
              children: [
                const Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        'Deposition preparation',
                        style: TextStyle(
                          color: _Colors.ink,
                          fontSize: 18,
                          fontWeight: FontWeight.w800,
                        ),
                      ),
                      SizedBox(height: 4),
                      Text(
                        'Compare cited records, develop questions, and preserve '
                        'worksheet versions. Differences require attorney review '
                        'and do not determine truthfulness or credibility.',
                        style: TextStyle(
                          color: _Colors.muted,
                          fontSize: 12.5,
                          height: 1.4,
                        ),
                      ),
                    ],
                  ),
                ),
                const SizedBox(width: 12),
                OutlinedButton.icon(
                  onPressed: _busy ? null : _createProject,
                  icon: const Icon(Icons.add, size: 16),
                  label: const Text('New project'),
                ),
              ],
            ),
            if (_error != null) ...[
              const SizedBox(height: 12),
              _Notice(message: _error!, error: true),
            ],
            const SizedBox(height: 16),
            if (_loading)
              const LinearProgressIndicator(minHeight: 3)
            else if (_projects.isEmpty)
              const _EmptyState()
            else ...[
              DropdownButtonFormField<String>(
                initialValue: _workspace?.project.id,
                decoration: const InputDecoration(
                  labelText: 'Deposition project',
                  border: OutlineInputBorder(),
                  isDense: true,
                ),
                items: _projects
                    .map((project) => DropdownMenuItem(
                          value: project.id,
                          child: Text(project.title),
                        ))
                    .toList(),
                onChanged: _busy
                    ? null
                    : (id) {
                        if (id != null) _openProject(id);
                      },
              ),
              const SizedBox(height: 14),
              if (_workspace != null) _buildWorkspace(_workspace!),
            ],
          ],
        ),
      ),
    );
  }

  Widget _buildWorkspace(DepositionWorkspace workspace) {
    final project = workspace.project;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Wrap(
          spacing: 8,
          runSpacing: 8,
          children: [
            _Pill(project.status.toUpperCase(), _Colors.accent),
            if (project.deponentName?.isNotEmpty ?? false)
              _Pill(project.deponentName!, _Colors.ink),
            if (project.depositionDate?.isNotEmpty ?? false)
              _Pill(project.depositionDate!, _Colors.muted),
            _Pill('${project.analysisCount} analyses', _Colors.warning),
            _Pill('${project.questionCount} questions', _Colors.success),
          ],
        ),
        if (project.notes?.isNotEmpty ?? false) ...[
          const SizedBox(height: 10),
          Text(
            project.notes!,
            style: const TextStyle(color: _Colors.ink, fontSize: 12.5),
          ),
        ],
        const SizedBox(height: 14),
        SegmentedButton<_Section>(
          segments: const [
            ButtonSegment(
              value: _Section.review,
              icon: Icon(Icons.compare_arrows, size: 16),
              label: Text('Record review'),
            ),
            ButtonSegment(
              value: _Section.questions,
              icon: Icon(Icons.format_list_numbered, size: 16),
              label: Text('Questions'),
            ),
            ButtonSegment(
              value: _Section.worksheet,
              icon: Icon(Icons.description_outlined, size: 16),
              label: Text('Worksheet'),
            ),
          ],
          selected: {_section},
          onSelectionChanged: (value) => setState(() => _section = value.first),
        ),
        const SizedBox(height: 14),
        switch (_section) {
          _Section.review => _ReviewSection(
              analyses: workspace.analyses,
              busy: _busy,
              onAdd: _addComparison,
            ),
          _Section.questions => _QuestionsSection(
              sets: workspace.questionSets,
              busy: _busy,
              onAdd: () => _editQuestion(),
              onEdit: _editQuestion,
            ),
          _Section.worksheet => _WorksheetSection(
              workspace: workspace,
              busy: _busy,
              onCreate: _createWorksheet,
            ),
        },
      ],
    );
  }
}

class _ReviewSection extends StatelessWidget {
  const _ReviewSection({
    required this.analyses,
    required this.busy,
    required this.onAdd,
  });

  final List<DepositionAnalysis> analyses;
  final bool busy;
  final VoidCallback onAdd;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'Deterministic comparisons use dates, timestamps, amounts, '
                  'or record existence. Source records remain references.',
                  style: TextStyle(
                    color: _Colors.muted,
                    fontSize: 12,
                    height: 1.35,
                  ),
                ),
              ),
              OutlinedButton.icon(
                onPressed: busy ? null : onAdd,
                icon: const Icon(Icons.add_chart, size: 16),
                label: const Text('Compare records'),
              ),
            ],
          ),
          const SizedBox(height: 10),
          if (analyses.isEmpty)
            const _Notice(
              message: 'No comparisons yet. Add two record references and '
                  'values to create a neutral, deterministic review.',
            )
          else
            ...analyses.expand((analysis) => [
                  Padding(
                    padding: const EdgeInsets.only(top: 8, bottom: 6),
                    child: Text(
                      analysis.title,
                      style: const TextStyle(
                        color: _Colors.ink,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  ...analysis.findings.map(_FindingCard.new),
                ]),
        ],
      );
}

class _FindingCard extends StatelessWidget {
  const _FindingCard(this.finding);
  final DepositionFinding finding;

  @override
  Widget build(BuildContext context) {
    final potential = finding.relation == 'potential_inconsistency';
    final color = potential ? _Colors.warning : _Colors.success;
    return Container(
      width: double.infinity,
      margin: const EdgeInsets.only(bottom: 8),
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: _Colors.surface,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: _Colors.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Wrap(
            spacing: 6,
            children: [
              _Pill(depositionPurposeLabel(finding.kind), _Colors.muted),
              _Pill(
                potential ? 'POTENTIAL INCONSISTENCY' : 'CONSISTENT / REVIEW',
                color,
              ),
            ],
          ),
          const SizedBox(height: 7),
          Text(
            finding.summary,
            style: const TextStyle(color: _Colors.ink, fontSize: 12.5),
          ),
          if (finding.possibleExplanations.isNotEmpty) ...[
            const SizedBox(height: 8),
            const Text(
              'Possible explanations',
              style: TextStyle(
                color: _Colors.ink,
                fontSize: 11.5,
                fontWeight: FontWeight.w700,
              ),
            ),
            ...finding.possibleExplanations.map(
              (text) => Text(
                '• $text',
                style: const TextStyle(
                  color: _Colors.muted,
                  fontSize: 11.5,
                  height: 1.35,
                ),
              ),
            ),
          ],
          const SizedBox(height: 7),
          Text(
            '${finding.contradictoryEvidence.length} differing and '
            '${finding.rehabilitatingEvidence.length} rehabilitating '
            'record reference(s)',
            style: const TextStyle(color: _Colors.muted, fontSize: 10.5),
          ),
        ],
      ),
    );
  }
}

class _QuestionsSection extends StatelessWidget {
  const _QuestionsSection({
    required this.sets,
    required this.busy,
    required this.onAdd,
    required this.onEdit,
  });

  final List<DepositionQuestionSet> sets;
  final bool busy;
  final VoidCallback onAdd;
  final ValueChanged<DepositionQuestion> onEdit;

  @override
  Widget build(BuildContext context) {
    final questions =
        sets.isEmpty ? const <DepositionQuestion>[] : sets.first.entries;
    return Column(
      children: [
        Align(
          alignment: Alignment.centerRight,
          child: OutlinedButton.icon(
            onPressed: busy || sets.isEmpty ? null : onAdd,
            icon: const Icon(Icons.add, size: 16),
            label: const Text('Add question'),
          ),
        ),
        const SizedBox(height: 8),
        if (questions.isEmpty)
          const _Notice(
            message: 'No questions yet. Organize questions by purpose and '
                'attach source references where appropriate.',
          )
        else
          ...questions.map(
            (question) => ListTile(
              contentPadding: const EdgeInsets.symmetric(horizontal: 4),
              leading: _Pill(
                depositionPurposeLabel(question.purpose),
                _Colors.accent,
              ),
              title: Text(
                question.text,
                style: const TextStyle(color: _Colors.ink, fontSize: 12.5),
              ),
              subtitle: Text(
                '${question.sourceRefs.length} source reference(s) • '
                'version ${question.version}',
                style: const TextStyle(color: _Colors.muted, fontSize: 10.5),
              ),
              trailing: IconButton(
                tooltip: 'Edit question',
                onPressed: busy ? null : () => onEdit(question),
                icon: const Icon(Icons.edit_outlined, size: 17),
              ),
            ),
          ),
      ],
    );
  }
}

class _WorksheetSection extends StatelessWidget {
  const _WorksheetSection({
    required this.workspace,
    required this.busy,
    required this.onCreate,
  });

  final DepositionWorkspace workspace;
  final bool busy;
  final VoidCallback onCreate;

  @override
  Widget build(BuildContext context) => Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const _Notice(
            message: 'Create an immutable worksheet version before review or '
                'export. Export requires the matter’s exportReports permission.',
          ),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: busy ? null : onCreate,
            icon: const Icon(Icons.lock_outline, size: 16),
            label: const Text('Create worksheet version'),
          ),
          const SizedBox(height: 10),
          Text(
            '${workspace.worksheetVersions.length} preserved version(s)',
            style: const TextStyle(color: _Colors.muted, fontSize: 12),
          ),
          ...workspace.worksheetVersions.map(
            (version) => ListTile(
              contentPadding: EdgeInsets.zero,
              leading: const Icon(Icons.history, size: 18),
              title: Text('${version['label'] ?? 'Worksheet version'}'),
              subtitle: Text(
                version['createdAt'] == null
                    ? 'Immutable snapshot'
                    : DateFormat.yMMMd().add_jm().format(
                          DateTime.tryParse('${version['createdAt']}') ??
                              DateTime.now(),
                        ),
              ),
            ),
          ),
        ],
      );
}

class _ProjectDraft {
  const _ProjectDraft({
    required this.title,
    this.deponentName,
    this.depositionDate,
    this.notes,
  });
  final String title;
  final String? deponentName;
  final String? depositionDate;
  final String? notes;
}

class _ProjectDialog extends StatefulWidget {
  const _ProjectDialog();
  @override
  State<_ProjectDialog> createState() => _ProjectDialogState();
}

class _ProjectDialogState extends State<_ProjectDialog> {
  final _title = TextEditingController();
  final _deponent = TextEditingController();
  final _date = TextEditingController();
  final _notes = TextEditingController();

  @override
  void dispose() {
    _title.dispose();
    _deponent.dispose();
    _date.dispose();
    _notes.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('New deposition project'),
        content: SizedBox(
          width: 480,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                _field(_title, 'Project title', autofocus: true),
                const SizedBox(height: 10),
                _field(_deponent, 'Deponent (optional)'),
                const SizedBox(height: 10),
                _field(_date, 'Deposition date (optional)', hint: 'YYYY-MM-DD'),
                const SizedBox(height: 10),
                _field(_notes, 'Neutral preparation notes (optional)',
                    lines: 4),
              ],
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
              if (_title.text.trim().isEmpty) return;
              Navigator.pop(
                context,
                _ProjectDraft(
                  title: _title.text.trim(),
                  deponentName: _nullable(_deponent.text),
                  depositionDate: _nullable(_date.text),
                  notes: _nullable(_notes.text),
                ),
              );
            },
            child: const Text('Create'),
          ),
        ],
      );
}

class _ComparisonDialog extends StatefulWidget {
  const _ComparisonDialog();
  @override
  State<_ComparisonDialog> createState() => _ComparisonDialogState();
}

class _ComparisonDialogState extends State<_ComparisonDialog> {
  String _kind = 'date';
  final _leftType = TextEditingController();
  final _leftId = TextEditingController();
  final _leftPath = TextEditingController();
  final _leftValue = TextEditingController();
  final _rightType = TextEditingController();
  final _rightId = TextEditingController();
  final _rightPath = TextEditingController();
  final _rightValue = TextEditingController();

  @override
  void dispose() {
    for (final controller in [
      _leftType,
      _leftId,
      _leftPath,
      _leftValue,
      _rightType,
      _rightId,
      _rightPath,
      _rightValue,
    ]) {
      controller.dispose();
    }
    super.dispose();
  }

  bool get _valid => [
        _leftType,
        _leftId,
        _leftPath,
        _leftValue,
        _rightType,
        _rightId,
        _rightPath,
        _rightValue,
      ].every((controller) => controller.text.trim().isNotEmpty);

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: const Text('Compare two records'),
        content: SizedBox(
          width: 580,
          child: SingleChildScrollView(
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                DropdownButtonFormField<String>(
                  initialValue: _kind,
                  decoration: const InputDecoration(
                    labelText: 'Comparison type',
                    border: OutlineInputBorder(),
                  ),
                  items: const [
                    DropdownMenuItem(value: 'date', child: Text('Date')),
                    DropdownMenuItem(
                        value: 'timestamp', child: Text('Timestamp')),
                    DropdownMenuItem(value: 'amount', child: Text('Amount')),
                    DropdownMenuItem(
                        value: 'record_existence',
                        child: Text('Record existence')),
                  ],
                  onChanged: (value) => setState(() => _kind = value ?? 'date'),
                ),
                const SizedBox(height: 12),
                _recordFields(
                    'First record', _leftType, _leftId, _leftPath, _leftValue),
                const SizedBox(height: 14),
                _recordFields('Second record', _rightType, _rightId, _rightPath,
                    _rightValue),
                const SizedBox(height: 10),
                const Text(
                  'Values are compared transiently. The saved analysis retains '
                  'record references, relation, numeric delta, possible '
                  'explanations, and attorney-review status.',
                  style: TextStyle(
                    color: _Colors.muted,
                    fontSize: 11.5,
                    height: 1.35,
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
          FilledButton(
            onPressed: () {
              if (!_valid) return;
              Navigator.pop(
                context,
                DepositionComparisonDraft(
                  kind: _kind,
                  left: DepositionRecordRef(
                    recordType: _leftType.text.trim(),
                    recordId: _leftId.text.trim(),
                    recordPath: _leftPath.text.trim(),
                  ),
                  right: DepositionRecordRef(
                    recordType: _rightType.text.trim(),
                    recordId: _rightId.text.trim(),
                    recordPath: _rightPath.text.trim(),
                  ),
                  leftValue: _leftValue.text.trim(),
                  rightValue: _rightValue.text.trim(),
                ),
              );
            },
            child: const Text('Run comparison'),
          ),
        ],
      );
}

class _QuestionDraft {
  const _QuestionDraft({
    required this.purpose,
    required this.text,
    this.notes,
  });
  final String purpose;
  final String text;
  final String? notes;
}

class _QuestionDialog extends StatefulWidget {
  const _QuestionDialog({this.question});
  final DepositionQuestion? question;
  @override
  State<_QuestionDialog> createState() => _QuestionDialogState();
}

class _QuestionDialogState extends State<_QuestionDialog> {
  late String _purpose = widget.question?.purpose ?? 'clarification';
  late final _text = TextEditingController(text: widget.question?.text ?? '');
  late final _notes = TextEditingController(text: widget.question?.notes ?? '');

  @override
  void dispose() {
    _text.dispose();
    _notes.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) => AlertDialog(
        title: Text(widget.question == null ? 'Add question' : 'Edit question'),
        content: SizedBox(
          width: 500,
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              DropdownButtonFormField<String>(
                initialValue: _purpose,
                decoration: const InputDecoration(
                  labelText: 'Purpose',
                  border: OutlineInputBorder(),
                ),
                items: depositionQuestionPurposes
                    .map((value) => DropdownMenuItem(
                          value: value,
                          child: Text(depositionPurposeLabel(value)),
                        ))
                    .toList(),
                onChanged: (value) =>
                    setState(() => _purpose = value ?? 'clarification'),
              ),
              const SizedBox(height: 10),
              _field(_text, 'Question', autofocus: true, lines: 3),
              const SizedBox(height: 10),
              _field(_notes, 'Counsel notes (optional)', lines: 3),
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
              if (_text.text.trim().isEmpty) return;
              Navigator.pop(
                context,
                _QuestionDraft(
                  purpose: _purpose,
                  text: _text.text.trim(),
                  notes: _nullable(_notes.text),
                ),
              );
            },
            child: const Text('Save'),
          ),
        ],
      );
}

class _Notice extends StatelessWidget {
  const _Notice({required this.message, this.error = false});
  final String message;
  final bool error;

  @override
  Widget build(BuildContext context) => Container(
        width: double.infinity,
        padding: const EdgeInsets.all(11),
        decoration: BoxDecoration(
          color:
              (error ? _Colors.error : _Colors.accent).withValues(alpha: .06),
          border: Border.all(
            color:
                (error ? _Colors.error : _Colors.accent).withValues(alpha: .22),
          ),
          borderRadius: BorderRadius.circular(9),
        ),
        child: Text(
          message,
          style: TextStyle(
            color: error ? _Colors.error : _Colors.muted,
            fontSize: 12,
            height: 1.35,
          ),
        ),
      );
}

class _EmptyState extends StatelessWidget {
  const _EmptyState();
  @override
  Widget build(BuildContext context) => const _Notice(
        message: 'No deposition projects yet. Create a project to begin a '
            'neutral record comparison and question worksheet.',
      );
}

class _Pill extends StatelessWidget {
  const _Pill(this.label, this.color);
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 3),
        decoration: BoxDecoration(
          color: color.withValues(alpha: .08),
          border: Border.all(color: color.withValues(alpha: .25)),
          borderRadius: BorderRadius.circular(999),
        ),
        child: Text(
          label,
          style: TextStyle(
            color: color,
            fontSize: 10.5,
            fontWeight: FontWeight.w700,
          ),
        ),
      );
}

Widget _field(
  TextEditingController controller,
  String label, {
  String? hint,
  bool autofocus = false,
  int lines = 1,
}) =>
    TextField(
      controller: controller,
      autofocus: autofocus,
      maxLines: lines,
      decoration: InputDecoration(
        labelText: label,
        hintText: hint,
        border: const OutlineInputBorder(),
        alignLabelWithHint: lines > 1,
      ),
      textCapitalization: TextCapitalization.sentences,
    );

Widget _recordFields(
  String label,
  TextEditingController type,
  TextEditingController id,
  TextEditingController path,
  TextEditingController value,
) =>
    Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      children: [
        Text(
          label,
          style: const TextStyle(
            color: _Colors.ink,
            fontWeight: FontWeight.w700,
          ),
        ),
        const SizedBox(height: 7),
        Row(
          children: [
            Expanded(child: _field(type, 'Record type')),
            const SizedBox(width: 8),
            Expanded(child: _field(id, 'Record ID')),
          ],
        ),
        const SizedBox(height: 8),
        _field(path, 'Record path'),
        const SizedBox(height: 8),
        _field(value, 'Value to compare'),
      ],
    );

String? _nullable(String value) {
  final trimmed = value.trim();
  return trimmed.isEmpty ? null : trimmed;
}

String _message(Object error) =>
    error.toString().replaceFirst(RegExp(r'^Exception:\s*'), '');
