import 'package:flutter/foundation.dart';

import 'finance_enums.dart';

/// Supporting file under `cases/{caseId}/expenses/{expenseId}/documents/{id}`.
@immutable
class ExpenseDocument {
  const ExpenseDocument({
    required this.id,
    required this.expenseId,
    required this.kind,
    required this.storagePath,
    required this.contentType,
    required this.uploadedByUserId,
    required this.uploadedAt,
    this.fileName,
    this.byteSize,
    this.downloadUrl,
    this.isOriginalEvidence = true,
  });

  static const int schemaVersion = 1;

  final String id;
  final String expenseId;
  final ExpenseDocumentKind kind;
  final String storagePath;
  final String contentType;
  final String? fileName;
  final int? byteSize;
  final String? downloadUrl;
  final String uploadedByUserId;
  final DateTime uploadedAt;

  /// Original uploads must remain; derived/preview files may set false later.
  final bool isOriginalEvidence;

  Map<String, dynamic> toMap() => {
        'schemaVersion': schemaVersion,
        'expenseId': expenseId,
        'kind': kind.firestoreValue,
        'storagePath': storagePath,
        'contentType': contentType,
        if (fileName != null) 'fileName': fileName,
        if (byteSize != null) 'byteSize': byteSize,
        if (downloadUrl != null) 'downloadUrl': downloadUrl,
        'uploadedByUserId': uploadedByUserId,
        'uploadedAt': uploadedAt.toUtc().toIso8601String(),
        'isOriginalEvidence': isOriginalEvidence,
      };

  factory ExpenseDocument.fromMap(String id, Map<String, dynamic> map) {
    return ExpenseDocument(
      id: id,
      expenseId: (map['expenseId'] ?? '').toString(),
      kind: ExpenseDocumentKind.fromFirestore(map['kind']),
      storagePath: (map['storagePath'] ?? '').toString(),
      contentType: (map['contentType'] ?? '').toString(),
      fileName: map['fileName']?.toString(),
      byteSize: map['byteSize'] as int?,
      downloadUrl: map['downloadUrl']?.toString(),
      uploadedByUserId: (map['uploadedByUserId'] ?? '').toString(),
      uploadedAt: DateTime.parse(map['uploadedAt'].toString()),
      isOriginalEvidence: map['isOriginalEvidence'] != false,
    );
  }
}
