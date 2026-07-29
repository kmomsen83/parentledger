import 'package:flutter/material.dart';

import '../../config/feature_flags.dart';
import '../../design/design.dart';
import '../../services/attorney_team_exhibit_service.dart';
import '../../services/counsel_display_names.dart';
import '../../services/finance/feature_flags_service.dart';
import 'attorney_firm_directory_picker.dart';

/// Team-shared exhibit workspace (Phase 3.1). Hidden unless
/// [teamSharedExhibitsEnabled] and the signed-in attorney is an active member
/// of an attorney organization. Server-side permission checks are authoritative;
/// this widget only decides which controls are worth rendering.
class AttorneyTeamExhibitPanel extends StatefulWidget {
  const AttorneyTeamExhibitPanel({
    super.key,
    required this.caseId,
    required this.organizationId,
  });

  final String caseId;
  final String organizationId;

  @override
  State<AttorneyTeamExhibitPanel> createState() =>
      _AttorneyTeamExhibitPanelState();
}

class _AttorneyTeamExhibitPanelState extends State<AttorneyTeamExhibitPanel> {
  bool _busy = false;
  String? _error;
  bool _includeArchived = false;

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _error = null;
    });
    try {
      await action();
    } on TeamEditConflict catch (conflict) {
      if (mounted) await _showConflictDialog(conflict);
    } catch (e) {
      if (mounted) setState(() => _error = e.toString());
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _showConflictDialog(TeamEditConflict conflict) async {
    final fields = conflict.changedFields.isEmpty
        ? 'not recorded'
        : conflict.changedFields.join(', ');
    final editorId = conflict.lastEditedByUserId?.trim() ?? '';
    final editorName = editorId.isEmpty
        ? 'a firm colleague'
        : await CounselDisplayNames.resolve(editorId, fallback: 'a firm colleague');
    if (!mounted) return;
    await showDialog<void>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Someone else edited this set'),
        content: Text(
          'Another member of your firm saved changes first.\n\n'
          'Current version: ${conflict.currentVersion}\n'
          'Last edited by: $editorName\n'
          'Changed: $fields\n\n'
          'Your change was not applied. Review the latest version, then retry.',
        ),
        actions: [
          FilledButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Review latest'),
          ),
        ],
      ),
    );
  }

  Future<bool> _confirm({
    required String title,
    required String message,
    required String confirmLabel,
  }) async {
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: Text(message),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: Text(confirmLabel),
          ),
        ],
      ),
    );
    return ok == true;
  }

  Future<String?> _promptText({
    required String title,
    required String hint,
  }) async {
    final ctrl = TextEditingController();
    final value = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          decoration: InputDecoration(hintText: hint),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
            child: const Text('Save'),
          ),
        ],
      ),
    );
    ctrl.dispose();
    final trimmed = value?.trim() ?? '';
    return trimmed.isEmpty ? null : trimmed;
  }

  Future<void> _createSet(String visibility) async {
    final title = await _promptText(
      title: visibility == 'team' ? 'New team exhibit set' : 'New private set',
      hint: 'e.g. Hearing exhibits',
    );
    if (title == null) return;
    await _run(() => AttorneyTeamExhibitService.createSet(
          caseId: widget.caseId,
          title: title,
          visibility: visibility,
        ));
  }

  @override
  Widget build(BuildContext context) {
    FeatureFlagsService.instance.ensureStarted();
    final flags = FeatureFlagsService.instance.flags;
    if (!flags.isEnabled(FeatureFlag.teamSharedExhibitsEnabled)) {
      return const SizedBox.shrink();
    }

    return StreamBuilder<TeamMembership?>(
      stream: AttorneyTeamExhibitService.watchMembership(widget.organizationId),
      builder: (context, memberSnap) {
        final membership = memberSnap.data;
        if (membership == null || !membership.isActive) {
          return const SizedBox.shrink();
        }
        if (!membership.can('viewTeamExhibitSets')) {
          return const SizedBox.shrink();
        }
        return _buildPanel(context, membership, flags);
      },
    );
  }

  Widget _buildPanel(
    BuildContext context,
    TeamMembership membership,
    FeatureFlagSet flags,
  ) {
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
                  'Team Exhibit Workspace',
                  style: PLDesign.sectionTitle.copyWith(fontSize: 15),
                ),
              ),
              _RoleChip(role: membership.role),
              if (membership.can('createTeamExhibitSets')) ...[
                const SizedBox(width: 8),
                OutlinedButton.icon(
                  onPressed: _busy ? null : () => _createSet('team'),
                  icon: const Icon(Icons.group_add_outlined, size: 16),
                  label: const Text('New team set'),
                  style: OutlinedButton.styleFrom(
                    foregroundColor: PLDesign.textPrimary,
                    side: const BorderSide(color: PLDesign.border),
                  ),
                ),
              ],
            ],
          ),
          const SizedBox(height: 8),
          const _WorkProductBanner(),
          if (_error != null) ...[
            const SizedBox(height: 8),
            Text(
              _error!,
              style: PLDesign.caption.copyWith(color: PLDesign.danger),
            ),
          ],
          const SizedBox(height: 6),
          Row(
            children: [
              Checkbox(
                value: _includeArchived,
                onChanged: _busy
                    ? null
                    : (v) => setState(() => _includeArchived = v == true),
              ),
              Text('Show archived', style: PLDesign.caption),
            ],
          ),
          StreamBuilder<List<TeamExhibitSet>>(
            stream: AttorneyTeamExhibitService.watchSets(
              organizationId: widget.organizationId,
              caseId: widget.caseId,
              includeArchived: _includeArchived,
            ),
            builder: (context, snap) {
              final sets = snap.data ?? const <TeamExhibitSet>[];
              if (sets.isEmpty) {
                return Padding(
                  padding: const EdgeInsets.only(top: 4),
                  child: Text(
                    'No team exhibit sets for this matter yet.',
                    style: PLDesign.caption,
                  ),
                );
              }
              return Column(
                children: [
                  for (final s in sets)
                    _TeamSetTile(
                      set: s,
                      membership: membership,
                      flags: flags,
                      busy: _busy,
                      organizationId: widget.organizationId,
                      caseId: widget.caseId,
                      run: _run,
                      confirm: _confirm,
                      promptText: _promptText,
                    ),
                ],
              );
            },
          ),
        ],
      ),
    );
  }
}

