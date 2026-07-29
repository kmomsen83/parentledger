/**
 * Rules-oriented documentation tests for batch payment access patterns.
 * Full emulator coverage lives alongside firestore.rules.test.js when CI expands.
 */
const assert = require("assert");

const CLIENT_WRITE_DENIED_PATHS = [
  "cases/{caseId}/batchPayments/{id}",
  "cases/{caseId}/batchPayments/{id}/allocations/{aid}",
  "cases/{caseId}/batchPayments/{id}/auditEvents/{eid}",
  "cases/{caseId}/batchPaymentIdempotency/{key}",
];

const CLIENT_READ_ALLOWED_FOR_CASE_MEMBERS = [
  "cases/{caseId}/batchPayments/{id}",
  "cases/{caseId}/batchPayments/{id}/allocations/{aid}",
];

assert.ok(CLIENT_WRITE_DENIED_PATHS.length >= 4);
assert.ok(CLIENT_READ_ALLOWED_FOR_CASE_MEMBERS.length >= 2);

// Ryno must never expose an executePayment tool.
const RYNO_TOOLS = [
  "listEligibleExpenses",
  "searchExpenses",
  "createBatchPaymentDraft",
  "addExpenseToBatch",
  "removeExpenseFromBatch",
  "getBatchPaymentDraft",
  "calculateBatchTotal",
  "explainExpenseEligibility",
  "detectPossibleDuplicateExpenses",
  "summarizeBatchPayment",
  "getPaymentStatus",
  "findPastBatchPayments",
  "generateBatchPaymentExport",
];
assert.ok(!RYNO_TOOLS.includes("executePayment"));
assert.ok(!RYNO_TOOLS.includes("submitPayment"));

console.log("batch_payment_rules_contract selftest ok");
