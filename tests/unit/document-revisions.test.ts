import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const state = {
    documents: [] as Record<string, unknown>[],
    revisions: [] as Record<string, unknown>[],
    links: [] as Record<string, unknown>[],
  };
  const applyUpdate = (row: Record<string, unknown>, data: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(data)) {
      if (value && typeof value === "object" && "increment" in value) {
        row[key] = Number(row[key] ?? 0) + (value as { increment: number }).increment;
      } else {
        row[key] = value;
      }
    }
  };

  return {
    state,
    // The save path runs inside prisma.$transaction; the fake hands the same object to
    // the callback so tx.* calls hit the same in-memory state.
    $transaction: vi.fn(async (fn: (tx: typeof db) => Promise<unknown>) => fn(db)),
    document: {
      findFirst: vi.fn(
        async ({ where }: { where: { id: string; teamId: string } }) =>
          state.documents.find(
            (d) => d.id === where.id && d.teamId === where.teamId,
          ) ?? null,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: "doc-1", currentRevisionId: null, ...data };

        state.documents.push(row);

        return row;
      }),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
          const row = state.documents.find((d) => d.id === where.id)!;

          applyUpdate(row, data);

          return row;
        },
      ),
    },
    documentRevision: {
      aggregate: vi.fn(async () => ({
        _max: {
          revisionNumber: state.revisions.length
            ? Math.max(...state.revisions.map((r) => Number(r.revisionNumber)))
            : null,
        },
      })),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `rev-${state.revisions.length + 1}`, ...data };

        state.revisions.push(row);

        return row;
      }),
      findMany: vi.fn(async ({ skip }: { skip?: number }) =>
        [...state.revisions]
          .sort((a, b) => Number(b.revisionNumber) - Number(a.revisionNumber))
          .slice(skip ?? 0)
          .map((r) => ({ id: r.id })),
      ),
      deleteMany: vi.fn(
        async ({ where }: { where: { id: { in: string[] } } }) => {
          const before = state.revisions.length;

          state.revisions = state.revisions.filter(
            (r) => !where.id.in.includes(String(r.id)),
          );

          return { count: before - state.revisions.length };
        },
      ),
    },
    documentLink: {
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.links.find(
            (l) =>
              l.documentId === where.documentId &&
              (where.projectId !== undefined
                ? l.projectId === where.projectId
                : l.initiativeId === where.initiativeId),
          ) ?? null,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `link-${state.links.length + 1}`, ...data };

        state.links.push(row);

        return row;
      }),
      deleteMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) => {
        const before = state.links.length;

        state.links = state.links.filter(
          (l) => !(l.documentId === where.documentId && l.kind === where.kind),
        );

        return { count: before - state.links.length };
      }),
    },
  };
});

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/search-index", () => ({
  indexSearchDocument: vi.fn(async () => undefined),
  removeSearchDocument: vi.fn(async () => undefined),
}));

import { saveDocument } from "@/lib/services/surface";
import { sha256 } from "@/lib/utils";

beforeEach(() => {
  db.state.documents.length = 0;
  db.state.revisions.length = 0;
  db.state.links.length = 0;
});

