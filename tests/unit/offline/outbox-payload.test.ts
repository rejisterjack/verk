import { describe, expect, it } from "vitest";

import {
  buildCreateOutboxPayload,
  buildDocumentSavePayload,
  buildReactionPayload,
  buildRelationPayload,
  buildSubIssuePayload,
  buildSubscriptionPayload,
  buildUpdateOutboxPayload,
  normalizeDueDate,
} from "@/lib/offline/outbox-payload";

describe("outbox payloads", () => {
  it("create payload includes estimate, dueDate, projectId, labelIds", () => {
    const payload = buildCreateOutboxPayload(
      {
        title: "Ship it",
        estimate: "M",
        dueDate: "2026-11-01",
        projectId: "clxxxxxxxxxxxxxxxxx",
        labelIds: ["claaaaaaaaaaaaaaaaa", "clbbbbbbbbbbbbbbbbb"],
        assigneeId: null,
        cycleId: null,
      },
      "cm-1",
    );

    expect(payload.estimate).toBe("M");
    expect(payload.projectId).toBe("clxxxxxxxxxxxxxxxxx");
    expect(payload.labelIds).toEqual([
      "claaaaaaaaaaaaaaaaa",
      "clbbbbbbbbbbbbbbbbb",
    ]);
    expect(payload.dueDate).toMatch(/2026-11-01/);
    expect(payload.clientMutationId).toBe("cm-1");
  });

  it("create payload defaults empty dueDate to null", () => {
    const payload = buildCreateOutboxPayload(
      { title: "x", dueDate: "" },
      "cm-2",
    );

    expect(payload.dueDate).toBeNull();
    expect(payload.estimate).toBe("NONE");
    expect(payload.labelIds).toEqual([]);
  });

  it("update payload normalizes dueDate", () => {
    const payload = buildUpdateOutboxPayload({
      title: "Updated",
      estimate: "L",
      projectId: "clxxxxxxxxxxxxxxxxx",
      dueDate: "2026-12-15",
    });

    expect(payload.estimate).toBe("L");
    expect(payload.projectId).toBe("clxxxxxxxxxxxxxxxxx");
    expect(payload.dueDate).toMatch(/2026-12-15/);
  });

  it("normalizeDueDate rejects invalid", () => {
    expect(normalizeDueDate("not-a-date")).toBeNull();
    expect(normalizeDueDate(null)).toBeNull();
  });

  describe("Month 5 state-based payloads", () => {
    it("carry the desired end state, never a blind toggle", () => {
      expect(
        buildReactionPayload({ commentId: "c1", emoji: "🎉", active: true }),
      ).toEqual({ commentId: "c1", emoji: "🎉", active: true });
      expect(buildSubscriptionPayload({ subscribed: false })).toEqual({
        subscribed: false,
      });
      expect(buildSubIssuePayload({ parentId: null })).toEqual({ parentId: null });
    });

    it("relation removal carries the relation id; addition the target", () => {
      expect(
        buildRelationPayload({
          action: "remove",
          type: "BLOCKS",
          toIssueId: "i2",
          relationId: "rel-9",
        }),
      ).toEqual({
        action: "remove",
        type: "BLOCKS",
        toIssueId: "i2",
        relationId: "rel-9",
      });
      expect(
        buildRelationPayload({ action: "add", type: "BLOCKS", toIssueId: "i2" })
          .relationId,
      ).toBeNull();
    });

    it("document saves carry baseBody for the server-side three-way merge", () => {
      expect(
        buildDocumentSavePayload({
          title: "Runbook",
          body: "v2",
          baseBody: "v1",
          projectId: "p1",
        }),
      ).toEqual({
        title: "Runbook",
        body: "v2",
        baseBody: "v1",
        projectId: "p1",
        initiativeId: null,
        workspaceId: null,
      });
    });

    it("workspace knowledge pages ride the same op with a workspaceId", () => {
      const payload = buildDocumentSavePayload({
        title: "Spec",
        body: "v2",
        baseBody: "v1",
        workspaceId: "ws-1",
      });

      expect(payload.workspaceId).toBe("ws-1");
      expect(payload.baseBody).toBe("v1");
    });
  });
});
