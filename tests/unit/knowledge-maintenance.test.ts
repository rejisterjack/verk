import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const state = {
    overdue: [] as Array<Record<string, unknown>>,
    notifications: [] as Array<Record<string, unknown>>,
    seenEvents: new Set<string>(),
    revisions: new Map<string, Array<Record<string, unknown>>>(),
    documents: new Map<string, Record<string, unknown>>(),
    reviews: new Map<string, Array<{ revisionId: string }>>(),
    deletedIds: [] as string[],
    updatedJobs: [] as Array<Record<string, unknown>>,
  };

  return {
    state,
    document: {
      findMany: vi.fn(async () => state.overdue),
      findUnique: vi.fn(
        async ({ where }: { where: { id: string } }) =>
          state.documents.get(where.id) ?? null,
      ),
    },
    notification: {
      count: vi.fn(
        async ({ where }: { where: { userId: string; title: string } }) =>
          state.notifications.filter(
            (n) => n.userId === where.userId && n.title === where.title,
          ).length,
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.notifications.push(data);

        return data;
      }),
    },
    domainEvent: {
      findFirst: vi.fn(
        async ({ where }: { where: { type: string; resourceId: string } }) =>
          state.seenEvents.has(`${where.type}:${where.resourceId}`)
            ? { id: "evt" }
            : null,
      ),
    },
    documentRevision: {
      findMany: vi.fn(
        async ({
          where,
          distinct,
        }: {
          where: { documentId?: string; createdAt?: { lt: Date } };
          distinct?: string[];
        }) => {
          if (distinct) {
            const docs = new Set<string>();

            for (const [documentId, rows] of state.revisions) {
              if (
                rows.some(
                  (row) =>
                    row.kind === "AUTOSAVE" &&
                    row.createdAt < (where.createdAt?.lt ?? new Date(0)),
                )
              ) {
                docs.add(documentId);
              }
            }

            return [...docs].map((documentId) => ({ documentId }));
          }

          return state.revisions.get(where.documentId!) ?? [];
        },
      ),
      deleteMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => {
        state.deletedIds.push(...where.id.in);

        return { count: where.id.in.length };
      }),
    },
    documentReview: {
      findMany: vi.fn(
        async ({ where }: { where: { documentId: string } }) =>
          state.reviews.get(where.documentId) ?? [],
      ),
    },
    backgroundJob: {
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.updatedJobs.push(data);

        return {};
      }),
    },
    knowledgeSpace: { findUnique: vi.fn(async () => ({ name: "Specs" })) },
    team: { findFirst: vi.fn(async () => ({ id: "team-1" })) },
  };
});

const events = vi.hoisted(() => ({ noteKnowledgeEvent: vi.fn(async () => {}) }));
const blob = vi.hoisted(() => ({
  put: vi.fn(async () => ({ url: "https://blob.local/export.zip" })),
}));
const knowledgeExport = vi.hoisted(() => ({
  exportSpaceMarkdown: vi.fn(async () => new Uint8Array([1, 2, 3])),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/knowledge-events", () => events);
vi.mock("@vercel/blob", () => blob);
vi.mock("@/lib/services/knowledge-export", () => knowledgeExport);

import {
  compactRevisions,
  detectStalePages,
  exportSpaceJob,
  sendReviewReminders,
} from "@/lib/services/knowledge-maintenance";

const NOW = new Date("2026-01-10T12:00:00Z");
const OLD = new Date("2026-01-01T00:00:00Z");
const FRESH = new Date("2026-01-08T00:00:00Z");

beforeEach(() => {
  db.state.overdue = [];
  db.state.notifications = [];
  db.state.seenEvents = new Set();
  db.state.revisions = new Map();
  db.state.documents = new Map();
  db.state.reviews = new Map();
  db.state.deletedIds = [];
  db.state.updatedJobs = [];
  events.noteKnowledgeEvent.mockClear();
  blob.put.mockClear();
});

describe("sendReviewReminders", () => {
  it("notifies an overdue page's owner once per day", async () => {
    db.state.overdue = [
      { id: "p1", title: "Runbook", teamId: "t1", ownerId: "u1" },
    ];

    const first = await sendReviewReminders(NOW);

    expect(first).toEqual({ notified: 1, scanned: 1 });
    expect(db.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "u1",
        teamId: "t1",
        title: "Review overdue: Runbook",
      }),
    });

    // Same day: the existing notification suppresses a duplicate.
    const second = await sendReviewReminders(NOW);

    expect(second.notified).toBe(0);
  });
});

