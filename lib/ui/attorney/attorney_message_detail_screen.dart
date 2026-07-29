import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../models/attorney_message.dart';
import '../../services/attorney_messaging_service.dart';
import 'attorney_message_compose_screen.dart';
import 'counsel_light_theme.dart';

/// Full attorney message view with delivery/read status.
/// Opening dismisses urgent presentation via [recordAttorneyView].
class AttorneyMessageDetailScreen extends StatefulWidget {
  const AttorneyMessageDetailScreen({super.key, required this.messageId});

  final String messageId;

  @override
  State<AttorneyMessageDetailScreen> createState() =>
      _AttorneyMessageDetailScreenState();
}

class _AttorneyMessageDetailScreenState
    extends State<AttorneyMessageDetailScreen> {
  bool _viewRecorded = false;

  Future<void> _recordView() async {
    if (_viewRecorded) return;
    _viewRecorded = true;
    try {
      await AttorneyMessagingService.recordAttorneyView(widget.messageId);
    } catch (_) {
      _viewRecorded = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return CounselLightSurface(
      child: StreamBuilder<AttorneyMessage?>(
        stream: AttorneyMessagingService.watchMessage(widget.messageId),
        builder: (context, snap) {
          final m = snap.data;
          if (snap.connectionState == ConnectionState.waiting && m == null) {
            return const Scaffold(
              body: Center(child: CircularProgressIndicator()),
            );
          }
          if (m == null) {
            return Scaffold(
              appBar: AppBar(title: const Text('Message')),
              body: const Center(child: Text('Message not found.')),
            );
          }

          // Dismiss urgent badge as soon as attorney opens the detail.
          WidgetsBinding.instance.addPostFrameCallback((_) => _recordView());

          final sent = m.sentAt ?? m.createdAt;
          final dateStr = sent == null
              ? ''
              : DateFormat.yMMMd().add_jm().format(sent.toLocal());

          return Scaffold(
            backgroundColor: CounselPalette.canvas,
            appBar: AppBar(
              title: const Text('Message'),
              backgroundColor: CounselPalette.surface,
              foregroundColor: CounselPalette.navy,
              elevation: 0,
              actions: [
                if (m.isDraft)
                  IconButton(
                    tooltip: 'Edit draft',
                    icon: const Icon(Icons.edit_outlined),
                    onPressed: () {
                      Navigator.push<void>(
                        context,
                        MaterialPageRoute<void>(
                          builder: (_) => AttorneyMessageComposeScreen(
                            draftMessageId: m.id,
                            initialClientId: m.clientId,
                            initialCaseId: m.caseId,
                          ),
                        ),
                      );
                    },
                  ),
                if (!m.isDraft)
                  IconButton(
                    tooltip: m.isArchived ? 'Unarchive' : 'Archive',
                    icon: Icon(
                      m.isArchived
                          ? Icons.unarchive_outlined
                          : Icons.archive_outlined,
                    ),
                    onPressed: () async {
                      try {
                        await AttorneyMessagingService.archiveMessage(
                          m.id,
                          archived: !m.isArchived,
                        );
                      } catch (e) {
                        if (context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('$e')),
                          );
                        }
                      }
                    },
                  ),
                if (m.isDraft)
                  IconButton(
                    tooltip: 'Delete draft',
                    icon: const Icon(Icons.delete_outline),
                    onPressed: () async {
                      final ok = await showDialog<bool>(
                        context: context,
                        builder: (ctx) => AlertDialog(
                          title: const Text('Delete draft?'),
                          actions: [
                            TextButton(
                              onPressed: () => Navigator.pop(ctx, false),
                              child: const Text('Cancel'),
                            ),
                            FilledButton(
                              onPressed: () => Navigator.pop(ctx, true),
                              child: const Text('Delete'),
                            ),
                          ],
                        ),
                      );
                      if (ok != true) return;
                      try {
                        await AttorneyMessagingService.deleteDraft(m.id);
                        if (context.mounted) Navigator.pop(context);
                      } catch (e) {
                        if (context.mounted) {
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('$e')),
                          );
                        }
                      }
                    },
                  ),
              ],
            ),
            body: ListView(
              padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
              children: [
                Row(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Expanded(
                      child: Text(
                        m.subject.isEmpty ? '(No subject)' : m.subject,
                        style: CounselPalette.sectionTitle,
                      ),
                    ),
                    if (m.showsUrgentBadge)
                      const _Badge(
                        label: 'Urgent',
                        color: Color(0xffb91c1c),
                      )
                    else if (m.priority == 'urgent' &&
                        m.urgentAcknowledgedAt != null)
                      const _Badge(
                        label: 'Urgent (seen)',
                        color: CounselPalette.muted,
                      )
                    else if (m.priority == 'important')
                      const _Badge(
                        label: 'Important',
                        color: Color(0xffc2410c),
                      ),
                  ],
                ),
                const SizedBox(height: 10),
                Text('To: ${m.clientName}', style: CounselPalette.body),
                Text(m.category, style: CounselPalette.caption),
                if (dateStr.isNotEmpty)
                  Text(dateStr, style: CounselPalette.caption),
                const SizedBox(height: 14),
                _DeliveryTimeline(message: m),
                const SizedBox(height: 18),
                Container(
                  width: double.infinity,
                  padding: const EdgeInsets.all(16),
                  decoration: BoxDecoration(
                    color: Colors.white,
                    borderRadius: BorderRadius.circular(12),
                    border: Border.all(color: CounselPalette.border),
                  ),
                  child: SelectableText(
                    m.bodyPlain.isNotEmpty ? m.bodyPlain : m.body,
                    style: CounselPalette.body.copyWith(height: 1.45),
                  ),
                ),
                if (m.attachments.isNotEmpty) ...[
                  const SizedBox(height: 18),
                  Text(
                    'Attachments',
                    style: CounselPalette.body.copyWith(fontWeight: FontWeight.w700),
                  ),
                  const SizedBox(height: 8),
                  ...m.attachments.map(
                    (a) => _AttachmentTile(
                      attachment: a,
                      messageId: m.id,
                    ),
                  ),
                ],
              ],
            ),
          );
        },
      ),
    );
  }
}

