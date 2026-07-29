import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../../services/attorney_firm_admin_service.dart';
import 'counsel_light_theme.dart';

/// Elite firm administration console for attorney organizations.
///
/// Manages firm profile, member directory, roles, and access status.
/// Permission changes are enforced server-side via callables.
class AttorneyFirmAdminScreen extends StatefulWidget {
  const AttorneyFirmAdminScreen({super.key});

  @override
  State<AttorneyFirmAdminScreen> createState() =>
      _AttorneyFirmAdminScreenState();
}

class _AttorneyFirmAdminScreenState extends State<AttorneyFirmAdminScreen> {
  final _search = TextEditingController();
  String _statusFilter = 'all';
  String _roleFilter = 'all';
  bool _busy = false;

  @override
  void dispose() {
    _search.dispose();
    super.dispose();
  }

  Future<void> _run(Future<void> Function() action) async {
    if (_busy) return;
    final messenger = ScaffoldMessenger.of(context);
    setState(() => _busy = true);
    try {
      await action();
    } catch (e) {
      messenger.showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _provision() async {
    final messenger = ScaffoldMessenger.of(context);
    final name = await _prompt(
      title: 'Create your firm',
      hint: 'Firm or practice name',
      confirmLabel: 'Create firm',
    );
    if (name == null) return;
    await _run(() async {
      await AttorneyFirmAdminService.provisionOrganization(displayName: name);
      messenger.showSnackBar(
        const SnackBar(content: Text('Firm workspace created.')),
      );
    });
  }

  Future<void> _editProfile(FirmOrganization org) async {
    final nameCtrl = TextEditingController(text: org.displayName);
    final addressCtrl = TextEditingController(text: org.address ?? '');
    final phoneCtrl = TextEditingController(text: org.phone ?? '');
    final websiteCtrl = TextEditingController(text: org.website ?? '');
    final tzCtrl =
        TextEditingController(text: org.timeZone ?? 'America/New_York');
    var language = org.defaultLanguage ?? 'en';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Firm profile'),
          content: SizedBox(
            width: 480,
            child: SingleChildScrollView(
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  TextField(
                    controller: nameCtrl,
                    decoration: const InputDecoration(labelText: 'Firm name'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: addressCtrl,
                    decoration: const InputDecoration(labelText: 'Address'),
                    maxLines: 2,
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: phoneCtrl,
                    decoration: const InputDecoration(labelText: 'Phone'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: websiteCtrl,
                    decoration: const InputDecoration(labelText: 'Website'),
                  ),
                  const SizedBox(height: 10),
                  TextField(
                    controller: tzCtrl,
                    decoration: const InputDecoration(labelText: 'Time zone'),
                  ),
                  const SizedBox(height: 10),
                  DropdownButtonFormField<String>(
                    initialValue: language,
                    decoration:
                        const InputDecoration(labelText: 'Default language'),
                    items: [
                      for (final l in AttorneyFirmAdminService.languageOptions)
                        DropdownMenuItem(
                            value: l, child: Text(l.toUpperCase())),
                    ],
                    onChanged: (v) => setLocal(() => language = v ?? 'en'),
                  ),
                  const SizedBox(height: 8),
                  const Text(
                    'Logo upload uses a secure URL field for now (Storage upload deferred).',
                    style: TextStyle(fontSize: 12, color: Color(0xff64748b)),
                  ),
                ],
              ),
            ),
          ),
          actions: [
            TextButton(
                onPressed: () => Navigator.pop(ctx, false),
                child: const Text('Cancel')),
            FilledButton(
                onPressed: () => Navigator.pop(ctx, true),
                child: const Text('Save')),
          ],
        ),
      ),
    );
    if (ok != true) return;
    await _run(
      () => AttorneyFirmAdminService.updateProfile(
        displayName: nameCtrl.text.trim(),
        address: addressCtrl.text.trim(),
        phone: phoneCtrl.text.trim(),
        website: websiteCtrl.text.trim(),
        timeZone: tzCtrl.text.trim(),
        defaultLanguage: language,
      ),
    );
  }

  Future<void> _addMember() async {
    final messenger = ScaffoldMessenger.of(context);
    final emailCtrl = TextEditingController();
    var role = 'associate';
    final ok = await showDialog<bool>(
      context: context,
      builder: (ctx) => StatefulBuilder(
        builder: (ctx, setLocal) => AlertDialog(
          title: const Text('Add firm member'),
          content: SizedBox(
            width: 420,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Text(
                  'They must already have a ParentLedger counsel account. '
                  'Adding them binds their account to this firm.',
                  style: TextStyle(
                    fontSize: 13,
                    height: 1.4,
                    color: Color(0xff64748b),
                  ),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: emailCtrl,
                  autofocus: true,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                    labelText: 'Counsel email',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  initialValue: role,
                  decoration: const InputDecoration(
                    labelText: 'Role',
                    border: OutlineInputBorder(),
                  ),
                  items: [
                    for (final r in AttorneyFirmAdminService.roleOptions)
                      DropdownMenuItem(
                        value: r,
                        child: Text(AttorneyFirmAdminService.roleLabel(r)),
                      ),
                  ],
                  onChanged: (v) {
                    if (v != null) setLocal(() => role = v);
                  },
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
              child: const Text('Add member'),
            ),
          ],
        ),
      ),
    );
    final email = emailCtrl.text.trim();
    emailCtrl.dispose();
    if (ok != true || email.isEmpty) return;
    await _run(() async {
      await AttorneyFirmAdminService.upsertMember(
        inviteeEmail: email,
        role: role,
        status: 'active',
      );
      messenger.showSnackBar(
        SnackBar(content: Text('Added $email to the firm.')),
      );
    });
  }

  Future<String?> _prompt({
    required String title,
    required String hint,
    String? initial,
    required String confirmLabel,
  }) async {
    final ctrl = TextEditingController(text: initial ?? '');
    final value = await showDialog<String>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: Text(title),
        content: TextField(
          controller: ctrl,
          autofocus: true,
          textCapitalization: TextCapitalization.words,
          decoration: InputDecoration(
            hintText: hint,
            border: const OutlineInputBorder(),
          ),
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, ctrl.text.trim()),
            child: Text(confirmLabel),
          ),
        ],
      ),
    );
    ctrl.dispose();
    final trimmed = value?.trim() ?? '';
    return trimmed.isEmpty ? null : trimmed;
  }

  @override
  Widget build(BuildContext context) {
    return CounselLightSurface(
      child: _buildBody(context),
    );
  }

  Widget _buildBody(BuildContext context) {
    return StreamBuilder<String?>(
      stream: AttorneyFirmAdminService.watchOrganizationId(),
      builder: (context, orgIdSnap) {
        final organizationId = orgIdSnap.data;
        if (organizationId == null) {
          return _ProvisionEmptyState(
            busy: _busy,
            onProvision: _provision,
          );
        }
        return StreamBuilder<FirmOrganization?>(
          stream: AttorneyFirmAdminService.watchOrganization(organizationId),
          builder: (context, orgSnap) {
            return StreamBuilder<FirmMember?>(
              stream:
                  AttorneyFirmAdminService.watchMyMembership(organizationId),
              builder: (context, meSnap) {
                return StreamBuilder<List<FirmMember>>(
                  stream: AttorneyFirmAdminService.watchMembers(organizationId),
                  builder: (context, membersSnap) {
                    final org = orgSnap.data;
                    final me = meSnap.data;
                    final members = membersSnap.data ?? const <FirmMember>[];
                    final canManage = me?.canManage == true && me!.isActive;

                    if (orgSnap.hasError || membersSnap.hasError) {
                      return const _CenteredMessage(
                        'Could not load firm administration.',
                        danger: true,
                      );
                    }
                    if (org == null ||
                        meSnap.connectionState == ConnectionState.waiting &&
                            me == null) {
                      return const Center(child: CircularProgressIndicator());
                    }
                    if (me == null || !me.isActive) {
                      return const _CenteredMessage(
                        'Your firm membership is not active. Contact a firm administrator.',
                      );
                    }

                    final active =
                        members.where((m) => m.status == 'active').length;
                    final invited =
                        members.where((m) => m.status == 'invited').length;
                    final disabled =
                        members.where((m) => m.status == 'disabled').length;

                    final q = _search.text.trim().toLowerCase();
                    final filtered = members.where((m) {
                      if (_statusFilter != 'all' && m.status != _statusFilter) {
                        return false;
                      }
                      if (_roleFilter != 'all' && m.role != _roleFilter) {
                        return false;
                      }
                      if (q.isEmpty) return true;
                      return m.displayName.toLowerCase().contains(q) ||
                          (m.email ?? '').toLowerCase().contains(q) ||
                          m.role.toLowerCase().contains(q) ||
                          (m.title ?? '').toLowerCase().contains(q) ||
                          (m.practiceArea ?? '').toLowerCase().contains(q) ||
                          (m.officeLocation ?? '').toLowerCase().contains(q) ||
                          m.userId.toLowerCase().contains(q);
                    }).toList();

                    return ListView(
                      padding: const EdgeInsets.fromLTRB(24, 20, 24, 48),
                      children: [
                        _FirmHero(
                          org: org,
                          canManage: canManage,
                          busy: _busy,
                          onRename: () => _editProfile(org),
                        ),
                        const SizedBox(height: 16),
                        const _TrustBanner(),
                        const SizedBox(height: 16),
                        FutureBuilder<FirmOrganizationStats>(
                          future: AttorneyFirmAdminService.fetchStatistics(),
                          builder: (context, statsSnap) {
                            final s = statsSnap.data;
                            if (s == null) return const SizedBox.shrink();
                            return Padding(
                              padding: const EdgeInsets.only(bottom: 16),
                              child: Wrap(
                                spacing: 12,
                                runSpacing: 12,
                                children: [
                                  _StatCard(
                                      label: 'Attorneys',
                                      value: '${s.totalAttorneys}',
                                      accent: const Color(0xff0f172a)),
                                  _StatCard(
                                      label: 'Cases',
                                      value: '${s.totalCases}',
                                      accent: const Color(0xff2563eb)),
                                  _StatCard(
                                      label: 'Exhibits',
                                      value: '${s.totalExhibits}',
                                      accent: const Color(0xff7c3aed)),
                                  _StatCard(
                                      label: 'Activity (7d)',
                                      value: '${s.teamActivityThisWeek}',
                                      accent: const Color(0xffb45309)),
                                ]
                                    .map((w) => SizedBox(width: 160, child: w))
                                    .toList(),
                              ),
                            );
                          },
                        ),
                        LayoutBuilder(
                          builder: (context, c) {
                            final wide = c.maxWidth >= 720;
                            final cards = [
                              _StatCard(
                                label: 'Active',
                                value: '$active',
                                accent: const Color(0xff059669),
                              ),
                              _StatCard(
                                label: 'Invited',
                                value: '$invited',
                                accent: const Color(0xff2563eb),
                              ),
                              _StatCard(
                                label: 'Disabled',
                                value: '$disabled',
                                accent: const Color(0xff64748b),
                              ),
                              _StatCard(
                                label: 'Your role',
                                value: AttorneyFirmAdminService.roleLabel(
                                  me.role,
                                ),
                                accent: const Color(0xffb45309),
                                compactValue: true,
                              ),
                            ];
                            if (wide) {
                              return Row(
                                children: [
                                  for (var i = 0; i < cards.length; i++) ...[
                                    if (i > 0) const SizedBox(width: 12),
                                    Expanded(child: cards[i]),
                                  ],
                                ],
                              );
                            }
                            return Wrap(
                              spacing: 12,
                              runSpacing: 12,
                              children: [
                                for (final card in cards)
                                  SizedBox(
                                    width: (c.maxWidth - 12) / 2,
                                    child: card,
                                  ),
                              ],
                            );
                          },
                        ),
                        const SizedBox(height: 22),
                        _SectionHeader(
                          title: 'Firm directory',
                          trailing: canManage
                              ? FilledButton.icon(
                                  onPressed: _busy ? null : _addMember,
                                  icon: const Icon(Icons.person_add_alt_1,
                                      size: 18),
                                  label: const Text('Add member'),
                                )
                              : null,
                        ),
                        const SizedBox(height: 10),
                        _FilterBar(
                          search: _search,
                          statusFilter: _statusFilter,
                          roleFilter: _roleFilter,
                          onSearchChanged: (_) => setState(() {}),
                          onStatusChanged: (v) =>
                              setState(() => _statusFilter = v),
                          onRoleChanged: (v) => setState(() => _roleFilter = v),
                        ),
                        const SizedBox(height: 12),
                        if (filtered.isEmpty)
                          const _EmptyDirectory()
                        else
                          ...filtered.map(
                            (m) => Padding(
                              padding: const EdgeInsets.only(bottom: 10),
                              child: _MemberCard(
                                member: m,
                                isSelf: m.userId ==
                                    FirebaseAuth.instance.currentUser?.uid,
                                canManage: canManage,
                                busy: _busy,
                                onChangeRole: (role) => _run(
                                  () => AttorneyFirmAdminService.setMemberRole(
                                    targetUserId: m.userId,
                                    role: role,
                                    status: m.status,
                                  ),
                                ),
                                onChangeStatus: (status) => _run(
                                  () =>
                                      AttorneyFirmAdminService.setMemberStatus(
                                    targetUserId: m.userId,
                                    status: status,
                                    role: m.role,
                                  ),
                                ),
                              ),
                            ),
                          ),
                        if (!canManage) ...[
                          const SizedBox(height: 8),
                          const Text(
                            'Member management requires firm admin or partner '
                            'permissions. Contact your firm administrator for changes.',
                            style: TextStyle(
                              fontSize: 12.5,
                              height: 1.4,
                              color: Color(0xff64748b),
                            ),
                          ),
                        ],
                      ],
                    );
                  },
                );
              },
            );
          },
        );
      },
    );
  }
}

