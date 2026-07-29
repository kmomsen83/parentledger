/// Product feature flags for finance and MGE AI rollout.
///
/// Runtime maps may come from Firestore `appConfig/featureFlags`.
/// Defaults enable the finance ledger + Ryno assist; live card payments stay off.
enum FeatureFlag {
  financialExpensesEnabled('financial_expenses_enabled'),
  mgeAiReceiptsEnabled('mge_ai_receipts_enabled'),
  mgeAiMessageRewriteEnabled('mge_ai_message_rewrite_enabled'),
  paymentsSandboxEnabled('payments_sandbox_enabled'),
  paymentsProductionEnabled('payments_production_enabled'),
  disputeCenterEnabled('dispute_center_enabled'),
  financialReportsEnabled('financial_reports_enabled'),
  mgeAiGlobalAssistantEnabled('mge_ai_global_assistant_enabled'),
  mgeAiExactSearchEnabled('mge_ai_exact_search_enabled'),
  mgeAiSemanticSearchEnabled('mge_ai_semantic_search_enabled'),
  mgeAiTimelineBuilderEnabled('mge_ai_timeline_builder_enabled'),
  mgeAiReportBuilderEnabled('mge_ai_report_builder_enabled'),
  mgeAiAttorneyWorkspaceEnabled('mge_ai_attorney_workspace_enabled'),
  /// Counsel command-center KPIs and filtered queues.
  attorneyCommandCenter('attorney_command_center'),
  /// Per-attorney “what changed since last review.”
  attorneyWhatChanged('attorney_what_changed'),
  attorneyEvidenceSearch('attorney_evidence_search'),
  attorneyUnifiedTimeline('attorney_unified_timeline'),
  attorneyExhibitBuilder('attorney_exhibit_builder'),
  courtPackageV2('court_package_v2'),
  reimbursementRules('reimbursement_rules'),
  receiptValidationV2('receipt_validation_v2'),
  partialApproval('partial_approval'),
  partialPayments('partial_payments'),
  paymentTimeline('payment_timeline'),
  reimbursementDashboard('reimbursement_dashboard'),
  batchReceiptPaymentsV1('batch_receipt_payments_v1'),
  rynoBatchPaymentAssistantV1('ryno_batch_payment_assistant_v1'),
  rynoGlobalEntry('ryno_global_entry'),
  rynoQuickActions('ryno_quick_actions'),
  rynoContextualHelp('ryno_contextual_help'),
  rynoHistory('ryno_history'),
  parentActionCenter('parent_action_center'),
  dashboardV2('dashboard_v2'),
  uxPolishV2('ux_polish_v2'),

  /// LegalTech / attorney Case Intelligence (default OFF until Phase 1+).
  orderAwareMessageReviewEnabled('orderAwareMessageReviewEnabled'),
  protectedMessageViewEnabled('protectedMessageViewEnabled'),
  receiptLineItemLedgerEnabled('receiptLineItemLedgerEnabled'),
  attorneyCaseIntelligenceEnabled('attorneyCaseIntelligenceEnabled'),
  chronologicalExhibitBuilderEnabled('chronologicalExhibitBuilderEnabled'),
  attorneyAnalyticsEnabled('attorneyAnalyticsEnabled'),
  jointDecisionLogEnabled('jointDecisionLogEnabled'),
  depositionPreparationEnabled('depositionPreparationEnabled'),
  legalIntegrationHubEnabled('legalIntegrationHubEnabled'),
  clioIntegrationEnabled('clioIntegrationEnabled'),
  myCaseIntegrationEnabled('myCaseIntegrationEnabled'),
  smokeballIntegrationEnabled('smokeballIntegrationEnabled'),
  evidenceIntegrityEnabled('evidenceIntegrityEnabled'),
  signedCheckpointsEnabled('signedCheckpointsEnabled'),
  financialReviewEnabled('financialReviewEnabled'),
  interestScenariosEnabled('interestScenariosEnabled'),
  evidenceAuthenticationEnabled('evidenceAuthenticationEnabled'),
  custodianCertificationWorkflowEnabled('custodianCertificationWorkflowEnabled'),
  jurisdictionalRulesCenterEnabled('jurisdictionalRulesCenterEnabled'),
  recordedParentingActivityEnabled('recordedParentingActivityEnabled'),
  criticalSafetyAlertsEnabled('criticalSafetyAlertsEnabled'),
  externalSafetyAlertsEnabled('externalSafetyAlertsEnabled'),
  redactionEnabled('redactionEnabled'),

  /// Team-shared attorney exhibit workspaces (Phase 3.1, default OFF).
  teamSharedExhibitsEnabled('teamSharedExhibitsEnabled'),
  teamExhibitVersioningEnabled('teamExhibitVersioningEnabled'),
  teamExhibitLockingEnabled('teamExhibitLockingEnabled'),
  teamExhibitActivityLogEnabled('teamExhibitActivityLogEnabled'),

