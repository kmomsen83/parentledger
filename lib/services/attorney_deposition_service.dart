import 'package:cloud_functions/cloud_functions.dart';
import 'package:flutter/foundation.dart';

/// Callable-only client for the Phase 6 Deposition Preparation Workspace.
///
/// Server callables enforce App Check, active matter access, feature flag and
/// permissions. Source evidence is sent and retained by reference; comparison
/// values are used transiently by the deterministic engine.
class AttorneyDepositionService {
  AttorneyDepositionService._();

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
    } on FirebaseFunctionsException catch (error) {
      if (kDebugMode) {
        debugPrint('$name ${error.code} ${error.message}');
      }
      throw Exception(_safeMessage(error));
    }
  }

  static Future<DepositionProject> createProject({
    required String caseId,
    required String title,
    String? deponentName,
    String? depositionDate,
    String? notes,
  }) async {
    final result = await _call('createAttorneyDepositionProject', {
      'caseId': caseId,
      'title': title,
      if (deponentName?.trim().isNotEmpty ?? false)
        'deponentName': deponentName!.trim(),
      if (depositionDate?.trim().isNotEmpty ?? false)
        'depositionDate': depositionDate!.trim(),
      if (notes?.trim().isNotEmpty ?? false) 'notes': notes!.trim(),
    });
    return DepositionProject.fromMap(result);
  }

  static Future<List<DepositionProject>> listProjects(String caseId) async {
    final result = await _call('listAttorneyDepositionProjects', {
      'caseId': caseId,
    });
    return _mapList(result['projects']).map(DepositionProject.fromMap).toList();
  }

  static Future<DepositionWorkspace> getProject({
    required String caseId,
    required String projectId,
  }) async {
    final result = await _call('getAttorneyDepositionProject', {
      'caseId': caseId,
      'projectId': projectId,
    });
    return DepositionWorkspace.fromMap(result);
  }

  static Future<int> updateProject({
    required String caseId,
    required String projectId,
    required int expectedVersion,
    String? title,
    String? deponentName,
    String? depositionDate,
    String? notes,
    String? status,
  }) async {
    final result = await _call('updateAttorneyDepositionProject', {
      'caseId': caseId,
      'projectId': projectId,
      'expectedVersion': expectedVersion,
      if (title != null) 'title': title,
      if (deponentName != null) 'deponentName': deponentName,
      if (depositionDate != null) 'depositionDate': depositionDate,
      if (notes != null) 'notes': notes,
      if (status != null) 'status': status,
    });
    return _int(result['version'], expectedVersion + 1);
  }

  static Future<Map<String, dynamic>> analyzeRecords({
    required String caseId,
    required String projectId,
    String? title,
    required List<DepositionComparisonDraft> comparisons,
  }) =>
      _call('analyzeAttorneyDepositionRecords', {
        'caseId': caseId,
        'projectId': projectId,
        if (title?.trim().isNotEmpty ?? false) 'title': title!.trim(),
        'comparisons': comparisons.map((item) => item.toMap()).toList(),
      });

  static Future<Map<String, dynamic>> saveQuestion({
    required String caseId,
    required String projectId,
    required String questionSetId,
    String? questionId,
    int? expectedVersion,
    required String purpose,
    required String text,
    String? notes,
    List<DepositionRecordRef> sourceRefs = const [],
    num? sortIndex,
  }) =>
      _call('saveAttorneyDepositionQuestion', {
        'caseId': caseId,
        'projectId': projectId,
        'questionSetId': questionSetId,
        if (questionId != null) 'questionId': questionId,
        if (expectedVersion != null) 'expectedVersion': expectedVersion,
        'purpose': purpose,
        'text': text,
        if (notes?.trim().isNotEmpty ?? false) 'notes': notes!.trim(),
        'sourceRefs': sourceRefs.map((ref) => ref.toMap()).toList(),
        if (sortIndex != null) 'sortIndex': sortIndex,
      });

  static Future<Map<String, dynamic>> createWorksheetVersion({
    required String caseId,
    required String projectId,
    String? label,
  }) =>
      _call('createAttorneyDepositionWorksheetVersion', {
        'caseId': caseId,
        'projectId': projectId,
        if (label?.trim().isNotEmpty ?? false) 'label': label!.trim(),
      });

  static String _safeMessage(FirebaseFunctionsException error) {
    final message = (error.message ?? '').trim();
    if (message.isNotEmpty &&
        message.length < 220 &&
        !message.contains('Firebase')) {
      return message;
    }
    return switch (error.code) {
      'aborted' => 'This workspace changed. Refresh and try again.',
      'failed-precondition' => 'Deposition preparation is not enabled.',
      'permission-denied' => 'You do not have permission for this matter.',
      'unauthenticated' => 'Please sign in again.',
      'not-found' => 'The deposition workspace was not found.',
      'invalid-argument' => 'Review the requested fields and try again.',
      _ => 'The deposition workspace could not complete this action.',
    };
  }
}

