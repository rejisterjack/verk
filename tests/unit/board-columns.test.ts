import { describe, expect, it } from "vitest";

import {
  buildBoardColumns,
  parseBoardGroupBy,
  parseBoardSortBy,
  resolveIssueColumnKey,
} from "@/lib/board-columns";

const workflows = [
  { id: "w1", key: "backlog", name: "Backlog", type: "backlog" as const, color: "#94a3b8" },
  { id: "w2", key: "todo", name: "Todo", type: "unstarted" as const, color: null },
  { id: "w3", key: "in_progress", name: "In Progress", type: "started" as const, color: "#f59e0b" },
  { id: "w4", key: "done", name: "Done", type: "completed" as const, color: "#22c55e" },
  { id: "w5", key: "canceled", name: "Canceled", type: "canceled" as const, color: "#ef4444" },
];

const projects = [
  { id: "p1", name: "Web App" },
  { id: "p2", name: "API v2" },
];

const members = [
  { id: "u1", name: "Alex Rivera", email: "alex@verk.dev", image: null },
  { id: "u2", name: null, email: "sam@verk.dev", image: null },
];

describe("board-columns", () => {
  it("parses valid groupBy and sortBy values with safe defaults", () => {
    expect(parseBoardGroupBy("priority")).toBe("priority");
    expect(parseBoardGroupBy("assignee")).toBe("assignee");
    expect(parseBoardGroupBy("unknown")).toBe("status");

    expect(parseBoardSortBy("newest")).toBe("newest");
    expect(parseBoardSortBy("bogus")).toBe("manual");
  });

  it("builds human-readable column labels and colors for status, priority, project, and assignee", () => {
    const statusMeta = buildBoardColumns({
      groupBy: "status",
      workflows,
      projects,
      members,
    });

    expect(statusMeta.columns).toEqual(["backlog", "todo", "in_progress", "done"]);
    expect(statusMeta.columnLabels.todo).toBe("Todo");
    expect(statusMeta.columnColors.todo).toBe("#64748b");

    const priorityMeta = buildBoardColumns({
      groupBy: "priority",
      workflows,
      projects,
      members,
    });

    expect(priorityMeta.columns).toEqual(["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"]);
    expect(priorityMeta.columnLabels.URGENT).toBe("Urgent");
    expect(priorityMeta.columnLabels.NONE).toBe("No priority");

    const projectMeta = buildBoardColumns({
      groupBy: "project",
      workflows,
      projects,
      members,
    });

    expect(projectMeta.columns).toEqual(["none", "p1", "p2"]);
    expect(projectMeta.columnLabels.none).toBe("No project");
    expect(projectMeta.columnLabels.p1).toBe("Web App");

    const assigneeMeta = buildBoardColumns({
      groupBy: "assignee",
      workflows,
      projects,
      members,
    });

    expect(assigneeMeta.columns).toEqual(["none", "u1", "u2"]);
    expect(assigneeMeta.columnLabels.none).toBe("Unassigned");
    expect(assigneeMeta.columnLabels.u1).toBe("Alex Rivera");
    expect(assigneeMeta.columnLabels.u2).toBe("sam@verk.dev");
  });

  it("resolves issue column keys consistently across groupings", () => {
    const workflowById = new Map(workflows.map((w) => [w.id, w.key]));
    const issue = {
      status: "IN_PROGRESS" as const,
      priority: "HIGH" as const,
      assigneeId: null,
      projectId: "p2",
      workflowStatusId: "w3",
    };

    expect(resolveIssueColumnKey(issue, "status", workflowById)).toBe("in_progress");
    expect(resolveIssueColumnKey(issue, "priority", workflowById)).toBe("HIGH");
    expect(resolveIssueColumnKey(issue, "assignee", workflowById)).toBe("none");
    expect(resolveIssueColumnKey(issue, "project", workflowById)).toBe("p2");
  });
});
