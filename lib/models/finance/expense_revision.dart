import 'package:flutter/foundation.dart';

/// Immutable revision of an expense; originals are never silently overwritten.
///
/// Path: `cases/{caseId}/expenses/{expenseId}/revisions/{revisionId}`
@immutable
class ExpenseRevision {
  const ExpenseRevision({
    required this.id,
    required this.expenseId,
    required this.revisionNumber,
    required this.createdByUserId,
    required this.createdAt,
    required this.snapshot,
    this.changeSummary,
  });

  static const int schemaVersion = 1;

  final String id;
  final String expenseId;
  final int revisionNumber;
  final String createdByUserId;
  final DateTime createdAt;
  final String? changeSummary;

  /// Full field snapshot at revision time (serializable expense map without id).
  final Map<String, dynamic> snapshot;

  Map<String, dynamic> toMap() => {
        'schemaVersion': schemaVersion,
        'expenseId': expenseId,
        'revisionNumber': revisionNumber,
        'createdByUserId': createdByUserId,
        'createdAt': createdAt.toUtc().toIso8601String(),
        if (changeSummary != null) 'changeSummary': changeSummary,
        'snapshot': snapshot,
      };

  factory ExpenseRevision.fromMap(String id, Map<String, dynamic> map) {
    return ExpenseRevision(
      id: id,
      expenseId: (map['expenseId'] ?? '').toString(),
      revisionNumber: map['revisionNumber'] as int? ?? 0,
      createdByUserId: (map['createdByUserId'] ?? '').toString(),
      createdAt: DateTime.parse(map['createdAt'].toString()),
      changeSummary: map['changeSummary']?.toString(),
      snapshot: Map<String, dynamic>.from(map['snapshot'] as Map? ?? {}),
    );
  }
}