class _WorkProductBanner extends StatelessWidget {
  const _WorkProductBanner();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 8),
      decoration: BoxDecoration(
        color: PLDesign.info.withValues(alpha: .08),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: PLDesign.info.withValues(alpha: .4)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          const Icon(Icons.shield_outlined, size: 16, color: PLDesign.info),
          const SizedBox(width: 8),
          Expanded(
            child: Text(
              'Attorney work product. Visible only to authorized members of '
              'your firm with access to this matter.',
              style: PLDesign.caption.copyWith(height: 1.35),
            ),
          ),
        ],
      ),
    );
  }
}

class _RoleChip extends StatelessWidget {
  const _RoleChip({required this.role});

  final String role;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: PLDesign.card,
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: PLDesign.border),
      ),
      child: Text(
        role.replaceAll('_', ' '),
        style: PLDesign.caption.copyWith(fontSize: 11),
      ),
    );
  }
}

class _TeamSetTile extends StatelessWidget {
  const _TeamSetTile({
    required this.set,
    required this.membership,
    required this.flags,
    required this.busy,
    required this.organizationId,
    required this.caseId,
    required this.run,
    required this.confirm,
    required this.promptText,
  });

  final TeamExhibitSet set;
  final TeamMembership membership;
  final FeatureFlagSet flags;
  final bool busy;
  final String organizationId;
  final String caseId;
  final Future<void> Function(Future<void> Function()) run;
  final Future<bool> Function({
    required String title,
    required String message,
    required String confirmLabel,
  }) confirm;
  final Future<String?> Function({required String title, required String hint})
      promptText;

  bool get _canEdit =>
      membership.can('editTeamExhibitSets') && !set.isArchived;

