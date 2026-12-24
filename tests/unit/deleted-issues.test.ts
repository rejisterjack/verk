import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  issue: { findFirst: vi.fn(), deleteMany: vi.fn(), findMany: vi.fn() },
  issueDeletion: { upsert: vi.fn() },
  customerRequest: { updateMany: vi.fn(async () => ({ count: 0 })) },
  team: { findUnique: vi.fn(async () => ({ workspaceId: "ws1" })) },
  membership: {
    findUnique: vi.fn(async () => ({ role: "MEMBER", guestProjectIds: [], user: { disabled: false } })),
    findMany: vi.fn(async () => []),
  },
  $transaction: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/surface", () => ({ recordActivity: vi.fn() }));
vi.mock("@/lib/services/webhooks", () => ({
  dispatchWebhooks: vi.fn(),
  WEBHOOK_EVENTS: [],
}));

import { DELETED_ISSUE_INCLUDE, deleteIssue } from "@/lib/services/issues";

/**
 * Deleting an issue keeps a snapshot for the recovery window, so it can be brought back as it
 * was. An archive is a different thing altogether: it is kept until somebody deletes it.
 */

const AT = "2026-01-02T03:04:05.000Z";

/** An issue with one of everything that leaves with it. */
const ROW = {
  id: "i1",
  teamId: "t1",
  number: 7,
  title: "Fix login",
  description: "Sign-in fails",
  status: "TODO",
  revision: 3,
  creatorId: "u1",
  archivedAt: null,
  archivedById: null,
  createdAt: new Date(AT),
  updatedAt: new Date(AT),
  labels: [{ id: "il1", issueId: "i1", labelId: "l1" }],
  comments: [
    {
      id: "c1",
      issueId: "i1",
      body: "Same here",
      authorId: "u2",
      parentId: null,
      reactions: [{ id: "r1", commentId: "c1", userId: "u3", emoji: "👍" }],
    },
  ],
  attachments: [{ id: "a1", issueId: "i1", name: "spec.png", size: 3 }],
  links: [{ id: "k1", issueId: "i1", url: "https://example.com" }],
  relationsFrom: [{ id: "rel1", issueId: "i1", relatedIssueId: "i2", type: "blockedBy" }],
  relationsTo: [{ id: "rel2", issueId: "i3", relatedIssueId: "i1", type: "blocks" }],
  subscriptions: [{ id: "s1", issueId: "i1", userId: "u2" }],
  releases: [],
  requests: [],
  documentLinks: [],
  phaseRequirements: [],
  activities: [],
  readers:[{issueId:"i1",userId:"u5"}],
  reminders:[],recurrence:null,
  stateHistory: [{ id: "h1", sourceId: "span1", issueId: "i1", name: "Review", type: "started", startedAt: AT }],
  children: [{ id: "child1" }],
};

beforeEach(() => {
  vi.clearAllMocks();
  // The transaction hands its callback the same mocked client.
  db.$transaction.mockImplementation(async (run: (tx: typeof db) => unknown) => run(db));
  db.issue.findFirst.mockResolvedValue(ROW);
  db.issue.deleteMany.mockResolvedValue({ count: 1 });
});

describe("the deletion snapshot", () => {
  it("covers every row that leaves with an issue and should come back", () => {
    // A relation added to `Issue` that must survive deletion belongs in this list.
    expect(Object.keys(DELETED_ISSUE_INCLUDE).sort()).toEqual([
      "activities",
      "attachments",
      "children",
      "comments",
      "documentLinks",
      "labels",
      "links",
      "phaseRequirements",
      // The issue's former identifiers, so a link by an old number still works.
      "previousNumbers",
      "readers",
      "recurrence",
      "relationsFrom",
      "relationsTo",
      "releases",
      "reminders",
      "requests",
      "stateHistory",
      "subscriptions",
    ]);
  });
});

describe("deleteIssue", () => {
  it("keeps everything a restore needs, and who deleted it", async () => {
    await deleteIssue("t1", "i1", "ADMIN", "u9");

    const { create, update } = db.issueDeletion.upsert.mock.calls[0]![0];
    const snapshot = create.snapshot;

    // The issue is read with everything it owns before it goes.
    expect(db.issue.findFirst.mock.calls[1]![0].include).toBe(DELETED_ISSUE_INCLUDE);
    expect(create).toMatchObject({
      issueId: "i1",
      teamId: "t1",
      deletedById: "u9",
      wasArchived: false,
    });
    expect(snapshot.version).toBe(1);
    // Its own columns as plain data, without the rows that are kept beside them.
    expect(snapshot.issue).toMatchObject({ id: "i1", number: 7, title: "Fix login", createdAt: AT });
    expect(snapshot.issue).not.toHaveProperty("comments");
    expect(snapshot.stateHistory).toEqual(ROW.stateHistory);
    expect(snapshot.readers).toEqual(ROW.readers);
    expect(snapshot.labels).toEqual(ROW.labels);
    expect(snapshot.comments[0].reactions).toEqual(ROW.comments[0].reactions);
    expect(snapshot.relationsTo).toEqual(ROW.relationsTo);
    expect(snapshot.children).toEqual(["child1"]);
    // A tombstone left by an earlier deletion of the same id is made restorable again.
    expect(update.purgedAt).toBeNull();
    expect(update.snapshot.version).toBe(1);
  });

  it("records an archived issue as archived, so a restore returns it to the archive", async () => {
    db.issue.findFirst.mockResolvedValue({
      ...ROW,
      archivedAt: new Date(AT),
      archivedById: "u4",
    });

    await deleteIssue("t1", "i1", "ADMIN", "u9");

    const { create } = db.issueDeletion.upsert.mock.calls[0]![0];

    expect(create.wasArchived).toBe(true);
    expect(create.snapshot.issue.archivedAt).toBe(AT);
    expect(create.snapshot.issue.archivedById).toBe("u4");
  });

  it("still refuses a revision it was not given, before anything is kept", async () => {
    db.issue.deleteMany.mockResolvedValue({ count: 0 });

    await expect(deleteIssue("t1", "i1", "ADMIN", "u9", undefined, '"3"')).rejects.toThrow(
      /revision/,
    );
    expect(db.issueDeletion.upsert).not.toHaveBeenCalled();
  });

  it("reads nothing to keep for a guest or somebody else's issue", async () => {
    await expect(deleteIssue("t1", "i1", "MEMBER", "u7")).rejects.toThrow(/delete/);
    expect(db.$transaction).not.toHaveBeenCalled();
  });
});