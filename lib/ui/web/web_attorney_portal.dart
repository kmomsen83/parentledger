import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../config/feature_flags.dart';
import '../../design/design.dart';
import '../../services/attorney_case_cards_scope.dart';
import '../../services/attorney_client_card_loader.dart';
import '../../services/finance/feature_flags_service.dart';
import '../attorney/attorney_client_invitations_screen.dart';
import '../attorney/attorney_evidence_search_picker.dart';
import '../attorney/attorney_firm_admin_screen.dart';
import '../attorney/attorney_firm_activity_screen.dart';
import '../attorney/attorney_firm_dashboard_screen.dart';
import '../attorney/attorney_legal_integrations_screen.dart';
import '../attorney/attorney_messages_screen.dart';
import '../attorney/attorney_new_activity_screen.dart';
import '../attorney/attorney_profile_screen.dart';
import '../attorney/attorney_ryno_chat_screen.dart';
import '../attorney/attorney_safety_alerts_screen.dart';
import '../attorney/client_workspace_screen.dart';
import '../attorney/counsel_light_theme.dart';
import '../help_center_screen.dart';
import '../notifications_center_screen.dart';
import 'web_shell.dart';

/// Attorney-first browser portal: sidebar nav + firm workspace sections.
class WebAttorneyPortal extends StatefulWidget {
  const WebAttorneyPortal({super.key});

  @override
  State<WebAttorneyPortal> createState() => _WebAttorneyPortalState();
}

class _WebAttorneyPortalState extends State<WebAttorneyPortal> {
  String _section = 'dashboard';
  String? _selectedCaseId;
  AttorneyClientCardVm? _selectedVm;

  void _openCases({String? caseId}) {
    setState(() {
      _section = 'cases';
      if (caseId != null) {
        _selectedCaseId = caseId;
        _selectedVm = null;
      }
    });
  }

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    final flags = FeatureFlagsService.instance.flags;
    final navItems = <WebNavItem>[
      const WebNavItem(id: 'dashboard', label: 'Dashboard', icon: Icons.dashboard_outlined),
      const WebNavItem(id: 'cases', label: 'Cases', icon: Icons.work_outline),
      const WebNavItem(id: 'firm', label: 'Firm', icon: Icons.account_balance_outlined),
      const WebNavItem(id: 'firm_activity', label: 'Firm Activity', icon: Icons.history),
      if (flags.isEnabled(FeatureFlag.legalIntegrationHubEnabled))
        const WebNavItem(
          id: 'integrations',
          label: 'Integrations',
          icon: Icons.hub_outlined,
        ),
      if (flags.isEnabled(FeatureFlag.criticalSafetyAlertsEnabled))
        const WebNavItem(
          id: 'safety',
          label: 'Safety Alerts',
          icon: Icons.warning_amber_outlined,
        ),
      const WebNavItem(id: 'ryno', label: 'Ask Ryno', icon: Icons.auto_awesome),
      const WebNavItem(id: 'activity', label: 'New Activity', icon: Icons.bolt_outlined),
      const WebNavItem(id: 'search', label: 'Evidence Search', icon: Icons.search),
      const WebNavItem(id: 'messages', label: 'Messages', icon: Icons.send_outlined),
      const WebNavItem(id: 'invitations', label: 'Client Invitations', icon: Icons.mail_outline),
      const WebNavItem(id: 'notifications', label: 'Notifications', icon: Icons.notifications_outlined),
      const WebNavItem(id: 'profile', label: 'Profile', icon: Icons.badge_outlined),
      const WebNavItem(id: 'help', label: 'Help', icon: Icons.help_outline),
    ];

    // If a flag-gated section is selected but no longer available, land on dashboard.
    final selected = navItems.any((n) => n.id == _section) ? _section : 'dashboard';

