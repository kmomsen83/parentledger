import 'package:flutter/foundation.dart';

import 'finance_enums.dart';

/// Immutable financial timeline event under
/// `cases/{caseId}/expenses/{expenseId}/timeline/{eventId}`.
@immutable
class FinancialTimelineEvent {
  const FinancialTimelineEvent({
    required this.id,
    required this.caseId,
    required this.expenseId,
    required this.eventType,
    required this.actorUserId,
    required this.serverTimestamp,
    required this.displayDescription,
    required this.auditReference,
    this.relatedRecordId,
    this.previousRequestStatus,
    this.newRequestStatus,
    this.previousSettlementStatus,
    this.newSettlementStatus,
    this.metadata = const {},
  });

  static const int schemaVersion = 1;

  final String id;
  final String caseId;
  final String expenseId;
  final FinancialTimelineEventType eventType;
  final String actorUserId;
  final DateTime serverTimestamp;
  final String? relatedRecordId;
  final ReimbursementRequestStatus? previousRequestStatus;
  final ReimbursementRequestStatus? newRequestStatus;
  final PaymentSettlementStatus? previousSettlementStatus;
  final PaymentSettlementStatus? newSettlementStatus;
  final String auditReference;
  final String displayDescription;
  final Map<String, dynamic> metadata;

  Map<String, dynamic> toMap() => {
        'schemaVersion': schemaVersion,
        'caseId': caseId,
        'expenseId': expenseId,
        'eventType': eventType.firestoreValue,
        'actorUserId': actorUserId,
        'serverTimestamp': serverTimestamp.toUtc().toIso8601String(),
        if (relatedRecordId != null) 'relatedRecordId': relatedRecordId,
        if (previousRequestStatus != null)
          'previousRequestStatus': previousRequestStatus!.firestoreValue,
        if (newRequestStatus != null)
          'newRequestStatus': newRequestStatus!.firestoreValue,
        if (previousSettlementStatus != null)
          'previousSettlementStatus': previousSettlementStatus!.firestoreValue,
        if (newSettlementStatus != null)
          'newSettlementStatus': newSettlementStatus!.firestoreValue,
        'auditReference': auditReference,
        'displayDescription': displayDescription,
        if (metadata.isNotEmpty) 'metadata': metadata,
      };

  factory FinancialTimelineEvent.fromMap(String id, Map<String, dynamic> map) {
    return FinancialTimelineEvent(
      id: id,
      caseId: (map['caseId'] ?? '').toString(),
      expenseId: (map['expenseId'] ?? '').toString(),
      eventType: FinancialTimelineEventType.fromFirestore(map['eventType']),
      actorUserId: (map['actorUserId'] ?? '').toString(),
      serverTimestamp: DateTime.parse(map['serverTimestamp'].toString()),
      relatedRecordId: map['relatedRecordId']?.toString(),
      previousRequestStatus: map['previousRequestStatus'] != null
          ? ReimbursementRequestStatus.fromFirestore(
              map['previousRequestStatus'],
            )
          : null,
      newRequestStatus: map['newRequestStatus'] != null
          ? ReimbursementRequestStatus.fromFirestore(map['newRequestStatus'])
          : null,
      previousSettlementStatus: map['previousSettlementStatus'] != null
          ? PaymentSettlementStatus.fromFirestore(
              map['previousSettlementStatus'],
            )
          : null,
      newSettlementStatus: map['newSettlementStatus'] != null
          ? PaymentSettlementStatus.fromFirestore(map['newSettlementStatus'])
          : null,
      auditReference: (map['auditReference'] ?? '').toString(),
      displayDescription: (map['displayDescription'] ?? '').toString(),
      metadata: Map<String, dynamic>.from(map['metadata'] as Map? ?? {}),
    );
  }
}