// ---------------------------------------------------------------------------
// Visual building blocks — light institutional counsel portal language
// ---------------------------------------------------------------------------

class _FirmHero extends StatelessWidget {
  const _FirmHero({
    required this.org,
    required this.canManage,
    required this.busy,
    required this.onRename,
  });

  final FirmOrganization org;
  final bool canManage;
  final bool busy;
  final VoidCallback onRename;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(22, 20, 22, 20),
      decoration: BoxDecoration(
        gradient: const LinearGradient(
          begin: Alignment.topLeft,
          end: Alignment.bottomRight,
          colors: [Color(0xff0f172a), Color(0xff1e293b), Color(0xff0b1220)],
        ),
        borderRadius: BorderRadius.circular(16),
        border: Border.all(color: const Color(0x33c9a227), width: 1.2),
        boxShadow: const [
          BoxShadow(
            color: Color(0x33000000),
            blurRadius: 24,
            offset: Offset(0, 12),
          ),
        ],
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Container(
            width: 52,
            height: 52,
            alignment: Alignment.center,
            decoration: BoxDecoration(
              color: const Color(0x22c9a227),
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0x55c9a227)),
            ),
            child: const Icon(Icons.account_balance, color: Color(0xffe8d9bc)),
          ),
          const SizedBox(width: 16),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'FIRM WORKSPACE',
                  style: TextStyle(
                    fontSize: 10,
                    fontWeight: FontWeight.w800,
                    letterSpacing: 1.6,
                    color: Color(0xCCc9a227),
                  ),
                ),
                const SizedBox(height: 6),
                Text(
                  org.displayName,
                  style: const TextStyle(
                    fontFamily: 'Georgia',
                    fontSize: 26,
                    fontWeight: FontWeight.w600,
                    color: Colors.white,
                    height: 1.15,
                  ),
                ),
                const SizedBox(height: 8),
                Text(
                  org.status.trim().isEmpty
                      ? 'Active firm workspace'
                      : 'Status: ${org.status}',
                  style: TextStyle(
                    fontSize: 12,
                    color: Colors.white.withValues(alpha: 0.55),
                  ),
                ),
              ],
            ),
          ),
          if (canManage)
            OutlinedButton.icon(
              onPressed: busy ? null : onRename,
              icon: const Icon(Icons.edit_outlined, size: 16),
              label: const Text('Rename'),
              style: OutlinedButton.styleFrom(
                foregroundColor: const Color(0xffe8d9bc),
                side: const BorderSide(color: Color(0x55c9a227)),
              ),
            ),
        ],
      ),
    );
  }
}