  @override
  Widget build(BuildContext context) {
    final lockingOn = flags.isEnabled(FeatureFlag.teamExhibitLockingEnabled);
    final versioningOn =
        flags.isEnabled(FeatureFlag.teamExhibitVersioningEnabled);
    final activityOn =
        flags.isEnabled(FeatureFlag.teamExhibitActivityLogEnabled);

    return Container(
      margin: const EdgeInsets.only(bottom: 10),
      padding: const EdgeInsets.all(10),
      decoration: BoxDecoration(
        color: PLDesign.card,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: PLDesign.border),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Row(
            children: [
              Expanded(
                child: Text(
                  set.title,
                  style: PLDesign.body.copyWith(fontWeight: FontWeight.w600),
                ),
              ),
              _Badge(
                label: set.isTeamVisible ? 'Team' : 'Private',
                color: set.isTeamVisible ? PLDesign.primary : PLDesign.textMuted,
              ),
              const SizedBox(width: 6),
              _Badge(label: set.status.replaceAll('_', ' ')),
              const SizedBox(width: 6),
              _Badge(label: 'v${set.version}'),
            ],
          ),
          const SizedBox(height: 4),
          Text(
            '${set.itemCount} exhibit(s) · created by '
            '${set.createdByDisplayName.isEmpty ? 'counsel' : set.createdByDisplayName}',
            style: PLDesign.caption,
          ),
          if (set.lastEditedByUserId != null)
            FutureBuilder<String>(
              future: CounselDisplayNames.resolve(
                set.lastEditedByUserId!,
                fallback: 'a firm colleague',
              ),
              builder: (context, snap) {
                final who = snap.data ?? 'a firm colleague';
                return Text(
                  'Last edited by $who'
                  '${set.lastEditedAt != null ? ' · ${_formatTime(set.lastEditedAt!)}' : ''}',
                  style: PLDesign.caption,
                );
              },
            ),
          if (set.assignedLeadAttorneyUserId != null)
            FutureBuilder<String>(
              future: CounselDisplayNames.resolve(
                set.assignedLeadAttorneyUserId!,
                fallback: 'Lead counsel',
              ),
              builder: (context, snap) {
                return Text(
                  'Lead attorney: ${snap.data ?? 'Lead counsel'}',
                  style: PLDesign.caption,
                );
              },
            ),
          if (set.legacySourceSetId != null)
            Text(
              'Cloned from a private exhibit set',
              style: PLDesign.caption,
            ),
          const SizedBox(height: 6),
          _CollaboratorStrip(userIds: set.collaboratorUserIds),
          if (lockingOn && set.isExportLocked) ...[
            const SizedBox(height: 6),
            const _LockNotice(
              icon: Icons.lock_outline,
              color: PLDesign.danger,
              message:
                  'Export-locked for final review. Editing is blocked until an '
                  'authorized member unlocks it.',
            ),
          ],
          if (lockingOn && set.isSoftLocked) ...[
            const SizedBox(height: 6),
            const _LockNotice(
              icon: Icons.warning_amber_outlined,
              color: PLDesign.warning,
              message:
                  'Locked for review. Edits require an override, which is '
                  'recorded in the activity log.',
            ),
          ],
          const SizedBox(height: 8),
          Wrap(
            spacing: 6,
            runSpacing: 6,
            children: [
              if (!set.isTeamVisible &&
                  membership.can('editTeamExhibitSets') &&
                  !set.isArchived)
                _Action(
                  icon: Icons.share_outlined,
                  label: 'Share with firm',
                  busy: busy,
                  onTap: () async {
                    final ok = await confirm(
                      title: 'Share with your firm?',
                      message:
                          'This makes the exhibit set visible to authorized '
                          'members of your firm who have access to this matter. '
                          'This changes visibility and is recorded in the audit '
                          'log.',
                      confirmLabel: 'Share',
                    );
                    if (!ok) return;
                    await run(() => AttorneyTeamExhibitService.shareWithTeam(
                          caseId: caseId,
                          exhibitSetId: set.id,
                          expectedVersion: set.version,
                        ));
                  },
                ),
              if (membership.can('manageTeamMembers') && !set.isArchived) ...[
                _Action(
                  icon: Icons.person_add_alt,
                  label: 'Add collaborator',
                  busy: busy,
                  onTap: () async {
                    final member = await AttorneyFirmDirectoryPicker.show(
                      context,
                      organizationId: organizationId,
                      title: 'Add collaborator',
                      excludeUserIds: set.collaboratorUserIds.toSet(),
                    );
                    if (member == null) return;
                    await run(() => AttorneyTeamExhibitService.addCollaborator(
                          caseId: caseId,
                          exhibitSetId: set.id,
                          collaboratorUserId: member.userId,
                          expectedVersion: set.version,
                          role: member.role,
                        ));
                  },
                ),
                _Action(
                  icon: Icons.manage_accounts_outlined,
                  label: 'Permissions',
                  busy: busy,
                  onTap: () => _openPermissionsPanel(context),
                ),
                _Action(
                  icon: Icons.gavel_outlined,
                  label: 'Assign lead',
                  busy: busy,
                  onTap: () async {
                    final member = await AttorneyFirmDirectoryPicker.show(
                      context,
                      organizationId: organizationId,
                      title: 'Assign lead attorney',
                    );
                    if (member == null) return;
                    await run(() => AttorneyTeamExhibitService.assignLeadAttorney(
                          caseId: caseId,
                          exhibitSetId: set.id,
                          leadAttorneyUserId: member.userId,
                          expectedVersion: set.version,
                        ));
                  },
                ),
              ],
              if (_canEdit)
                _Action(
                  icon: Icons.edit_outlined,
                  label: 'Rename',
                  busy: busy,
                  onTap: () async {
                    final title = await promptText(
                      title: 'Rename exhibit set',
                      hint: set.title,
                    );
                    if (title == null) return;
                    await run(() => AttorneyTeamExhibitService.updateSet(
                          caseId: caseId,
                          exhibitSetId: set.id,
                          expectedVersion: set.version,
                          title: title,
                          overrideLock: set.isSoftLocked,
                        ));
                  },
                ),
              if (lockingOn &&
                  membership.can('lockTeamExhibitSets') &&
                  !set.isLocked &&
                  !set.isArchived)
                _Action(
                  icon: Icons.lock_outline,
                  label: 'Lock for review',
                  busy: busy,
                  onTap: () => run(() => AttorneyTeamExhibitService.lockSet(
                        caseId: caseId,
                        exhibitSetId: set.id,
                        expectedVersion: set.version,
                      )),
                ),
              if (lockingOn &&
                  membership.can('unlockTeamExhibitSets') &&
                  set.isLocked)
                _Action(
                  icon: Icons.lock_open_outlined,
                  label: 'Unlock',
                  busy: busy,
                  onTap: () => run(() => AttorneyTeamExhibitService.unlockSet(
                        caseId: caseId,
                        exhibitSetId: set.id,
                        expectedVersion: set.version,
                      )),
                ),
              if (versioningOn && membership.can('viewTeamExhibitHistory'))
                _Action(
                  icon: Icons.history,
                  label: 'Version history',
                  busy: busy,
                  onTap: () => _openVersionHistory(context),
                ),
              if (activityOn && membership.can('viewTeamExhibitHistory'))
                _Action(
                  icon: Icons.list_alt_outlined,
                  label: 'Activity',
                  busy: busy,
                  onTap: () => _openActivity(context),
                ),
              if (membership.can('exportTeamExhibits'))
                _Action(
                  icon: Icons.description_outlined,
                  label: 'Manifest',
                  busy: busy,
                  onTap: () async {
                    final messenger = ScaffoldMessenger.of(context);
                    await run(() async {
                      final r =
                          await AttorneyTeamExhibitService.generateManifest(
                        caseId: caseId,
                        exhibitSetId: set.id,
                      );
                      messenger.showSnackBar(
                        SnackBar(
                          content: Text(
                            'Manifest: ${r['entryCount'] ?? 0} entries',
                          ),
                        ),
                      );
                    });
                  },
                ),
              if (membership.can('archiveTeamExhibitSets') && !set.isArchived)
                _Action(
                  icon: Icons.archive_outlined,
                  label: 'Archive',
                  busy: busy,
                  onTap: () async {
                    final ok = await confirm(
                      title: 'Archive this exhibit set?',
                      message:
                          'The set is retained and can be restored. Source '
                          'evidence is never affected.',
                      confirmLabel: 'Archive',
                    );
                    if (!ok) return;
                    await run(() => AttorneyTeamExhibitService.archiveSet(
                          caseId: caseId,
                          exhibitSetId: set.id,
                          expectedVersion: set.version,
                        ));
                  },
                ),
              if (membership.can('restoreTeamExhibitSets') && set.isArchived)
                _Action(
                  icon: Icons.unarchive_outlined,
                  label: 'Restore',
                  busy: busy,
                  onTap: () => run(() => AttorneyTeamExhibitService.restoreSet(
                        caseId: caseId,
                        exhibitSetId: set.id,
                        expectedVersion: set.version,
                      )),
                ),
            ],
          ),
        ],
      ),
    );
  }

  void _openPermissionsPanel(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: PLDesign.surface,
      isScrollControlled: true,
      builder: (ctx) => _PermissionsSheet(
        set: set,
        caseId: caseId,
        onSubmit: (uid, permissions) async {
          Navigator.pop(ctx);
          await run(
            () => AttorneyTeamExhibitService.updateCollaboratorPermissions(
              caseId: caseId,
              exhibitSetId: set.id,
              collaboratorUserId: uid,
              permissions: permissions,
              expectedVersion: set.version,
            ),
          );
        },
      ),
    );
  }

  void _openVersionHistory(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: PLDesign.surface,
      isScrollControlled: true,
      builder: (ctx) => _HistorySheet(
        title: 'Version history · ${set.title}',
        child: StreamBuilder<List<TeamExhibitVersion>>(
          stream: AttorneyTeamExhibitService.watchVersions(
            organizationId: organizationId,
            caseId: caseId,
            exhibitSetId: set.id,
          ),
          builder: (context, snap) {
            final versions = snap.data ?? const <TeamExhibitVersion>[];
            if (versions.isEmpty) {
              return Text('No snapshots yet.', style: PLDesign.caption);
            }
            return Column(
              children: [
                for (final v in versions)
                  ListTile(
                    dense: true,
                    title: Text(
                      'v${v.version} · ${v.reason.replaceAll('_', ' ')}',
                      style: PLDesign.body,
                    ),
                    subtitle: Text(
                      '${v.createdByDisplayName}'
                      '${v.createdAt != null ? ' · ${_formatTime(v.createdAt!)}' : ''}'
                      '${v.restoredFromVersion != null ? ' · restored from v${v.restoredFromVersion}' : ''}',
                      style: PLDesign.caption,
                    ),
                    trailing: _canEdit
                        ? TextButton(
                            onPressed: () async {
                              Navigator.pop(ctx);
                              final ok = await confirm(
                                title: 'Restore v${v.version}?',
                                message:
                                    'Restoring writes a new version. Earlier '
                                    'snapshots and source evidence references '
                                    'are preserved.',
                                confirmLabel: 'Restore',
                              );
                              if (!ok) return;
                              await run(
                                () => AttorneyTeamExhibitService.restoreVersion(
                                  caseId: caseId,
                                  exhibitSetId: set.id,
                                  versionId: v.id,
                                  expectedVersion: set.version,
                                ),
                              );
                            },
                            child: const Text('Restore'),
                          )
                        : null,
                  ),
              ],
            );
          },
        ),
      ),
    );
  }

  void _openActivity(BuildContext context) {
    showModalBottomSheet<void>(
      context: context,
      backgroundColor: PLDesign.surface,
      isScrollControlled: true,
      builder: (ctx) => _HistorySheet(
        title: 'Activity · ${set.title}',
        child: StreamBuilder<List<TeamExhibitActivity>>(
          stream: AttorneyTeamExhibitService.watchActivity(
            organizationId: organizationId,
            caseId: caseId,
            exhibitSetId: set.id,
          ),
          builder: (context, snap) {
            final events = snap.data ?? const <TeamExhibitActivity>[];
            if (events.isEmpty) {
              return Text('No activity recorded.', style: PLDesign.caption);
            }
            return Column(
              children: [
                for (final e in events)
                  ListTile(
                    dense: true,
                    title: Text(
                      e.eventType.replaceAll('_', ' '),
                      style: PLDesign.body,
                    ),
                    subtitle: Text(
                      '${e.actorDisplayName.isEmpty ? e.actorRole : e.actorDisplayName}'
                      '${e.newVersion != null ? ' · v${e.newVersion}' : ''}'
                      '${e.timestamp != null ? ' · ${_formatTime(e.timestamp!)}' : ''}',
                      style: PLDesign.caption,
                    ),
                  ),
              ],
            );
          },
        ),
      ),
    );
  }
}

