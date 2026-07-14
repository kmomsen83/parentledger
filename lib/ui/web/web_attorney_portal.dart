import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../services/attorney_client_card_loader.dart';
import '../attorney/attorney_profile_screen.dart';
import '../attorney/client_workspace_screen.dart';
import '../enter_invite_code_screen.dart';
import '../help_center_screen.dart';
import '../notifications_center_screen.dart';
import 'web_shell.dart';

/// Attorney-first browser portal: sidebar nav + split matter list / workspace.
class WebAttorneyPortal extends StatefulWidget {
  const WebAttorneyPortal({super.key});

  @override
  State<WebAttorneyPortal> createState() => _WebAttorneyPortalState();
}

class _WebAttorneyPortalState extends State<WebAttorneyPortal> {
  String _section = 'matters';
  String? _selectedCaseId;
  AttorneyClientCardVm? _selectedVm;

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    return WebShell(
      brandTitle: 'ParentLedger',
      brandSubtitle: 'Counsel workspace',
      selectedId: _section,
      onNavSelected: (id) => setState(() => _section = id),
      navItems: const [
        WebNavItem(id: 'matters', label: 'Client matters', icon: Icons.work_outline),
        WebNavItem(id: 'invite', label: 'Link a client', icon: Icons.link),
        WebNavItem(id: 'notifications', label: 'Notifications', icon: Icons.notifications_outlined),
        WebNavItem(id: 'profile', label: 'Firm profile', icon: Icons.badge_outlined),
        WebNavItem(id: 'help', label: 'Help center', icon: Icons.help_outline),
      ],
      child: switch (_section) {
        'invite' => _framed(const EnterInviteCodeScreen()),
        'notifications' => _framed(const NotificationsCenterScreen()),
        'profile' => _framed(const AttorneyProfileScreen()),
        'help' => _framed(const HelpCenterScreen()),
        _ => _MattersSplitView(
            uid: uid,
            selectedCaseId: _selectedCaseId,
            selectedVm: _selectedVm,
            onSelect: (vm) => setState(() {
              _selectedCaseId = vm.caseId;
              _selectedVm = vm;
            }),
          ),
      },
    );
  }

  Widget _framed(Widget child) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: ClipRRect(
        borderRadius: BorderRadius.circular(12),
        child: ColoredBox(
          color: PLDesign.background,
          child: child,
        ),
      ),
    );
  }
}

class _MattersSplitView extends StatefulWidget {
  const _MattersSplitView({
    required this.uid,
    required this.selectedCaseId,
    required this.onSelect,
    required this.selectedVm,
  });

  final String uid;
  final String? selectedCaseId;
  final void Function(AttorneyClientCardVm vm) onSelect;
  final AttorneyClientCardVm? selectedVm;

  @override
  State<_MattersSplitView> createState() => _MattersSplitViewState();
}

class _MattersSplitViewState extends State<_MattersSplitView> {
  bool _autoSelected = false;

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('users')
          .doc(widget.uid)
          .collection('cases')
          .orderBy('linkedAt', descending: true)
          .snapshots(),
      builder: (context, snap) {
        if (snap.hasError) {
          return Center(child: Text('Could not load matters: ${snap.error}'));
        }
        final rows = snap.data?.docs ?? [];
        return FutureBuilder<List<AttorneyClientCardVm>>(
          future: AttorneyClientCardLoader.loadAll(rows, widget.uid),
          builder: (context, modelSnap) {
            final models = modelSnap.data ?? [];
            if (!_autoSelected &&
                models.isNotEmpty &&
                widget.selectedCaseId == null &&
                modelSnap.connectionState == ConnectionState.done) {
              _autoSelected = true;
              WidgetsBinding.instance.addPostFrameCallback((_) {
                widget.onSelect(models.first);
              });
            }

            return Row(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                SizedBox(
                  width: 360,
                  child: ColoredBox(
                    color: Colors.white,
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Padding(
                          padding: const EdgeInsets.fromLTRB(20, 20, 20, 12),
                          child: Row(
                            children: [
                              Text(
                                'Client matters',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w700,
                                  fontSize: 15,
                                  color: Color(0xff0f172a),
                                ),
                              ),
                              const Spacer(),
                              Text(
                                '${models.length}',
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                  color: Color(0xff64748b),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const Divider(height: 1),
                        Expanded(
                          child: models.isEmpty
                              ? const _EmptyMattersList()
                              : ListView.builder(
                                  padding: const EdgeInsets.symmetric(
                                    vertical: 8,
                                    horizontal: 10,
                                  ),
                                  itemCount: models.length,
                                  itemBuilder: (context, i) {
                                    final m = models[i];
                                    return Padding(
                                      padding: const EdgeInsets.only(bottom: 8),
                                      child: _WebMatterCard(
                                        vm: m,
                                        selected: m.caseId == widget.selectedCaseId,
                                        onTap: () => widget.onSelect(m),
                                      ),
                                    );
                                  },
                                ),
                        ),
                      ],
                    ),
                  ),
                ),
                const VerticalDivider(width: 1),
                Expanded(
                  child: widget.selectedCaseId == null || widget.selectedVm == null
                      ? const _SelectMatterPlaceholder()
                      : ClipRRect(
                          child: ClientWorkspaceScreen(
                            caseId: widget.selectedCaseId!,
                            parentNamesLabel: widget.selectedVm!.parentNamesLabel,
                            caseStatusLabel: widget.selectedVm!.caseStatusLabel,
                          ),
                        ),
                ),
              ],
            );
          },
        );
      },
    );
  }
}

