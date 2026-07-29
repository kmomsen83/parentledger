import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';

import '../../design/design.dart';
import '../../services/attorney_case_cards_scope.dart';
import 'attorney_evidence_search_sheet.dart';
import 'counsel_light_theme.dart';

/// Case picker then permission-scoped Ryno evidence search.
class AttorneyEvidenceSearchPicker extends StatelessWidget {
  const AttorneyEvidenceSearchPicker({super.key});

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
      builder: (context, snap) {
        if (snap.hasError) {
          return Center(
            child: Text(
              'Could not load cases.',
              style: PLDesign.caption.copyWith(color: PLDesign.danger),
            ),
          );
        }
        final rows = snap.data?.docs ?? [];
        return AttorneyCaseCardsScope(
          uid: uid,
          linkDocs: rows,
          lightweight: true,
          builder: (context, models, loading, error) {
            if (loading && models.isEmpty) {
              return ListView(
                padding: const EdgeInsets.fromLTRB(24, 20, 24, 40),
                children: const [
                  Text('Evidence search', style: TextStyle(fontSize: 20)),
                  SizedBox(height: 16),
                  CounselListSkeleton(rows: 5),
                ],
              );
            }
            return ListView(
              padding: const EdgeInsets.fromLTRB(24, 20, 24, 40),
              children: [
                Text(
                  'Evidence search',
                  style: CounselPalette.sectionTitle.copyWith(fontSize: 20),
                ),
                const SizedBox(height: 6),
                Text(
                  'Search runs server-side against an authorized case. Results cite original records.',
                  style: CounselPalette.caption.copyWith(height: 1.4),
                ),
                const SizedBox(height: 20),
                if (error != null && models.isEmpty)
                  Text(
                    'Could not load matters for search.',
                    style: PLDesign.caption.copyWith(color: PLDesign.danger),
                  )
                else if (models.isEmpty)
                  Text(
                    'Link a client matter before searching evidence.',
                    style: PLDesign.caption,
                  )
                else
                  ...models.map(
                    (m) => Card(
                      key: ValueKey('search-case-${m.caseId}'),
                      margin: const EdgeInsets.only(bottom: 8),
                      elevation: 0,
                      shape: RoundedRectangleBorder(
                        borderRadius: BorderRadius.circular(10),
                        side: const BorderSide(color: Color(0xffe2e8f0)),
                      ),
                      child: ListTile(
                        title: Text(m.caseTitle),
                        subtitle: Text(m.parentNamesLabel),
                        trailing: const Icon(Icons.search),
                        onTap: () => AttorneyEvidenceSearchSheet.open(
                          context,
                          caseId: m.caseId,
                        ),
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