class _TrustBanner extends StatelessWidget {
  const _TrustBanner();

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
      decoration: BoxDecoration(
        color: const Color(0xffeef4ff),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffc7d7f5)),
      ),
      child: const Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Icon(Icons.verified_user_outlined,
              size: 18, color: Color(0xff1d4ed8)),
          SizedBox(width: 10),
          Expanded(
            child: Text(
              'Firm membership controls access to team exhibit workspaces. '
              'Revoked or disabled members lose access immediately. Parents and '
              'other firms never see this directory.',
              style: TextStyle(
                fontSize: 13,
                height: 1.4,
                color: Color(0xff1e3a5f),
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _StatCard extends StatelessWidget {
  const _StatCard({
    required this.label,
    required this.value,
    required this.accent,
    this.compactValue = false,
  });

  final String label;
  final String value;
  final Color accent;
  final bool compactValue;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 16, 14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffe2e8f0)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(
            label.toUpperCase(),
            style: const TextStyle(
              fontSize: 10,
              fontWeight: FontWeight.w800,
              letterSpacing: 1.2,
              color: Color(0xff64748b),
            ),
          ),
          const SizedBox(height: 8),
          Text(
            value,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
            style: TextStyle(
              fontSize: compactValue ? 15 : 24,
              fontWeight: FontWeight.w700,
              color: accent,
              height: 1.2,
            ),
          ),
        ],
      ),
    );
  }
}

