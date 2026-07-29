import 'package:flutter/material.dart';

import '../../config/feature_flags.dart';
import '../../design/design.dart';
import '../../services/attorney_exhibit_service.dart';
import '../../services/attorney_team_exhibit_service.dart';
import '../../services/finance/feature_flags_service.dart';
import 'attorney_team_exhibit_panel.dart';

/// Chronological Exhibit Builder panel — hidden unless
/// [chronologicalExhibitBuilderEnabled]. References existing records only.
class AttorneyExhibitBuilderPanel extends StatefulWidget {
  const AttorneyExhibitBuilderPanel({super.key, required this.caseId});

  final String caseId;

  @override
  State<AttorneyExhibitBuilderPanel> createState() =>
      _AttorneyExhibitBuilderPanelState();
}

enum _ExhibitWorkspace { private, team }

class _AttorneyExhibitBuilderPanelState
    extends State<AttorneyExhibitBuilderPanel> {
  bool _busy = false;
  String? _error;
  _ExhibitWorkspace _workspace = _ExhibitWorkspace.private;

  Future<void> _createSet() async {
    final ctrl = TextEditingController();
    final title = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('New exhibit set'),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          decoration: const InputDecoration(hintText: 'e.g. Hearing exhibits'),
          textCapitalization: TextCapitalization.sentences,
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
            child: const Text('Create'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    if (title == null || title.isEmpty || !mounted) return;
    await _run(() => AttorneyExhibitService.createSet(
          caseId: widget.caseId,
          title: title,
        ));
  }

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
      setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    if (!flags.isEnabled(FeatureFlag.chronologicalExhibitBuilderEnabled)) {
      return const SizedBox.shrink();
    }

    if (!flags.isEnabled(FeatureFlag.teamSharedExhibitsEnabled)) {
      return _buildPrivatePanel(context, organizationId: null);
    }

    // Team workspace requires a firm binding (server-written).
    return StreamBuilder<String?>(
      stream: AttorneyTeamExhibitService.watchOrganizationId(),
      builder: (context, orgSnap) {
        final organizationId = orgSnap.data;
        if (organizationId == null) {
          return _buildPrivatePanel(context, organizationId: null);
        }
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            SegmentedButton<_ExhibitWorkspace>(
              segments: const [
                ButtonSegment(
                  value: _ExhibitWorkspace.private,
                  label: Text('Private'),
                  icon: Icon(Icons.lock_outline, size: 15),
                ),
                ButtonSegment(
                  value: _ExhibitWorkspace.team,
                  label: Text('Team'),
                  icon: Icon(Icons.groups_outlined, size: 15),
                ),
              ],
              selected: {_workspace},
              onSelectionChanged: _busy
                  ? null
                  : (s) => setState(() => _workspace = s.first),
            ),
            const SizedBox(height: 10),
            if (_workspace == _ExhibitWorkspace.private)
              _buildPrivatePanel(context, organizationId: organizationId)
            else
              AttorneyTeamExhibitPanel(
                caseId: widget.caseId,
                organizationId: organizationId,
              ),
          ],
        );
      },
    );
  }

  Future<void> _shareToTeam(ExhibitSet set, {required bool convert}) async {
    final messenger = ScaffoldMessenger.of(context);
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(convert ? 'Convert to team set?' : 'Copy to team workspace?'),
        content: Text(
          convert
              ? 'This creates a team exhibit set your firm can collaborate on. '
                'Your private original is retained and marked as converted. '
                'Visibility changes are recorded in the audit log.'
              : 'This copies the exhibit references into a team workspace. '
                'Your private set stays private and unchanged.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(convert ? 'Convert' : 'Copy'),
          ),
        ],
      ),
    );
    if (ok != true) return;
    await _run(() async {
      final r = convert
          ? await AttorneyTeamExhibitService.convertPrivateToTeam(
              caseId: widget.caseId,
              legacySetId: set.id,
            )
          : await AttorneyTeamExhibitService.clonePrivateToTeam(
              caseId: widget.caseId,
              legacySetId: set.id,
            );
      messenger.showSnackBar(
        SnackBar(
          content: Text(
            'Team set created with ${r['itemCount'] ?? 0} exhibit reference(s).',
          ),
        ),
      );
      if (mounted) setState(() => _workspace = _ExhibitWorkspace.team);
    });
  }

  Widget _buildPrivatePanel(
    BuildContext context, {
    required String? organizationId,
  }) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: PLDesign.surface,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: PLDesign.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  'Exhibit Builder',
                  style: PLDesign.sectionTitle.copyWith(fontSize: 15),
                ),
              ),
              OutlinedButton.icon(
                onPressed: _busy ? null : _createSet,
                icon: const Icon(Icons.add, size: 16),
                label: const Text('New set'),
                style: OutlinedButton.styleFrom(
                  foregroundColor: PLDesign.textPrimary,
                  side: BorderSide(color: PLDesign.border),
                ),
              ),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            'Assemble labeled, chronological exhibits from existing records. '
            'Private to your counsel account. Originals are never modified.',
            style: PLDesign.caption.copyWith(height: 1.35),
          ),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: PLDesign.caption.copyWith(color: PLDesign.danger),
            ),
          ],
          const SizedBox(height: 10),
          StreamBuilder<List<ExhibitSet>>(
            stream: AttorneyExhibitService.watchSetsForCase(widget.caseId),
            builder: (context, snap) {
              final sets = snap.data ?? const <ExhibitSet>[];
              if (sets.isEmpty) {
                return Text(
                  'No exhibit sets yet.',
                  style: PLDesign.caption,
                );
              }
              return Column(
                children: sets
                    .map((s) => _ExhibitSetTile(set: s, busy: _busy, onClone: organizationId == null
                            ? null
                            : () => _shareToTeam(s, convert: false), onConvert: organizationId == null
                            ? null
                            : () => _shareToTeam(s, convert: true), onDelete: () {
                          _run(() => AttorneyExhibitService.deleteSet(s.id));
                        }, onManifest: () async {
                          final messenger = ScaffoldMessenger.of(context);
                          await _run(() async {
                            final r = await AttorneyExhibitService
                                .generateManifest(s.id);
                            messenger.showSnackBar(
                              SnackBar(
                                content: Text(
                                  'Manifest: ${r['entryCount'] ?? 0} entries',
                                ),
                              ),
                            );
                          });
                        }))
                    .toList(),
              );
            },
          ),
        ],
      ),
    );
  }
}