class _PermissionsSheet extends StatefulWidget {
  const _PermissionsSheet({
    required this.set,
    required this.caseId,
    required this.onSubmit,
  });

  final TeamExhibitSet set;
  final String caseId;
  final Future<void> Function(String uid, List<String> permissions) onSubmit;

  @override
  State<_PermissionsSheet> createState() => _PermissionsSheetState();
}

class _PermissionsSheetState extends State<_PermissionsSheet> {
  static const _grantable = [
    'viewTeamExhibitSets',
    'editTeamExhibitSets',
    'reorderTeamExhibitItems',
    'addTeamRedactions',
    'removeTeamRedactions',
    'addTeamNotes',
    'exportTeamExhibits',
    'viewTeamExhibitHistory',
    'archiveTeamExhibitSets',
    'restoreTeamExhibitSets',
    'lockTeamExhibitSets',
    'unlockTeamExhibitSets',
  ];

  static String _permissionLabel(String key) {
    const labels = {
      'viewTeamExhibitSets': 'View exhibit sets',
      'editTeamExhibitSets': 'Edit exhibit sets',
      'reorderTeamExhibitItems': 'Reorder exhibits',
      'addTeamReded': 'Add redactions',
      'removeTeamReded': 'Remove redactions',
      'addTeamNotes': 'Add notes',
      'exportTeamExhibits': 'Export exhibits',
      'viewTeamExhibitHistory': 'View history',
      'archiveTeamExhibitSets': 'Archive sets',
      'restoreTeamExhibitSets': 'Restore sets',
      'lockTeamExhibitSets': 'Lock for export',
      'unlockTeamExhibitSets': 'Unlock export',
    };
    return labels[key] ?? key;
  }

