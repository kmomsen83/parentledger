import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../services/attorney_case_cards_scope.dart';
import '../../services/attorney_client_card_loader.dart';
import '../../services/attorney_client_invitation_service.dart';
import '../../services/attorney_firm_admin_service.dart';

/// Firm-level counsel dashboard: summary cards + matters needing attention.
class AttorneyFirmDashboardScreen extends StatelessWidget {
  const AttorneyFirmDashboardScreen({
    super.key,
    this.onOpenCases,
    this.onOpenCase,
    this.onOpenInvitations,
    this.onOpenActivity,
  });

  final VoidCallback? onOpenCases;
  /// Open a specific linked matter (command-center drill-down).
  final ValueChanged<String>? onOpenCase;
  final VoidCallback? onOpenInvitations;
  final VoidCallback? onOpenActivity;

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance
          .collection('users')
          .doc(uid)
          .collection('cases')
          .orderBy('linkedAt', descending: true)
          .snapshots(),
      builder: (context, caseSnap) {
        if (caseSnap.hasError) {
          return Center(
            child: Text(
              'Could not load dashboard.',
              style: PLDesign.caption.copyWith(color: PLDesign.danger),
            ),
          );
        }
        final rows = caseSnap.data?.docs ?? [];
        return AttorneyCaseCardsScope(
          uid: uid,
          linkDocs: rows,
          builder: (context, models, loading, error) {
            if (loading && models.isEmpty) {
              return ListView(
                padding: const EdgeInsets.fromLTRB(24, 20, 24, 40),
                children: const [
                  SizedBox(height: 8),
                  CounselListSkeleton(rows: 6),
                ],
              );
            }
            if (error != null && models.isEmpty) {
              return Center(
                child: Text(
                  'Could not load dashboard.',
                  style: PLDesign.caption.copyWith(color: PLDesign.danger),
                ),
              );
            }
            final active =
                models.where((m) => m.caseStatusLabel == 'Active').length;
            final needsAttention =
                models.where((m) => m.status.needsAttention).length;
            final unpaid = models.fold<int>(
              0,
              (n, m) => n + m.status.unpaidExpenseCount,
            );
            final missed = models.fold<int>(
              0,
              (n, m) => n + m.status.missedExchangeCount,
            );
            final newItems = models.fold<int>(
              0,
              (n, m) => n + m.unreadNotificationsCount,
            );

            return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
              stream:
                  AttorneyClientInvitationService.watchAttorneyInvitations(uid),
              builder: (context, invSnap) {
                final pendingInvites = (invSnap.data?.docs ?? [])
                    .where(
                      (d) =>
                          (d.data()['accessStatus'] ?? '') ==
                          'pendingClientApproval',
                    )
                    .length;

                return ListView(
                  padding: const EdgeInsets.fromLTRB(24, 20, 24, 40),
                  children: [
                    _CounselDashboardHeader(uid: uid),
                    const SizedBox(height: 20),
                    LayoutBuilder(
                      builder: (context, c) {
                        final wide = c.maxWidth >= 900;
                        final cards = [
                          _SummaryCard(
                            label: 'Active cases',
                            value: '$active',
                            icon: Icons.folder_open_outlined,
                            onTap: onOpenCases,
                          ),
                          _SummaryCard(
                            label: 'New evidence items',
                            value: '$newItems',
                            icon: Icons.mark_email_unread_outlined,
                            onTap: onOpenActivity,
                          ),
                          _SummaryCard(
                            label: 'Needs attention',
                            value: '$needsAttention',
                            icon: Icons.priority_high_rounded,
                            onTap: () => _openFilteredCases(
                              context,
                              models: models,
                              predicate: (m) => m.status.needsAttention,
                              emptyLabel: 'No matters need attention right now.',
                              onOpenCase: onOpenCase,
                              onOpenCases: onOpenCases,
                            ),
                          ),
                          _SummaryCard(
                            label: 'Outstanding reimbursements',
                            value: '$unpaid',
                            icon: Icons.payments_outlined,
                            onTap: () => _openFilteredCases(
                              context,
                              models: models,
                              predicate: (m) =>
                                  m.status.unpaidExpenseCount > 0,
                              emptyLabel: 'No outstanding reimbursements.',
                              onOpenCase: onOpenCase,
                              onOpenCases: onOpenCases,
                            ),
                          ),
                          _SummaryCard(
                            label: 'Missed exchanges',
                            value: '$missed',
                            icon: Icons.swap_horiz_rounded,
                            onTap: () => _openFilteredCases(
                              context,
                              models: models,
                              predicate: (m) =>
                                  m.status.missedExchangeCount > 0,
                              emptyLabel: 'No missed exchange records.',
                              onOpenCase: onOpenCase,
                              onOpenCases: onOpenCases,
                            ),
                          ),
                          _SummaryCard(
                            label: 'Pending client invitations',
                            value: '$pendingInvites',
                            icon: Icons.mail_outline,
                            onTap: onOpenInvitations,
                          ),
                        ];
                        if (wide) {
                          return Wrap(
                            spacing: 12,
                            runSpacing: 12,
                            children: cards
                                .map(
                                  (w) => SizedBox(
                                    width: (c.maxWidth - 24) / 3,
                                    child: w,
                                  ),
                                )
                                .toList(),
                          );
                        }
                        return Column(
                          children: cards
                              .map(
                                (w) => Padding(
                                  padding: const EdgeInsets.only(bottom: 10),
                                  child: w,
                                ),
                              )
                              .toList(),
                        );
                      },
                    ),
                    const SizedBox(height: 28),
                    Row(
                      children: [
                        Text(
                          'Cases requiring attention',
                          style: PLDesign.sectionTitle.copyWith(fontSize: 15),
                        ),
                        const Spacer(),
                        TextButton(
                          onPressed: onOpenCases,
                          child: const Text('All cases'),
                        ),
                      ],
                    ),
                    const SizedBox(height: 8),
                    if (models.isEmpty)
                      Text(
                        'No linked matters yet. Invite a client to request access.',
                        style: PLDesign.caption.copyWith(height: 1.4),
                      )
                    else
                      ...models.take(12).map((m) {
                        final when = m.lastActivityDisplay == null
                            ? 'No recent activity'
                            : 'Last activity ${DateFormat.MMMd().add_jm().format(m.lastActivityDisplay!)}';
                        return Card(
                          margin: const EdgeInsets.only(bottom: 8),
                          elevation: 0,
                          shape: RoundedRectangleBorder(
                            borderRadius: BorderRadius.circular(10),
                            side: const BorderSide(color: Color(0xffe2e8f0)),
                          ),
                          child: ListTile(
                            title: Text(m.caseTitle),
                            subtitle: Text(
                              '${m.parentNamesLabel} · Children: ${m.childNamesLabel}\n'
                              '${m.caseStatusLabel} · ${m.status.keyStatSummary} · $when',
                            ),
                            isThreeLine: true,
                            trailing: m.status.needsAttention
                                ? const Icon(
                                    Icons.circle,
                                    size: 10,
                                    color: Color(0xffdc2626),
                                  )
                                : null,
                            onTap: () {
                              if (onOpenCase != null) {
                                onOpenCase!(m.caseId);
                              } else {
                                onOpenCases?.call();
                              }
                            },
                          ),
                        );
                      }),
                  ],
                );
              },
            );
          },
        );
      },
    );
  }

  static Future<void> _openFilteredCases(
    BuildContext context, {
    required List<AttorneyClientCardVm> models,
    required bool Function(AttorneyClientCardVm) predicate,
    required String emptyLabel,
    ValueChanged<String>? onOpenCase,
    VoidCallback? onOpenCases,
  }) async {
    final filtered = models.where(predicate).toList();
    if (filtered.isEmpty) {
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(emptyLabel)),
      );
      return;
    }
    if (filtered.length == 1) {
      onOpenCase?.call(filtered.first.caseId);
      return;
    }
    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: PLDesign.surface,
      showDragHandle: true,
      builder: (ctx) => SafeArea(
        child: ListView(
          shrinkWrap: true,
          children: [
            Padding(
              padding: const EdgeInsets.fromLTRB(16, 8, 16, 12),
              child: Text(
                'Select a matter',
                style: PLDesign.sectionTitle.copyWith(fontSize: 16),
              ),
            ),
            ...filtered.map(
              (m) => ListTile(
                title: Text(m.caseTitle),
                subtitle: Text(m.status.keyStatSummary),
                onTap: () {
                  Navigator.pop(ctx);
                  onOpenCase?.call(m.caseId);
                },
              ),
            ),
            if (onOpenCases != null)
              ListTile(
                title: const Text('View all cases'),
                onTap: () {
                  Navigator.pop(ctx);
                  onOpenCases();
                },
              ),
          ],
        ),
      ),
    );
  }
}