const depositionQuestionPurposes = <String>[
  'foundation',
  'authentication',
  'prior_statement',
  'clarification',
  'discrepancy',
  'follow_up',
  'rehabilitation',
];

String depositionPurposeLabel(String value) => value
    .split('_')
    .map((part) => part.isEmpty
        ? part
        : '${part.substring(0, 1).toUpperCase()}${part.substring(1)}')
    .join(' ');

class DepositionRecordRef {
  const DepositionRecordRef({
    required this.recordType,
    required this.recordId,
    required this.recordPath,
    this.fieldKey,
  });

  final String recordType;
  final String recordId;
  final String recordPath;
  final String? fieldKey;

  Map<String, dynamic> toMap() => {
        'recordType': recordType,
        'recordId': recordId,
        'recordPath': recordPath,
        if (fieldKey?.isNotEmpty ?? false) 'fieldKey': fieldKey,
      };

  factory DepositionRecordRef.fromMap(Map<String, dynamic> map) =>
      DepositionRecordRef(
        recordType: '${map['recordType'] ?? ''}',
        recordId: '${map['recordId'] ?? ''}',
        recordPath: '${map['recordPath'] ?? ''}',
        fieldKey: map['fieldKey']?.toString(),
      );
}

class DepositionComparisonDraft {
  const DepositionComparisonDraft({
    required this.kind,
    required this.left,
    required this.right,
    required this.leftValue,
    required this.rightValue,
    this.tolerance,
    this.possibleExplanations = const [],
    this.rehabilitatingEvidence = const [],
  });

  final String kind;
  final DepositionRecordRef left;
  final DepositionRecordRef right;
  final Object? leftValue;
  final Object? rightValue;
  final num? tolerance;
  final List<String> possibleExplanations;
  final List<DepositionRecordRef> rehabilitatingEvidence;

  Map<String, dynamic> toMap() => {
        'kind': kind,
        'left': left.toMap(),
        'right': right.toMap(),
        'leftValue': leftValue,
        'rightValue': rightValue,
        if (tolerance != null) 'tolerance': tolerance,
        'possibleExplanations': possibleExplanations,
        'rehabilitatingEvidence':
            rehabilitatingEvidence.map((ref) => ref.toMap()).toList(),
      };
}

class DepositionProject {
  const DepositionProject({
    required this.id,
    required this.caseId,
    required this.title,
    required this.deponentName,
    required this.depositionDate,
    required this.notes,
    required this.status,
    required this.version,
    required this.analysisCount,
    required this.questionCount,
    required this.worksheetVersionCount,
    required this.defaultQuestionSetId,
    required this.updatedAt,
  });

  final String id;
  final String caseId;
  final String title;
  final String? deponentName;
  final String? depositionDate;
  final String? notes;
  final String status;
  final int version;
  final int analysisCount;
  final int questionCount;
  final int worksheetVersionCount;
  final String defaultQuestionSetId;
  final DateTime? updatedAt;

  factory DepositionProject.fromMap(Map<String, dynamic> map) =>
      DepositionProject(
        id: '${map['projectId'] ?? map['id'] ?? ''}',
        caseId: '${map['caseId'] ?? ''}',
        title: '${map['title'] ?? 'Untitled deposition'}',
        deponentName: map['deponentName']?.toString(),
        depositionDate: map['depositionDate']?.toString(),
        notes: map['notes']?.toString(),
        status: '${map['status'] ?? 'draft'}',
        version: _int(map['version'], 1),
        analysisCount: _int(map['analysisCount']),
        questionCount: _int(map['questionCount']),
        worksheetVersionCount: _int(map['worksheetVersionCount']),
        defaultQuestionSetId: '${map['defaultQuestionSetId'] ?? ''}',
        updatedAt: DateTime.tryParse('${map['updatedAt'] ?? ''}'),
      );
}