class _DeliveryTimeline extends StatelessWidget {
  const _DeliveryTimeline({required this.message});

  final AttorneyMessage message;

  @override
  Widget build(BuildContext context) {
    final m = message;
    String fmt(DateTime? d) =>
        d == null ? '—' : DateFormat.MMMd().add_jm().format(d.toLocal());

    return Container(
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: Colors.white,
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: CounselPalette.border),
      ),
      child: Column(
        children: [
          _row('Status', m.deliveryLabel),
          _row('Sent', fmt(m.sentAt)),
          _row('Delivered', fmt(m.deliveredAt)),
          _row('Read', fmt(m.readAt)),
        ],
      ),
    );
  }

  Widget _row(String k, String v) {
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 3),
      child: Row(
        children: [
          SizedBox(
            width: 88,
            child: Text(k, style: CounselPalette.caption),
          ),
          Expanded(child: Text(v, style: CounselPalette.body.copyWith(fontSize: 13))),
        ],
      ),
    );
  }
}

class _Badge extends StatelessWidget {
  const _Badge({required this.label, required this.color});

  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 4),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.12),
        borderRadius: BorderRadius.circular(6),
      ),
      child: Text(
        label,
        style: TextStyle(color: color, fontWeight: FontWeight.w700, fontSize: 11),
      ),
    );
  }
}

class _AttachmentTile extends StatelessWidget {
  const _AttachmentTile({required this.attachment, required this.messageId});

  final AttorneyMessageAttachment attachment;
  final String messageId;

  @override
  Widget build(BuildContext context) {
    final a = attachment;
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      elevation: 0,
      color: Colors.white,
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(10),
        side: const BorderSide(color: CounselPalette.border),
      ),
      child: ListTile(
        leading: a.isImage && a.url.isNotEmpty
            ? ClipRRect(
                borderRadius: BorderRadius.circular(6),
                child: Image.network(
                  a.url,
                  width: 44,
                  height: 44,
                  fit: BoxFit.cover,
                  errorBuilder: (_, __, ___) =>
                      const Icon(Icons.image_not_supported_outlined),
                ),
              )
            : Icon(
                a.isPdf ? Icons.picture_as_pdf_outlined : Icons.insert_drive_file_outlined,
                color: CounselPalette.navy,
              ),
        title: Text(a.name, maxLines: 1, overflow: TextOverflow.ellipsis),
        subtitle: Text(_sizeLabel(a.size), style: CounselPalette.caption),
        trailing: IconButton(
          tooltip: 'Download',
          icon: const Icon(Icons.download_outlined),
          onPressed: () async {
            await AttorneyMessagingService.logAttachmentDownload(
              messageId: messageId,
              storagePath: a.storagePath,
            );
            final uri = Uri.tryParse(a.url);
            if (uri != null) {
              await launchUrl(uri, mode: LaunchMode.externalApplication);
            }
          },
        ),
      ),
    );
  }

  String _sizeLabel(int bytes) {
    if (bytes < 1024) return '$bytes B';
    if (bytes < 1024 * 1024) return '${(bytes / 1024).toStringAsFixed(1)} KB';
    return '${(bytes / (1024 * 1024)).toStringAsFixed(1)} MB';
  }
}
