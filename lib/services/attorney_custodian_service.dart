import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Custodian Certification Workflow (Phase 9, flag-gated, default OFF).
///
/// Evidence authentication support packages built from existing Phase 1
/// evidence manifests / integrity checkpoints. All reads and writes go
/// through flag-gated callables — the package collections are not
/// client-readable. Packages are NEVER auto-signed: `signatureStatus`
/// stays `unsigned` and the execution label stays
/// "UNSIGNED DRAFT — NOT EXECUTED" unless a configured e-signature
/// provider records a signature (none is configured).
class AttorneyCustodianService {
  AttorneyCustodianService._();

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

  // --- Packages --------------------------------------------------------------

  static Future<Map<String, dynamic>> generateDraft({
    required String caseId,
    required String manifestId,
    List<String>? checkpointIds,
    String? templateId,
    String? supersedesPackageId,
  }) =>
      _call('generateCustodianPackageDraft', {
        'caseId': caseId,
        'manifestId': manifestId,
        if (checkpointIds != null && checkpointIds.isNotEmpty)
          'checkpointIds': checkpointIds,
        if (templateId != null && templateId.trim().isNotEmpty)
          'templateId': templateId,
        if (supersedesPackageId != null &&
            supersedesPackageId.trim().isNotEmpty)
          'supersedesPackageId': supersedesPackageId,
      });

