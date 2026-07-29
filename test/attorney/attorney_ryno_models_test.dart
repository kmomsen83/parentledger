import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/attorney_ryno_service.dart';

void main() {
  test('RynoCitedMessage.fromMap maps citation fields', () {
    final m = RynoCitedMessage.fromMap({
      'id': 'msg1',
      'text': 'School pickup was late',
      'senderId': 'u1',
      'createdAt': '2026-07-01T12:00:00.000Z',
      'legalFlag': 'hostile',
    });
    expect(m.id, 'msg1');
    expect(m.text, contains('School'));
    expect(m.legalFlag, 'hostile');
  });

  test('RynoSearchResult preserves counts', () {
    const r = RynoSearchResult(
      caseId: 'c1',
      query: 'school',
      count: 1,
      messages: [],
      disclaimer: 'test',
    );
    expect(r.count, 1);
    expect(r.caseId, 'c1');
  });
}
