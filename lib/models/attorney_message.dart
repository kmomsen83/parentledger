/// Attorney → client one-way message models (court-grade outbound mail).
library;

import 'package:cloud_firestore/cloud_firestore.dart';

const kAttorneyMessagesCollection = 'attorney_messages';

const kAttorneyMessagePriorities = ['normal', 'important', 'urgent'];
const kAttorneyMessageStatuses = ['draft', 'sent', 'delivered', 'read'];
const kAttorneyMessageCategories = [
  'General',
  'Court Order',
  'Reminder',
  'Discovery',
  'Evidence',
  'Scheduling',
  'Billing',
  'Document Request',
  'Other',
];

class AttorneyMessageAttachment {
  const AttorneyMessageAttachment({
    required this.name,
    required this.url,
    required this.contentType,
    required this.size,
    required this.storagePath,
  });

  final String name;
  final String url;
  final String contentType;
  final int size;
  final String storagePath;

  bool get isImage =>
      contentType.startsWith('image/') ||
      name.toLowerCase().endsWith('.png') ||
      name.toLowerCase().endsWith('.jpg') ||
      name.toLowerCase().endsWith('.jpeg');

  bool get isPdf =>
      contentType == 'application/pdf' || name.toLowerCase().endsWith('.pdf');

  Map<String, dynamic> toMap() => {
        'name': name,
        'url': url,
        'contentType': contentType,
        'size': size,
        'storagePath': storagePath,
      };

  factory AttorneyMessageAttachment.fromMap(Map<String, dynamic> m) {
    return AttorneyMessageAttachment(
      name: (m['name'] ?? '').toString(),
      url: (m['url'] ?? '').toString(),
      contentType: (m['contentType'] ?? '').toString(),
      size: (m['size'] is num) ? (m['size'] as num).toInt() : 0,
      storagePath: (m['storagePath'] ?? '').toString(),
    );
  }
}

class AttorneyMessage {
  const AttorneyMessage({
    required this.id,
    required this.attorneyId,
    required this.attorneyName,
    required this.lawFirm,
    required this.clientId,
    required this.clientName,
    required this.caseId,
    required this.subject,
    required this.body,
    required this.bodyPlain,
    required this.attachments,
    required this.status,
    required this.priority,
    required this.category,
    required this.notificationSent,
    required this.isArchived,
    required this.urgentActive,
    this.createdAt,
    this.updatedAt,
    this.sentAt,
    this.deliveredAt,
    this.readAt,
    this.attorneyViewedAt,
    this.urgentAcknowledgedAt,
    this.scheduledFor,
    this.templateId,
    this.broadcastId,
    this.firmId,
    this.signatureRequestId,
  });

  final String id;
  final String attorneyId;
  final String attorneyName;
  final String lawFirm;
  final String clientId;
  final String clientName;
  final String caseId;
  final String subject;
  final String body;
  final String bodyPlain;
  final List<AttorneyMessageAttachment> attachments;
  final String status;
  final String priority;
  final String category;
  final bool notificationSent;
  final bool isArchived;

  /// True while priority is urgent AND attorney has not acknowledged by viewing.
  /// UI badges / nav counts / Urgent filter use this — not raw [priority].
  final bool urgentActive;

  final DateTime? createdAt;
  final DateTime? updatedAt;
  final DateTime? sentAt;
  final DateTime? deliveredAt;
  final DateTime? readAt;
  final DateTime? attorneyViewedAt;
  final DateTime? urgentAcknowledgedAt;
  final DateTime? scheduledFor;
  final String? templateId;
  final String? broadcastId;
  final String? firmId;
  final String? signatureRequestId;

  bool get isDraft => status == 'draft';
  bool get isUnreadForClient =>
      status != 'draft' && status != 'read' && readAt == null;
  bool get isRead => status == 'read' || readAt != null;

  /// Display urgency for attorney UI — dismissed after view.
  bool get showsUrgentBadge => urgentActive;

  String get preview {
    final t = bodyPlain.trim();
    if (t.isEmpty) {
      final stripped = body
          .replaceAll(RegExp(r'<[^>]+>'), ' ')
          .replaceAll(RegExp(r'\s+'), ' ')
          .trim();
      if (stripped.isEmpty) return '';
      return stripped.length > 120 ? '${stripped.substring(0, 117)}…' : stripped;
    }
    return t.length > 120 ? '${t.substring(0, 117)}…' : t;
  }

  String get deliveryLabel {
    if (status == 'draft') return 'Draft';
    if (isRead) {
      if (readAt != null) return 'Read';
      return 'Read';
    }
    if (status == 'delivered' || deliveredAt != null) return 'Delivered';
    if (status == 'sent' || sentAt != null) return 'Sent';
    return status;
  }

