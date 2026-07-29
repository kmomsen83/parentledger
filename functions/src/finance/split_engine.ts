import {
  allocateBasisPoints,
  allocatePercent,
  moneyFromMap,
  MoneyMap,
  MoneyRounding,
} from "./money";

export type SplitType =
  | "fifty_fifty"
  | "sixty_forty"
  | "seventy_thirty"
  | "custom_percentage"
  | "fixed_amount"
  | "court_ordered"
  | "by_child";

export type ChildSplitAllocation = {
  childId: string;
  percentOfEligible?: number;
  fixedAmountMinor?: number;
};

export type ExpenseSplitInput = {
  type: SplitType;
  requesterPercent?: number;
  respondentPercent?: number;
  fixedAmountMinor?: number;
  courtOrderReference?: string;
  childAllocations?: ChildSplitAllocation[];
  notes?: string;
};

export type SplitBreakdown = {
  original: MoneyMap;
  insuranceReimbursement: MoneyMap;
  discounts: MoneyMap;
  credits: MoneyMap;
  amountAlreadyPaid: MoneyMap;
  eligibleShared: MoneyMap;
  requestedPercent: number | null;
  finalReimbursementRequested: MoneyMap;
  currency: string;
};

export class SplitCalculationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "SplitCalculationError";
  }
}

function requesterBasisPoints(split: ExpenseSplitInput): number {
  switch (split.type) {
    case "fifty_fifty":
      return 5000;
    case "sixty_forty":
      return 6000;
    case "seventy_thirty":
      return 7000;
    case "custom_percentage":
    case "court_ordered": {
      const p = split.requesterPercent;
      if (p === undefined || !Number.isInteger(p)) {
        throw new SplitCalculationError("requesterPercent required");
      }
      return p * 100;
    }
    default:
      throw new SplitCalculationError(`Cannot use basis points for ${split.type}`);
  }
}

function validatePercentagePair(split: ExpenseSplitInput): void {
  const req = split.requesterPercent;
  if (req === undefined || !Number.isInteger(req) || req < 0 || req > 100) {
    throw new SplitCalculationError("requesterPercent must be an integer 0–100");
  }
  const resp = split.respondentPercent;
  if (resp !== undefined) {
    if (!Number.isInteger(resp) || resp < 0 || resp > 100) {
      throw new SplitCalculationError("respondentPercent must be an integer 0–100");
    }
    if (req + resp !== 100) {
      throw new SplitCalculationError(
        `requesterPercent + respondentPercent must equal 100 (got ${req + resp})`
      );
    }
  }
}

function applyByChild(
  eligible: MoneyMap,
  split: ExpenseSplitInput,
  rounding: MoneyRounding
): { amountMinor: number; requestedPercent: number | null } {
  const kids = split.childAllocations ?? [];
  if (kids.length === 0) {
    throw new SplitCalculationError("childAllocations required for by_child");
  }

  let totalMinor = 0;
  let percentSum = 0;
  let hasPercent = false;
  let hasFixed = false;

  for (const child of kids) {
    if (!String(child.childId ?? "").trim()) {
      throw new SplitCalculationError("childId is required");
    }
    const hasP = child.percentOfEligible !== undefined;
    const hasF = child.fixedAmountMinor !== undefined;
    if (hasP === hasF) {
      throw new SplitCalculationError(
        "Each child allocation needs exactly one of percentOfEligible or fixedAmountMinor"
      );
    }
    if (hasP) {
      hasPercent = true;
      const p = child.percentOfEligible!;
      if (!Number.isInteger(p) || p < 0 || p > 100) {
        throw new SplitCalculationError("Child percent must be 0–100");
      }
      percentSum += p;
      totalMinor += allocatePercent(eligible.amountMinor, p, rounding);
    } else {
      hasFixed = true;
      const f = child.fixedAmountMinor!;
      if (!Number.isInteger(f) || f < 0) {
        throw new SplitCalculationError("Child fixed amount must be >= 0");
      }
      totalMinor += f;
    }
  }

  if (hasPercent && hasFixed) {
    throw new SplitCalculationError(
      "Mix of percent and fixed child allocations is not supported"
    );
  }
  if (hasPercent && percentSum > 100) {
    throw new SplitCalculationError(
      `Child percentages over-allocate (${percentSum} > 100)`
    );
  }
  if (totalMinor > eligible.amountMinor) {
    throw new SplitCalculationError(
      `Child allocations (${totalMinor}) exceed eligible (${eligible.amountMinor})`
    );
  }

  return {
    amountMinor: totalMinor,
    requestedPercent: hasPercent ? percentSum : null,
  };
}

