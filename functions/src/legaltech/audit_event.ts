/**
 * Shared append-only audit writer for LegalTech / attorney website events.
 * Existing invite writers may migrate to this helper in later phases.
 */

import { FieldValue } from "firebase-admin/firestore";

import { db } from "../firebase_init";

export const AUDIT_EVENT_SCHEMA_VERSION = 1;

export type LegaltechAuditEventType =
  | "attorney_access_granted"
  | "attorney_access_revoked"
  | "attorney_team_invitation_created"
  | "attorney_team_invitation_accepted"
  | "attorney_team_member_removed"
  | "attorney_client_invitation_created"
  | "ai_analysis_requested"
  | "ai_analysis_completed"
  | "ai_analysis_rejected"
  | "exhibit_export_generated"
  | "integrity_checkpoint_created"
  | "integrity_snapshot_created"
  | "evidence_manifest_generated"
  | "legaltech_permission_denied"
  | "attorney_analytics_viewed"
  | "attorney_timeline_analytics_viewed"
  | "attorney_evidence_graph_viewed"
  | "attorney_case_readiness_computed"
  | "attorney_evidence_conflicts_detected"
  | "attorney_missing_evidence_detected"
  | "attorney_ai_exhibit_organization_generated"
  | "attorney_ai_chronology_generated"
  | "attorney_analytics_report_generated"
  | "attorney_collaboration_analytics_viewed"
  | "attorney_decision_log_created"
  | "attorney_decision_log_updated"
  | "attorney_strategy_note_saved"
  | string;

export async function writeLegaltechAuditEvent(params: {
  eventType: LegaltechAuditEventType;
  actorUserId?: string | null;
  actorRole?: string | null;
  caseId?: string | null;
  organizationId?: string | null;
  attorneyUserId?: string | null;
  subjectType?: string | null;
  subjectId?: string | null;
  provider?: string | null;
  modelVersion?: string | null;
  promptVersion?: string | null;
  calculationVersion?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<string> {
  const ref = db.collection("auditEvents").doc();
  const metadata = params.metadata ?? {};
  // Never persist obvious secrets if callers pass them by mistake.
  const safeMeta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(metadata)) {
    const key = k.toLowerCase();
    if (
      key.includes("secret") ||
      key.includes("token") ||
      key.includes("password") ||
      key.includes("authorization")
    ) {
      continue;
    }
    safeMeta[k] = v;
  }

  await ref.set({
    eventId: ref.id,
    event: params.eventType,
    eventType: params.eventType,
    familyId: params.caseId ?? null,
    caseId: params.caseId ?? null,
    organizationId: params.organizationId ?? null,
    actorUserId: params.actorUserId ?? null,
    actorRole: params.actorRole ?? null,
    attorneyUserId: params.attorneyUserId ?? null,
    subjectType: params.subjectType ?? null,
    subjectId: params.subjectId ?? null,
    provider: params.provider ?? null,
    modelVersion: params.modelVersion ?? null,
    promptVersion: params.promptVersion ?? null,
    calculationVersion: params.calculationVersion ?? null,
    metadata: safeMeta,
    createdAt: FieldValue.serverTimestamp(),
    timestamp: FieldValue.serverTimestamp(),
    schemaVersion: AUDIT_EVENT_SCHEMA_VERSION,
  });
  return ref.id;
}
