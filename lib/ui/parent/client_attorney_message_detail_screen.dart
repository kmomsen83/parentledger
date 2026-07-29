import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:url_launcher/url_launcher.dart';

import '../../design/design.dart';
import '../../models/attorney_message.dart';
import '../../services/attorney_messaging_service.dart';

/// Client view of a one-way attorney message. Auto mark-read on open. No reply.
class ClientAttorneyMessageDetailScreen extends StatefulWidget {
  const ClientAttorneyMessageDetailScreen({super.key, required this.messageId});

  final String messageId;

  @override
  State<ClientAttorneyMessageDetailScreen> createState() =>
      _ClientAttorneyMessageDetailScreenState();
}

class _ClientAttorneyMessageDetailScreenState
    extends State<ClientAttorneyMessageDetailScreen> {
  bool _markReadStarted = false;

  Future<void> _markRead() async {
    if (_markReadStarted) return;
    _markReadStarted = true;
    try {
      await AttorneyMessagingService.markRead(widget.messageId);
    } catch (_) {
      _markReadStarted = false;
    }
  }

  @override
  Widget build(BuildContext context) {
    return StreamBuilder<AttorneyMessage?>(
      stream: AttorneyMessagingService.watchMessage(widget.messageId),
      builder: (context, snap) {
        final m = snap.data;
        if (snap.connectionState == ConnectionState.waiting && m == null) {
          return const Scaffold(
            body: Center(child: CircularProgressIndicator()),
          );
        }
        if (m == null || m.isDraft) {
          return Scaffold(
            appBar: AppBar(title: const Text('Attorney Message')),
            body: const Center(child: Text('Message not found.')),
          );
        }

        WidgetsBinding.instance.addPostFrameCallback((_) => _markRead());

        final sent = m.sentAt ?? m.createdAt;
        final dateStr = sent == null
            ? ''
            : DateFormat.yMMMd().add_jm().format(sent.toLocal());

        return Scaffold(
          backgroundColor: PLDesign.background,
          appBar: AppBar(
            title: const Text('Attorney Message'),
            backgroundColor: PLDesign.surface,
            foregroundColor: PLDesign.textPrimary,
          ),
          body: ListView(
            padding: const EdgeInsets.fromLTRB(20, 16, 20, 32),
            children: [
              Text(
                m.subject.isEmpty ? '(No subject)' : m.subject,
                style: PLDesign.sectionTitle,
              ),
              const SizedBox(height: 10),
              Text(m.attorneyName, style: PLDesign.body),
              if (m.lawFirm.isNotEmpty)
                Text(m.lawFirm, style: PLDesign.caption),
              if (dateStr.isNotEmpty)
                Text(dateStr, style: PLDesign.caption),
              const SizedBox(height: 8),
              // Explicit: no reply affordance.
              Container(
                padding: const EdgeInsets.all(10),
                decoration: BoxDecoration(
                  color: PLDesign.info.withValues(alpha: 0.08),
                  borderRadius: BorderRadius.circular(8),
                ),
                child: Text(
                  'This is a one-way message from your attorney. Replies are not available in ParentLedger.',
                  style: PLDesign.caption.copyWith(height: 1.35),
                ),
              ),
              const SizedBox(height: 16),
              Container(
                width: double.infinity,
                padding: const EdgeInsets.all(16),
                decoration: BoxDecoration(
                  color: PLDesign.surface,
                  borderRadius: BorderRadius.circular(12),
                  border: Border.all(color: PLDesign.border),
                ),
                child: SelectableText(
                  m.bodyPlain.isNotEmpty ? m.bodyPlain : m.body,
                  style: PLDesign.body.copyWith(height: 1.45),
                ),
              ),
              if (m.attachments.isNotEmpty) ...[
                const SizedBox(height: 20),
                Text(
                  'Attachments',
                  style: PLDesign.body.copyWith(fontWeight: FontWeight.w700),
                ),
                const SizedBox(height: 8),
                ...m.attachments.map((a) {
                  return Card(
                    margin: const EdgeInsets.only(bottom: 8),
                    elevation: 0,
                    color: PLDesign.surface,
                    shape: RoundedRectangleBorder(
                      borderRadius: BorderRadius.circular(10),
                      side: BorderSide(color: PLDesign.border),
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
                                    const Icon(Icons.image_outlined),
                              ),
                            )
                          : Icon(
                              a.isPdf
                                  ? Icons.picture_as_pdf_outlined
                                  : Icons.insert_drive_file_outlined,
                            ),
                      title: Text(
                        a.name,
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      trailing: IconButton(
                        tooltip: 'Download',
                        icon: const Icon(Icons.download_outlined),
                        onPressed: () async {
                          await AttorneyMessagingService.logAttachmentDownload(
                            messageId: m.id,
                            storagePath: a.storagePath,
                          );
                          final uri = Uri.tryParse(a.url);
                          if (uri != null) {
                            await launchUrl(
                              uri,
                              mode: LaunchMode.externalApplication,
                            );
                          }
                        },
                      ),
                    ),
                  );
                }),
              ],
            ],
          ),
        );
      },
    );
  }
}