  /// Attorney Analytics + Decision Logs (Phase 4, all default OFF).
  attorneyAnalyticsDashboardEnabled('attorneyAnalyticsDashboardEnabled'),
  attorneyTimelineAnalyticsEnabled('attorneyTimelineAnalyticsEnabled'),
  attorneyEvidenceGraphEnabled('attorneyEvidenceGraphEnabled'),
  attorneyConflictDetectionEnabled('attorneyConflictDetectionEnabled'),
  attorneyMissingEvidenceEnabled('attorneyMissingEvidenceEnabled'),
  attorneyAiExhibitOrganizationEnabled('attorneyAiExhibitOrganizationEnabled'),
  attorneyAiChronologyEnabled('attorneyAiChronologyEnabled'),
  attorneyDecisionLogEnabled('attorneyDecisionLogEnabled'),
  attorneyStrategyWorkspaceEnabled('attorneyStrategyWorkspaceEnabled'),
  attorneyCaseReadinessEnabled('attorneyCaseReadinessEnabled'),
  attorneyAnalyticsReportsEnabled('attorneyAnalyticsReportsEnabled');

  const FeatureFlag(this.key);
  final String key;

  static FeatureFlag? fromKey(String key) {
    for (final v in FeatureFlag.values) {
      if (v.key == key) return v;
    }
    return null;
  }
}

/// Immutable snapshot of feature flags.
class FeatureFlagSet {
  const FeatureFlagSet(this._values);

  /// Production-safe defaults: all finance/payment/AI finance flags off.
  static const FeatureFlagSet defaults = FeatureFlagSet(_defaultMap);

  static const Map<FeatureFlag, bool> _defaultMap = {
    FeatureFlag.financialExpensesEnabled: true,
    FeatureFlag.mgeAiReceiptsEnabled: true,
    FeatureFlag.mgeAiMessageRewriteEnabled: true,
    FeatureFlag.paymentsSandboxEnabled: true,
    FeatureFlag.paymentsProductionEnabled: false,
    FeatureFlag.disputeCenterEnabled: true,
    FeatureFlag.financialReportsEnabled: true,
    FeatureFlag.mgeAiGlobalAssistantEnabled: true,
    FeatureFlag.mgeAiExactSearchEnabled: false,
    FeatureFlag.mgeAiSemanticSearchEnabled: false,
    FeatureFlag.mgeAiTimelineBuilderEnabled: false,
    FeatureFlag.mgeAiReportBuilderEnabled: false,
    FeatureFlag.mgeAiAttorneyWorkspaceEnabled: true,
    // Priority 1–4: ship review + balance + deep-link with flags on; larger slices off.
    FeatureFlag.attorneyCommandCenter: true,
    FeatureFlag.attorneyWhatChanged: true,
    FeatureFlag.attorneyEvidenceSearch: true,
    FeatureFlag.attorneyUnifiedTimeline: false,
    FeatureFlag.attorneyExhibitBuilder: true,
    FeatureFlag.courtPackageV2: false,
    FeatureFlag.reimbursementRules: true,
    FeatureFlag.receiptValidationV2: false,
    FeatureFlag.partialApproval: true,
    FeatureFlag.partialPayments: true,
    FeatureFlag.paymentTimeline: true,
    FeatureFlag.reimbursementDashboard: true,
    FeatureFlag.batchReceiptPaymentsV1: false,
    FeatureFlag.rynoBatchPaymentAssistantV1: false,
    FeatureFlag.rynoGlobalEntry: true,
    FeatureFlag.rynoQuickActions: true,
    FeatureFlag.rynoContextualHelp: false,
    FeatureFlag.rynoHistory: false,
    FeatureFlag.parentActionCenter: true,
    FeatureFlag.dashboardV2: false,
    FeatureFlag.uxPolishV2: true,
    // LegalTech counsel modules — off until explicitly enabled in Firestore.
    FeatureFlag.orderAwareMessageReviewEnabled: false,
    FeatureFlag.protectedMessageViewEnabled: false,
    FeatureFlag.receiptLineItemLedgerEnabled: false,
    FeatureFlag.attorneyCaseIntelligenceEnabled: false,
    FeatureFlag.chronologicalExhibitBuilderEnabled: false,
    FeatureFlag.attorneyAnalyticsEnabled: false,
    FeatureFlag.jointDecisionLogEnabled: false,
    FeatureFlag.depositionPreparationEnabled: false,
    FeatureFlag.legalIntegrationHubEnabled: false,
    FeatureFlag.clioIntegrationEnabled: false,
    FeatureFlag.myCaseIntegrationEnabled: false,
    FeatureFlag.smokeballIntegrationEnabled: false,
    FeatureFlag.evidenceIntegrityEnabled: false,
    FeatureFlag.signedCheckpointsEnabled: false,
    FeatureFlag.financialReviewEnabled: false,
    FeatureFlag.interestScenariosEnabled: false,
    FeatureFlag.evidenceAuthenticationEnabled: false,
    FeatureFlag.custodianCertificationWorkflowEnabled: false,
    FeatureFlag.jurisdictionalRulesCenterEnabled: false,
    FeatureFlag.recordedParentingActivityEnabled: false,
    FeatureFlag.criticalSafetyAlertsEnabled: false,
    FeatureFlag.externalSafetyAlertsEnabled: false,
    FeatureFlag.redactionEnabled: false,
    FeatureFlag.teamSharedExhibitsEnabled: false,
    FeatureFlag.teamExhibitVersioningEnabled: false,
    FeatureFlag.teamExhibitLockingEnabled: false,
    FeatureFlag.teamExhibitActivityLogEnabled: false,
    // Phase 4 attorney analytics + decision logs — off until explicitly enabled.
    FeatureFlag.attorneyAnalyticsDashboardEnabled: false,
    FeatureFlag.attorneyTimelineAnalyticsEnabled: false,
    FeatureFlag.attorneyEvidenceGraphEnabled: false,
    FeatureFlag.attorneyConflictDetectionEnabled: false,
    FeatureFlag.attorneyMissingEvidenceEnabled: false,
    FeatureFlag.attorneyAiExhibitOrganizationEnabled: false,
    FeatureFlag.attorneyAiChronologyEnabled: false,
    FeatureFlag.attorneyDecisionLogEnabled: false,
    FeatureFlag.attorneyStrategyWorkspaceEnabled: false,
    FeatureFlag.attorneyCaseReadinessEnabled: false,
    FeatureFlag.attorneyAnalyticsReportsEnabled: false,
  };