export function calculateSplit(params: {
  original: MoneyMap;
  split: ExpenseSplitInput;
  insuranceReimbursement?: MoneyMap;
  discounts?: MoneyMap;
  credits?: MoneyMap;
  amountAlreadyPaid?: MoneyMap;
  rounding?: MoneyRounding;
}): SplitBreakdown {
  const rounding = params.rounding ?? "halfUp";
  const original = params.original;
  if (!Number.isInteger(original.amountMinor) || original.amountMinor < 0) {
    throw new SplitCalculationError("original must not be negative");
  }

  const zero = { amountMinor: 0, currency: original.currency };
  const insurance = params.insuranceReimbursement ?? zero;
  const discounts = params.discounts ?? zero;
  const credits = params.credits ?? zero;
  const prior = params.amountAlreadyPaid ?? zero;

  for (const [label, m] of [
    ["insuranceReimbursement", insurance],
    ["discounts", discounts],
    ["credits", credits],
    ["amountAlreadyPaid", prior],
  ] as const) {
    if (m.currency !== original.currency) {
      throw new SplitCalculationError(`${label} currency mismatch`);
    }
    if (!Number.isInteger(m.amountMinor) || m.amountMinor < 0) {
      throw new SplitCalculationError(`${label} must not be negative`);
    }
  }

  const deductions =
    insurance.amountMinor +
    discounts.amountMinor +
    credits.amountMinor +
    prior.amountMinor;
  if (deductions > original.amountMinor) {
    throw new SplitCalculationError(
      `Deductions (${deductions}) exceed original (${original.amountMinor})`
    );
  }

  const eligibleMinor = original.amountMinor - deductions;
  const eligible = { amountMinor: eligibleMinor, currency: original.currency };
  const split = params.split;

  let requestedPercent: number | null = null;
  let finalMinor = 0;

  switch (split.type) {
    case "fifty_fifty":
    case "sixty_forty":
    case "seventy_thirty": {
      const bp = requesterBasisPoints(split);
      finalMinor = allocateBasisPoints(eligibleMinor, bp, rounding);
      requestedPercent = Math.trunc(bp / 100);
      break;
    }
    case "custom_percentage":
    case "court_ordered": {
      validatePercentagePair(split);
      const bp = requesterBasisPoints(split);
      finalMinor = allocateBasisPoints(eligibleMinor, bp, rounding);
      if (finalMinor > eligibleMinor) {
        throw new SplitCalculationError("Reimbursement exceeds eligible shared amount");
      }
      requestedPercent = Math.trunc(bp / 100);
      break;
    }
    case "fixed_amount": {
      const fixed = split.fixedAmountMinor;
      if (fixed === undefined || !Number.isInteger(fixed) || fixed < 0) {
        throw new SplitCalculationError("fixedAmountMinor is required");
      }
      if (fixed > eligibleMinor) {
        throw new SplitCalculationError(
          `Fixed amount (${fixed}) exceeds eligible (${eligibleMinor})`
        );
      }
      finalMinor = fixed;
      requestedPercent = null;
      break;
    }
    case "by_child": {
      const r = applyByChild(eligible, split, rounding);
      finalMinor = r.amountMinor;
      requestedPercent = r.requestedPercent;
      break;
    }
    default:
      throw new SplitCalculationError(`Unknown split type: ${(split as ExpenseSplitInput).type}`);
  }

  return {
    original,
    insuranceReimbursement: insurance,
    discounts,
    credits,
    amountAlreadyPaid: prior,
    eligibleShared: eligible,
    requestedPercent,
    finalReimbursementRequested: {
      amountMinor: finalMinor,
      currency: original.currency,
    },
    currency: original.currency,
  };
}

export function parseSplitInput(raw: unknown): ExpenseSplitInput {
  if (!raw || typeof raw !== "object") {
    throw new SplitCalculationError("split is required");
  }
  const s = raw as Record<string, unknown>;
  const type = String(s.type ?? "") as SplitType;
  const allowed: SplitType[] = [
    "fifty_fifty",
    "sixty_forty",
    "seventy_thirty",
    "custom_percentage",
    "fixed_amount",
    "court_ordered",
    "by_child",
  ];
  if (!allowed.includes(type)) {
    throw new SplitCalculationError(`Unknown split type: ${type}`);
  }

  const kidsRaw = s.childAllocations;
  const childAllocations: ChildSplitAllocation[] = Array.isArray(kidsRaw)
    ? kidsRaw.map((k) => {
        const row = k as Record<string, unknown>;
        return {
          childId: String(row.childId ?? ""),
          percentOfEligible:
            row.percentOfEligible === undefined
              ? undefined
              : Number(row.percentOfEligible),
          fixedAmountMinor:
            row.fixedAmountMinor === undefined
              ? undefined
              : Number(row.fixedAmountMinor),
        };
      })
    : [];

  return {
    type,
    requesterPercent:
      s.requesterPercent === undefined ? undefined : Number(s.requesterPercent),
    respondentPercent:
      s.respondentPercent === undefined ? undefined : Number(s.respondentPercent),
    fixedAmountMinor:
      s.fixedAmountMinor === undefined ? undefined : Number(s.fixedAmountMinor),
    courtOrderReference:
      s.courtOrderReference === undefined
        ? undefined
        : String(s.courtOrderReference),
    childAllocations,
    notes: s.notes === undefined ? undefined : String(s.notes),
  };
}

export function optionalMoney(
  raw: unknown,
  currency: string,
  label: string
): MoneyMap | undefined {
  if (raw === undefined || raw === null) return undefined;
  const m = moneyFromMap(raw, label);
  if (m.currency !== currency) {
    throw new SplitCalculationError(`${label} currency mismatch`);
  }
  return m;
}
