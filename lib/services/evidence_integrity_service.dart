import 'package:cloud_functions/cloud_functions.dart';

/// Counsel Evidence Integrity callables (flag-gated server-side).
class EvidenceIntegrityService {
  EvidenceIntegrityService._();

  static final _functions =
      FirebaseFunctions.instanceFor(region: 'us-central1');

  static Future<Map<String, dynamic>> verify({required String caseId}) async {
    final callable =
        _functions.httpsCallable('verifyCaseEvidenceIntegrity');
    final result = await callable.call(<String, dynamic>{'caseId': caseId});
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
  }

  static Future<Map<String, dynamic>> createSnapshot({
    required String caseId,
    bool hashDocumentBytes = false,
  }) async {
    final callable =
        _functions.httpsCallable('createEvidenceIntegritySnapshot');
    final result = await callable.call(<String, dynamic>{
      'caseId': caseId,
      'hashDocumentBytes': hashDocumentBytes,
    });
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
  }

  static Future<Map<String, dynamic>> createCheckpoint({
    required String caseId,
  }) async {
    final callable = _functions.httpsCallable('createIntegrityCheckpoint');
    final result = await callable.call(<String, dynamic>{'caseId': caseId});
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
  }

  static Future<Map<String, dynamic>> generateManifest({
    required String caseId,
    String? checkpointId,
  }) async {
    final callable = _functions.httpsCallable('generateEvidenceManifest');
    final result = await callable.call(<String, dynamic>{
      'caseId': caseId,
      if (checkpointId != null && checkpointId.isNotEmpty)
        'checkpointId': checkpointId,
    });
    return Map<String, dynamic>.from(
      (result.data as Map?)?.cast<String, dynamic>() ??
          const <String, dynamic>{},
    );
  }
}
