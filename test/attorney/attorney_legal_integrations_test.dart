import 'package:flutter_test/flutter_test.dart';
import 'package:parentledger/services/attorney_legal_integrations_service.dart';

void main() {
  test('LegalProviderStatus maps not-configured states', () {
    final p = LegalProviderStatus.fromMap({
      'provider': 'clio',
      'displayName': 'Clio Manage',
      'credentialsConfigured': false,
      'flagEnabled': true,
      'liveApiEnabled': false,
      'capabilities': ['oauth_pkce'],
      'scopes': ['matters.read'],
      'statusMessage': 'Provider credentials are not configured.',
    });
    expect(p.provider, 'clio');
    expect(p.canBeginAuth, isFalse);
    expect(p.configurationLabel, 'Not configured');
    expect(p.liveApiEnabled, isFalse);
  });

  test('LegalProviderStatus allows begin auth when configured', () {
    final p = LegalProviderStatus.fromMap({
      'provider': 'mycase',
      'displayName': 'MyCase',
      'credentialsConfigured': true,
      'flagEnabled': true,
      'liveApiEnabled': false,
      'capabilities': <String>[],
      'scopes': <String>[],
      'statusMessage': 'Credentials present.',
    });
    expect(p.canBeginAuth, isTrue);
    expect(p.configurationLabel, 'Configured (live API off)');
  });

  test('LegalSyncJob preserves sourcesRemainDownloadable', () {
    final job = LegalSyncJob.fromMap({
      'jobId': 'j1',
      'organizationId': 'o1',
      'connectionId': 'c1',
      'caseId': 'case1',
      'mappingId': 'm1',
      'provider': 'clio',
      'status': 'failed',
      'attemptCount': 5,
      'maxAttempts': 5,
      'idempotencyKey': 'idem',
      'lastErrorSafe': 'upload failed',
      'sourcesRemainDownloadable': true,
    });
    expect(job.sourcesRemainDownloadable, isTrue);
    expect(job.status, 'failed');
  });

  test('sanitize-like BeginLegalAuthResult never requires tokens', () {
    final auth = BeginLegalAuthResult.fromMap({
      'provider': 'clio',
      'connectionId': 'conn',
      'authorizationUrl': 'https://app.clio.com/oauth/authorize?x=1',
      'state': 'abc',
      'pkce': true,
      'expiresAtMs': 123,
    });
    expect(auth.authorizationUrl, contains('clio.com'));
    expect(auth.pkce, isTrue);
  });
}
