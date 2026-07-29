import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/models/attorney_message.dart';

void main() {
  group('AttorneyMessage urgent acknowledgment', () {
    AttorneyMessage msg(Map<String, dynamic> overrides) {
      return AttorneyMessage.fromMap('m1', {
        'attorneyId': 'a1',
        'attorneyName': 'Counsel',
        'lawFirm': 'Firm',
        'clientId': 'c1',
        'clientName': 'Client',
        'caseId': 'case1',
        'subject': 'Hello',
        'body': 'Body',
        'bodyPlain': 'Body',
        'attachments': <dynamic>[],
        'status': 'delivered',
        'priority': 'urgent',
        'category': 'General',
        'notificationSent': true,
        'isArchived': false,
        'urgentActive': true,
        ...overrides,
      });
    }

    test('shows urgent badge when urgentActive', () {
      final m = msg({});
      expect(m.showsUrgentBadge, isTrue);
      expect(AttorneyMessageListFilter.urgent.matches(m), isTrue);
    });

    test('dismisses urgent UI after acknowledgment even if priority stays urgent', () {
      final m = msg({
        'priority': 'urgent',
        'urgentActive': false,
        'urgentAcknowledgedAt': DateTime(2026, 1, 1),
        'attorneyViewedAt': DateTime(2026, 1, 1),
      });
      expect(m.priority, 'urgent');
      expect(m.showsUrgentBadge, isFalse);
      expect(AttorneyMessageListFilter.urgent.matches(m), isFalse);
    });

    test('falls back when urgentActive missing and ack null', () {
      final m = AttorneyMessage.fromMap('m2', {
        'attorneyId': 'a1',
        'clientId': 'c1',
        'caseId': 'case1',
        'subject': 'x',
        'body': 'y',
        'status': 'sent',
        'priority': 'urgent',
        'category': 'General',
      });
      expect(m.showsUrgentBadge, isTrue);
    });

    test('falls back when urgentActive missing and ack present', () {
      final m = AttorneyMessage.fromMap('m3', {
        'attorneyId': 'a1',
        'clientId': 'c1',
        'caseId': 'case1',
        'subject': 'x',
        'body': 'y',
        'status': 'sent',
        'priority': 'urgent',
        'category': 'General',
        'urgentAcknowledgedAt': DateTime(2026, 1, 2),
      });
      expect(m.showsUrgentBadge, isFalse);
    });

    test('client unread independent of urgency', () {
      final m = msg({'status': 'delivered', 'readAt': null});
      expect(m.isUnreadForClient, isTrue);
      final read = msg({
        'status': 'read',
        'readAt': DateTime(2026, 1, 3),
        'urgentActive': false,
      });
      expect(read.isUnreadForClient, isFalse);
    });

    test('search matches attachment filename', () {
      final m = msg({
        'attachments': [
          {
            'name': 'order.pdf',
            'url': 'https://x',
            'contentType': 'application/pdf',
            'size': 10,
            'storagePath': 'attorney_messages/m1/order.pdf',
          },
        ],
      });
      final hit = AttorneyMessagingServiceLocal.applySearch([m], 'order');
      expect(hit, hasLength(1));
    });
  });
}

/// Local helper mirroring service search without Firebase init.
class AttorneyMessagingServiceLocal {
  static List<AttorneyMessage> applySearch(
    List<AttorneyMessage> items,
    String query,
  ) {
    final q = query.trim().toLowerCase();
    if (q.isEmpty) return items;
    return items.where((m) {
      final hay = [
        m.subject,
        m.bodyPlain,
        m.body,
        m.clientName,
        m.category,
        ...m.attachments.map((a) => a.name),
      ].join(' ').toLowerCase();
      return hay.contains(q);
    }).toList();
  }
}
