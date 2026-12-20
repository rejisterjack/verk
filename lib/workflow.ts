/** Pure helpers for team workflow statuses (the columns an issue can be in). */
import type {
  IssueStatus,
  WorkflowStatusType,
} from "@/lib/generated/prisma/client";

export const STATUS_TO_TYPE: Record<IssueStatus, WorkflowStatusType> = {
  BACKLOG: "backlog",
  TODO: "unstarted",
  IN_PROGRESS: "started",
  DONE: "completed",
  CANCELLED: "canceled",
};

/**
 * A client's spelling of a coarse status as the stored value. Accepts Linear's "Canceled" (and
 * "canceled", "In Progress", "in-progress") next to the stored `CANCELLED` / `IN_PROGRESS`.
 * Returns `null` when it names no status. The stored enum keeps its original spelling (ADR 0018).
 */
export function parseIssueStatus(input: unknown): IssueStatus | null {
  if (typeof input !== "string") return null;
  const key = input
    .trim()
    .toUpperCase()
    .replace(/[\s-]+/g, "_");
  const normalized = key === "CANCELED" ? "CANCELLED" : key;

  return normalized in STATUS_TO_TYPE ? (normalized as IssueStatus) : null;
}

/**
 * The coarse status of each state type. Triage is backlog work and Duplicate is cancelled
 * work, so every rule that keys on the coarse status reads them unchanged.
 */
export const TYPE_TO_STATUS: Record<WorkflowStatusType, IssueStatus> = {
  backlog: "BACKLOG",
  unstarted: "TODO",
  started: "IN_PROGRESS",
  completed: "DONE",
  canceled: "CANCELLED",
  triage: "BACKLOG",
  duplicate: "CANCELLED",
};

export const TYPE_LABELS: Record<WorkflowStatusType, string> = {
  backlog: "Backlog",
  unstarted: "Unstarted",
  started: "Started",
  completed: "Completed",
  canceled: "Canceled",
  triage: "Triage",
  duplicate: "Duplicate",
};

/** Fallback swatch for a status whose color was never set (older rows). */
export const TYPE_COLORS: Record<WorkflowStatusType, string> = {
  backlog: "#94a3b8",
  unstarted: "#64748b",
  started: "#f59e0b",
  completed: "#22c55e",
  canceled: "#ef4444",
  triage: "#5b5bd6",
  duplicate: "#94a3b8",
};

export const WORKFLOW_TYPES = [
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
] as const satisfies readonly WorkflowStatusType[];

/**
 * The states a team never adds, renames or deletes. Triage exists while the team has Triage
 * on; Duplicate is where a duplicate of another issue is put.
 */
export const RESERVED_STATE_KEYS = ["triage", "duplicate"] as const;

export function isReservedState(row: { key: string }): boolean {
  return (RESERVED_STATE_KEYS as readonly string[]).includes(row.key);
}

/** The order a board reads the state types in: Triage first, Duplicate last. */
export const STATE_TYPE_ORDER: readonly WorkflowStatusType[] = [
  "triage",
  "backlog",
  "unstarted",
  "started",
  "completed",
  "canceled",
  "duplicate",
];

export const stateTypeRank = (type: WorkflowStatusType): number =>
  STATE_TYPE_ORDER.indexOf(type);

/** The team's Triage state, when the team has one. */
export function triageStateOf<T extends StatusRow>(rows: T[]): T | null {
  return rows.find((row) => row.key === "triage" && row.type === "triage") ?? null;
}

export const MAX_WORKFLOW_STATUSES = 30;

export type StatusRow = {
  id: string;
  key: string;
  name: string;
  type: WorkflowStatusType;
  position: number;
};

/** The status new issues of `type` land in: the first one of that type, by position. */
export function defaultForType<T extends StatusRow>(
  rows: T[],
  type: WorkflowStatusType,
): T | undefined {
  return rows
    .filter((row) => row.type === type && !isReservedState(row))
    .sort((a, b) => a.position - b.position)[0];
}

/** A key like `in_review` from a display name. Always lower-case letters, digits, underscore. */
export function slugifyKey(name: string): string {
  const slug = name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40);

  return slug || "status";
}

/** `base`, or `base_2`, `base_3`... the first one not in `taken`. */
export function uniqueKey(base: string, taken: Iterable<string>): string {
  const used = new Set(taken);

  if (!used.has(base)) return base;
  for (let n = 2; n < 1000; n += 1) {
    const candidate = `${base.slice(0, 36)}_${n}`;

    if (!used.has(candidate)) return candidate;
  }

  return `${base.slice(0, 30)}_${Date.now()}`;
}

/** Why `id` cannot be deleted, or null when it can. Every type must keep at least one status. */
export function deletionBlocker(rows: StatusRow[], id: string): string | null {
  const target = rows.find((row) => row.id === id);

  if (!target) return "Status not found";
  if (isReservedState(target))
    return `${TYPE_LABELS[target.type]} is a reserved workflow status`;
  const sameType = rows.filter(
    (row) => row.type === target.type && !isReservedState(row),
  );

  if (sameType.length <= 1) {
    return `A team needs at least one ${TYPE_LABELS[target.type].toLowerCase()} status`;
  }

  return null;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

export function isValidColor(value: unknown): value is string {
  return typeof value === "string" && HEX.test(value);
}

/** Case-insensitive name clash with another status? */
export function nameTaken(
  rows: StatusRow[],
  name: string,
  exceptId?: string,
): boolean {
  const wanted = name.trim().toLowerCase();

  return rows.some(
    (row) => row.id !== exceptId && row.name.trim().toLowerCase() === wanted,
  );
}
