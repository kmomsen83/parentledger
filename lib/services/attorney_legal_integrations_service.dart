import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Attorney Legal Practice Management Integration Hub (Phase 7).
///
/// All mutations go through flag-gated callables. OAuth tokens are
/// backend-only and are never returned by these methods. Provider
/// credentials / live API calls may be unconfigured — the UI must surface
/// [LegalProviderStatus.credentialsConfigured] and [liveApiEnabled] clearly.
class AttorneyLegalIntegrationsService {
  AttorneyLegalIntegrationsService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static Future<Map<String, dynamic>> _call(
    String name,
    Map<String, dynamic> data,
  ) async {
    try {
      final result = await _functions.httpsCallable(name).call(data);
      return Map<String, dynamic>.from(
        (result.data as Map?)?.cast<String, dynamic>() ??
            const <String, dynamic>{},
      );
    } on FirebaseFunctionsException catch (e) {
      if (kDebugMode) debugPrint('$name ${e.code} ${e.message}');
      throw Exception(_safeMessage(e));
    }
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final msg = (e.message ?? '').trim();
    if (msg.isEmpty) return 'Integration request failed.';
    final lower = msg.toLowerCase();
    if (lower.contains('token') ||
        lower.contains('secret') ||
        lower.contains('verifier')) {
      return 'Integration request failed.';
    }
    return msg;
  }

  static Future<LegalProvidersResult> listProviders({
    String? organizationId,
  }) async {
    final raw = await _call('listLegalIntegrationProviders', {
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
    });
    return LegalProvidersResult.fromMap(raw);
  }

  static Future<List<LegalConnection>> listConnections({
    String? organizationId,
  }) async {
    final raw = await _call('listLegalPlatformConnections', {
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
    });
    final list = (raw['connections'] as List?) ?? const [];
    return list
        .whereType<Map>()
        .map((m) => LegalConnection.fromMap(Map<String, dynamic>.from(m)))
        .toList();
  }

  /// Begins OAuth only when the provider is configured server-side.
  /// Returns an authorization URL — never tokens.
  static Future<BeginLegalAuthResult> beginAuth({
    required String provider,
    String? organizationId,
  }) async {
    final raw = await _call('beginLegalPlatformOAuth', {
      'provider': provider,
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
    });
    return BeginLegalAuthResult.fromMap(raw);
  }

  static Future<void> revokeConnection({
    required String connectionId,
    String? organizationId,
  }) async {
    await _call('revokeLegalPlatformConnection', {
      'connectionId': connectionId,
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
    });
  }

  static Future<LegalMatterMapping> upsertMatterMapping({
    required String connectionId,
    required String caseId,
    required String externalMatterId,
    String? externalMatterDisplayName,
    String? organizationId,
  }) async {
    final raw = await _call('upsertLegalMatterMapping', {
      'connectionId': connectionId,
      'caseId': caseId,
      'externalMatterId': externalMatterId,
      if (externalMatterDisplayName != null)
        'externalMatterDisplayName': externalMatterDisplayName,
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
    });
    final mapping = raw['mapping'];
    if (mapping is Map) {
      return LegalMatterMapping.fromMap(Map<String, dynamic>.from(mapping));
    }
    throw Exception('Matter mapping response was incomplete.');
  }

  static Future<List<LegalMatterMapping>> listMatterMappings({
    String? organizationId,
    String? caseId,
    String? connectionId,
  }) async {
    final raw = await _call('listLegalMatterMappings', {
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
      if (caseId != null && caseId.trim().isNotEmpty) 'caseId': caseId.trim(),
      if (connectionId != null && connectionId.trim().isNotEmpty)
        'connectionId': connectionId.trim(),
    });
    final list = (raw['mappings'] as List?) ?? const [];
    return list
        .whereType<Map>()
        .map((m) => LegalMatterMapping.fromMap(Map<String, dynamic>.from(m)))
        .toList();
  }