  final Map<FeatureFlag, bool> _values;

  bool isEnabled(FeatureFlag flag) =>
      _values[flag] ?? _defaultMap[flag] ?? false;

  bool get financialExpensesEnabled =>
      isEnabled(FeatureFlag.financialExpensesEnabled);
  bool get mgeAiReceiptsEnabled => isEnabled(FeatureFlag.mgeAiReceiptsEnabled);
  bool get mgeAiMessageRewriteEnabled =>
      isEnabled(FeatureFlag.mgeAiMessageRewriteEnabled);
  bool get paymentsSandboxEnabled =>
      isEnabled(FeatureFlag.paymentsSandboxEnabled);
  bool get paymentsProductionEnabled =>
      isEnabled(FeatureFlag.paymentsProductionEnabled);
  bool get disputeCenterEnabled => isEnabled(FeatureFlag.disputeCenterEnabled);
  bool get financialReportsEnabled =>
      isEnabled(FeatureFlag.financialReportsEnabled);
  bool get batchReceiptPaymentsV1 =>
      isEnabled(FeatureFlag.batchReceiptPaymentsV1);
  bool get rynoBatchPaymentAssistantV1 =>
      isEnabled(FeatureFlag.rynoBatchPaymentAssistantV1);
  bool get mgeAiGlobalAssistantEnabled =>
      isEnabled(FeatureFlag.mgeAiGlobalAssistantEnabled);
  bool get mgeAiAttorneyWorkspaceEnabled =>
      isEnabled(FeatureFlag.mgeAiAttorneyWorkspaceEnabled);

  /// Live payments require the production flag and must never be implied by sandbox alone.
  bool get livePaymentsAllowed =>
      paymentsProductionEnabled && !paymentsSandboxEnabled;

  FeatureFlagSet copyWithOverrides(Map<FeatureFlag, bool> overrides) {
    return FeatureFlagSet({..._values, ...overrides});
  }

  /// Builds from a string-keyed map (e.g. future Remote Config / Firestore).
  factory FeatureFlagSet.fromStringMap(Map<String, dynamic>? raw) {
    if (raw == null || raw.isEmpty) return FeatureFlagSet.defaults;
    final merged = Map<FeatureFlag, bool>.from(_defaultMap);
    for (final entry in raw.entries) {
      final flag = FeatureFlag.fromKey(entry.key);
      if (flag == null) continue;
      final v = entry.value;
      if (v is bool) {
        merged[flag] = v;
      } else if (v is String) {
        merged[flag] = v.toLowerCase() == 'true' || v == '1';
      }
    }
    // Safety: production payments cannot be on while sandbox is on.
    if (merged[FeatureFlag.paymentsSandboxEnabled] == true) {
      merged[FeatureFlag.paymentsProductionEnabled] = false;
    }
    return FeatureFlagSet(merged);
  }

  Map<String, bool> toStringKeyedMap() => {
        for (final f in FeatureFlag.values) f.key: isEnabled(f),
      };
}
