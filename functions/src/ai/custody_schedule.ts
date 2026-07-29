/**
 * Server-side custody schedule expansion (mirrors Flutter CustodyScheduleGenerator)
 * and exchange status helpers for Ryno case packs.
 */

export type CustodyRule = {
  type: string;
  startDate: { y: number; m: number; d: number };
  parentAUserId: string;
  parentBUserId: string;
  weeklyDaysParentA: number[];
  customCycle14: string[] | null;
  parentAFirstWeekend: boolean;
  parentAStarts2255Cycle: boolean;
};

export type Ymd = { y: number; m: number; d: number };

const PATTERN_2255_PARENT_A = [
  true,
  true,
  false,
  false,
  true,
  true,
  true,
  true,
  true,
  false,
  false,
  false,
  false,
  false,
] as const;

/** Calendar parts in a given IANA timezone (default Eastern for ParentLedger). */
export function localParts(
  date: Date = new Date(),
  timeZone = "America/New_York"
): Ymd & { weekdayMon1: number } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const parts = fmt.formatToParts(date);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  const y = Number(get("year"));
  const m = Number(get("month"));
  const d = Number(get("day"));
  const wd = get("weekday"); // Sun, Mon, ...
  const map: Record<string, number> = {
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
    Sun: 7,
  };
  return { y, m, d, weekdayMon1: map[wd] ?? weekdayMon1Utc(y, m, d) };
}

export function dayKey(day: Ymd): string {
  return `${String(day.y).padStart(4, "0")}-${String(day.m).padStart(2, "0")}-${String(day.d).padStart(2, "0")}`;
}

