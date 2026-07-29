import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../services/attorney_case_cards_scope.dart';
import 'attorney_hearing_prep_sheet.dart';
import '../ai_assistant_screen.dart';

/// Counsel Ask Ryno — pick a matter (optional) then open the assistant.
class AttorneyRynoChatScreen extends StatefulWidget {
  const AttorneyRynoChatScreen({super.key, this.initialCaseId});

  final String? initialCaseId;

  @override
  State<AttorneyRynoChatScreen> createState() => _AttorneyRynoChatScreenState();
}

class _AttorneyRynoChatScreenState extends State<AttorneyRynoChatScreen> {
  String? _caseId;
  bool _openedChat = false;

  @override
  void initState() {
    super.initState();
    _caseId = widget.initialCaseId;
  }

  Future<void> _openChat() async {
    setState(() => _openedChat = true);
    await Navigator.of(context).push<void>(
      MaterialPageRoute<void>(
        builder: (_) => AiAssistantScreen(
          caseIdOverride: _caseId,
          attorneyMode: true,
        ),
      ),
    );
    if (mounted) setState(() => _openedChat = false);
  }

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) {
      return const Center(child: Text('Sign in required'));
    }

    return Padding(
      padding: const EdgeInsets.all(24),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Text('Ask Ryno', style: PLDesign.sectionTitle.copyWith(fontSize: 22)),
          const SizedBox(height: 6),
          Text(
            'Ryno helps counsel finish hearing prep faster — evidence search, '
            'chronologies, exhibit checklists, court packages, and in-app next steps. '
            'Ryno never gives legal advice.',
            style: PLDesign.body.copyWith(color: PLDesign.textMuted, height: 1.4),
          ),
          const SizedBox(height: 16),
          StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
            stream: FirebaseFirestore.instance
                .collection('users')
                .doc(uid)
                .collection('cases')
                .orderBy('linkedAt', descending: true)
                .snapshots(),
            builder: (context, snap) {
              final rows = snap.data?.docs ?? const [];
              return AttorneyCaseCardsScope(
                uid: uid,
                linkDocs: rows,
                lightweight: true,
                builder: (context, cards, loading, error) {
                  return InputDecorator(
                    decoration: const InputDecoration(
                      labelText: 'Matter (optional — grounds answers in that case)',
                      border: OutlineInputBorder(),
                    ),
                    child: DropdownButtonHideUnderline(
                      child: DropdownButton<String?>(
                        isExpanded: true,
                        value: _caseId,
                        hint: Text(
                          loading && cards.isEmpty
                              ? 'Loading matters…'
                              : 'General counsel help (no case)',
                        ),
                        items: [
                          const DropdownMenuItem<String?>(
                            value: null,
                            child: Text('General counsel help (no case)'),
                          ),
                          ...cards.map(
                            (c) => DropdownMenuItem<String?>(
                              value: c.caseId,
                              child: Text(
                                () {
                                  final title = c.caseTitle.trim();
                                  final parents = c.parentNamesLabel.trim();
                                  if (title.isNotEmpty &&
                                      title.toLowerCase() !=
                                          'co-parenting matter') {
                                    return parents.isEmpty
                                        ? title
                                        : '$title · $parents';
                                  }
                                  if (parents.isNotEmpty) return parents;
                                  return 'Linked matter';
                                }(),
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                          ),
                        ],
                        onChanged: (v) => setState(() => _caseId = v),
                      ),
                    ),
                  );
                },
              );
            },
          ),
          const SizedBox(height: 16),
          Wrap(
            spacing: 10,
            runSpacing: 10,
            children: [
              FilledButton.icon(
                onPressed: _openedChat ? null : _openChat,
                icon: const Icon(Icons.auto_awesome),
                label: const Text('Start Ask Ryno'),
              ),
              if (_caseId != null)
                OutlinedButton.icon(
                  onPressed: () => AttorneyHearingPrepSheet.open(
                    context,
                    caseId: _caseId!,
                  ),
                  icon: const Icon(Icons.gavel_outlined),
                  label: const Text('Hearing prep memo'),
                ),
            ],
          ),
          const SizedBox(height: 20),
          Text('Try asking', style: PLDesign.sectionTitle.copyWith(fontSize: 15)),
          const SizedBox(height: 8),
          ...const [
            'Prepare me for the next hearing on this matter',
            'Find messages about school pickup from last 90 days',
            'Build an exhibit checklist from documented expenses',
            'Where do I export a court package?',
          ].map(
            (q) => Padding(
              padding: const EdgeInsets.only(bottom: 6),
              child: Text('• $q', style: PLDesign.caption.copyWith(height: 1.35)),
            ),
          ),
        ],
      ),
    );
  }
}
