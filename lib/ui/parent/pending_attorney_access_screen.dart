import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../services/attorney_client_invitation_service.dart';

/// Parent reviews attorney access requests (METHOD A).
class PendingAttorneyAccessScreen extends StatelessWidget {
  const PendingAttorneyAccessScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final user = FirebaseAuth.instance.currentUser;
    if (user == null) return const SizedBox.shrink();
    final email = user.email?.trim().toLowerCase();

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Attorney access requests'),
        backgroundColor: PLDesign.surface,
        foregroundColor: PLDesign.textPrimary,
      ),
      body: StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
        stream: AttorneyClientInvitationService.watchPendingForClient(
          uid: user.uid,
          email: email,
        ),
        builder: (context, snap) {
          if (snap.hasError) {
            return Center(
              child: Text(
                'Could not load requests.',
                style: PLDesign.caption.copyWith(color: PLDesign.danger),
              ),
            );
          }
          if (!snap.hasData) {
            return const Center(child: CircularProgressIndicator());
          }
          final docs = snap.data!.docs;
          if (docs.isEmpty) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  'No pending attorney access requests.',
                  style: PLDesign.caption.copyWith(height: 1.4),
                  textAlign: TextAlign.center,
                ),
              ),
            );
          }
          return ListView.separated(
            padding: const EdgeInsets.all(20),
            itemCount: docs.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (context, i) {
              final d = docs[i];
              final data = d.data();
              final name =
                  (data['attorneyDisplayName'] ?? 'Attorney').toString();
              final firm = (data['firmName'] ?? '').toString();
              final message = (data['message'] ?? '').toString();
              final perms = (data['requestedPermissions'] as List?)
                      ?.map((e) => e.toString())
                      .toList() ??
                  const <String>[];
              return Container(
                padding: const EdgeInsets.all(18),
                decoration: BoxDecoration(
                  color: Colors.white,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: const Color(0xffe2e8f0)),
                ),
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    Text(
                      name,
                      style: const TextStyle(
                        fontWeight: FontWeight.w700,
                        fontSize: 16,
                      ),
                    ),
                    if (firm.isNotEmpty) ...[
                      const SizedBox(height: 4),
                      Text(firm, style: PLDesign.caption),
                    ],
                    const SizedBox(height: 10),
                    Text(
                      'This attorney is requesting permission to review records in your ParentLedger case. Access is limited to what you authorize and does not share your private login credentials.',
                      style: PLDesign.caption.copyWith(height: 1.4),
                    ),
                    if (message.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Text('Note: $message', style: PLDesign.body),
                    ],
                    if (perms.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Text(
                        'Requested permissions',
                        style: PLDesign.sectionTitle.copyWith(fontSize: 13),
                      ),
                      const SizedBox(height: 6),
                      Wrap(
                        spacing: 6,
                        runSpacing: 6,
                        children: perms
                            .map(
                              (p) => Chip(
                                label: Text(
                                  p,
                                  style: const TextStyle(fontSize: 11),
                                ),
                                visualDensity: VisualDensity.compact,
                              ),
                            )
                            .toList(),
                      ),
                    ],
                    const SizedBox(height: 16),
                    Row(
                      children: [
                        Expanded(
                          child: OutlinedButton(
                            onPressed: () => _respond(context, d.id, false),
                            child: const Text('Deny'),
                          ),
                        ),
                        const SizedBox(width: 12),
                        Expanded(
                          child: FilledButton(
                            onPressed: () => _respond(context, d.id, true),
                            child: const Text('Grant access'),
                          ),
                        ),
                      ],
                    ),
                  ],
                ),
              );
            },
          );
        },
      ),
    );
  }

  Future<void> _respond(
    BuildContext context,
    String invitationId,
    bool accept,
  ) async {
    try {
      await AttorneyClientInvitationService.respond(
        invitationId: invitationId,
        accept: accept,
      );
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(
          content: Text(
            accept
                ? 'Access granted. The attorney can now review authorized records.'
                : 'Request declined.',
          ),
        ),
      );
    } catch (e) {
      if (!context.mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text(e.toString().replaceFirst('Exception: ', ''))),
      );
    }
  }
}
