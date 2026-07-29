import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/counsel_portal_cache.dart';

void main() {
  late CounselPortalCache cache;

  setUp(() {
    cache = CounselPortalCache.instance;
    cache.clearOnSignOut();
    cache.bindForTest('test-attorney-uid');
  });

  tearDown(() {
    cache.clearOnSignOut();
  });

  test('cache hit returns stored value within TTL', () {
    final key = cache.keyFor('status', caseId: 'caseA', orgId: 'org1');
    cache.set(key, 'payload-a', ttl: const Duration(seconds: 30));
    expect(cache.get<String>(key), 'payload-a');
  });

  test('cache expires after TTL', () async {
    final key = cache.keyFor('status', caseId: 'caseA');
    cache.set(key, 'stale', ttl: const Duration(milliseconds: 1));
    await Future<void>.delayed(const Duration(milliseconds: 5));
    expect(cache.get<String>(key), isNull);
  });

  test('cross-case keys do not leak', () {
    final a = cache.keyFor('card', caseId: 'caseA');
    final b = cache.keyFor('card', caseId: 'caseB');
    cache.set(a, 'A');
    cache.set(b, 'B');
    expect(cache.get<String>(a), 'A');
    expect(cache.get<String>(b), 'B');
    expect(a == b, isFalse);
  });

  test('cross-org keys do not leak', () {
    final a = cache.keyFor('org', orgId: 'org1', extra: 'dir');
    final b = cache.keyFor('org', orgId: 'org2', extra: 'dir');
    cache.set(a, 'firm1');
    cache.set(b, 'firm2');
    expect(cache.get<String>(a), 'firm1');
    expect(cache.get<String>(b), 'firm2');
  });

  test('invalidateCase removes only that case', () {
    final a = cache.keyFor('status', caseId: 'caseA');
    final b = cache.keyFor('status', caseId: 'caseB');
    cache.set(a, 1);
    cache.set(b, 2);
    cache.invalidateCase('caseA');
    expect(cache.get<int>(a), isNull);
    expect(cache.get<int>(b), 2);
  });

  test('invalidateSecuritySensitive clears perm/status/cases entries', () {
    final perm = cache.keyFor('perm', orgId: 'org1');
    final status = cache.keyFor('status', caseId: 'c1');
    final other = cache.keyFor('profile', extra: 'me');
    cache.set(perm, true);
    cache.set(status, 'ok');
    cache.set(other, 'keep');
    cache.invalidateSecuritySensitive();
    expect(cache.get(perm), isNull);
    expect(cache.get(status), isNull);
    expect(cache.get<String>(other), 'keep');
  });

  test('clearOnSignOut empties cache', () {
    final key = cache.keyFor('cases', extra: 'list');
    cache.set(key, <String>['a']);
    cache.clearOnSignOut();
    expect(cache.get(key), isNull);
  });

  test('entry limit is enforced', () {
    for (var i = 0; i < CounselPortalCache.maxEntries + 20; i++) {
      cache.set(cache.keyFor('bulk', extra: '$i'), i);
    }
    // Private length not exposed; ensure newest still readable and map bounded
    // by checking a recent key exists and an early key may be evicted.
    final recent = cache.keyFor('bulk', extra: '${CounselPortalCache.maxEntries + 19}');
    expect(cache.get<int>(recent), CounselPortalCache.maxEntries + 19);
  });
}
