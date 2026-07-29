# Reimbursement Rules

Split engine supports 50/50, custom %, court_ordered, by_child, etc.
(`functions/src/finance/split_engine.ts`, Dart `split_calculation_engine.dart`).

Rules must be confirmed by users before activation when extracted from documents.
Do not auto-apply ambiguous parenting-plan language.

Flag: `reimbursement_rules` (default on).