class _SectionHeader extends StatelessWidget {
  const _SectionHeader({required this.title, this.trailing});

  final String title;
  final Widget? trailing;

  @override
  Widget build(BuildContext context) {
    return Row(
      children: [
        Expanded(
          child: Text(
            title,
            style: const TextStyle(
              fontSize: 17,
              fontWeight: FontWeight.w700,
              color: Color(0xff0f172a),
            ),
          ),
        ),
        if (trailing != null) trailing!,
      ],
    );
  }
}

class _FilterBar extends StatelessWidget {
  const _FilterBar({
    required this.search,
    required this.statusFilter,
    required this.roleFilter,
    required this.onSearchChanged,
    required this.onStatusChanged,
    required this.onRoleChanged,
  });

  final TextEditingController search;
  final String statusFilter;
  final String roleFilter;
  final ValueChanged<String> onSearchChanged;
  final ValueChanged<String> onStatusChanged;
  final ValueChanged<String> onRoleChanged;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffe2e8f0)),
      ),
      child: LayoutBuilder(
        builder: (context, c) {
          final wide = c.maxWidth >= 700;
          final searchField = TextField(
            controller: search,
            onChanged: onSearchChanged,
            decoration: InputDecoration(
              hintText: 'Search name, email, or role',
              prefixIcon: const Icon(Icons.search, size: 20),
              isDense: true,
              filled: true,
              fillColor: const Color(0xfff8fafc),
              border: OutlineInputBorder(
                borderRadius: BorderRadius.circular(10),
                borderSide: const BorderSide(color: Color(0xffe2e8f0)),
              ),
              enabledBorder: OutlineInputBorder(
                borderRadius: BorderRadius.circular(10),
                borderSide: const BorderSide(color: Color(0xffe2e8f0)),
              ),
            ),
          );
          final status = DropdownButtonFormField<String>(
            initialValue: statusFilter,
            decoration: const InputDecoration(
              labelText: 'Status',
              isDense: true,
              border: OutlineInputBorder(),
            ),
            items: const [
              DropdownMenuItem(value: 'all', child: Text('All statuses')),
              DropdownMenuItem(value: 'active', child: Text('Active')),
              DropdownMenuItem(value: 'invited', child: Text('Invited')),
              DropdownMenuItem(value: 'disabled', child: Text('Disabled')),
            ],
            onChanged: (v) {
              if (v != null) onStatusChanged(v);
            },
          );
          final role = DropdownButtonFormField<String>(
            initialValue: roleFilter,
            decoration: const InputDecoration(
              labelText: 'Role',
              isDense: true,
              border: OutlineInputBorder(),
            ),
            items: [
              const DropdownMenuItem(value: 'all', child: Text('All roles')),
              for (final r in AttorneyFirmAdminService.roleOptions)
                DropdownMenuItem(
                  value: r,
                  child: Text(AttorneyFirmAdminService.roleLabel(r)),
                ),
            ],
            onChanged: (v) {
              if (v != null) onRoleChanged(v);
            },
          );
          if (wide) {
            return Row(
              children: [
                Expanded(flex: 3, child: searchField),
                const SizedBox(width: 10),
                Expanded(child: status),
                const SizedBox(width: 10),
                Expanded(child: role),
              ],
            );
          }
          return Column(
            children: [
              searchField,
              const SizedBox(height: 10),
              Row(
                children: [
                  Expanded(child: status),
                  const SizedBox(width: 10),
                  Expanded(child: role),
                ],
              ),
            ],
          );
        },
      ),
    );
  }
}