describe("detectStalePages", () => {
  it("emits one overdue event per page per day", async () => {
    db.state.overdue = [{ id: "p1", teamId: "t1", reviewDueAt: OLD }];

    const first = await detectStalePages(NOW);

    expect(first.marked).toBe(1);
    expect(events.noteKnowledgeEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "knowledge.review.overdue",
        pageId: "p1",
      }),
    );

    db.state.seenEvents.add("knowledge.review.overdue:p1");

    const second = await detectStalePages(NOW);

    expect(second.marked).toBe(0);
  });
});

describe("compactRevisions", () => {
  it("removes only old byte-duplicate autosaves and honors pins", async () => {
    db.state.revisions.set("doc-1", [
      { id: "r5", kind: "AUTOSAVE", contentHash: "A", createdAt: FRESH },
      { id: "r4", kind: "AUTOSAVE", contentHash: "B", createdAt: FRESH },
      { id: "r3", kind: "AUTOSAVE", contentHash: "A", createdAt: OLD },
      { id: "r2", kind: "AUTOSAVE", contentHash: "C", createdAt: OLD },
      { id: "r1", kind: "AUTOSAVE", contentHash: "B", createdAt: OLD },
    ]);
    db.state.documents.set("doc-1", {
      currentRevisionId: "r5",
      approvedRevisionId: "r1",
    });
    db.state.reviews.set("doc-1", []);

    const result = await compactRevisions(NOW);

    // r3 is an old duplicate of r5 → removed. r2 is old but unique → kept.
    // r1 is an old duplicate of r4 but pinned as approved → kept.
    expect(db.state.deletedIds).toEqual(["r3"]);
    expect(result.removed).toBe(1);
  });
});

describe("exportSpaceJob", () => {
  const originalToken = process.env.BLOB_READ_WRITE_TOKEN;

  afterEach(() => {
    if (originalToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
    else process.env.BLOB_READ_WRITE_TOKEN = originalToken;
  });

  it("stores the zip, records the blob url on the job, and notifies", async () => {
    process.env.BLOB_READ_WRITE_TOKEN = "blob-token";

    const result = await exportSpaceJob({
      jobId: "job-1",
      spaceId: "space-1",
      workspaceId: "ws-1",
      pageIds: ["p1", "p2"],
      requestedById: "u1",
    });

    expect(blob.put).toHaveBeenCalledWith(
      "verk-exports/space-1/job-1.zip",
      expect.anything(),
      expect.objectContaining({ contentType: "application/zip" }),
    );
    expect(db.backgroundJob.update).toHaveBeenCalledWith({
      where: { id: "job-1" },
      data: {
        payload: expect.objectContaining({
          blobUrl: "https://blob.local/export.zip",
          pages: 2,
          requestedById: "u1",
        }),
      },
    });
    expect(db.notification.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        userId: "u1",
        title: "Knowledge export ready: Specs",
      }),
    });
    expect(events.noteKnowledgeEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        type: "knowledge.export.ready",
        spaceId: "space-1",
      }),
    );
    expect(result.pages).toBe(2);
  });

  it("refuses to run without blob storage configured", async () => {
    delete process.env.BLOB_READ_WRITE_TOKEN;

    await expect(
      exportSpaceJob({
        jobId: "job-2",
        spaceId: "space-1",
        workspaceId: "ws-1",
        pageIds: [],
        requestedById: "u1",
      }),
    ).rejects.toThrow(/BLOB_READ_WRITE_TOKEN/);
  });
});