/**
 * Linear's wire shapes for priority and estimate (ADR 0017), mapped onto the stored enums.
 *
 * Priority is an integer 0 to 4 (0 No priority, 1 Urgent, 2 High, 3 Medium, 4 Low) and an
 * estimate is a number. The database keeps `Priority` and `Estimate` enums so no migration or
 * backfill is needed; this module is the only place the two vocabularies meet. Pure and
 * client-safe.
 */

export type PriorityName = "NONE" | "URGENT" | "HIGH" | "MEDIUM" | "LOW";

/** Index = Linear's integer. */
export const PRIORITY_BY_VALUE: readonly PriorityName[] = [
  "NONE",
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
];

export const PRIORITY_VALUE_LABELS: readonly string[] = [
  "No priority",
  "Urgent",
  "High",
  "Medium",
  "Low",
];

/** 0 to 4 for a stored priority; 0 for anything unknown. */
export function priorityValue(priority: string | null | undefined): number {
  const index = PRIORITY_BY_VALUE.indexOf((priority ?? "NONE") as PriorityName);

  return index < 0 ? 0 : index;
}

export function priorityLabel(priority: string | null | undefined): string {
  return PRIORITY_VALUE_LABELS[priorityValue(priority)]!;
}

/**
 * Anything a client may send for a priority: the stored name (`HIGH`), Linear's integer (2 or
 * "2") or its label ("High", "No priority"). Returns the stored name, or `null` if it is none
 * of those.
 */
export function parsePriority(input: unknown): PriorityName | null {
  if (typeof input === "number") {
    return Number.isInteger(input) ? (PRIORITY_BY_VALUE[input] ?? null) : null;
  }
  if (typeof input !== "string") return null;
  const text = input.trim();

  if (/^\d+$/.test(text)) return PRIORITY_BY_VALUE[Number(text)] ?? null;
  const upper = text.toUpperCase().replace(/[\s-]+/g, "_");

  if (upper === "NO_PRIORITY") return "NONE";

  return (PRIORITY_BY_VALUE as readonly string[]).includes(upper)
    ? (upper as PriorityName)
    : null;
}

const NUMBER_TO_ESTIMATE: Record<number, string> = {
  0: "NONE",
  1: "ONE",
  2: "TWO",
  3: "THREE",
  4: "FOUR",
  5: "FIVE",
  8: "EIGHT",
  13: "THIRTEEN",
  16: "SIXTEEN",
};

const ESTIMATE_TO_NUMBER: Record<string, number> = {
  NONE: 0,
  XS: 1,
  S: 2,
  M: 3,
  L: 5,
  XL: 8,
  XXL: 13,
  ONE: 1,
  TWO: 2,
  THREE: 3,
  FOUR: 4,
  FIVE: 5,
  EIGHT: 8,
  THIRTEEN: 13,
  SIXTEEN: 16,
};

/** The numeric estimate (Linear's `estimate`), or `null` when the issue has none. */
export function estimateValue(
  estimate: string | null | undefined,
): number | null {
  if (!estimate || estimate === "NONE") return null;

  return ESTIMATE_TO_NUMBER[estimate] ?? null;
}

/**
 * A client estimate as the stored enum: the stored name (`THREE`, `XL`), a number (3 or "3"),
 * or `null`/0 for none. Returns `undefined` when it is not something the scales offer.
 */
export function parseEstimate(input: unknown): string | undefined {
  if (input === null) return "NONE";
  if (typeof input === "number") return NUMBER_TO_ESTIMATE[input];
  if (typeof input !== "string") return undefined;
  const text = input.trim();

  if (/^\d+$/.test(text)) return NUMBER_TO_ESTIMATE[Number(text)];
  const upper = text.toUpperCase();

  return upper in ESTIMATE_TO_NUMBER ? upper : undefined;
}

/** Linear's `state.type` for a stored coarse status. */
const STATE_TYPE: Record<string, string> = {
  BACKLOG: "backlog",
  TODO: "unstarted",
  IN_PROGRESS: "started",
  DONE: "completed",
  CANCELLED: "canceled",
};

export function stateType(status: string | null | undefined): string {
  return STATE_TYPE[status ?? "BACKLOG"] ?? "backlog";
}

export type LinearFields = {
  priorityValue: number;
  priorityLabel: string;
  estimateValue: number | null;
  stateType: string;
};

type LinearSource = {
  priority?: string | null;
  estimate?: string | null;
  status?: string | null;
};

/**
 * Adds Linear's shapes next to the stored fields: `priorityValue` (0 to 4), `priorityLabel`,
 * `estimateValue` (a number or null) and `stateType` (backlog, unstarted, started, completed,
 * canceled). A missing issue (`null`) passes through unchanged.
 */
export function withLinearFields<T extends LinearSource>(
  issue: T,
): T & LinearFields;
export function withLinearFields(issue: null | undefined): null;
export function withLinearFields<T extends LinearSource>(
  issue: T | null,
): (T & LinearFields) | null;
export function withLinearFields<T extends LinearSource>(
  issue: T | null | undefined,
) {
  if (!issue) return null;

  return {
    ...issue,
    priorityValue: priorityValue(issue.priority),
    priorityLabel: priorityLabel(issue.priority),
    estimateValue: estimateValue(issue.estimate),
    stateType: stateType(issue.status),
  };
}
