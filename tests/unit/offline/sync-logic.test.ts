import { describe, expect, it } from "vitest";

import {
  mergeDocumentSave,
  orderOutboxOps,
  queuedOpSuperseded,
  reduceConflict,
  remapOutboxIssueIds,
  shouldBlockIssueChain,
} from "@/lib/offline/sync-logic";
import { isTmpIssueId, newTmpIssueId } from "@/lib/offline/ids";

describe("outbox ordering", () => {
  it("keeps FIFO by createdAt and causality within an issue", () => {
    const ops = orderOutboxOps([
      { issueId: "a", createdAt: 30, status: "queued" as const },
      { issueId: "b", createdAt: 10, status: "queued" as const },
      { issueId: "a", createdAt: 20, status: "queued" as const },
    ]);

    expect(ops.map((o) => o.createdAt)).toEqual([10, 20, 30]);
  });
});

describe("tmp id remap", () => {
  it("rewrites later outbox rows from tmp to server id", () => {
    const tmp = "tmp_abc";
    const remapped = remapOutboxIssueIds(
      [
        { issueId: tmp, op: "create" },
        { issueId: tmp, op: "update" },
        { issueId: "other", op: "update" },
      ],
      tmp,
      "clxyz",
    );

    expect(remapped.map((o) => o.issueId)).toEqual(["clxyz", "clxyz", "other"]);
  });

  it("detects provisional ids", () => {
    expect(isTmpIssueId(newTmpIssueId())).toBe(true);
    expect(isTmpIssueId("clabcdefghij")).toBe(false);
  });
});

describe("revision conflict reducer", () => {
  it("keeps server fields when choosing server", () => {
    const result = reduceConflict(
      { title: "Server", description: "S", revision: 3 },
      { title: "Mine", description: "M" },
      "keep_server",
    );

    expect(result).toMatchObject({
      title: "Server",
      description: "S",
      revision: 3,
      dropLocal: true,
    });
  });

  it("keeps mine with server revision base when choosing mine", () => {
    const result = reduceConflict(
      { title: "Server", description: "S", revision: 3 },
      { title: "Mine", description: "M" },
      "keep_mine",
    );

    expect(result).toMatchObject({
      title: "Mine",
      description: "M",
      revision: 3,
      dropLocal: false,
    });
  });

  it("blocks exhausted issue chains", () => {
    expect(shouldBlockIssueChain({ status: "failed", attempts: 10 })).toBe(true);
    expect(shouldBlockIssueChain({ status: "queued", attempts: 2 })).toBe(false);
  });

  describe("Month 5 state-based op supersede", () => {
    it("subscription and subIssue are last-write-wins per target", () => {
      expect(
        queuedOpSuperseded(
          { op: "subscription", payload: { subscribed: true } },
          { op: "subscription", payload: { subscribed: false } },
        ),
      ).toBe(true);
      expect(
        queuedOpSuperseded(
          { op: "subIssue", payload: { parentId: "p1" } },
          { op: "subIssue", payload: { parentId: null } },
        ),
      ).toBe(true);
    });

    it("reactions only supersede the same comment+emoji; distinct emoji stay additive", () => {
      expect(
        queuedOpSuperseded(
          { op: "reaction", payload: { commentId: "c1", emoji: "🎉" } },
          { op: "reaction", payload: { commentId: "c1", emoji: "🎉" } },
        ),
      ).toBe(true);
      expect(
        queuedOpSuperseded(
          { op: "reaction", payload: { commentId: "c1", emoji: "🎉" } },
          { op: "reaction", payload: { commentId: "c1", emoji: "❤️" } },
        ),
      ).toBe(false);
      expect(
        queuedOpSuperseded(
          { op: "reaction", payload: { commentId: "c1", emoji: "🎉" } },
          { op: "reaction", payload: { commentId: "c2", emoji: "🎉" } },
        ),
      ).toBe(false);
    });

    it("relations supersede only the same target issue and type", () => {
      expect(
        queuedOpSuperseded(
          { op: "relation", payload: { action: "add", type: "BLOCKS", toIssueId: "i2" } },
          { op: "relation", payload: { action: "remove", type: "BLOCKS", toIssueId: "i2" } },
        ),
      ).toBe(true);
      expect(
        queuedOpSuperseded(
          { op: "relation", payload: { action: "add", type: "BLOCKS", toIssueId: "i2" } },
          { op: "relation", payload: { action: "add", type: "RELATED", toIssueId: "i2" } },
        ),
      ).toBe(false);
    });

    it("documentSave supersedes per document and keeps the ORIGINAL baseBody", () => {
      expect(queuedOpSuperseded(
        { op: "documentSave", payload: {} },
        { op: "documentSave", payload: {} },
      )).toBe(true);

      // The user edited from "A", saved offline ("A→B"), then edited again from "B"
      // ("B→C") while still offline. The server must merge "C" against "A" — what the
      // user actually started from — not "B", or a concurrent change between A and B
      // would be silently accepted as the base.
      const merged = mergeDocumentSave(
        { payload: { baseBody: "A" } },
        { payload: { body: "C", baseBody: "B" } },
      );

      expect(merged).toEqual({ body: "C", baseBody: "A" });
      // A chain that started from nothing (new document) keeps null.
      expect(
        mergeDocumentSave(
          { payload: { baseBody: null } },
          { payload: { body: "C", baseBody: "B" } },
        ),
      ).toEqual({ body: "C", baseBody: "B" });
    });

    it("never supersedes across op kinds", () => {
      expect(
        queuedOpSuperseded(
          { op: "update", payload: {} },
          { op: "subscription", payload: {} },
        ),
      ).toBe(false);
    });
  });
});