  static Future<LegalSyncJob> enqueueDocumentSync({
    required String connectionId,
    required String caseId,
    required String mappingId,
    required List<Map<String, dynamic>> documentRefs,
    String? idempotencyKey,
    String? organizationId,
  }) async {
    final raw = await _call('enqueueLegalDocumentSync', {
      'connectionId': connectionId,
      'caseId': caseId,
      'mappingId': mappingId,
      'documentRefs': documentRefs,
      if (idempotencyKey != null && idempotencyKey.trim().isNotEmpty)
        'idempotencyKey': idempotencyKey.trim(),
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
    });
    final job = raw['job'];
    if (job is Map) {
      return LegalSyncJob.fromMap(Map<String, dynamic>.from(job));
    }
    throw Exception('Sync job response was incomplete.');
  }

  static Future<List<LegalSyncJob>> listSyncJobs({
    String? organizationId,
    String? caseId,
    String? connectionId,
    String? status,
    int? limit,
  }) async {
    final raw = await _call('listLegalSyncJobs', {
      if (organizationId != null && organizationId.trim().isNotEmpty)
        'organizationId': organizationId.trim(),
      if (caseId != null && caseId.trim().isNotEmpty) 'caseId': caseId.trim(),
      if (connectionId != null && connectionId.trim().isNotEmpty)
        'connectionId': connectionId.trim(),
      if (status != null && status.trim().isNotEmpty) 'status': status.trim(),
      if (limit != null) 'limit': limit,
    });
    final list = (raw['jobs'] as List?) ?? const [];
    return list
        .whereType<Map>()
        .map((m) => LegalSyncJob.fromMap(Map<String, dynamic>.from(m)))
        .toList();
  }
}

class LegalProvidersResult {
  const LegalProvidersResult({
    required this.hubFlagEnabled,
    required this.tokenVaultConfigured,
    required this.providers,
  });

  final bool hubFlagEnabled;
  final bool tokenVaultConfigured;
  final List<LegalProviderStatus> providers;

  factory LegalProvidersResult.fromMap(Map<String, dynamic> m) {
    final list = (m['providers'] as List?) ?? const [];
    return LegalProvidersResult(
      hubFlagEnabled: m['hubFlagEnabled'] == true,
      tokenVaultConfigured: m['tokenVaultConfigured'] == true,
      providers: list
          .whereType<Map>()
          .map(
            (row) =>
                LegalProviderStatus.fromMap(Map<String, dynamic>.from(row)),
          )
          .toList(),
    );
  }
}

class LegalProviderStatus {
  const LegalProviderStatus({
    required this.provider,
    required this.displayName,
    required this.credentialsConfigured,
    required this.flagEnabled,
    required this.liveApiEnabled,
    required this.capabilities,
    required this.scopes,
    required this.statusMessage,
  });

  final String provider;
  final String displayName;
  final bool credentialsConfigured;
  final bool flagEnabled;
  final bool liveApiEnabled;
  final List<String> capabilities;
  final List<String> scopes;
  final String statusMessage;

  bool get canBeginAuth => flagEnabled && credentialsConfigured;

  String get configurationLabel {
    if (!flagEnabled) return 'Flag off';
    if (!credentialsConfigured) return 'Not configured';
    if (!liveApiEnabled) return 'Configured (live API off)';
    return 'Live';
  }