  factory AttorneyMessage.fromDoc(
    DocumentSnapshot<Map<String, dynamic>> doc,
  ) {
    final m = doc.data() ?? {};
    return AttorneyMessage.fromMap(doc.id, m);
  }

  factory AttorneyMessage.fromMap(String id, Map<String, dynamic> m) {
    final attsRaw = m['attachments'];
    final atts = <AttorneyMessageAttachment>[];
    if (attsRaw is List) {
      for (final a in attsRaw) {
        if (a is Map) {
          atts.add(
            AttorneyMessageAttachment.fromMap(Map<String, dynamic>.from(a)),
          );
        }
      }
    }

    final priority = (m['priority'] ?? 'normal').toString().toLowerCase();
    final urgentAck = _ts(m['urgentAcknowledgedAt']);
    // Prefer server urgentActive; fall back for older docs.
    final urgentActive = m['urgentActive'] is bool
        ? m['urgentActive'] as bool
        : (priority == 'urgent' && urgentAck == null);

    return AttorneyMessage(
      id: id,
      attorneyId: (m['attorneyId'] ?? '').toString(),
      attorneyName: (m['attorneyName'] ?? '').toString(),
      lawFirm: (m['lawFirm'] ?? '').toString(),
      clientId: (m['clientId'] ?? '').toString(),
      clientName: (m['clientName'] ?? '').toString(),
      caseId: (m['caseId'] ?? '').toString(),
      subject: (m['subject'] ?? '').toString(),
      body: (m['body'] ?? '').toString(),
      bodyPlain: (m['bodyPlain'] ?? '').toString(),
      attachments: atts,
      status: (m['status'] ?? 'draft').toString().toLowerCase(),
      priority: priority,
      category: (m['category'] ?? 'General').toString(),
      notificationSent: m['notificationSent'] == true,
      isArchived: m['isArchived'] == true,
      urgentActive: urgentActive,
      createdAt: _ts(m['createdAt']),
      updatedAt: _ts(m['updatedAt']),
      sentAt: _ts(m['sentAt']),
      deliveredAt: _ts(m['deliveredAt']),
      readAt: _ts(m['readAt']),
      attorneyViewedAt: _ts(m['attorneyViewedAt']),
      urgentAcknowledgedAt: urgentAck,
      scheduledFor: _ts(m['scheduledFor']),
      templateId: m['templateId']?.toString(),
      broadcastId: m['broadcastId']?.toString(),
      firmId: m['firmId']?.toString(),
      signatureRequestId: m['signatureRequestId']?.toString(),
    );
  }

  static DateTime? _ts(dynamic v) {
    if (v is Timestamp) return v.toDate();
    if (v is DateTime) return v;
    return null;
  }
}

/// List filters for attorney Messages screen.
enum AttorneyMessageListFilter {
  all,
  unread,
  read,
  urgent,
  important,
  general,
  last30Days,
  lastYear,
  archived,
  drafts,
}

extension AttorneyMessageListFilterX on AttorneyMessageListFilter {
  String get label => switch (this) {
        AttorneyMessageListFilter.all => 'All',
        AttorneyMessageListFilter.unread => 'Unread',
        AttorneyMessageListFilter.read => 'Read',
        AttorneyMessageListFilter.urgent => 'Urgent',
        AttorneyMessageListFilter.important => 'Important',
        AttorneyMessageListFilter.general => 'General',
        AttorneyMessageListFilter.last30Days => 'Last 30 Days',
        AttorneyMessageListFilter.lastYear => 'Last Year',
        AttorneyMessageListFilter.archived => 'Archived',
        AttorneyMessageListFilter.drafts => 'Drafts',
      };

  bool matches(AttorneyMessage m) {
    final now = DateTime.now();
    return switch (this) {
      AttorneyMessageListFilter.all => !m.isArchived,
      AttorneyMessageListFilter.unread =>
        !m.isArchived && m.status != 'draft' && !m.isRead,
      AttorneyMessageListFilter.read => !m.isArchived && m.isRead,
      // Urgent filter: only still-active (unacknowledged) urgent items.
      AttorneyMessageListFilter.urgent =>
        !m.isArchived && m.showsUrgentBadge,
      AttorneyMessageListFilter.important =>
        !m.isArchived && m.priority == 'important',
      AttorneyMessageListFilter.general =>
        !m.isArchived && m.category == 'General',
      AttorneyMessageListFilter.last30Days =>
        !m.isArchived &&
            (m.createdAt?.isAfter(now.subtract(const Duration(days: 30))) ??
                false),
      AttorneyMessageListFilter.lastYear =>
        !m.isArchived &&
            (m.createdAt?.isAfter(now.subtract(const Duration(days: 365))) ??
                false),
      AttorneyMessageListFilter.archived => m.isArchived,
      AttorneyMessageListFilter.drafts => !m.isArchived && m.isDraft,
    };
  }
}
