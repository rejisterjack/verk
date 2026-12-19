import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import { mapEstimate, parseCsv, parseDueDate } from "@/lib/import/generic-csv";

export type LinearCsvRow = {
  /** Linear's identifier (`ENG-12`), when the export has an ID column. */
  identifier?: string;
  title: string;
  description: string;
  status: IssueStatus;
  stateName?: string;
  milestone?: string;
  creatorEmail?: string;
  createdAt?: string;
  updatedAt?: string;
  startedAt?: string;
  completedAt?: string;
  canceledAt?: string;
  archivedAt?: string;
  priority: Priority;
  /** A Verk estimate value (`THREE`, `NONE`), from Linear's numeric Estimate column. */
  estimate: string;
  assigneeEmail?: string;
  labels?: string[];
  projectName?: string;
  /** `YYYY-MM-DD`, from the Due Date column. */
  dueDate?: string;
  /** Linear's parent identifier (`ENG-3`); the importer links it after every row exists. */
  parentIdentifier?: string;
  /** The `Cycle Number` or `Cycle` column, kept as text. */
  cycle?: string;
};

const STATUS_MAP: Record<string, IssueStatus> = {
  backlog: "BACKLOG",
  todo: "TODO",
  "to do": "TODO",
  "in progress": "IN_PROGRESS",
  "in review": "IN_PROGRESS",
  started: "IN_PROGRESS",
  done: "DONE",
  completed: "DONE",
  canceled: "CANCELLED",
  cancelled: "CANCELLED",
  duplicate: "CANCELLED",
  triage: "BACKLOG",
};

const PRIORITY_MAP: Record<string, Priority> = {
  urgent: "URGENT",
  high: "HIGH",
  medium: "MEDIUM",
  low: "LOW",
  "no priority": "NONE",
  none: "NONE",
  "": "NONE",
  // Linear's API and some exports give the integer.
  "0": "NONE",
  "1": "URGENT",
  "2": "HIGH",
  "3": "MEDIUM",
  "4": "LOW",
};

/** One CSV cell, quoted when it holds a comma, quote or line break. The value is never altered. */
export function quoteCsvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);

  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

function headerIndex(headers: string[], names: string[]): number {
  const lower = headers.map((h) => h.trim().toLowerCase());

  for (const name of names) {
    const idx = lower.indexOf(name);

    if (idx >= 0) return idx;
  }

  return -1;
}

/**
 * Parse a Linear CSV export into Verk issue rows. A quoted field may hold commas, doubled quotes
 * and line breaks (descriptions do), so this reads the whole text rather than line by line.
 */
export function parseLinearCsv(text: string): LinearCsvRow[] {
  const table = parseCsv(text);

  if (table.length < 2) return [];

  const headers = table[0]!;
  const idIdx = headerIndex(headers, ["id", "identifier", "issue id"]);
  const titleIdx = headerIndex(headers, ["title", "issue title"]);
  const descIdx = headerIndex(headers, ["description", "content"]);
  const statusIdx = headerIndex(headers, ["status", "state"]);
  const priorityIdx = headerIndex(headers, ["priority"]);
  const estimateIdx = headerIndex(headers, ["estimate"]);
  const assigneeIdx = headerIndex(headers, [
    "assignee",
    "assignee email",
    "email",
  ]);
  const labelsIdx = headerIndex(headers, ["labels", "label"]);
  const projectIdx = headerIndex(headers, ["project", "project name"]);
  const milestoneIdx = headerIndex(headers, ["milestone", "project milestone"]);
  const creatorIdx = headerIndex(headers, [
    "creator email",
    "creator",
    "created by",
  ]);
  const times = {
    createdAt: headerIndex(headers, ["created at", "created"]),
    updatedAt: headerIndex(headers, ["updated at", "updated"]),
    startedAt: headerIndex(headers, ["started at"]),
    completedAt: headerIndex(headers, ["completed at", "completed"]),
    canceledAt: headerIndex(headers, ["canceled at", "cancelled at"]),
    archivedAt: headerIndex(headers, ["archived at"]),
  };
  const dueIdx = headerIndex(headers, ["due date", "due"]);
  const parentIdx = headerIndex(headers, [
    "parent issue",
    "parent",
    "parent id",
  ]);
  const cycleIdx = headerIndex(headers, [
    "cycle number",
    "cycle",
    "cycle name",
  ]);

  if (titleIdx < 0) {
    throw new Error("CSV must include a Title column");
  }

  const cell = (cells: string[], idx: number) =>
    idx >= 0 ? (cells[idx] ?? "").trim() : "";
  const rows: LinearCsvRow[] = [];

  for (const cells of table.slice(1)) {
    const title = cell(cells, titleIdx);

    if (!title) continue;

    const statusRaw = cell(cells, statusIdx) || "Backlog";
    const priorityRaw = cell(cells, priorityIdx) || "No priority";
    const labels = cell(cells, labelsIdx)
      .split(",")
      .map((name) => name.trim())
      .filter(Boolean);
    const email = cell(cells, assigneeIdx).toLowerCase();
    const project = cell(cells, projectIdx);
    const due = parseDueDate(cell(cells, dueIdx));
    const parent = cell(cells, parentIdx);
    const cycle = cell(cells, cycleIdx);
    const identifier = cell(cells, idIdx);

    const dates: Partial<Record<keyof typeof times, string>> = {};
    for (const name of Object.keys(times) as (keyof typeof times)[]) {
      const raw = cell(cells, times[name]);
      if (!raw) continue;
      const stamp = new Date(raw);
      if (!Number.isFinite(stamp.getTime()))
        throw new Error(`Invalid ${name} on ${identifier || title}`);
      dates[name] = stamp.toISOString();
    }
    const creator = cell(cells, creatorIdx).toLowerCase();
    const milestone = cell(cells, milestoneIdx);
    rows.push({
      ...dates,
      ...(milestone ? { milestone } : {}),
      ...(creator.includes("@") ? { creatorEmail: creator } : {}),
      ...(cell(cells, statusIdx) ? { stateName: statusRaw } : {}),
      ...(identifier ? { identifier } : {}),
      title: title.slice(0, 200),
      // Keep the description's own line breaks and spacing (as `\n`, whatever the file used);
      // only the ends are trimmed.
      description:
        descIdx >= 0
          ? (cells[descIdx] ?? "").replace(/\r\n?/g, "\n").trim()
          : "",
      status: STATUS_MAP[statusRaw.toLowerCase()] ?? "BACKLOG",
      priority: PRIORITY_MAP[priorityRaw.toLowerCase()] ?? "NONE",
      estimate: mapEstimate(cell(cells, estimateIdx)),
      ...(email.includes("@") ? { assigneeEmail: email } : {}),
      ...(labels.length ? { labels } : {}),
      ...(project ? { projectName: project } : {}),
      ...(due ? { dueDate: due } : {}),
      ...(parent ? { parentIdentifier: parent } : {}),
      ...(cycle ? { cycle } : {}),
    });
  }

  return rows;
}