  factory LegalProviderStatus.fromMap(Map<String, dynamic> m) {
    return LegalProviderStatus(
      provider: (m['provider'] ?? '').toString(),
      displayName: (m['displayName'] ?? '').toString(),
      credentialsConfigured: m['credentialsConfigured'] == true,
      flagEnabled: m['flagEnabled'] == true,
      liveApiEnabled: m['liveApiEnabled'] == true,
      capabilities: ((m['capabilities'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      scopes: ((m['scopes'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      statusMessage: (m['statusMessage'] ?? '').toString(),
    );
  }
}

class LegalConnection {
  const LegalConnection({
    required this.connectionId,
    required this.organizationId,
    required this.provider,
    required this.status,
    required this.externalAccountId,
    required this.displayName,
    required this.scopes,
    required this.createdByUid,
    required this.errorCode,
  });

  final String connectionId;
  final String organizationId;
  final String provider;
  final String status;
  final String? externalAccountId;
  final String? displayName;
  final List<String> scopes;
  final String createdByUid;
  final String? errorCode;

  factory LegalConnection.fromMap(Map<String, dynamic> m) {
    return LegalConnection(
      connectionId: (m['connectionId'] ?? '').toString(),
      organizationId: (m['organizationId'] ?? '').toString(),
      provider: (m['provider'] ?? '').toString(),
      status: (m['status'] ?? '').toString(),
      externalAccountId: m['externalAccountId']?.toString(),
      displayName: m['displayName']?.toString(),
      scopes: ((m['scopes'] as List?) ?? const [])
          .map((e) => e.toString())
          .toList(),
      createdByUid: (m['createdByUid'] ?? '').toString(),
      errorCode: m['errorCode']?.toString(),
    );
  }
}

class BeginLegalAuthResult {
  const BeginLegalAuthResult({
    required this.provider,
    required this.connectionId,
    required this.authorizationUrl,
    required this.state,
    required this.pkce,
    required this.expiresAtMs,
  });

  final String provider;
  final String connectionId;
  final String authorizationUrl;
  final String state;
  final bool pkce;
  final int expiresAtMs;

  factory BeginLegalAuthResult.fromMap(Map<String, dynamic> m) {
    return BeginLegalAuthResult(
      provider: (m['provider'] ?? '').toString(),
      connectionId: (m['connectionId'] ?? '').toString(),
      authorizationUrl: (m['authorizationUrl'] ?? '').toString(),
      state: (m['state'] ?? '').toString(),
      pkce: m['pkce'] == true,
      expiresAtMs: (m['expiresAtMs'] as num?)?.toInt() ?? 0,
    );
  }
}

class LegalMatterMapping {
  const LegalMatterMapping({
    required this.mappingId,
    required this.organizationId,
    required this.connectionId,
    required this.caseId,
    required this.provider,
    required this.externalMatterId,
    required this.externalMatterDisplayName,
    required this.status,
  });

  final String mappingId;
  final String organizationId;
  final String connectionId;
  final String caseId;
  final String provider;
  final String externalMatterId;
  final String? externalMatterDisplayName;
  final String status;

  factory LegalMatterMapping.fromMap(Map<String, dynamic> m) {
    return LegalMatterMapping(
      mappingId: (m['mappingId'] ?? '').toString(),
      organizationId: (m['organizationId'] ?? '').toString(),
      connectionId: (m['connectionId'] ?? '').toString(),
      caseId: (m['caseId'] ?? '').toString(),
      provider: (m['provider'] ?? '').toString(),
      externalMatterId: (m['externalMatterId'] ?? '').toString(),
      externalMatterDisplayName: m['externalMatterDisplayName']?.toString(),
      status: (m['status'] ?? '').toString(),
    );
  }
}

class LegalSyncJob {
  const LegalSyncJob({
    required this.jobId,
    required this.organizationId,
    required this.connectionId,
    required this.caseId,
    required this.mappingId,
    required this.provider,
    required this.status,
    required this.attemptCount,
    required this.maxAttempts,
    required this.idempotencyKey,
    required this.lastErrorSafe,
    required this.sourcesRemainDownloadable,
  });

  final String jobId;
  final String organizationId;
  final String connectionId;
  final String caseId;
  final String mappingId;
  final String provider;
  final String status;
  final int attemptCount;
  final int maxAttempts;
  final String idempotencyKey;
  final String? lastErrorSafe;
  final bool sourcesRemainDownloadable;

  factory LegalSyncJob.fromMap(Map<String, dynamic> m) {
    return LegalSyncJob(
      jobId: (m['jobId'] ?? '').toString(),
      organizationId: (m['organizationId'] ?? '').toString(),
      connectionId: (m['connectionId'] ?? '').toString(),
      caseId: (m['caseId'] ?? '').toString(),
      mappingId: (m['mappingId'] ?? '').toString(),
      provider: (m['provider'] ?? '').toString(),
      status: (m['status'] ?? '').toString(),
      attemptCount: (m['attemptCount'] as num?)?.toInt() ?? 0,
      maxAttempts: (m['maxAttempts'] as num?)?.toInt() ?? 5,
      idempotencyKey: (m['idempotencyKey'] ?? '').toString(),
      lastErrorSafe: m['lastErrorSafe']?.toString(),
      sourcesRemainDownloadable: m['sourcesRemainDownloadable'] != false,
    );
  }
}
