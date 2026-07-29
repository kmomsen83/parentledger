import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/attorney_ryno_service.dart';

/// Pure helpers mirroring counsel search UX rules (debounce / cancel / sort).
class CounselSearchRequestGate {
  CounselSearchRequestGate({
    this.minLength = 2,
    this.debounce = const Duration(milliseconds: 300),
  });

  final int minLength;
  final Duration debounce;
  Timer? _timer;
  int generation = 0;
  final List<String> launched = [];

  void onQueryChanged(String raw, void Function(String q, int gen) launch) {
    _timer?.cancel();
    final q = raw.trim();
    if (q.length < minLength) return;
    final gen = ++generation;
    _timer = Timer(debounce, () => launch(q, gen));
  }

  bool isCurrent(int gen) => gen == generation;

  void cancel() {
    _timer?.cancel();
    generation++;
  }

  static List<CounselEvidenceHit> dedupeAndSort(List<CounselEvidenceHit> hits) {
    final seen = <String>{};
    final out = <CounselEvidenceHit>[];
    for (final h in hits) {
      final key = '${h.recordType}:${h.recordId}';
      if (seen.contains(key)) continue;
      seen.add(key);
      out.add(h);
    }
    out.sort((a, b) {
      final r = b.rank.compareTo(a.rank);
      if (r != 0) return r;
      final t = b.occurredAt.compareTo(a.occurredAt);
      if (t != 0) return t;
      return a.recordId.compareTo(b.recordId);
    });
    return out;
  }
}

void main() {
  test('debounce waits before launching search', () async {
    final gate = CounselSearchRequestGate(
      debounce: const Duration(milliseconds: 40),
    );
    var launched = 0;
    gate.onQueryChanged('ab', (q, gen) {
      launched++;
      expect(q, 'ab');
      expect(gate.isCurrent(gen), isTrue);
    });
    expect(launched, 0);
    await Future<void>.delayed(const Duration(milliseconds: 20));
    expect(launched, 0);
    await Future<void>.delayed(const Duration(milliseconds: 40));
    expect(launched, 1);
  });

  test('rapid typing cancels obsolete debounce', () async {
    final gate = CounselSearchRequestGate(
      debounce: const Duration(milliseconds: 40),
    );
    final launched = <String>[];
    gate.onQueryChanged('ab', (q, gen) {
      if (gate.isCurrent(gen)) launched.add(q);
    });
    gate.onQueryChanged('abc', (q, gen) {
      if (gate.isCurrent(gen)) launched.add(q);
    });
    await Future<void>.delayed(const Duration(milliseconds: 80));
    expect(launched, ['abc']);
  });

  test('cancel suppresses in-flight generation', () async {
    final gate = CounselSearchRequestGate(
      debounce: const Duration(milliseconds: 30),
    );
    var ran = false;
    gate.onQueryChanged('school', (q, gen) {
      if (gate.isCurrent(gen)) ran = true;
    });
    gate.cancel();
    await Future<void>.delayed(const Duration(milliseconds: 60));
    expect(ran, isFalse);
  });

  test('minimum query length blocks launch', () async {
    final gate = CounselSearchRequestGate(
      debounce: const Duration(milliseconds: 10),
    );
    var launched = 0;
    gate.onQueryChanged('a', (_, __) => launched++);
    await Future<void>.delayed(const Duration(milliseconds: 30));
    expect(launched, 0);
  });

  test('dedupe and stable sort by rank then date then id', () {
    final hits = [
      const CounselEvidenceHit(
        recordType: 'message',
        recordId: 'm2',
        title: 'Message',
        snippet: 'tuition',
        occurredAt: '2024-01-01T00:00:00.000Z',
        rank: 60,
        matchKind: 'terms',
      ),
      const CounselEvidenceHit(
        recordType: 'message',
        recordId: 'm2',
        title: 'Message',
        snippet: 'dup',
        occurredAt: '2024-01-01T00:00:00.000Z',
        rank: 60,
        matchKind: 'terms',
      ),
      const CounselEvidenceHit(
        recordType: 'expense',
        recordId: 'e1',
        title: 'School',
        snippet: 'tuition',
        occurredAt: '2024-02-01T00:00:00.000Z',
        rank: 80,
        matchKind: 'phrase',
      ),
      const CounselEvidenceHit(
        recordType: 'message',
        recordId: 'm1',
        title: 'Message',
        snippet: 'tuition',
        occurredAt: '2024-03-01T00:00:00.000Z',
        rank: 80,
        matchKind: 'phrase',
      ),
    ];
    final out = CounselSearchRequestGate.dedupeAndSort(hits);
    expect(out.length, 3);
    expect(out[0].recordId, 'm1'); // rank 80, later date
    expect(out[1].recordId, 'e1');
    expect(out[2].recordId, 'm2');
  });
}
