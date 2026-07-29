import 'package:cloud_firestore/cloud_firestore.dart';
import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../services/notification_service.dart';

/// Cross-case new activity feed (authorized matters only via counsel inbox).
class AttorneyNewActivityScreen extends StatefulWidget {
  const AttorneyNewActivityScreen({super.key, this.onOpenCase});

  final void Function(String caseId)? onOpenCase;

  @override
  State<AttorneyNewActivityScreen> createState() =>
      _AttorneyNewActivityScreenState();
}

class _AttorneyNewActivityScreenState extends State<AttorneyNewActivityScreen> {
  String _typeFilter = 'all';

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(24, 20, 24, 8),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Text(
                'New activity',
                style: PLDesign.sectionTitle.copyWith(fontSize: 20),
              ),
              const SizedBox(height: 6),
              Text(
                'Documented activity across your authorized cases. Previews avoid sensitive message text.',
                style: PLDesign.caption.copyWith(height: 1.4),
              ),
              const SizedBox(height: 12),
              Wrap(
                spacing: 8,
                children: [
                  for (final f in const [
                    ('all', 'All'),
                    ('attorney_access_granted', 'Access'),
                    ('expense', 'Expenses'),
                    ('exchange', 'Exchanges'),
                    ('document', 'Documents'),
                  ])
                    FilterChip(
                      label: Text(f.$2),
                      selected: _typeFilter == f.$1,
                      onSelected: (_) => setState(() => _typeFilter = f.$1),
                    ),
                ],
              ),
            ],
          ),
        ),
        Expanded(
          child: StreamBuilder<QuerySnapshot<Map<String, dynamic>>>(
            stream: NotificationService.watchUserNotifications(uid),
            builder: (context, snap) {
              if (snap.hasError) {
                return Center(
                  child: Text(
                    'Could not load activity.',
                    style: PLDesign.caption.copyWith(color: PLDesign.danger),
                  ),
                );
              }
              if (!snap.hasData) {
                return const Center(child: CircularProgressIndicator());
              }
              var docs = snap.data!.docs;
              if (_typeFilter != 'all') {
                docs = docs.where((d) {
                  final t = (d.data()['type'] ?? '').toString().toLowerCase();
                  final cat =
                      (d.data()['counselCategory'] ?? '').toString().toLowerCase();
                  return t.contains(_typeFilter) || cat.contains(_typeFilter);
                }).toList();
              }
              if (docs.isEmpty) {
                return Center(
                  child: Text(
                    'No new documented activity yet.',
                    style: PLDesign.caption,
                  ),
                );
              }
              return ListView.separated(
                padding: const EdgeInsets.fromLTRB(24, 8, 24, 40),
                itemCount: docs.length,
                separatorBuilder: (_, __) => const SizedBox(height: 8),
                itemBuilder: (context, i) {
                  final d = docs[i];
                  final data = d.data();
                  final title = (data['title'] ?? 'Activity').toString();
                  final body = (data['body'] ?? '').toString();
                  final caseId = (data['caseId'] ?? '').toString();
                  final read = data['read'] == true;
                  final created = data['createdAt'];
                  final when = created is Timestamp
                      ? DateFormat.MMMd().add_jm().format(created.toDate())
                      : '';
                  return Material(
                    color: read ? Colors.white : const Color(0xfff8fafc),
                    borderRadius: BorderRadius.circular(10),
                    child: InkWell(
                      borderRadius: BorderRadius.circular(10),
                      onTap: () async {
                        await NotificationService.markRead(
                          userId: uid,
                          notificationId: d.id,
                        );
                        if (caseId.isNotEmpty) {
                          widget.onOpenCase?.call(caseId);
                        }
                      },
                      child: Container(
                        padding: const EdgeInsets.all(16),
                        decoration: BoxDecoration(
                          borderRadius: BorderRadius.circular(10),
                          border: Border.all(color: const Color(0xffe2e8f0)),
                        ),
                        child: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            Row(
                              children: [
                                if (!read)
                                  const Padding(
                                    padding: EdgeInsets.only(right: 8),
                                    child: Icon(
                                      Icons.circle,
                                      size: 8,
                                      color: Color(0xff2563eb),
                                    ),
                                  ),
                                Expanded(
                                  child: Text(
                                    title,
                                    style: const TextStyle(
                                      fontWeight: FontWeight.w600,
                                      color: Color(0xff0f172a),
                                    ),
                                  ),
                                ),
                                Text(
                                  when,
                                  style: PLDesign.caption.copyWith(fontSize: 11),
                                ),
                              ],
                            ),
                            if (body.isNotEmpty) ...[
                              const SizedBox(height: 6),
                              Text(body, style: PLDesign.caption.copyWith(height: 1.35)),
                            ],
                            if (caseId.isNotEmpty) ...[
                              const SizedBox(height: 8),
                              Text(
                                'Open source case',
                                style: PLDesign.caption.copyWith(
                                  color: PLDesign.primary,
                                  fontWeight: FontWeight.w600,
                                ),
                              ),
                            ],
                          ],
                        ),
                      ),
                    ),
                  );
                },
              );
            },
          ),
        ),
      ],
    );
  }
}