  static Future<List<CustodianPackage>> listPackages({
    required String caseId,
    int? limit,
  }) async {
    final result = await _call('listCustodianPackages', {
      'caseId': caseId,
      if (limit != null) 'limit': limit,
    });
    final raw = result['packages'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map>()
        .map((m) => CustodianPackage.fromMap(m.cast<String, dynamic>()))
        .toList();
  }

  static Future<CustodianPackageDetail> getPackage({
    required String caseId,
    required String packageId,
  }) async {
    final result = await _call('getCustodianPackage', {
      'caseId': caseId,
      'packageId': packageId,
    });
    return CustodianPackageDetail.fromMap(result);
  }

  // --- Workflow transitions ----------------------------------------------------

  static Future<Map<String, dynamic>> submitForReview({
    required String caseId,
    required String packageId,
    int? expectedRevision,
  }) =>
      _transition('submitCustodianPackageForReview', caseId, packageId,
          expectedRevision: expectedRevision);

  static Future<Map<String, dynamic>> resubmit({
    required String caseId,
    required String packageId,
    String? note,
    int? expectedRevision,
  }) =>
      _transition('resubmitCustodianPackage', caseId, packageId,
          note: note, expectedRevision: expectedRevision);

  static Future<Map<String, dynamic>> requestCorrections({
    required String caseId,
    required String packageId,
    required String note,
    int? expectedRevision,
  }) =>
      _transition('requestCustodianPackageCorrections', caseId, packageId,
          note: note, expectedRevision: expectedRevision);

  static Future<Map<String, dynamic>> approveForSignature({
    required String caseId,
    required String packageId,
    int? expectedRevision,
  }) =>
      _call('approveCustodianPackageForSignature', {
        'caseId': caseId,
        'packageId': packageId,
        // Explicit approval is required by the server.
        'confirmApproval': true,
        if (expectedRevision != null) 'expectedRevision': expectedRevision,
      });

  static Future<Map<String, dynamic>> reject({
    required String caseId,
    required String packageId,
    required String note,
    int? expectedRevision,
  }) =>
      _transition('rejectCustodianPackage', caseId, packageId,
          note: note, expectedRevision: expectedRevision);

  /// Signature boundary: with no e-signature provider configured this
  /// always fails with a safe message and the package stays unsigned.
  static Future<Map<String, dynamic>> initiateSignature({
    required String caseId,
    required String packageId,
  }) =>
      _call('initiateCustodianPackageSignature', {
        'caseId': caseId,
        'packageId': packageId,
      });

  static Future<Map<String, dynamic>> release({
    required String caseId,
    required String packageId,
    int? expectedRevision,
  }) =>
      _transition('releaseCustodianPackage', caseId, packageId,
          expectedRevision: expectedRevision);

  static Future<Map<String, dynamic>> revoke({
    required String caseId,
    required String packageId,
    required String note,
    int? expectedRevision,
  }) =>
      _transition('revokeCustodianPackage', caseId, packageId,
          note: note, expectedRevision: expectedRevision);

  static Future<Map<String, dynamic>> _transition(
    String callable,
    String caseId,
    String packageId, {
    String? note,
    int? expectedRevision,
  }) =>
      _call(callable, {
        'caseId': caseId,
        'packageId': packageId,
        if (note != null && note.trim().isNotEmpty) 'note': note,
        if (expectedRevision != null) 'expectedRevision': expectedRevision,
      });

  // --- Templates -----------------------------------------------------------

  static Future<List<CustodianTemplate>> listTemplates() async {
    final result =
        await _call('listCustodianCertificationTemplates', const {});
    final raw = result['templates'];
    if (raw is! List) return const [];
    return raw
        .whereType<Map>()
        .map((m) => CustodianTemplate.fromMap(m.cast<String, dynamic>()))
        .toList();
  }

  static String _safeMessage(FirebaseFunctionsException e) {
    final m = (e.message ?? '').trim();
    if (m.isNotEmpty && m.length < 300 && !m.contains('Firebase')) return m;
    return switch (e.code) {
      'permission-denied' => 'You do not have permission for this action.',
      'failed-precondition' => 'This capability is not enabled yet.',
      'resource-exhausted' => 'Too many attempts. Please wait and try again.',
      'unauthenticated' => 'Please sign in again.',
      'not-found' => 'Not found.',
      _ => 'Something went wrong. Please try again.',
    };
  }
}

// ---------------------------------------------------------------------------
// Statuses + labels
// ---------------------------------------------------------------------------

const List<String> kCustodianPackageStatuses = [
  'draft_generated',
  'awaiting_custodian_review',
  'corrections_requested',
  'approved_for_signature',
  'rejected',
  'signed',
  'released',
  'revoked',
  'superseded',
];

const String kUnsignedExecutionLabel = 'UNSIGNED DRAFT — NOT EXECUTED';
const String kSignedExecutionLabel = 'SIGNED — SEE SIGNATURE RECORD';

String custodianStatusLabel(String status) {
  switch (status) {
    case 'draft_generated':
      return 'Draft generated';
    case 'awaiting_custodian_review':
      return 'Awaiting custodian review';
    case 'corrections_requested':
      return 'Corrections requested';
    case 'approved_for_signature':
      return 'Approved for signature (unsigned)';
    case 'rejected':
      return 'Rejected';
    case 'signed':
      return 'Signed';
    case 'released':
      return 'Released';
    case 'revoked':
      return 'Revoked';
    case 'superseded':
      return 'Superseded';
    default:
      return status;
  }
}

/// A package counts as signed only in `signed` / `released`. Everything
/// else — including `approved_for_signature` — is an unsigned draft.
bool custodianStatusIsSigned(String status) =>
    status == 'signed' || status == 'released';

String custodianExecutionLabel(String status) => custodianStatusIsSigned(status)
    ? kSignedExecutionLabel
    : kUnsignedExecutionLabel;

DateTime? _asDate(Object? v) {
  if (v is DateTime) return v;
  if (v is String) return DateTime.tryParse(v);
  return null;
}

List<String> _asStringList(Object? v) {
  if (v is! List) return const [];
  return v.map((e) => e.toString()).toList();
}

List<Map<String, dynamic>> _asMapList(Object? v) {
  if (v is! List) return const [];
  return v
      .whereType<Map>()
      .map((m) => m.cast<String, dynamic>())
      .toList();
}

// ---------------------------------------------------------------------------
// Models (parsed from callable responses)
// ---------------------------------------------------------------------------

/// Summary of one custodian certification package.
class CustodianPackage {
  const CustodianPackage({
    required this.id,
    required this.caseId,
    required this.organizationId,
    required this.status,
    required this.revision,
    required this.signatureStatus,
    required this.executionLabel,
    required this.templateId,
    required this.templateTitle,
    required this.requestedByUserId,
    required this.manifestId,
    required this.manifestEntryCount,
    required this.checkpointCount,
    required this.verificationValid,
    required this.declarationBody,
    required this.unfilledPlaceholders,
    required this.noticeChecklist,
    required this.appendixSections,
    required this.systemProcessParagraphs,
    required this.accountAuthParagraphs,
    required this.disclaimer,
    required this.rejectionReason,
    required this.revocationReason,
    required this.supersedesPackageId,
    required this.supersededByPackageId,
    required this.createdAt,
    required this.updatedAt,
  });

