import 'dart:io';

import 'package:firebase_storage/firebase_storage.dart';
import 'package:uuid/uuid.dart';

import '../../models/finance/finance_enums.dart';

/// Multi-type receipt / supporting-document upload for schema-v1 expenses.
///
/// Path: `cases/{caseId}/expenses/{expenseId}/documents/{documentId}.{ext}`
/// Original evidence is never overwritten (each upload gets a new document id).
class FinanceReceiptUploadService {
  FinanceReceiptUploadService._();

  static const allowedExtensions = <String>{
    'jpg',
    'jpeg',
    'png',
    'heic',
    'heif',
    'pdf',
  };

  static const _contentTypes = <String, String>{
    'jpg': 'image/jpeg',
    'jpeg': 'image/jpeg',
    'png': 'image/png',
    'heic': 'image/heic',
    'heif': 'image/heif',
    'pdf': 'application/pdf',
  };

  static String? contentTypeForExtension(String ext) =>
      _contentTypes[ext.toLowerCase()];

  static String? extensionOf(String pathOrName) {
    final name = pathOrName.split(RegExp(r'[\\/]')).last;
    final dot = name.lastIndexOf('.');
    if (dot < 0 || dot == name.length - 1) return null;
    return name.substring(dot + 1).toLowerCase();
  }

  static bool isAllowedFileName(String pathOrName) {
    final ext = extensionOf(pathOrName);
    return ext != null && allowedExtensions.contains(ext);
  }

  /// Uploads [file] and returns storage metadata for [attachFinanceExpenseDocument].
  static Future<FinanceReceiptUploadResult?> upload({
    required File file,
    required String caseId,
    required String expenseId,
    ExpenseDocumentKind kind = ExpenseDocumentKind.receipt,
  }) async {
    final ext = extensionOf(file.path);
    if (ext == null || !allowedExtensions.contains(ext)) {
      return null;
    }
    final contentType = contentTypeForExtension(ext);
    if (contentType == null) return null;

    final documentId = const Uuid().v4();
    final storagePath =
        'cases/$caseId/expenses/$expenseId/documents/$documentId.$ext';
    try {
      final ref = FirebaseStorage.instance.ref().child(storagePath);
      final bytes = await file.length();
      await ref.putFile(file, SettableMetadata(contentType: contentType));
      final url = await ref.getDownloadURL();
      return FinanceReceiptUploadResult(
        documentId: documentId,
        storagePath: storagePath,
        contentType: contentType,
        downloadUrl: url,
        byteSize: bytes,
        fileName: file.uri.pathSegments.isNotEmpty
            ? file.uri.pathSegments.last
            : '$documentId.$ext',
        kind: kind,
      );
    } catch (_) {
      return null;
    }
  }
}

class FinanceReceiptUploadResult {
  const FinanceReceiptUploadResult({
    required this.documentId,
    required this.storagePath,
    required this.contentType,
    required this.downloadUrl,
    required this.byteSize,
    required this.fileName,
    required this.kind,
  });

  final String documentId;
  final String storagePath;
  final String contentType;
  final String downloadUrl;
  final int byteSize;
  final String fileName;
  final ExpenseDocumentKind kind;
}