export function addDays(day: Ymd, n: number): Ymd {
  const dt = new Date(Date.UTC(day.y, day.m - 1, day.d + n));
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

function weekdayMon1Utc(y: number, m: number, d: number): number {
  const js = new Date(Date.UTC(y, m - 1, d)).getUTCDay(); // 0=Sun
  return js === 0 ? 7 : js;
}

function daysBetween(a: Ymd, b: Ymd): number {
  const t0 = Date.UTC(a.y, a.m - 1, a.d);
  const t1 = Date.UTC(b.y, b.m - 1, b.d);
  return Math.round((t1 - t0) / 86_400_000);
}

function mondayOfWeek(day: Ymd): Ymd {
  const wd = weekdayMon1Utc(day.y, day.m, day.d);
  return addDays(day, -(wd - 1));
}

function weekIndexSince(start: Ymd, day: Ymd): number {
  const sMon = mondayOfWeek(start);
  const dMon = mondayOfWeek(day);
  return Math.floor(daysBetween(sMon, dMon) / 7);
}

export function parseRule(data: Record<string, unknown> | undefined): CustodyRule | null {
  if (!data) return null;
  const type = String(data["type"] ?? "").trim();
  const parentAUserId = String(data["parentAUserId"] ?? "").trim();
  const parentBUserId = String(data["parentBUserId"] ?? "").trim();
  if (!type || !parentAUserId || !parentBUserId || parentAUserId === parentBUserId) {
    return null;
  }

  let start: Ymd = localParts(new Date());
  const sd = data["startDate"] as { toDate?: () => Date } | Date | undefined;
  if (sd && typeof (sd as { toDate?: () => Date }).toDate === "function") {
    const dt = (sd as { toDate: () => Date }).toDate();
    start = { y: dt.getFullYear(), m: dt.getMonth() + 1, d: dt.getDate() };
  } else if (sd instanceof Date) {
    start = { y: sd.getFullYear(), m: sd.getMonth() + 1, d: sd.getDate() };
  }

  const weeklyDaysParentA: number[] = [];
  const wd = data["weeklyDaysParentA"];
  if (Array.isArray(wd)) {
    for (const x of wd) {
      if (typeof x === "number") weeklyDaysParentA.push(Math.trunc(x));
    }
  }

  let customCycle14: string[] | null = null;
  const c = data["customCycle14"];
  if (Array.isArray(c) && c.length === 14) {
    customCycle14 = c.map((e) => String(e).toLowerCase());
  }

  return {
    type,
    startDate: start,
    parentAUserId,
    parentBUserId,
    weeklyDaysParentA,
    customCycle14,
    parentAFirstWeekend: data["parentAFirstWeekend"] !== false,
    parentAStarts2255Cycle: data["parentAStarts2255Cycle"] !== false,
  };
}

function weekly(r: CustodyRule, day: Ymd): string {
  const a = r.weeklyDaysParentA.includes(weekdayMon1Utc(day.y, day.m, day.d));
  return a ? r.parentAUserId : r.parentBUserId;
}

function biweekly(r: CustodyRule, day: Ymd): string {
  const weeks = Math.floor(daysBetween(r.startDate, day) / 7);
  const invert = weeks % 2 !== 0;
  const onPattern = r.weeklyDaysParentA.includes(weekdayMon1Utc(day.y, day.m, day.d));
  const isA = invert ? !onPattern : onPattern;
  return isA ? r.parentAUserId : r.parentBUserId;
}

function everyOtherWeekend(r: CustodyRule, day: Ymd): string {
  const wd = weekdayMon1Utc(day.y, day.m, day.d);
  const isWeekend = wd === 6 || wd === 7;
  if (!isWeekend) return weekly(r, day);
  const weekIndex = weekIndexSince(r.startDate, day);
  const aWeekend = weekIndex % 2 === 0 === r.parentAFirstWeekend;
  return aWeekend ? r.parentAUserId : r.parentBUserId;
}

function twoTwoFiveFive(r: CustodyRule, day: Ymd): string {
  const anchor = mondayOfWeek(r.startDate);
  const idx = daysBetween(anchor, day);
  if (idx < 0) return weekly(r, day);
  const phase = ((idx % 14) + 14) % 14;
  let isA = PATTERN_2255_PARENT_A[phase];
  if (!r.parentAStarts2255Cycle) isA = !isA;
  return isA ? r.parentAUserId : r.parentBUserId;
}

function custom2255Like(r: CustodyRule, day: Ymd): string {
  const cycle = r.customCycle14;
  if (!cycle || cycle.length !== 14) return weekly(r, day);
  const anchor = mondayOfWeek(r.startDate);
  const idx = daysBetween(anchor, day);
  if (idx < 0) return weekly(r, day);
  const phase = ((idx % 14) + 14) % 14;
  const isA = cycle[phase] === "a";
  return isA ? r.parentAUserId : r.parentBUserId;
}

export function parentForDay(rule: CustodyRule, day: Ymd): string | null {
  switch (rule.type) {
    case "weekly":
      return weekly(rule, day);
    case "biweekly":
      return biweekly(rule, day);
    case "every_other_weekend":
      return everyOtherWeekend(rule, day);
    case "two_two_five_five":
      return twoTwoFiveFive(rule, day);
    case "custom":
      return custom2255Like(rule, day);
    default:
      return null;
  }
}

export type DayCustodySource = "holiday" | "override" | "schedule";

export function resolveDayCustody(params: {
  day: Ymd;
  rule: CustodyRule | null;
  holidayParentUid?: string | null;
  holidayName?: string | null;
  overrideParentUid?: string | null;
}): { parentUid: string; source: DayCustodySource; holidayName?: string } | null {
  const h = (params.holidayParentUid || "").trim();
  if (h) {
    return {
      parentUid: h,
      source: "holiday",
      holidayName: params.holidayName || undefined,
    };
  }
  const o = (params.overrideParentUid || "").trim();
  if (o) {
    return { parentUid: o, source: "override" };
  }
  if (!params.rule) return null;
  const p = parentForDay(params.rule, params.day);
  if (!p) return null;
  return { parentUid: p, source: "schedule" };
}

export type ExchangeStatusLabel = "scheduled" | "completed" | "missed" | "other";

/** Derive human status: completed / missed (past+still scheduled) / scheduled / other. */
export function exchangeStatusLabel(
  statusRaw: string,
  scheduledMs: number,
  nowMs = Date.now()
): ExchangeStatusLabel {
  const s = statusRaw.trim().toLowerCase();
  if (s === "completed") return "completed";
  if (s === "missed") return "missed";
  if (s === "scheduled" || s === "") {
    if (scheduledMs > 0 && scheduledMs < nowMs) return "missed";
    return "scheduled";
  }
  return "other";
}

export function scheduleTypeLabel(type: string): string {
  switch (type) {
    case "weekly":
      return "weekly";
    case "biweekly":
      return "biweekly";
    case "every_other_weekend":
      return "every other weekend";
    case "two_two_five_five":
      return "2-2-5-5";
    case "custom":
      return "custom cycle";
    default:
      return type || "unknown";
  }
}

const WEEKDAY_SHORT = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

export function formatDayLabel(day: Ymd, today: Ymd): string {
  const key = dayKey(day);
  const todayKey = dayKey(today);
  const tomKey = dayKey(addDays(today, 1));
  const wd = WEEKDAY_SHORT[weekdayMon1Utc(day.y, day.m, day.d)] || "";
  if (key === todayKey) return `Today (${key}, ${wd})`;
  if (key === tomKey) return `Tomorrow (${key}, ${wd})`;
  return `${wd} ${key}`;
}
