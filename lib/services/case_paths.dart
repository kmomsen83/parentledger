/// Canonical Firestore layout for production case data.
///
/// cases/{caseId}/
///   participants/{userId}
///   conversations/{conversationId}/messages/{messageId}
///   timeline/{eventId}
///   insights/risk          (document id "risk" in subcollection "insights")
///   expenses/{expenseId}
///     revisions/{revisionId}            (schema-v1 finance)
///     documents/{documentId}            (schema-v1 finance)
///     timeline/{eventId}                (schema-v1 finance)
///     reimbursementRequests/{requestId} (schema-v1 finance)
///     disputes/{disputeId}              (future)
///     payments/{paymentId}              (future)
///   expenseIdempotency/{key}            (schema-v1 finance)
///   exchanges/{exchangeId}
///   exchange_checkins/{checkInId}
///   legalSummaries/{summaryId}
class CasePaths {
  CasePaths._();

  static const String insightsRiskDocId = 'risk';

  /// Default co-parent thread under [conversations].
  static const String defaultConversationId = 'primary';
}
