import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../services/attorney_client_invitation_service.dart';
import '../../services/attorney_team_invitation_service.dart';

/// Counsel inbox for METHOD A client invitations (create + track).
class AttorneyClientInvitationsScreen extends StatefulWidget {
  const AttorneyClientInvitationsScreen({super.key});

  @override
  State<AttorneyClientInvitationsScreen> createState() =>
      _AttorneyClientInvitationsScreenState();
}

class _AttorneyClientInvitationsScreenState
    extends State<AttorneyClientInvitationsScreen> {
  final _email = TextEditingController();
  final _phone = TextEditingController();
  final _message = TextEditingController();
  final _label = TextEditingController();
  bool _sending = false;

  @override
  void dispose() {
    _email.dispose();
    _phone.dispose();
    _message.dispose();
    _label.dispose();
    super.dispose();
  }

  Future<void> _send() async {
    final email = _email.text.trim();
    if (email.isEmpty || !email.contains('@')) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('Enter a valid client email address.')),
      );
      return;
    }
    setState(() => _sending = true);
    try {
      await AttorneyClientInvitationService.createInvitation(
        clientEmail: email,
        clientPhone: _phone.text.trim().isEmpty ? null : _phone.text.trim(),
        message: _message.text.trim().isEmpty ? null : _message.text.trim(),
        caseDisplayName: _label.text.trim().isEmpty ? null : _label.text.trim(),
      );
      if (!mounted) return;
      _email.clear();
      _phone.clear();
      _message.clear();
      _label.clear();
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Invitation sent. Access begins only after the client authorizes it.',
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

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    final email = FirebaseAuth.instance.currentUser?.email;

    return ListView(
        padding: const EdgeInsets.fromLTRB(24, 20, 24, 40),
        children: [
          Text('Client invitations', style: PLDesign.sectionTitle.copyWith(fontSize: 20)),
          const SizedBox(height: 6),
          Text(
            'Invite a parent by email. They review the requested permissions and must grant access before any case records are visible.',
            style: PLDesign.caption.copyWith(height: 1.4),
          ),
          const SizedBox(height: 16),
          StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
            stream: AttorneyTeamInvitationService.watchPendingForInvitee(
              uid: uid,
              email: email,
            ),
            builder: (context, teamSnap) {
              if (!teamSnap.hasData || teamSnap.data!.docs.isEmpty) {
                return const SizedBox.shrink();
              }
              return Container(
                margin: const EdgeInsets.only(bottom: 16),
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
                      'Case team invites for you',
                      style: PLDesign.sectionTitle.copyWith(fontSize: 14),
                    ),
                    const SizedBox(height: 6),
                    Text(
                      'Co-counsel or staff collaboration requests. Accept to join that matter.',
                      style: PLDesign.caption.copyWith(height: 1.35),
                    ),
                    const SizedBox(height: 10),
                    ...teamSnap.data!.docs.map((d) {
                      final data = d.data();
                      final from =
                          data['inviterDisplayName']?.toString() ?? 'Counsel';
                      final role = data['teamRole'] == 'staff'
                          ? 'Legal staff'
                          : 'Co-counsel';
                      return Padding(
                        padding: const EdgeInsets.only(bottom: 10),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Text(
                              '$from · $role',
                              style: const TextStyle(fontWeight: FontWeight.w600),
                            ),
                            const SizedBox(height: 8),
                            Row(
                              children: [
                                FilledButton(
                                  onPressed: () async {
                                    try {
                                      await AttorneyTeamInvitationService.respond(
                                        invitationId: d.id,
                                        accept: true,
                                      );
                                      if (!context.mounted) return;
                                      ScaffoldMessenger.of(context).showSnackBar(
                                        const SnackBar(
                                          content: Text(
                                            'Joined the matter. Open Cases to review.',
                                          ),
                                        ),
                                      );
                                    } catch (e) {
                                      if (!context.mounted) return;
                                      ScaffoldMessenger.of(context).showSnackBar(
                                        SnackBar(
                                          content: Text(
                                            e
                                                .toString()
                                                .replaceFirst('Exception: ', ''),
                                          ),
                                        ),
                                      );
                                    }
                                  },
                                  child: const Text('Accept'),
                                ),
                                const SizedBox(width: 8),
                                OutlinedButton(
                                  onPressed: () async {
                                    try {
                                      await AttorneyTeamInvitationService.respond(
                                        invitationId: d.id,
                                        accept: false,
                                      );
                                    } catch (e) {
                                      if (!context.mounted) return;
                                      ScaffoldMessenger.of(context).showSnackBar(
                                        SnackBar(
                                          content: Text(
                                            e
                                                .toString()
                                                .replaceFirst('Exception: ', ''),
                                          ),
                                        ),
                                      );
                                    }
                                  },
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
          ),
          const SizedBox(height: 4),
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
                Text('Invite a client', style: PLDesign.sectionTitle.copyWith(fontSize: 15)),
                const SizedBox(height: 14),
                TextField(
                  controller: _email,
                  keyboardType: TextInputType.emailAddress,
                  decoration: const InputDecoration(
                    labelText: 'Client email',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _phone,
                  keyboardType: TextInputType.phone,
                  decoration: const InputDecoration(
                    labelText: 'Client phone (optional)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _label,
                  decoration: const InputDecoration(
                    labelText: 'Internal case label (optional)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 12),
                TextField(
                  controller: _message,
                  maxLines: 3,
                  decoration: const InputDecoration(
                    labelText: 'Note to client (optional)',
                    border: OutlineInputBorder(),
                  ),
                ),
                const SizedBox(height: 16),
                FilledButton(
                  onPressed: _sending ? null : _send,
                  child: _sending
                      ? const SizedBox(
                          width: 18,
                          height: 18,
                          child: CircularProgressIndicator(strokeWidth: 2),
                        )
                      : const Text('Send invitation'),
                ),
              ],
            ),
          ),
          const SizedBox(height: 28),
          Text('Sent invitations', style: PLDesign.sectionTitle.copyWith(fontSize: 15)),
          const SizedBox(height: 10),
          StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
            stream: AttorneyClientInvitationService.watchAttorneyInvitations(uid),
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
                  'No invitations yet.',
                  style: PLDesign.caption.copyWith(height: 1.4),
                );
              }
              return Column(
                children: docs.map((d) {
                  final data = d.data();
                  final status = (data['accessStatus'] ?? '').toString();
                  final email = (data['intendedClientEmail'] ?? '').toString();
                  final created = data['createdAt'];
                  final when = created is Timestamp
                      ? DateFormat.yMMMd().add_jm().format(created.toDate())
                      : '—';
                  return Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    elevation: 0,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                      side: const BorderSide(color: Color(0xffe2e8f0)),
                    ),
                    child: ListTile(
                      title: Text(email.isEmpty ? 'Client' : email),
                      subtitle: Text('$status · $when'),
                      trailing: status == 'pendingClientApproval'
                          ? TextButton(
                              onPressed: () async {
                                try {
                                  await AttorneyClientInvitationService
                                      .cancelInvitation(d.id);
                                } catch (e) {
                                  if (!context.mounted) return;
                                  ScaffoldMessenger.of(context).showSnackBar(
                                    SnackBar(
                                      content: Text(
                                        e.toString().replaceFirst('Exception: ', ''),
                                      ),
                                    ),
                                  );
                                }
                              },
                              child: const Text('Cancel'),
                            )
                          : null,
                    ),
                  );
                }).toList(),
              );
            },
          ),
        ],
    );
  }
}