  String? _selectedUid;
  final Set<String> _selected = {'viewTeamExhibitSets'};

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                'Collaborator permissions',
                style: PLDesign.sectionTitle.copyWith(fontSize: 15),
              ),
              const SizedBox(height: 4),
              Text(
                'Grants apply to this exhibit set only and are enforced on the '
                'server.',
                style: PLDesign.caption,
              ),
              const SizedBox(height: 10),
              DropdownButtonFormField<String>(
                initialValue: _selectedUid,
                decoration: const InputDecoration(labelText: 'Collaborator'),
                dropdownColor: PLDesign.surface,
                items: [
                  for (final uid in widget.set.collaboratorUserIds)
                    DropdownMenuItem(
                      value: uid,
                      child: FutureBuilder<String>(
                        future: CounselDisplayNames.resolve(
                          uid,
                          fallback: 'Counsel',
                        ),
                        builder: (context, snap) => Text(
                          snap.data ?? 'Counsel',
                          overflow: TextOverflow.ellipsis,
                        ),
                      ),
                    ),
                ],
                onChanged: (v) => setState(() => _selectedUid = v),
              ),
              const SizedBox(height: 8),
              for (final p in _grantable)
                CheckboxListTile(
                  dense: true,
                  value: _selected.contains(p),
                  title: Text(_permissionLabel(p), style: PLDesign.caption),
                  onChanged: (v) => setState(() {
                    if (v == true) {
                      _selected.add(p);
                    } else {
                      _selected.remove(p);
                    }
                  }),
                ),
              const SizedBox(height: 8),
              Align(
                alignment: Alignment.centerRight,
                child: FilledButton(
                  onPressed: _selectedUid == null
                      ? null
                      : () => widget.onSubmit(
                            _selectedUid!,
                            _selected.toList(),
                          ),
                  child: const Text('Save permissions'),
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _HistorySheet extends StatelessWidget {
  const _HistorySheet({required this.title, required this.child});

  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    return SafeArea(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: SingleChildScrollView(
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(title, style: PLDesign.sectionTitle.copyWith(fontSize: 15)),
              const SizedBox(height: 10),
              child,
            ],
          ),
        ),
      ),
    );
  }
}