  final String id;
  final String caseId;
  final String organizationId;
  final String status;
  final int revision;
  final String signatureStatus;
  final String executionLabel;
  final String templateId;
  final String templateTitle;
  final String requestedByUserId;
  final String manifestId;
  final int manifestEntryCount;
  final int checkpointCount;
  final bool? verificationValid;
  final String declarationBody;
  final List<String> unfilledPlaceholders;
  final List<CustodianChecklistItem> noticeChecklist;
  final List<CustodianAppendixSection> appendixSections;
  final List<String> systemProcessParagraphs;
  final List<String> accountAuthParagraphs;
  final String disclaimer;
  final String? rejectionReason;
  final String? revocationReason;
  final String? supersedesPackageId;
  final String? supersededByPackageId;
  final DateTime? createdAt;
  final DateTime? updatedAt;

  bool get isSigned => custodianStatusIsSigned(status);

  factory CustodianPackage.fromMap(Map<String, dynamic> m) {
    final manifestRef =
        (m['exportManifestRef'] is Map) ? m['exportManifestRef'] as Map : const {};
    final declaration =
        (m['declarationDraft'] is Map) ? m['declarationDraft'] as Map : const {};
    final verification = (m['verificationResults'] is Map)
        ? m['verificationResults'] as Map
        : const {};
    final appendix =
        (m['integrityAppendix'] is Map) ? m['integrityAppendix'] as Map : const {};
    final systemProcess = (m['systemProcessSummary'] is Map)
        ? m['systemProcessSummary'] as Map
        : const {};
    final accountAuth = (m['accountAuthSummary'] is Map)
        ? m['accountAuthSummary'] as Map
        : const {};
    final status = (m['status'] ?? 'draft_generated').toString();
    final checkpointRefs = m['checkpointRefs'];
    return CustodianPackage(
      id: (m['id'] ?? m['packageId'] ?? '').toString(),
      caseId: (m['caseId'] ?? '').toString(),
      organizationId: (m['organizationId'] ?? '').toString(),
      status: status,
      revision: (m['revision'] is num) ? (m['revision'] as num).toInt() : 0,
      signatureStatus: (m['signatureStatus'] ?? 'unsigned').toString(),
      // Derived defensively so a draft can never render as executed even
      // if the stored label is missing.
      executionLabel: (m['executionLabel'] ?? '').toString().isNotEmpty
          ? (m['executionLabel'] as Object).toString()
          : custodianExecutionLabel(status),
      templateId: (m['templateId'] ?? '').toString(),
      templateTitle: (m['templateTitle'] ?? '').toString(),
      requestedByUserId: (m['requestedByUserId'] ?? '').toString(),
      manifestId: (manifestRef['manifestId'] ?? '').toString(),
      manifestEntryCount: (manifestRef['entryCount'] is num)
          ? (manifestRef['entryCount'] as num).toInt()
          : 0,
      checkpointCount: checkpointRefs is List ? checkpointRefs.length : 0,
      verificationValid:
          verification['valid'] is bool ? verification['valid'] as bool : null,
      declarationBody: (declaration['body'] ?? '').toString(),
      unfilledPlaceholders:
          _asStringList(declaration['unfilledPlaceholders']),
      noticeChecklist: _asMapList(m['noticeChecklist'])
          .map(CustodianChecklistItem.fromMap)
          .toList(),
      appendixSections: _asMapList(appendix['sections'])
          .map(CustodianAppendixSection.fromMap)
          .toList(),
      systemProcessParagraphs: _asStringList(systemProcess['paragraphs']),
      accountAuthParagraphs: _asStringList(accountAuth['paragraphs']),
      disclaimer: (m['disclaimer'] ?? '').toString(),
      rejectionReason: _optionalString(m['rejectionReason']),
      revocationReason: _optionalString(m['revocationReason']),
      supersedesPackageId: _optionalString(m['supersedesPackageId']),
      supersededByPackageId: _optionalString(m['supersededByPackageId']),
      createdAt: _asDate(m['createdAt']),
      updatedAt: _asDate(m['updatedAt']),
    );
  }

