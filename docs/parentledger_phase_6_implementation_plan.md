# ParentLedger Phase 6 Implementation Plan

## Objective

Deliver a private attorney Deposition Preparation Workspace that:

- compares cited records with deterministic date, timestamp, amount, and record-existence rules;
- describes differences as **potential inconsistencies**, never as lies and never as credibility findings;
- presents possible explanations plus contradictory and rehabilitating evidence references;
- supports purpose-tagged attorney questions and immutable worksheet versions; and
- preserves ParentLedger source records by reference only.

## Safety and product boundaries

1. Every result is attorney work product requiring attorney review.
2. The engine may report `consistent`, `potential_inconsistency`, or `insufficient_data`.
3. Product-authored text is rejected if it labels a person a liar or determines credibility.
4. Source values are transient comparison inputs. Stored analyses contain record references, relation, numeric delta, explanations, and calculation provenance—not copied source payloads.
5. AI is optional. The initial callable path is fully deterministic and does not require a model.
6. A provider-neutral structured AI boundary is available only for future grounded organization. It may not invent evidence or explanations.

## Backend deliverables

Under `functions/src/legaltech/deposition/`:

- `deposition_models.ts`: enums, source-reference contract, schema versions, neutral-language and request validation.
- `deterministic_comparison.ts`: pure comparison engine.
- `deposition_ai_boundary.ts`: optional structured-provider contract with grounding requirements.
- `deposition_service.ts`: projects, analyses, question sets/entries, immutable worksheet versions, and append-only activity.
- `deposition_callables.ts`: App Check, default-OFF flag, active matter access, permission gates, and safe errors.
- `index.ts`: module-local exports.
- `deposition_selftest.ts`: deterministic and neutral-language checks.

## Security gates

Each callable uses:

1. App Check verification.
2. `depositionPreparationEnabled` (missing means OFF).
3. attorney account authentication.
4. active `users/{uid}/cases/{caseId}` matter access and case membership.
5. `useDepositionWorkspace` for workspace operations.
6. `exportReports` for immutable worksheet generation.
7. bounded schema validation.
8. service-side ownership and case matching.
9. safe `HttpsError` responses.
10. append-only LegalTech audit events.

Project and existing-question changes require `expectedVersion`. A version mismatch returns `aborted` with a refresh-safe message.

## Flutter deliverables

- `lib/services/attorney_deposition_service.dart`: callable-only client and typed view models.
- `lib/ui/attorney/attorney_deposition_panel.dart`: flag-hidden counsel panel with project selection, deterministic record comparison, question editor, finding review, and worksheet versioning.

The panel uses existing counsel visual patterns and does not directly read or write the private collections, avoiding dependence on new client security rules.

## Integration constraints

This phase intentionally does not modify shared exports, navigation, Firebase deployment exports, security rules, indexes, feature-flag declarations, or package scripts. The existing server and Flutter flag key is reused. A repository owner must separately:

- export the new callable symbols from the shared Cloud Functions entry point; and
- mount `AttorneyDepositionPanel` in the attorney portal navigation or matter workspace.

No composite Firestore index is required: project lists query by `caseId` and sort the bounded result in service memory.

## Verification plan

- compile the TypeScript package and distinguish owned-path issues from pre-existing failures;
- run the compiled deposition selftest;
- run Dart formatting and targeted Flutter analysis for the two new files;
- inspect IDE diagnostics for edited files; and
- perform no deployment.