describe("saveDocument revisions", () => {
  it("records the first save as hashed revision 1 and points the page at it", async () => {
    const doc = await saveDocument("team-1", "user-1", {
      title: "Brief",
      body: "# Hello",
    });

    expect(db.state.revisions).toHaveLength(1);
    expect(db.state.revisions[0]).toMatchObject({
      revisionNumber: 1,
      kind: "AUTOSAVE",
      changeSource: "WEB",
      contentHash: await sha256("# Hello"),
    });
    expect(doc.revision).toBe(1);
    expect(doc.currentRevisionId).toBe("rev-1");
  });

  it("appends numbered revisions on content changes and bumps the page revision", async () => {
    await saveDocument("team-1", "user-1", { title: "Brief", body: "one" });
    const doc = await saveDocument(
      "team-1",
      "user-1",
      { title: "Brief", body: "two" },
      "doc-1",
    );

    expect(db.state.revisions).toHaveLength(2);
    expect(db.state.revisions[1]).toMatchObject({
      revisionNumber: 2,
      body: "two",
      contentHash: await sha256("two"),
    });
    expect(doc.revision).toBe(2);
    expect(doc.currentRevisionId).toBe("rev-2");
  });

  it("does not add a revision when nothing changed", async () => {
    await saveDocument("team-1", "user-1", { title: "Brief", body: "same" });
    await saveDocument(
      "team-1",
      "user-1",
      { title: "Brief", body: "same" },
      "doc-1",
    );

    expect(db.state.revisions).toHaveLength(1);
  });

  it("records restores as RESTORE revisions with a summary", async () => {
    await saveDocument("team-1", "user-1", { title: "Brief", body: "one" });
    await saveDocument(
      "team-1",
      "user-1",
      { title: "Brief", body: "back to one" },
      "doc-1",
      { kind: "RESTORE", source: "RESTORE", summary: "Restored revision #1" },
    );

    expect(db.state.revisions[1]).toMatchObject({
      kind: "RESTORE",
      changeSource: "RESTORE",
      changeSummary: "Restored revision #1",
    });
  });
});

describe("saveDocument link dual-write", () => {
  const P1 = "cprojektp1000001p2h8v2w4m7n";
  const P2 = "cprojektp2000002p2h8v2w4m7n";

  it("creates a DocumentLink for a scalar project association", async () => {
    await saveDocument("team-1", "user-1", {
      title: "Brief",
      body: "",
      projectId: P1,
    });

    expect(db.state.links).toHaveLength(1);
    expect(db.state.links[0]).toMatchObject({
      documentId: "doc-1",
      kind: "PROJECT",
      projectId: P1,
    });
  });

  it("removes the link when the scalar is cleared and re-adds when set again", async () => {
    await saveDocument("team-1", "user-1", {
      title: "B",
      body: "",
      projectId: P1,
    });
    await saveDocument(
      "team-1",
      "user-1",
      { title: "B", body: "", projectId: null },
      "doc-1",
    );

    expect(db.state.links).toHaveLength(0);

    await saveDocument(
      "team-1",
      "user-1",
      { title: "B", body: "", projectId: P2 },
      "doc-1",
    );

    expect(db.state.links).toHaveLength(1);
    expect(db.state.links[0]).toMatchObject({ projectId: P2 });
  });
});

describe("approved pages keep their approved revision", () => {
  it("editing an approved page returns the working copy to DRAFT and retains approvedRevisionId", async () => {
    db.state.documents.push({
      id: "doc-1",
      teamId: "team-1",
      title: "Runbook",
      body: "the approved body",
      currentRevisionId: "rev-approved",
      approvedRevisionId: "rev-approved",
      lifecycle: "APPROVED",
      revision: 4,
    });

    const doc = await saveDocument(
      "team-1",
      "user-1",
      { title: "Runbook", body: "a draft edit on top" },
      "doc-1",
    );

    expect(doc.lifecycle).toBe("DRAFT");
    expect(doc.approvedRevisionId).toBe("rev-approved");
    expect(doc.currentRevisionId).not.toBe("rev-approved");
  });

  it("leaves other lifecycles alone on edit", async () => {
    db.state.documents.push({
      id: "doc-1",
      teamId: "team-1",
      title: "Runbook",
      body: "one",
      currentRevisionId: "rev-1",
      lifecycle: "IN_REVIEW",
      revision: 1,
    });

    const doc = await saveDocument(
      "team-1",
      "user-1",
      { title: "Runbook", body: "two" },
      "doc-1",
    );

    expect(doc.lifecycle).toBe("IN_REVIEW");
  });

  it("keeps APPROVED when a save changes nothing", async () => {
    db.state.documents.push({
      id: "doc-1",
      teamId: "team-1",
      title: "Runbook",
      body: "same body",
      currentRevisionId: "rev-approved",
      approvedRevisionId: "rev-approved",
      lifecycle: "APPROVED",
      revision: 2,
    });

    const doc = await saveDocument(
      "team-1",
      "user-1",
      { title: "Runbook", body: "same body" },
      "doc-1",
    );

    expect(doc.lifecycle).toBe("APPROVED");
  });
});