    return WebShell(
      brandTitle: 'ParentLedger',
      brandSubtitle: 'Counsel workspace',
      selectedId: selected,
      onNavSelected: (id) => setState(() => _section = id),
      navItems: navItems,
      child: switch (selected) {
        'dashboard' => AttorneyFirmDashboardScreen(
            onOpenCases: () => _openCases(),
            onOpenCase: (caseId) => _openCases(caseId: caseId),
            onOpenInvitations: () => setState(() => _section = 'invitations'),
            onOpenActivity: () => setState(() => _section = 'activity'),
          ),
        'firm' => const AttorneyFirmAdminScreen(),
        'firm_activity' => const AttorneyFirmActivityScreen(),
        'integrations' => const AttorneyLegalIntegrationsScreen(),
        'safety' => _selectedCaseId == null
            ? _framedLight(
                const Center(
                  child: Text(
                    'Select a matter from Cases to review safety alerts.',
                    style: TextStyle(color: Color(0xff64748b)),
                  ),
                ),
              )
            : AttorneySafetyAlertsScreen(caseId: _selectedCaseId!),
        'ryno' => CounselLightSurface(
            child: AttorneyRynoChatScreen(initialCaseId: _selectedCaseId),
          ),
        'activity' => CounselLightSurface(
            child: AttorneyNewActivityScreen(
              onOpenCase: (caseId) => _openCases(caseId: caseId),
            ),
          ),
        'search' => const CounselLightSurface(
            child: AttorneyEvidenceSearchPicker(),
          ),
        'messages' => const AttorneyMessagesScreen(),
        'invitations' => const CounselLightSurface(
            child: AttorneyClientInvitationsScreen(),
          ),
        'notifications' => _framedLight(const NotificationsCenterScreen()),
        'profile' => _framedLight(const AttorneyProfileScreen()),
        'help' => _framedLight(const HelpCenterScreen()),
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

  Widget _framedLight(Widget child) {
    return CounselLightSurface(
      child: Padding(
        padding: const EdgeInsets.all(24),
        child: ClipRRect(
          borderRadius: BorderRadius.circular(12),
          child: ColoredBox(
            color: CounselPalette.canvas,
            child: child,
          ),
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
  String? _hydratedCaseId;
  String _query = '';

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
          return const Center(child: Text('Could not load matters.'));
        }
        final rows = snap.data?.docs ?? [];
        return AttorneyCaseCardsScope(
          uid: widget.uid,
          linkDocs: rows,
          builder: (context, allModels, loading, error) {
            var models = allModels;
            if (_query.trim().isNotEmpty) {
              final q = _query.trim().toLowerCase();
              models = models
                  .where(
                    (m) =>
                        m.caseTitle.toLowerCase().contains(q) ||
                        m.parentNamesLabel.toLowerCase().contains(q) ||
                        m.caseId.toLowerCase().contains(q),
                  )
                  .toList();
            }

            final ready = !loading || allModels.isNotEmpty;

            // When opened from activity with a caseId but no VM yet, hydrate selection.
            if (widget.selectedCaseId != null &&
                widget.selectedVm == null &&
                _hydratedCaseId != widget.selectedCaseId &&
                ready) {
              final match =
                  allModels.where((m) => m.caseId == widget.selectedCaseId);
              if (match.isNotEmpty) {
                _hydratedCaseId = widget.selectedCaseId;
                WidgetsBinding.instance.addPostFrameCallback((_) {
                  widget.onSelect(match.first);
                });
              }
            }

            if (!_autoSelected &&
                allModels.isNotEmpty &&
                widget.selectedCaseId == null &&
                ready) {
              _autoSelected = true;
              WidgetsBinding.instance.addPostFrameCallback((_) {
                widget.onSelect(allModels.first);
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
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.stretch,
                            children: [
                              Row(
                                children: [
                                  const Text(
                                    'Cases',
                                    style: TextStyle(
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
                              const SizedBox(height: 10),
                              TextField(
                                onChanged: (v) => setState(() => _query = v),
                                decoration: InputDecoration(
                                  hintText: 'Search cases',
                                  isDense: true,
                                  prefixIcon:
                                      const Icon(Icons.search, size: 18),
                                  border: OutlineInputBorder(
                                    borderRadius: BorderRadius.circular(8),
                                  ),
                                ),
                              ),
                            ],
                          ),
                        ),
                        const Divider(height: 1),
                        Expanded(
                          child: loading && models.isEmpty
                              ? const Padding(
                                  padding: EdgeInsets.all(16),
                                  child: CounselListSkeleton(rows: 6),
                                )
                              : models.isEmpty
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
                                          padding:
                                              const EdgeInsets.only(bottom: 8),
                                          child: _WebMatterCard(
                                            key: ValueKey(m.caseId),
                                            vm: m,
                                            selected: m.caseId ==
                                                widget.selectedCaseId,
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

class _EmptyMattersList extends StatelessWidget {
  const _EmptyMattersList();

  @override
  Widget build(BuildContext context) {
    return Padding(
      padding: const EdgeInsets.all(24),
      child: Text(
        'No authorized cases yet. Send a client invitation — access begins only after the parent grants permission.',
        style: PLDesign.caption.copyWith(height: 1.45),
      ),
    );
  }
}

class _SelectMatterPlaceholder extends StatelessWidget {
  const _SelectMatterPlaceholder();

  @override
  Widget build(BuildContext context) {
    return const Center(
      child: Text(
        'Select a case to open the workspace.',
        style: TextStyle(color: Color(0xff64748b)),
      ),
    );
  }
}

class _WebMatterCard extends StatelessWidget {
  const _WebMatterCard({
    super.key,
    required this.vm,
    required this.selected,
    required this.onTap,
  });

  final AttorneyClientCardVm vm;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final when = vm.lastActivityDisplay == null
        ? 'No recent activity'
        : DateFormat.MMMd().add_jm().format(vm.lastActivityDisplay!);
    return Material(
      color: selected ? const Color(0xffeff6ff) : const Color(0xfff8fafc),
      borderRadius: BorderRadius.circular(10),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(10),
        child: Container(
          padding: const EdgeInsets.all(12),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(10),
            border: Border.all(
              color: selected ? PLDesign.primary : const Color(0xffe2e8f0),
            ),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                vm.caseTitle,
                style: const TextStyle(
                  fontWeight: FontWeight.w700,
                  fontSize: 13,
                  color: Color(0xff0f172a),
                ),
              ),
              const SizedBox(height: 4),
              Text(
                vm.parentNamesLabel,
                style: const TextStyle(fontSize: 12, color: Color(0xff475569)),
              ),
              const SizedBox(height: 4),
              Text(
                'Children: ${vm.childNamesLabel}',
                style: const TextStyle(fontSize: 11, color: Color(0xff334155)),
              ),
              const SizedBox(height: 6),
              Text(
                '${vm.caseStatusLabel} · ${vm.status.keyStatSummary}',
                style: const TextStyle(fontSize: 11, color: Color(0xff64748b)),
              ),
              const SizedBox(height: 4),
              Text(
                when,
                style: const TextStyle(fontSize: 11, color: Color(0xff94a3b8)),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
