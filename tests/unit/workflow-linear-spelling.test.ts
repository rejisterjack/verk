import { describe, expect, it } from "vitest";

import { stateType, withLinearFields } from "@/lib/priority";
import {
  bulkIssuePatchSchema,
  createIssueSchema,
  issueStatusSchema,
  reorderIssueSchema,
  updateIssueSchema,
} from "@/lib/validators";
import { parseIssueStatus, TYPE_TO_STATUS } from "@/lib/workflow";

describe("Linear's spelling of a status", () => {
  it("accepts Canceled next to the stored CANCELLED", () => {
    expect(parseIssueStatus("Canceled")).toBe("CANCELLED");
    expect(parseIssueStatus("canceled")).toBe("CANCELLED");
    expect(parseIssueStatus("CANCELLED")).toBe("CANCELLED");
    expect(parseIssueStatus("In Progress")).toBe("IN_PROGRESS");
    expect(parseIssueStatus("in-progress")).toBe("IN_PROGRESS");
    expect(parseIssueStatus("Todo")).toBe("TODO");
    expect(parseIssueStatus("Archived")).toBeNull();
    expect(parseIssueStatus(3)).toBeNull();
  });

  it("normalises on create, update and bulk writes", () => {
    expect(createIssueSchema.parse({ title: "x", status: "Canceled" }).status).toBe(
      "CANCELLED",
    );
    expect(updateIssueSchema.parse({ status: "In Progress" }).status).toBe(
      "IN_PROGRESS",
    );
    expect(bulkIssuePatchSchema.parse({ status: "canceled" }).status).toBe(
      "CANCELLED",
    );
    expect(() => updateIssueSchema.parse({ status: "Shipped" })).toThrow();
  });

  it("leaves the reorder payload and the filter enum exactly as they were", () => {
    // AGENTS.md: reorder payloads are {status, order} and nothing more; the stored spelling only.
    expect(() =>
      reorderIssueSchema.parse({ issueId: "i1", status: "Canceled", order: 1 }),
    ).toThrow();
    expect(
      reorderIssueSchema.parse({ issueId: "i1", status: "CANCELLED", order: 1 }),
    ).toMatchObject({ status: "CANCELLED", order: 1 });
    expect(issueStatusSchema.options).toContain("CANCELLED");
  });
});

describe("state type", () => {
  it("is the workflow type of every stored status", () => {
    for (const [type, status] of Object.entries(TYPE_TO_STATUS)) {
      if (type === "triage") expect(stateType(status)).toBe("backlog");
      else if (type === "duplicate") expect(stateType(status)).toBe("canceled");
      else expect(stateType(status)).toBe(type);
    }
    expect(stateType(undefined)).toBe("backlog");
  });

  it("is added to REST output next to the stored status", () => {
    expect(withLinearFields({ status: "CANCELLED" }).stateType).toBe("canceled");
    expect(withLinearFields({ status: "IN_PROGRESS" }).stateType).toBe("started");
    expect(withLinearFields(null)).toBeNull();
  });
});
