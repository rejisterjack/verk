import type {
  IssueStatus,
  Priority,
  WorkflowStatusType,
} from "@/lib/generated/prisma/client";

import { PRIORITY_LABELS, statusToWorkflowKey } from "@/lib/labels";
import { TYPE_COLORS, TYPE_TO_STATUS } from "@/lib/workflow";

export type BoardGroupBy = "status" | "priority" | "assignee" | "project";
export type BoardSortBy = "manual" | "priority" | "newest" | "oldest" | "title";

export const BOARD_GROUP_OPTIONS: readonly BoardGroupBy[] = [
  "status",
  "priority",
  "assignee",
  "project",
];

export const BOARD_SORT_OPTIONS: readonly BoardSortBy[] = [
  "manual",
  "priority",
  "newest",
  "oldest",
  "title",
];

export function parseBoardGroupBy(value: unknown): BoardGroupBy {
  return BOARD_GROUP_OPTIONS.includes(value as BoardGroupBy)
    ? (value as BoardGroupBy)
    : "status";
}

export function parseBoardSortBy(value: unknown): BoardSortBy {
  return BOARD_SORT_OPTIONS.includes(value as BoardSortBy)
    ? (value as BoardSortBy)
    : "manual";
}

export const PRIORITY_COLUMN_ORDER: readonly Priority[] = [
  "URGENT",
  "HIGH",
  "MEDIUM",
  "LOW",
  "NONE",
];

export const PRIORITY_COLORS: Record<Priority, string> = {
  URGENT: "#ef4444",
  HIGH: "#f97316",
  MEDIUM: "#eab308",
  LOW: "#64748b",
  NONE: "#94a3b8",
};

export type WorkflowInput = {
  id: string;
  key: string;
  name: string;
  type: WorkflowStatusType;
  color: string | null;
};

export type BoardColumnMeta = {
  columns: string[];
  columnLabels: Record<string, string>;
  columnColors: Record<string, string>;
  columnStatus: Record<string, IssueStatus>;
  columnWorkflowIds: Record<string, string>;
  columnAvatars: Record<
    string,
    { name: string | null; email: string; image: string | null }
  >;
};

/**
 * Computes column IDs, display labels, swatches, and status mappings for any
 * Board grouping mode (`status`, `priority`, `assignee`, `project`).
 */
export function buildBoardColumns({
  groupBy,
  workflows,
  projects,
  members,
}: {
  groupBy: BoardGroupBy;
  workflows: WorkflowInput[];
  projects: { id: string; name: string }[];
  members: {
    id: string;
    name: string | null;
    email: string;
    image?: string | null;
  }[];
}): BoardColumnMeta {
  // Triage reads as the first column; finished work, duplicates included, stays off the board.
  const visibleWorkflows = workflows.filter(
    (w) => w.type !== "canceled" && w.type !== "duplicate",
  );
  const columnStatus = Object.fromEntries(
    visibleWorkflows.map((w) => [w.key, TYPE_TO_STATUS[w.type]]),
  ) as Record<string, IssueStatus>;
  const columnWorkflowIds = Object.fromEntries(
    visibleWorkflows.map((w) => [w.key, w.id]),
  );

  if (groupBy === "priority") {
    return {
      columns: [...PRIORITY_COLUMN_ORDER],
      columnLabels: Object.fromEntries(
        PRIORITY_COLUMN_ORDER.map((p) => [p, PRIORITY_LABELS[p]]),
      ),
      columnColors: { ...PRIORITY_COLORS },
      columnStatus,
      columnWorkflowIds,
      columnAvatars: {},
    };
  }

  if (groupBy === "project") {
    return {
      columns: ["none", ...projects.map((p) => p.id)],
      columnLabels: {
        none: "No project",
        ...Object.fromEntries(projects.map((p) => [p.id, p.name])),
      },
      columnColors: {
        none: "#94a3b8",
        ...Object.fromEntries(projects.map((p) => [p.id, "#0f766e"])),
      },
      columnStatus,
      columnWorkflowIds,
      columnAvatars: {},
    };
  }

  if (groupBy === "assignee") {
    return {
      columns: ["none", ...members.map((m) => m.id)],
      columnLabels: {
        none: "Unassigned",
        ...Object.fromEntries(members.map((m) => [m.id, m.name ?? m.email])),
      },
      columnColors: {
        none: "#94a3b8",
        ...Object.fromEntries(members.map((m) => [m.id, "#64748b"])),
      },
      columnStatus,
      columnWorkflowIds,
      columnAvatars: Object.fromEntries(
        members.map((m) => [
          m.id,
          { name: m.name, email: m.email, image: m.image ?? null },
        ]),
      ),
    };
  }

  const columns = visibleWorkflows.length
    ? visibleWorkflows.map((w) => w.key)
    : ["backlog", "todo", "in_progress", "done"];

  return {
    columns,
    columnLabels: Object.fromEntries(
      visibleWorkflows.map((w) => [w.key, w.name]),
    ),
    columnColors: Object.fromEntries(
      visibleWorkflows.map((w) => [w.key, w.color ?? TYPE_COLORS[w.type]]),
    ),
    columnStatus,
    columnWorkflowIds,
    columnAvatars: {},
  };
}

/** Resolves which column an issue belongs to under the active grouping mode. */
export function resolveIssueColumnKey(
  issue: {
    status: IssueStatus;
    priority: Priority;
    assigneeId?: string | null;
    projectId?: string | null;
    workflowStatusId?: string | null;
  },
  groupBy: BoardGroupBy,
  workflowById: Map<string, string>,
): string {
  if (groupBy === "priority") return issue.priority;
  if (groupBy === "project") return issue.projectId ?? "none";
  if (groupBy === "assignee") return issue.assigneeId ?? "none";

  return (
    (issue.workflowStatusId
      ? workflowById.get(issue.workflowStatusId)
      : null) || statusToWorkflowKey(issue.status)
  );
}
