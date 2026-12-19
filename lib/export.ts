/**
 * CSV / JSON building for data export. Pure so it can be reused by the API route, the MCP tool
 * and tests.
 */

export type ExportIssue = {
  key: string;
  title: string;
  description: string;
  status: string;
  workflowStatus: string;
  priority: string;
  estimate: string;
  dueDate: string;
  startDate: string;
  assignee: string;
  creator: string;
  project: string;
  cycle: string;
  labels: string;
  parent: string;
  createdAt: string;
  updatedAt: string;
  startedAt: string;
  completedAt: string;
  archivedAt: string;
};

export const EXPORT_COLUMNS: (keyof ExportIssue)[] = [
  "key",
  "title",
  "description",
  "status",
  "workflowStatus",
  "priority",
  "estimate",
  "dueDate",
  "startDate",
  "assignee",
  "creator",
  "project",
  "cycle",
  "labels",
  "parent",
  "createdAt",
  "updatedAt",
  "startedAt",
  "completedAt",
  "archivedAt",
];

/**
 * One CSV cell. Quotes values that contain a comma, quote or newline. A cell that starts with
 * `=`, `+`, `-`, `@`, tab or CR is prefixed with `'` so a spreadsheet never runs it as a formula
 * (CSV injection), which matters because titles come from other people.
 */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);

  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  if (/[",\n\r]/.test(text)) text = `"${text.replace(/"/g, '""')}"`;

  return text;
}

export function toCsv<T extends Record<string, unknown>>(
  rows: T[],
  columns: (keyof T & string)[],
): string {
  const lines = [columns.map(csvCell).join(",")];

  for (const row of rows) {
    lines.push(columns.map((column) => csvCell(row[column])).join(","));
  }

  // Leading BOM so Excel opens it as UTF-8; CRLF line endings per RFC 4180.
  return `\uFEFF${lines.join("\r\n")}\r\n`;
}

export function isoOrEmpty(date: Date | null | undefined): string {
  return date ? date.toISOString() : "";
}

/**
 * The columns of Linear's CSV export, under the names this app's own CSV importer reads
 * (`lib/import/linear-csv.ts`), so what goes out can come back in. The header set is to be
 * confirmed against a real Linear export when the reference capture (plan 0.1) lands.
 */
export const LINEAR_EXPORT_COLUMNS = [
  "ID",
  "Title",
  "Description",
  "Priority",
  "Status",
  "Assignee",
  "Labels",
  "Project",
  "Cycle",
  "Milestone",
  "Parent issue",
  "Creator Email",
  "Created At",
  "Updated At",
  "Started At",
  "Completed At",
  "Canceled At",
  "Archived At",
  "Due Date",
  "Estimate",
  "Attachment Names",
  "Attachment URLs",
  "Link",
] as const;

export type LinearExportColumn = (typeof LINEAR_EXPORT_COLUMNS)[number];

export type LinearExportIssue = Record<LinearExportColumn, string>;

const LINEAR_PRIORITY: Record<string, string> = {
  NONE: "No priority",
  URGENT: "Urgent",
  HIGH: "High",
  MEDIUM: "Medium",
  LOW: "Low",
};

/** Priority as Linear writes it in its CSV. */
export function linearPriority(priority: string): string {
  return LINEAR_PRIORITY[priority] ?? priority;
}

/** `YYYY-MM-DD`, the one date form the CSV importer reads. */
export function csvDate(date: Date | null | undefined): string {
  return date ? date.toISOString().slice(0, 10) : "";
}