class DepositionFinding {
  const DepositionFinding({
    required this.relation,
    required this.kind,
    required this.summary,
    required this.possibleExplanations,
    required this.contradictoryEvidence,
    required this.rehabilitatingEvidence,
  });

  final String relation;
  final String kind;
  final String summary;
  final List<String> possibleExplanations;
  final List<DepositionRecordRef> contradictoryEvidence;
  final List<DepositionRecordRef> rehabilitatingEvidence;

  factory DepositionFinding.fromMap(Map<String, dynamic> map) =>
      DepositionFinding(
        relation: '${map['relation'] ?? 'insufficient_data'}',
        kind: '${map['kind'] ?? ''}',
        summary: '${map['neutralSummary'] ?? ''}',
        possibleExplanations: (map['possibleExplanations'] as List? ?? const [])
            .map((item) => '$item')
            .toList(),
        contradictoryEvidence: _mapList(map['contradictoryEvidence'])
            .map(DepositionRecordRef.fromMap)
            .toList(),
        rehabilitatingEvidence: _mapList(map['rehabilitatingEvidence'])
            .map(DepositionRecordRef.fromMap)
            .toList(),
      );
}

class DepositionAnalysis {
  const DepositionAnalysis({
    required this.id,
    required this.title,
    required this.findings,
  });

  final String id;
  final String title;
  final List<DepositionFinding> findings;

  factory DepositionAnalysis.fromMap(Map<String, dynamic> map) =>
      DepositionAnalysis(
        id: '${map['analysisId'] ?? map['id'] ?? ''}',
        title: '${map['title'] ?? 'Record comparison'}',
        findings:
            _mapList(map['findings']).map(DepositionFinding.fromMap).toList(),
      );
}

class DepositionQuestion {
  const DepositionQuestion({
    required this.id,
    required this.purpose,
    required this.text,
    required this.notes,
    required this.version,
    required this.sourceRefs,
  });

  final String id;
  final String purpose;
  final String text;
  final String? notes;
  final int version;
  final List<DepositionRecordRef> sourceRefs;

  factory DepositionQuestion.fromMap(Map<String, dynamic> map) =>
      DepositionQuestion(
        id: '${map['questionId'] ?? map['id'] ?? ''}',
        purpose: '${map['purpose'] ?? 'clarification'}',
        text: '${map['text'] ?? ''}',
        notes: map['notes']?.toString(),
        version: _int(map['version'], 1),
        sourceRefs: _mapList(map['sourceRefs'])
            .map(DepositionRecordRef.fromMap)
            .toList(),
      );
}

class DepositionQuestionSet {
  const DepositionQuestionSet({
    required this.id,
    required this.title,
    required this.entries,
  });

  final String id;
  final String title;
  final List<DepositionQuestion> entries;

  factory DepositionQuestionSet.fromMap(Map<String, dynamic> map) =>
      DepositionQuestionSet(
        id: '${map['questionSetId'] ?? map['id'] ?? ''}',
        title: '${map['title'] ?? 'Deposition questions'}',
        entries:
            _mapList(map['entries']).map(DepositionQuestion.fromMap).toList(),
      );
}

class DepositionWorkspace {
  const DepositionWorkspace({
    required this.project,
    required this.analyses,
    required this.questionSets,
    required this.worksheetVersions,
  });

  final DepositionProject project;
  final List<DepositionAnalysis> analyses;
  final List<DepositionQuestionSet> questionSets;
  final List<Map<String, dynamic>> worksheetVersions;

  factory DepositionWorkspace.fromMap(Map<String, dynamic> map) =>
      DepositionWorkspace(
        project: DepositionProject.fromMap(_map(map['project'])),
        analyses:
            _mapList(map['analyses']).map(DepositionAnalysis.fromMap).toList(),
        questionSets: _mapList(map['questionSets'])
            .map(DepositionQuestionSet.fromMap)
            .toList(),
        worksheetVersions: _mapList(map['worksheetVersions']),
      );
}

Map<String, dynamic> _map(Object? value) =>
    value is Map ? Map<String, dynamic>.from(value) : <String, dynamic>{};

List<Map<String, dynamic>> _mapList(Object? value) =>
    value is List ? value.map(_map).toList() : <Map<String, dynamic>>[];

int _int(Object? value, [int fallback = 0]) =>
    value is num ? value.toInt() : int.tryParse('$value') ?? fallback;