/// Firm + signed-in counsel identity for the dashboard masthead.
class _CounselDashboardHeader extends StatelessWidget {
  const _CounselDashboardHeader({required this.uid});

  final String uid;

  static String _attorneyName(Map<String, dynamic> d) {
    final full = (d['fullName'] ?? '').toString().trim();
    if (full.isNotEmpty) return full;
    final composed =
        '${(d['firstName'] ?? '').toString().trim()} ${(d['lastName'] ?? '').toString().trim()}'
            .trim();
    if (composed.isNotEmpty) return composed;
    final email = (d['attorneyEmail'] ?? d['email'] ?? '').toString().trim();
    if (email.isNotEmpty) return email.split('@').first;
    return 'Counsel';
  }

  static String _roleLabel(Map<String, dynamic> d) {
    final orgRole = (d['organizationRole'] ?? '').toString().trim();
    if (orgRole.isNotEmpty) {
      return AttorneyFirmAdminService.roleLabel(orgRole);
    }
    return 'Attorney';
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<DocumentSnapshot<Map<String, dynamic>>>(
      stream: FirebaseFirestore.instance.collection('users').doc(uid).snapshots(),
      builder: (context, userSnap) {
        final user = userSnap.data?.data() ?? const <String, dynamic>{};
        final attorneyName = _attorneyName(user);
        final roleLabel = _roleLabel(user);
        final personalFirm = (user['firmName'] ?? '').toString().trim();
        final orgId = (user['organizationId'] ?? '').toString().trim();

        Widget masthead({required String firmName}) {
          return Container(
            padding: const EdgeInsets.fromLTRB(18, 16, 18, 16),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(14),
              border: Border.all(color: const Color(0xffe2e8f0)),
            ),
            child: LayoutBuilder(
              builder: (context, c) {
                final stack = c.maxWidth < 720;
                final firmBlock = Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    const Text(
                      'COUNSEL DASHBOARD',
                      style: TextStyle(
                        color: Color(0xff64748b),
                        fontSize: 11,
                        fontWeight: FontWeight.w700,
                        letterSpacing: 1.2,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      firmName,
                      style: const TextStyle(
                        color: Color(0xff0f172a),
                        fontSize: 22,
                        fontWeight: FontWeight.w800,
                        height: 1.15,
                      ),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Summaries organize documented ParentLedger activity and are not legal conclusions.',
                      style: PLDesign.caption.copyWith(
                        color: const Color(0xff64748b),
                        height: 1.4,
                      ),
                    ),
                  ],
                );
                final attorneyBlock = Container(
                  padding:
                      const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                  decoration: BoxDecoration(
                    color: const Color(0xfff8fafc),
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: const Color(0xffe2e8f0)),
                  ),
                  child: Row(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      CircleAvatar(
                        radius: 18,
                        backgroundColor:
                            const Color(0xff0f172a).withValues(alpha: 0.92),
                        child: Text(
                          attorneyName.isNotEmpty
                              ? attorneyName.trim().substring(0, 1).toUpperCase()
                              : 'A',
                          style: const TextStyle(
                            color: Colors.white,
                            fontWeight: FontWeight.w700,
                          ),
                        ),
                      ),
                      const SizedBox(width: 12),
                      Flexible(
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              attorneyName,
                              style: const TextStyle(
                                color: Color(0xff0f172a),
                                fontWeight: FontWeight.w700,
                                fontSize: 14,
                              ),
                              overflow: TextOverflow.ellipsis,
                            ),
                            const SizedBox(height: 2),
                            Text(
                              roleLabel,
                              style: const TextStyle(
                                color: Color(0xff64748b),
                                fontSize: 12,
                                fontWeight: FontWeight.w500,
                              ),
                            ),
                          ],
                        ),
                      ),
                    ],
                  ),
                );