  static String? _optionalString(Object? v) {
    final s = (v ?? '').toString().trim();
    return s.isEmpty ? null : s;
  }
}

/// Package + full append-only review event history.
class CustodianPackageDetail {
  const CustodianPackageDetail({
    required this.package,
    required this.reviewEvents,
  });

  final CustodianPackage package;
  final List<CustodianReviewEvent> reviewEvents;

  factory CustodianPackageDetail.fromMap(Map<String, dynamic> m) {
    final pkg = (m['package'] is Map)
        ? (m['package'] as Map).cast<String, dynamic>()
        : <String, dynamic>{};
    return CustodianPackageDetail(
      package: CustodianPackage.fromMap(pkg),
      reviewEvents: _asMapList(m['reviewEvents'])
          .map(CustodianReviewEvent.fromMap)
          .toList(),
    );
  }
}

/// One append-only review/workflow event.
class CustodianReviewEvent {
  const CustodianReviewEvent({
    required this.id,
    required this.action,
    required this.fromStatus,
    required this.toStatus,
    required this.actorKind,
    required this.note,
    required this.informational,
    required this.createdAt,
  });

  final String id;
  final String action;
  final String? fromStatus;
  final String toStatus;
  final String actorKind;
  final String note;
  final bool informational;
  final DateTime? createdAt;

  factory CustodianReviewEvent.fromMap(Map<String, dynamic> m) {
    final from = (m['fromStatus'] ?? '').toString().trim();
    return CustodianReviewEvent(
      id: (m['id'] ?? m['eventId'] ?? '').toString(),
      action: (m['action'] ?? '').toString(),
      fromStatus: from.isEmpty ? null : from,
      toStatus: (m['toStatus'] ?? '').toString(),
      actorKind: (m['actorKind'] ?? '').toString(),
      note: (m['note'] ?? '').toString(),
      informational: m['informational'] == true,
      createdAt: _asDate(m['createdAt']),
    );
  }
}

/// One notice checklist item on a package.
class CustodianChecklistItem {
  const CustodianChecklistItem({
    required this.itemId,
    required this.label,
    required this.required,
    required this.completed,
  });

  final String itemId;
  final String label;
  final bool required;
  final bool completed;

  factory CustodianChecklistItem.fromMap(Map<String, dynamic> m) {
    return CustodianChecklistItem(
      itemId: (m['itemId'] ?? '').toString(),
      label: (m['label'] ?? '').toString(),
      required: m['required'] == true,
      completed: m['completed'] == true,
    );
  }
}

/// One human-readable integrity appendix section.
class CustodianAppendixSection {
  const CustodianAppendixSection({required this.heading, required this.body});

  final String heading;
  final String body;

  factory CustodianAppendixSection.fromMap(Map<String, dynamic> m) {
    return CustodianAppendixSection(
      heading: (m['heading'] ?? '').toString(),
      body: (m['body'] ?? '').toString(),
    );
  }
}

/// An approved (or draft/retired) declaration template.
class CustodianTemplate {
  const CustodianTemplate({
    required this.id,
    required this.title,
    required this.status,
    required this.version,
    required this.builtIn,
  });

  final String id;
  final String title;
  final String status;
  final int version;
  final bool builtIn;

  bool get isApproved => status == 'approved';

  factory CustodianTemplate.fromMap(Map<String, dynamic> m) {
    return CustodianTemplate(
      id: (m['id'] ?? m['templateId'] ?? '').toString(),
      title: (m['title'] ?? 'Untitled template').toString(),
      status: (m['status'] ?? 'draft').toString(),
      version: (m['version'] is num) ? (m['version'] as num).toInt() : 0,
      builtIn: m['builtIn'] == true,
    );
  }
}
