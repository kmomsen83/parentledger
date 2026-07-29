import 'package:firebase_auth/firebase_auth.dart';
import 'package:flutter/material.dart';
import 'package:intl/intl.dart';

import '../../design/design.dart';
import '../../models/attorney_message.dart';
import '../../services/attorney_messaging_service.dart';
import 'client_attorney_message_detail_screen.dart';

/// Parent inbox for one-way attorney messages (no reply).
class ClientAttorneyMessagesScreen extends StatelessWidget {
  const ClientAttorneyMessagesScreen({super.key});

  @override
  Widget build(BuildContext context) {
    final uid = FirebaseAuth.instance.currentUser?.uid;
    if (uid == null) return const SizedBox.shrink();

    return Scaffold(
      backgroundColor: PLDesign.background,
      appBar: AppBar(
        title: const Text('Attorney Messages'),
        backgroundColor: PLDesign.surface,
        foregroundColor: PLDesign.textPrimary,
      ),
      body: StreamBuilder<List<AttorneyMessage>>(
        stream: AttorneyMessagingService.watchClientMessages(clientId: uid),
        builder: (context, snap) {
          if (snap.hasError) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(24),
                child: Text(
                  'Unable to load attorney messages.\n${snap.error}',
                  textAlign: TextAlign.center,
                  style: PLDesign.caption,
                ),
              ),
            );
          }
          if (!snap.hasData) {
            return const Center(child: CircularProgressIndicator());
          }
          final items = snap.data!;
          if (items.isEmpty) {
            return Center(
              child: Padding(
                padding: const EdgeInsets.all(32),
                child: Text(
                  'Messages from your attorney appear here. You can view and download attachments, but you cannot reply.',
                  textAlign: TextAlign.center,
                  style: PLDesign.body.copyWith(color: PLDesign.textMuted),
                ),
              ),
            );
          }
          return ListView.separated(
            padding: const EdgeInsets.fromLTRB(16, 12, 16, 32),
            itemCount: items.length,
            separatorBuilder: (_, __) => const SizedBox(height: 8),
            itemBuilder: (context, i) {
              final m = items[i];
              final date = m.sentAt ?? m.createdAt;
              final dateStr = date == null
                  ? ''
                  : DateFormat.MMMd().add_jm().format(date.toLocal());
              final unread = m.isUnreadForClient;
              return Material(
                color: PLDesign.surface,
                borderRadius: BorderRadius.circular(12),
                child: InkWell(
                  borderRadius: BorderRadius.circular(12),
                  onTap: () {
                    Navigator.push<void>(
                      context,
                      MaterialPageRoute<void>(
                        builder: (_) => ClientAttorneyMessageDetailScreen(
                          messageId: m.id,
                        ),
                      ),
                    );
                  },
                  child: Container(
                    padding: const EdgeInsets.all(14),
                    decoration: BoxDecoration(
                      borderRadius: BorderRadius.circular(12),
                      border: Border.all(
                        color: unread
                            ? PLDesign.primary.withValues(alpha: 0.35)
                            : PLDesign.border,
                      ),
                    ),
                    child: Row(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        if (unread)
                          Container(
                            width: 8,
                            height: 8,
                            margin: const EdgeInsets.only(top: 6, right: 10),
                            decoration: const BoxDecoration(
                              color: PLDesign.primary,
                              shape: BoxShape.circle,
                            ),
                          )
                        else
                          const SizedBox(width: 18),
                        Expanded(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              Row(
                                children: [
                                  Expanded(
                                    child: Text(
                                      m.attorneyName,
                                      style: PLDesign.caption.copyWith(
                                        fontWeight: FontWeight.w600,
                                      ),
                                    ),
                                  ),
                                  if (m.priority == 'urgent')
                                    _PriorityBadge(
                                      label: 'Urgent',
                                      color: const Color(0xffb91c1c),
                                    )
                                  else if (m.priority == 'important')
                                    _PriorityBadge(
                                      label: 'Important',
                                      color: const Color(0xffc2410c),
                                    ),
                                ],
                              ),
                              if (m.lawFirm.isNotEmpty)
                                Text(m.lawFirm, style: PLDesign.caption),
                              const SizedBox(height: 4),
                              Text(
                                m.subject.isEmpty ? '(No subject)' : m.subject,
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                                style: PLDesign.body.copyWith(
                                  fontWeight:
                                      unread ? FontWeight.w800 : FontWeight.w600,
                                ),
                              ),
                              if (m.preview.isNotEmpty) ...[
                                const SizedBox(height: 4),
                                Text(
                                  m.preview,
                                  maxLines: 2,
                                  overflow: TextOverflow.ellipsis,
                                  style: PLDesign.caption,
                                ),
                              ],
                              const SizedBox(height: 6),
                              Text(dateStr, style: PLDesign.caption),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ),
              );
            },
          );
        },
      ),
    );
  }
}

class _PriorityBadge extends StatelessWidget {
  const _PriorityBadge({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 2),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(4),
      ),
      child: Text(
        label,
        style: TextStyle(
          fontSize: 10,
          fontWeight: FontWeight.w800,
          color: color,
        ),
      ),
    );
  }
}
