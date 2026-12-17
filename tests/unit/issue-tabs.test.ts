import { describe, expect, it } from "vitest";

import {
  ISSUE_TAB_LABELS,
  ISSUE_TABS,
  parseIssueTab,
  statusForTab,
  tabStatuses,
} from "@/lib/issue-tabs";
import { listIssuesQuerySchema } from "@/lib/validators";

describe("issue list tabs", () => {
  it("reads the tab from the URL and falls back to all", () => {
    expect(parseIssueTab("active")).toBe("active");
    expect(parseIssueTab("backlog")).toBe("backlog");
    expect(parseIssueTab("all")).toBe("all");
    expect(parseIssueTab(undefined)).toBe("all");
    expect(parseIssueTab("done")).toBe("all");
    expect(parseIssueTab(["active"])).toBe("all");
  });

  it("names every tab", () => {
    expect(ISSUE_TABS.map((tab) => ISSUE_TAB_LABELS[tab])).toEqual([
      "All issues",
      "Active",
      "Backlog",
    ]);
  });

  it("maps a tab to its statuses: active is planned and started work", () => {
    expect(tabStatuses("all")).toBeUndefined();
    expect(tabStatuses("active")).toEqual(["TODO", "IN_PROGRESS"]);
    expect(tabStatuses("backlog")).toEqual(["BACKLOG"]);
  });

  it("narrows by an explicit status and leaves nothing when it falls outside the tab", () => {
    expect(statusForTab("all", undefined)).toBeUndefined();
    expect(statusForTab("all", "DONE")).toBe("DONE");
    expect(statusForTab("active", undefined)).toEqual(["TODO", "IN_PROGRESS"]);
    expect(statusForTab("active", "TODO")).toBe("TODO");
    expect(statusForTab("active", "DONE")).toEqual([]);
    expect(statusForTab("backlog", "BACKLOG")).toBe("BACKLOG");
  });

  it("returns a copy, so a caller cannot change the tab", () => {
    const first = tabStatuses("active")!;

    first.push("DONE");
    expect(tabStatuses("active")).toEqual(["TODO", "IN_PROGRESS"]);
  });

  it("is a list the issues query accepts, including the empty one", () => {
    expect(
      listIssuesQuerySchema.parse({ status: ["TODO", "IN_PROGRESS"] }).status,
    ).toEqual(["TODO", "IN_PROGRESS"]);
    expect(listIssuesQuerySchema.parse({ status: [] }).status).toEqual([]);
  });
});
