import {
  nextRemainingBalance,
  settlementFromRemaining,
  webhookEventKey,
} from "./remaining_balance";

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(msg);
}

assert(nextRemainingBalance(5000, 2000) === 3000, "partial remaining");
assert(nextRemainingBalance(5000, 5000) === 0, "full pay");
assert(settlementFromRemaining(0) === "paid", "paid settlement");
assert(settlementFromRemaining(1) === "partially_paid", "partial settlement");
assert(webhookEventKey("evt_1") === "stripe_evt_1", "idempotency key");

let overpayCaught = false;
try {
  nextRemainingBalance(100, 200);
} catch {
  overpayCaught = true;
}
assert(overpayCaught, "overpayment must throw");

console.log("remaining_balance selftest ok");