class _ExhibitSetTile extends StatelessWidget {
  const _ExhibitSetTile({
    required this.set,
    required this.busy,
    required this.onDelete,
    required this.onManifest,
    this.onClone,
    this.onConvert,
  });

  final ExhibitSet set;
  final bool busy;
  final VoidCallback onDelete;
  final VoidCallback onManifest;

  /// Null when the attorney has no firm binding — sharing is then unavailable.
  final VoidCallback? onClone;
  final VoidCallback? onConvert;

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.only(bottom: 8),
      child: Row(
        children: [
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Text(
                  set.title,
                  style: PLDesign.body.copyWith(fontWeight: FontWeight.w600),
                ),
                Text(
                  '${set.itemCount} exhibit(s) · ${set.status} · ${set.labelScheme}',
                  style: PLDesign.caption,
                ),
              ],
            ),
          ),
          if (onClone != null)
            IconButton(
              tooltip: 'Copy to team workspace',
              onPressed: busy ? null : onClone,
              icon: const Icon(Icons.group_add_outlined, size: 18),
            ),
          if (onConvert != null)
            IconButton(
              tooltip: 'Convert to team set',
              onPressed: busy ? null : onConvert,
              icon: const Icon(Icons.share_outlined, size: 18),
            ),
          IconButton(
            tooltip: 'Generate manifest',
            onPressed: busy ? null : onManifest,
            icon: const Icon(Icons.description_outlined, size: 18),
          ),
          IconButton(
            tooltip: 'Delete set',
            onPressed: busy ? null : onDelete,
            icon: const Icon(Icons.delete_outline, size: 18),
          ),
        ],
      ),
    );
  }
}
