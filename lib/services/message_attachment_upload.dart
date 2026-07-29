import 'dart:typed_data';

import 'package:firebase_storage/firebase_storage.dart';

import 'event_attachment_service.dart';

/// Local draft before an immutable message write.
class MessageAttachmentDraft {
  const MessageAttachmentDraft({
    required this.bytes,
    required this.fileName,
    this.mimeType,
  });

  final Uint8List bytes;
  final String fileName;
  final String? mimeType;
}

/// Uploads message attachments to the canonical Storage path for a message id.
class MessageAttachmentUpload {
  MessageAttachmentUpload._();

  static String _guessMime(String fileName, String? explicit) {
    final e = (explicit ?? '').trim();
    if (e.isNotEmpty) return e;
    final lower = fileName.toLowerCase();
    if (lower.endsWith('.png')) return 'image/png';
    if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
    if (lower.endsWith('.webp')) return 'image/webp';
    if (lower.endsWith('.gif')) return 'image/gif';
    if (lower.endsWith('.pdf')) return 'application/pdf';
    return 'application/octet-stream';
  }

  static Future<List<Map<String, dynamic>>> uploadAll({
    required String caseId,
    required String conversationId,
    required String messageId,
    required List<MessageAttachmentDraft> drafts,
  }) async {
    final out = <Map<String, dynamic>>[];
    for (var i = 0; i < drafts.length; i++) {
      final d = drafts[i];
      if (d.bytes.isEmpty) continue;
      final name =
          d.fileName.trim().isEmpty ? 'attachment_$i' : d.fileName.trim();
      final mime = _guessMime(name, d.mimeType);
      final ref = EventAttachmentService.refForCaseMessageAttachment(
        caseId: caseId,
        conversationId: conversationId,
        messageId: messageId,
        fileName: name,
      );
      await ref.putData(
        d.bytes,
        SettableMetadata(contentType: mime),
      );
      final url = await ref.getDownloadURL();
      out.add(<String, dynamic>{
        'fileName': name,
        'mimeType': mime,
        'downloadUrl': url,
        'storagePath': ref.fullPath,
        'byteLength': d.bytes.length,
      });
    }
    return out;
  }
}
