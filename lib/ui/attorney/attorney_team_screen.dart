import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../services/attorney_team_invitation_service.dart';

/// Invite co-counsel or staff to collaborate on a linked matter.
class AttorneyTeamScreen extends StatefulWidget {
  const AttorneyTeamScreen({super.key, required this.caseId});

  final String caseId;

  static Future<void> open(BuildContext context, {required String caseId}) {
    return Navigator.of(context).push<void>(
      MaterialPageRoute<void>(
        builder: (_) => AttorneyTeamScreen(caseId: caseId),
      ),
    );
  }

  @override
  State<AttorneyTeamScreen> createState() => _AttorneyTeamScreenState();
}

class _AttorneyTeamScreenState extends State<AttorneyTeamScreen> {
  final _email = TextEditingController();
  final _message = TextEditingController();
  String _teamRole = 'coCounsel';
  bool _sending = false;

  @override
  void dispose() {
    _email.dispose();
    _message.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final email = _email.text.trim();
    if (email.isEmpty || !email.contains('@')) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Enter a valid collaborator email.')),
      );
      return;
    }
    setState(() => _sending = true);
    try {
      await AttorneyTeamInvitationService.createInvitation(
        caseId: widget.caseId,
        inviteeEmail: email,
        teamRole: _teamRole,
        message: _message.text.trim().isEmpty ? null : _message.text.trim(),
      );
      if (!mounted) return;
      _email.clear();
      _message.clear();
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Invitation sent. They join this matter after accepting in ParentLedger.',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    } finally {
      if (mounted) setState(() => _sending = false);
    }
  }

  Future<void> _cancel(String invitationId) async {
    try {
      await AttorneyTeamInvitationService.cancelInvitation(invitationId);
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Invitation canceled.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    }
  }

  Future<void> _respond(String invitationId, {required bool accept}) async {
    try {
      await AttorneyTeamInvitationService.respond(
        invitationId: invitationId,
        accept: accept,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            accept
                ? 'You joined this matter. Open Cases to review records.'
                : 'Invitation declined.',
          ),
        ),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    }
  }

  Future<void> _removeMember(String memberUserId) async {
    final go = await showDialog<bool>(
      context: context,
      builder: (ctx) => AlertDialog(
        title: const Text('Remove collaborator?'),
        content: const Text(
          'They will lose access to this matter immediately. '
          'Clients are notified when counsel access changes.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(ctx, false),
            child: const Text('Cancel'),
          ),
          FilledButton(
            onPressed: () => Navigator.pop(ctx, true),
            child: const Text('Remove'),
          ),
        ],
      ),
    );
    if (go != true) return;
    try {
      await AttorneyTeamInvitationService.removeMember(
        caseId: widget.caseId,
        memberUserId: memberUserId,
      );
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Collaborator removed.')),
      );
    } catch (e) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    }
  }

  String _roleLabel(String? role) {
    if (role == 'staff') return 'Legal staff';
    return 'Co-counsel';
  }

  String _statusLabel(String? status) {
    switch (status) {
      case 'pendingInviteeAcceptance':
        return 'Pending accept';
      case 'active':
        return 'Active';
      case 'declined':
        return 'Declined';
      case 'revoked':
        return 'Canceled';
      case 'expired':
        return 'Expired';
      default:
        return status ?? '';
    }
  }

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    final uid = user?.uid;
    final email = user?.email;

    return Scaffold(
      backgroundColor: const Color(0xfff8fafc),
      appBar: AppBar(
        title: const Text('Case team'),
        backgroundColor: Colors.white,
        foregroundColor: const Color(0xff0f172a),
        elevation: 0,
        surfaceTintColor: Colors.transparent,
      ),
      body: ListView(
        padding: const EdgeInsets.fromLTRB(20, 16, 20, 40),
        children: [
          Text(
            'Collaborate on this matter',
            style: PLDesign.sectionTitle.copyWith(fontSize: 20),
          ),
          const SizedBox(height: 6),
          Text(
            'Invite co-counsel or legal staff by email. They need a ParentLedger '
            'attorney account. Access is read-only to case records (same as counsel). '
            'The client is notified and can revoke access anytime.',
            style: PLDesign.caption.copyWith(height: 1.4),
          ),
          if (uid != null) ...[
            const SizedBox(height: 20),
            _PendingInbox(
              uid: uid,
              email: email,
              caseId: widget.caseId,
              onRespond: _respond,
              roleLabel: _roleLabel,
            ),
          ],
          const SizedBox(height: 16),
          Container(
            padding: const EdgeInsets.all(20),
            decoration: BoxDecoration(
              color: Colors.white,
              borderRadius: BorderRadius.circular(12),
              border: Border.all(color: const Color(0xffe2e8f0)),
            ),
            child: Column(
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Text(
                  'Invite collaborator',
                  style: PLDesign.sectionTitle.copyWith(fontSize: 15),
                ),
                const SizedBox(height: 14),
                TextField(
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  autofillHints: const [AutofillHints.email],
                  decoration: const InputDecoration(
                    labelText: 'Email',
                    hintText: 'counsel@firm.com',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                DropdownButtonFormField<String>(
                  // ignore: deprecated_member_use
                  value: _teamRole,
                  decoration: const InputDecoration(
                    labelText: 'Role',
                    border: OutlineInputBorder(),
                  ),
                  items: const [
                    DropdownMenuItem(
                      value: 'coCounsel',
                      child: Text('Co-counsel'),
                    ),
                    DropdownMenuItem(
                      value: 'staff',
                      child: Text('Legal staff'),
                    ),
                  ],
                  onChanged: _sending
                      ? null
                      : (v) {
                          if (v == null) return;
                          setState(() => _teamRole = v);
                        },
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _message,
                  maxLines: 3,
                  maxLength: 500,
                  decoration: const InputDecoration(
                    labelText: 'Message (optional)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 8),
                FilledButton(
                  onPressed: _sending ? null : _send,
                  child: Text(_sending ? 'Sending…' : 'Send invitation'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 24),
          Text(
            'Invitations for this matter',
            style: PLDesign.sectionTitle.copyWith(fontSize: 16),
          ),
          const SizedBox(height: 10),
          StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
            stream: AttorneyTeamInvitationService.watchForCase(widget.caseId),
            builder: (context, snap) {
              if (snap.hasError) {
                return Text(
                  'Could not load invitations.',
                  style: PLDesign.caption.copyWith(color: PLDesign.danger),
                );
              }
              if (!snap.hasData) {
                return const Padding(
                  padding: EdgeInsets.all(24),
                  child: Center(child: CircularProgressIndicator()),
                );
              }
              final docs = snap.data!.docs;
              if (docs.isEmpty) {
                return Text(
                  'No team invitations yet.',
                  style: PLDesign.caption,
                );
              }
              return Column(
                children: docs.map((d) {
                  final data = d.data();
                  final status = data['accessStatus']?.toString() ?? '';
                  final role = data['teamRole']?.toString();
                  final invitee = data['inviteeEmail']?.toString() ?? '';
                  final inviterId = data['inviterUserId']?.toString() ?? '';
                  final inviteeUid = data['inviteeUserId']?.toString() ?? '';
                  final created = data['createdAt'];
                  String when = '';
                  if (created is Timestamp) {
                    when = DateFormat.yMMMd().format(created.toDate());
                  }
                  final canCancel = status == 'pendingInviteeAcceptance' &&
                      uid != null &&
                      inviterId == uid;
                  final canRemove = status == 'active' &&
                      uid != null &&
                      inviteeUid.isNotEmpty &&
                      inviterId == uid;

                  return Container(
                    margin: const EdgeInsets.only(bottom: 10),
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      color: Colors.white,
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(color: const Color(0xffe2e8f0)),
                    ),
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                invitee,
                                style: const TextStyle(
                                  fontWeight: FontWeight.w600,
                                  fontSize: 15,
                                ),
                              ),
                            ),
                            Text(
                              _statusLabel(status),
                              style: PLDesign.caption.copyWith(
                                color: status == 'active'
                                    ? PLDesign.success
                                    : PLDesign.textMuted,
                                fontWeight: FontWeight.w600,
                              ),
                            ),
                          ],
                        ),
                        const SizedBox(height: 4),
                        Text(
                          '${_roleLabel(role)}${when.isEmpty ? '' : ' · $when'}',
                          style: PLDesign.caption,
                        ),
                        if (canCancel || canRemove) ...[
                          const SizedBox(height: 10),
                          Align(
                            alignment: Alignment.centerRight,
                            child: TextButton(
                              onPressed: canCancel
                                  ? () => _cancel(d.id)
                                  : () => _removeMember(inviteeUid),
                              child: Text(canCancel ? 'Cancel' : 'Remove access'),
                            ),
                          ),
                        ],
                      ],
                    ),
                  );
                }).toList(),
              );
            },
          ),
        ],
      ),
    );
  }
}