class _WebMatterCard extends StatelessWidget {
  const _WebMatterCard({
    required this.vm,
    required this.selected,
    required this.onTap,
  });

  final AttorneyClientCardVm vm;
  final bool selected;
  final VoidCallback onTap;

  Color _statusColor() {
    switch (vm.caseStatusLabel) {
      case 'Active':
        return const Color(0xff059669);
      case 'Pending':
        return const Color(0xffd97706);
      case 'Closed':
        return const Color(0xff64748b);
      default:
        return PLDesign.primary;
    }
  }

  Color _statusBg() {
    switch (vm.caseStatusLabel) {
      case 'Active':
        return const Color(0xffecfdf5);
      case 'Pending':
        return const Color(0xfffffbeb);
      case 'Closed':
        return const Color(0xfff1f5f9);
      default:
        return const Color(0xffeff6ff);
    }
  }

  String _activityLabel() {
    final ts = vm.lastActivityDisplay;
    if (ts == null) return 'No recent activity';
    final now = DateTime.now();
    final diff = now.difference(ts);
    if (diff.inDays == 0) return 'Active today';
    if (diff.inDays == 1) return 'Active yesterday';
    if (diff.inDays < 7) return 'Active ${diff.inDays}d ago';
    return 'Updated ${DateFormat.MMMd().format(ts)}';
  }

  @override
  Widget build(BuildContext context) {
    return Material(
      color: selected ? const Color(0xffeff6ff) : Colors.white,
      elevation: selected ? 0 : 0,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
        side: BorderSide(
          color: selected ? PLDesign.primary : const Color(0xffe2e8f0),
          width: selected ? 1.5 : 1,
        ),
      ),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text(
                      vm.parentNamesLabel,
                      style: TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 15,
                        color: const Color(0xff0f172a),
                      ),
                    ),
                  ),
                  if (vm.unreadNotificationsCount > 0)
                    Container(
                      padding: const EdgeInsets.symmetric(
                        horizontal: 8,
                        vertical: 3,
                      ),
                      decoration: BoxDecoration(
                        color: PLDesign.danger,
                        borderRadius: BorderRadius.circular(999),
                      ),
                      child: Text(
                        '${vm.unreadNotificationsCount} new',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                        ),
                      ),
                    ),
                ],
              ),
              const SizedBox(height: 6),
              Text(
                vm.caseTitle,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  color: Color(0xff64748b),
                  fontSize: 13,
                  height: 1.35,
                ),
              ),
              const SizedBox(height: 10),
              Row(
                children: [
                  Container(
                    padding: const EdgeInsets.symmetric(
                      horizontal: 8,
                      vertical: 4,
                    ),
                    decoration: BoxDecoration(
                      color: _statusBg(),
                      borderRadius: BorderRadius.circular(6),
                    ),
                    child: Text(
                      vm.caseStatusLabel,
                      style: TextStyle(
                        color: _statusColor(),
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  Expanded(
                    child: Text(
                      _activityLabel(),
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: const TextStyle(
                        color: Color(0xff94a3b8),
                        fontSize: 12,
                      ),
                    ),
                  ),
                ],
              ),
            ],
          ),
        ),
      ),
    );
  }
}

class _EmptyMattersList extends StatelessWidget {
  const _EmptyMattersList();

  @override
  Widget build(BuildContext context) {
    return const Center(
      child: Padding(
        padding: EdgeInsets.all(24),
        child: Text(
          'No linked clients yet.\nUse Link a client to enter an invite code.',
          textAlign: TextAlign.center,
          style: TextStyle(color: Color(0xff64748b), height: 1.45),
        ),
      ),
    );
  }
}

class _SelectMatterPlaceholder extends StatelessWidget {
  const _SelectMatterPlaceholder();

  @override
  Widget build(BuildContext context) {
    return const Center(
      child: Column(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(Icons.folder_open_outlined, size: 48, color: Color(0xff94a3b8)),
          SizedBox(height: 12),
          Text(
            'Select a client matter',
            style: TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w600,
              color: Color(0xff475569),
            ),
          ),
          SizedBox(height: 8),
          Text(
            'Timeline, messages, documents, and exports open here.',
            style: TextStyle(color: Color(0xff94a3b8)),
          ),
        ],
      ),
    );
  }
}
