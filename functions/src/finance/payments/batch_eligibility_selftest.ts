/**
 * Self-tests for batch eligibility + allocation math (no Stripe credentials).
 */
import {
  evaluateBatchEligibility,
  evaluateExpenseEligibility,
  validateAllocationAmount,
} from "./batch_eligibility";
import { friendlyBatchStatus } from "./batch_models";
import { nextRemainingBalance } from "./remaining_balance";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

// Eligible approved expense
{
  const r = evaluateExpenseEligibility({
    expense: {
      expenseId: "e1",
      schemaVersion: 1,
      requestStatus: "approved",
      createdByUserId: "payee",
      currency: "USD",
      remainingBalanceMinor: 5000,
      originalAmountMinor: 10000,
      payerShareMinor: 5000,
      amountPreviouslyPaidMinor: 0,
      title: "Therapy",
    },
    payerUserId: "payer",
  });
  assert(r.ok === true, "approved should be eligible");
}

// Self-pay rejected
{
  const r = evaluateExpenseEligibility({
    expense: {
      expenseId: "e2",
      schemaVersion: 1,
      requestStatus: "approved",
      createdByUserId: "payer",
      currency: "USD",
      remainingBalanceMinor: 100,
    },
    payerUserId: "payer",
  });
  assert(r.ok === false && !r.ok && r.failure.code === "self_pay", "self-pay");
}

// Disputed rejected
{
  const r = evaluateExpenseEligibility({
    expense: {
      expenseId: "e3",
      schemaVersion: 1,
      requestStatus: "disputed",
      createdByUserId: "payee",
      currency: "USD",
      remainingBalanceMinor: 100,
    },
    payerUserId: "payer",
  });
  assert(r.ok === false && !r.ok && r.failure.code === "status", "disputed");
}

// Paid / zero remaining rejected
{
  const r = evaluateExpenseEligibility({
    expense: {
      expenseId: "e4",
      schemaVersion: 1,
      requestStatus: "approved",
      createdByUserId: "payee",
      currency: "USD",
      remainingBalanceMinor: 0,
    },
    payerUserId: "payer",
  });
  assert(r.ok === false && !r.ok && r.failure.code === "no_balance", "no balance");
}

// Reserved by another batch
{
  const r = evaluateExpenseEligibility({
    expense: {
      expenseId: "e5",
      schemaVersion: 1,
      requestStatus: "approved",
      createdByUserId: "payee",
      currency: "USD",
      remainingBalanceMinor: 200,
      activePaymentReservationBatchId: "other",
    },
    payerUserId: "payer",
    allowBatchId: "mine",
  });
  assert(r.ok === false && !r.ok && r.failure.code === "reserved", "reserved");
}

// Same batch reservation allowed even when status is payment_pending
{
  const r = evaluateExpenseEligibility({
    expense: {
      expenseId: "e5c",
      schemaVersion: 1,
      requestStatus: "payment_pending",
      createdByUserId: "payee",
      currency: "USD",
      remainingBalanceMinor: 200,
      activePaymentReservationBatchId: "mine",
    },
    payerUserId: "payer",
    allowBatchId: "mine",
  });
  assert(r.ok === true, "reserved payment_pending ok for same batch");
}

// Mixed payee rejected in batch
{
  const batch = evaluateBatchEligibility({
    payerUserId: "payer",
    expenses: [
      {
        expenseId: "a",
        schemaVersion: 1,
        requestStatus: "approved",
        createdByUserId: "payee1",
        currency: "USD",
        remainingBalanceMinor: 100,
      },
      {
        expenseId: "b",
        schemaVersion: 1,
        requestStatus: "approved",
        createdByUserId: "payee2",
        currency: "USD",
        remainingBalanceMinor: 100,
      },
    ],
  });
  assert(batch.eligible.length === 1, "first eligible");
  assert(batch.removed.some((r) => r.code === "wrong_payee"), "second wrong payee");
}

// Currency mismatch
{
  const batch = evaluateBatchEligibility({
    payerUserId: "payer",
    expenses: [
      {
        expenseId: "a",
        schemaVersion: 1,
        requestStatus: "approved",
        createdByUserId: "payee",
        currency: "USD",
        remainingBalanceMinor: 100,
      },
      {
        expenseId: "b",
        schemaVersion: 1,
        requestStatus: "approved",
        createdByUserId: "payee",
        currency: "CAD",
        remainingBalanceMinor: 100,
      },
    ],
  });
  assert(batch.removed.some((r) => r.code === "currency"), "currency mismatch");
}

// Allocation amount validation
assert(validateAllocationAmount(500, 500) === null, "exact ok");
assert(validateAllocationAmount(500, 501) !== null, "overpay rejected");
assert(validateAllocationAmount(500, 0) !== null, "zero rejected");

// Multi-line remaining math
assert(nextRemainingBalance(1000, 400) === 600, "partial");
assert(nextRemainingBalance(400, 400) === 0, "full");

assert(friendlyBatchStatus("reconciliation_required") === "Needs reconciliation", "label");

console.log("batch_eligibility selftest ok");