class _CollaboratorStrip extends StatelessWidget {
  const _CollaboratorStrip({required this.userIds});

  final List<String> userIds;

  @override
  Widget build(BuildContext context) {
    if (userIds.isEmpty) return const SizedBox.shrink();
    final shown = userIds.take(6).toList();
    return FutureBuilder<Map<String, String>>(
      future: CounselDisplayNames.resolveMany(shown, fallback: 'Counsel'),
      builder: (context, snap) {
        final names = snap.data ?? const <String, String>{};
        return Row(
          children: [
            for (final uid in shown)
              Padding(
                padding: const EdgeInsets.only(right: 4),
                child: Tooltip(
                  message: names[uid] ?? 'Counsel',
                  child: Container(
                    width: 24,
                    height: 24,
                    alignment: Alignment.center,
                    decoration: BoxDecoration(
                      color: PLDesign.primary.withValues(alpha: .18),
                      shape: BoxShape.circle,
                      border: Border.all(color: PLDesign.border),
                    ),
                    child: Text(
                      () {
                        final n = names[uid] ?? 'C';
                        return n.isEmpty ? 'C' : n.substring(0, 1).toUpperCase();
                      }(),
                      style: PLDesign.caption.copyWith(fontSize: 11),
                    ),
                  ),
                ),
              ),
            if (userIds.length > shown.length)
              Text(
                '+${userIds.length - shown.length}',
                style: PLDesign.caption,
              ),
          ],
        );
      },
    );
  }
}