class _MemberCard extends StatelessWidget {
  const _MemberCard({
    required this.member,
    required this.isSelf,
    required this.canManage,
    required this.busy,
    required this.onChangeRole,
    required this.onChangeStatus,
  });

  final FirmMember member;
  final bool isSelf;
  final bool canManage;
  final bool busy;
  final ValueChanged<String> onChangeRole;
  final ValueChanged<String> onChangeStatus;

  Color get _statusColor {
    switch (member.status) {
      case 'active':
        return const Color(0xff059669);
      case 'invited':
        return const Color(0xff2563eb);
      case 'disabled':
        return const Color(0xff64748b);
      default:
        return const Color(0xff64748b);
    }
  }

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.fromLTRB(16, 14, 14, 14),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffe2e8f0)),
      ),
      child: Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          CircleAvatar(
            radius: 22,
            backgroundColor: const Color(0xffe2e8f0),
            foregroundColor: const Color(0xff0f172a),
            child: Text(
              member.initials,
              style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 13),
            ),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Row(
                  children: [
                    Flexible(
                      child: Text(
                        member.displayName,
                        style: const TextStyle(
                          fontSize: 15,
                          fontWeight: FontWeight.w700,
                          color: Color(0xff0f172a),
                        ),
                      ),
                    ),
                    if (isSelf) ...[
                      const SizedBox(width: 8),
                      const _Pill(label: 'You', color: Color(0xff1d4ed8)),
                    ],
                    const SizedBox(width: 8),
                    _Pill(
                      label:
                          AttorneyFirmAdminService.statusLabel(member.status),
                      color: _statusColor,
                    ),
                  ],
                ),
                const SizedBox(height: 4),
                Text(
                  member.subtitle,
                  style: const TextStyle(
                    fontSize: 12.5,
                    color: Color(0xff64748b),
                    height: 1.35,
                  ),
                ),
                const SizedBox(height: 8),
                if (canManage && !isSelf) ...[
                  Wrap(
                    spacing: 8,
                    runSpacing: 8,
                    children: [
                      SizedBox(
                        width: 200,
                        child: DropdownButtonFormField<String>(
                          initialValue: member.role,
                          isDense: true,
                          decoration: const InputDecoration(
                            labelText: 'Role',
                            border: OutlineInputBorder(),
                            isDense: true,
                          ),
                          items: [
                            for (final r
                                in AttorneyFirmAdminService.roleOptions)
                              DropdownMenuItem(
                                value: r,
                                child: Text(
                                  AttorneyFirmAdminService.roleLabel(r),
                                  style: const TextStyle(fontSize: 13),
                                ),
                              ),
                          ],
                          onChanged: busy
                              ? null
                              : (v) {
                                  if (v != null && v != member.role) {
                                    onChangeRole(v);
                                  }
                                },
                        ),
                      ),
                      if (member.status != 'disabled')
                        OutlinedButton.icon(
                          onPressed:
                              busy ? null : () => onChangeStatus('disabled'),
                          icon: const Icon(Icons.block, size: 16),
                          label: const Text('Disable'),
                          style: OutlinedButton.styleFrom(
                            foregroundColor: const Color(0xffb91c1c),
                            side: const BorderSide(color: Color(0xfffecaca)),
                          ),
                        ),
                      if (member.status == 'disabled')
                        FilledButton.tonalIcon(
                          onPressed:
                              busy ? null : () => onChangeStatus('active'),
                          icon:
                              const Icon(Icons.check_circle_outline, size: 16),
                          label: const Text('Reactivate'),
                        ),
                    ],
                  ),
                ],
              ],
            ),
          ),
        ],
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
          fontSize: 11,
          fontWeight: FontWeight.w700,
          color: color,
        ),
      ),
    );
  }
}