                if (stack) {
                  return Column(
                    crossAxisAlignment: CrossAxisAlignment.stretch,
                    children: [
                      firmBlock,
                      const SizedBox(height: 14),
                      attorneyBlock,
                    ],
                  );
                }
                return Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(child: firmBlock),
                    const SizedBox(width: 20),
                    attorneyBlock,
                  ],
                );
              },
            ),
          );
        }

        if (orgId.isEmpty) {
          return masthead(
            firmName: personalFirm.isEmpty ? 'Your firm' : personalFirm,
          );
        }

        return StreamBuilder<FirmOrganization?>(
          stream: AttorneyFirmAdminService.watchOrganization(orgId),
          builder: (context, orgSnap) {
            final orgName = orgSnap.data?.displayName.trim() ?? '';
            final firmName = orgName.isNotEmpty
                ? orgName
                : (personalFirm.isEmpty ? 'Your firm' : personalFirm);
            return masthead(firmName: firmName);
          },
        );
      },
    );
  }
}

class _SummaryCard extends StatelessWidget {
  const _SummaryCard({
    required this.label,
    required this.value,
    required this.icon,
    this.onTap,
  });

  final String label;
  final String value;
  final IconData icon;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    return Material(
      color: Colors.white,
      borderRadius: BorderRadius.circular(12),
      child: InkWell(
        onTap: onTap,
        borderRadius: BorderRadius.circular(12),
        child: Container(
          padding: const EdgeInsets.all(18),
          decoration: BoxDecoration(
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xffe2e8f0)),
          ),
          child: Row(
            children: [
              Icon(icon, color: PLDesign.primary, size: 22),
              const SizedBox(width: 14),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      value,
                      style: const TextStyle(
                        fontSize: 22,
                        fontWeight: FontWeight.w700,
                        color: Color(0xff0f172a),
                      ),
                    ),
                    const SizedBox(height: 2),
                    Text(
                      label,
                      style: PLDesign.caption.copyWith(
                        color: const Color(0xff64748b),
                      ),
                    ),
                  ],
                ),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