class _LockNotice extends StatelessWidget {
  const _LockNotice({
    required this.icon,
    required this.color,
    required this.message,
  });

  final IconData icon;
  final Color color;
  final String message;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      decoration: BoxDecoration(
        color: color.withValues(alpha: .08),
        borderRadius: BorderRadius.circular(8),
        border: Border.all(color: color.withValues(alpha: .4)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(icon, size: 15, color: color),
          const SizedBox(width: 6),
          Expanded(child: Text(message, style: PLDesign.caption)),
        ],
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge({required this.label, this.color});

  final String label;
  final Color? color;

  @override
  Widget build(BuildContext context) {
    final c = color ?? PLDesign.textMuted;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 7, vertical: 3),
      decoration: BoxDecoration(
        color: c.withValues(alpha: .12),
        borderRadius: BorderRadius.circular(999),
        border: Border.all(color: c.withValues(alpha: .4)),
      ),
      child: Text(label, style: PLDesign.caption.copyWith(fontSize: 11)),
    );
  }
}

class _Action extends StatelessWidget {
  const _Action({
    required this.icon,
    required this.label,
    required this.busy,
    required this.onTap,
  });

  final IconData icon;
  final String label;
  final bool busy;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    return OutlinedButton.icon(
      onPressed: busy ? null : onTap,
      icon: Icon(icon, size: 14),
      label: Text(label, style: PLDesign.caption),
      style: OutlinedButton.styleFrom(
        foregroundColor: PLDesign.textPrimary,
        side: const BorderSide(color: PLDesign.border),
        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
        minimumSize: const Size(0, 32),
      ),
    );
  }
}

String _formatTime(DateTime dt) {
  final local = dt.toLocal();
  final m = local.month.toString().padLeft(2, '0');
  final d = local.day.toString().padLeft(2, '0');
  final h = local.hour.toString().padLeft(2, '0');
  final min = local.minute.toString().padLeft(2, '0');
  return '$m/$d $h:$min';
}