class _PendingInbox extends StatelessWidget {
  const _PendingInbox({
    required this.uid,
    required this.email,
    required this.caseId,
    required this.onRespond,
    required this.roleLabel,
  });

  final String uid;
  final String? email;
  final String caseId;
  final Future<void> Function(String invitationId, {required bool accept})
      onRespond;
  final String Function(String?) roleLabel;

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
      stream: AttorneyTeamInvitationService.watchPendingForInvitee(
        uid: uid,
        email: email,
      ),
      builder: (context, snap) {
        if (!snap.hasData || snap.data!.docs.isEmpty) {
          return const SizedBox.shrink();
        }
        final forThisCase = snap.data!.docs.where((d) {
          return (d.data()['caseId']?.toString() ?? '') == caseId;
        }).toList();
        // Also show other pending invites so counsel can accept from any matter screen.
        final others = snap.data!.docs
            .where((d) => (d.data()['caseId']?.toString() ?? '') != caseId)
            .toList();
        final docs = [...forThisCase, ...others];
        if (docs.isEmpty) return const SizedBox.shrink();

        return Container(
          margin: const EdgeInsets.only(bottom: 8),
          padding: const EdgeInsets.all(16),
          decoration: BoxDecoration(
            color: const Color(0xffeef4ff),
            borderRadius: BorderRadius.circular(12),
            border: Border.all(color: const Color(0xffc7d7f5)),
          ),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.stretch,
            children: [
              Text(
                'Invites awaiting your response',
                style: PLDesign.sectionTitle.copyWith(fontSize: 14),
              ),
              const SizedBox(height: 10),
              ...docs.map((d) {
                final data = d.data();
                final from = data['inviterDisplayName']?.toString() ?? 'Counsel';
                final role = roleLabel(data['teamRole']?.toString());
                final thisCase =
                    (data['caseId']?.toString() ?? '') == caseId;
                return Padding(
                  padding: const EdgeInsets.only(bottom: 10),
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '$from · $role${thisCase ? '' : ' · another matter'}',
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                      if ((data['message']?.toString() ?? '').isNotEmpty) ...[
                        const SizedBox(height: 4),
                        Text(
                          data['message'].toString(),
                          style: PLDesign.caption,
                        ),
                      ],
                      const SizedBox(height: 8),
                      Row(
                        children: [
                          FilledButton(
                            onPressed: () => onRespond(d.id, accept: true),
                            child: const Text('Accept'),
                          ),
                          const SizedBox(width: 8),
                          OutlinedButton(
                            onPressed: () => onRespond(d.id, accept: false),
                            child: const Text('Decline'),
                          ),
                        ],
                      ),
                    ],
                  ),
                );
              }),
            ],
          ),
        );
      },
    );
  }
}