class _EmptyDirectory extends StatelessWidget {
  const _EmptyDirectory();

  @override
  Widget build(BuildContext context) {
    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(28),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xffe2e8f0)),
      ),
      child: const Text(
        'No members match these filters.',
        textAlign: TextAlign.center,
        style: TextStyle(color: Color(0xff64748b)),
      ),
    );
  }
}

class _ProvisionEmptyState extends StatelessWidget {
  const _ProvisionEmptyState({
    required this.busy,
    required this.onProvision,
  });

  final bool busy;
  final VoidCallback onProvision;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: ConstrainedBox(
        constraints: const BoxConstraints(maxWidth: 520),
        child: Padding(
          padding: const EdgeInsets.all(28),
          child: Container(
            padding: const EdgeInsets.fromLTRB(28, 32, 28, 28),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(16),
              border: Border.all(color: const Color(0xffe2e8f0)),
              boxShadow: const [
                BoxShadow(
                  color: Color(0x0f000000),
                  blurRadius: 24,
                  offset: Offset(0, 10),
                ),
              ],
            ),
            child: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                Container(
                  width: 56,
                  height: 56,
                  alignment: Alignment.center,
                  decoration: BoxDecoration(
                    color: const Color(0xff0f172a),
                    borderRadius: BorderRadius.circular(14),
                  ),
                  child: const Icon(
                    Icons.account_balance,
                    color: Color(0xffe8d9bc),
                  ),
                ),
                const SizedBox(height: 18),
                const Text(
                  'Establish your firm workspace',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontFamily: 'Georgia',
                    fontSize: 24,
                    fontWeight: FontWeight.w600,
                    color: Color(0xff0f172a),
                  ),
                ),
                const SizedBox(height: 10),
                const Text(
                  'Create an attorney organization to manage partners, '
                  'associates, and staff. Team exhibit collaboration and firm '
                  'directory pickers become available once your firm is provisioned.',
                  textAlign: TextAlign.center,
                  style: TextStyle(
                    fontSize: 14,
                    height: 1.45,
                    color: Color(0xff64748b),
                  ),
                ),
                const SizedBox(height: 22),
                SizedBox(
                  width: double.infinity,
                  child: FilledButton(
                    onPressed: busy ? null : onProvision,
                    style: FilledButton.styleFrom(
                      backgroundColor: const Color(0xff0f172a),
                      padding: const EdgeInsets.symmetric(vertical: 14),
                    ),
                    child: busy
                        ? const SizedBox(
                            width: 18,
                            height: 18,
                            child: CircularProgressIndicator(
                              strokeWidth: 2,
                              color: Colors.white,
                            ),
                          )
                        : const Text('Create firm workspace'),
                  ),
                ),
              ],
            ),
          ),
        ),
      ),
    );
  }
}

class _CenteredMessage extends StatelessWidget {
  const _CenteredMessage(this.message, {this.danger = false});

  final String message;
  final bool danger;

  @override
  Widget build(BuildContext context) {
    return Center(
      child: Padding(
        padding: const EdgeInsets.all(28),
        child: Text(
          message,
          textAlign: TextAlign.center,
          style: TextStyle(
            color: danger ? const Color(0xffb91c1c) : const Color(0xff64748b),
            height: 1.4,
          ),
        ),
      ),
    );
  }
}
