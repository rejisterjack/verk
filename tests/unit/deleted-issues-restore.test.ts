import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const rows = () => ({ createMany: vi.fn() });

  return {
    // Relations come back only while the issue on the other side still exists.
    issue: {
      findFirst: vi.fn(),
      findMany: vi.fn(async () => [{ id: "i2" }, { id: "i3" }]),
      create: vi.fn(),
      updateMany: vi.fn(async () => ({ count: 0 })),
    },
    issueDeletion: { findUnique: vi.fn(), delete: vi.fn() },
    issueReader:rows(),
    // Subscriptions come back only for people who are still on the team.
    membership: { findMany: vi.fn(async () => [{ userId: "u2" }]) },
    user: { findMany: vi.fn(async ({ where }: { where: { id: { in: string[] } } }) => where.id.in.map((id) => ({ id }))) },
    workflowStatus: { findMany: vi.fn(async () => []) },
    // The restore keeps a label only while the label itself still exists.
  label: { findMany: vi.fn(async () => [{ id: "l1", teamId: "t1" }]) },
    release: { findMany: vi.fn(async () => []) },
    document: { findMany: vi.fn(async () => []) },
    phase: { findMany: vi.fn(async () => []) },
    projectPhase: { findMany: vi.fn(async () => []) },
    cycle: { findFirst: vi.fn(async () => null) },
    project: { findFirst: vi.fn(async () => null) },
    issueLabel: rows(),
    comment: rows(),
    commentReaction: rows(),
    attachment: rows(),
    issueLink: rows(),
    issueRelation: rows(),
    issueSubscription: rows(),
    issueRelease: rows(),
    customerRequest: rows(),
    documentLink: rows(),
    phaseRequirement: rows(),
    issueActivity: rows(),
    issueStateHistory: rows(),
    $transaction: vi.fn(),
  };
});

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/surface", () => ({ recordActivity: vi.fn() }));
vi.mock("@/lib/services/webhooks", () => ({
  dispatchWebhooks: vi.fn(),
  WEBHOOK_EVENTS: [],
}));

import {
  DELETED_RETENTION_DAYS,
  restoreDeletedIssue,
} from "@/lib/services/issues";

/** Restoring a deleted issue brings it back from its snapshot: all of it, or none of it. */

const AT = "2026-01-02T03:04:05.000Z";

/** What a restore reads back: the rows a deletion kept, as plain JSON. */
const SNAPSHOT = {
  version: 1,
  issue: {
    id: "i1", teamId: "t1", number: 7, title: "Fix login", status: "TODO", revision: 3,
    creatorId: "u1", createdAt: AT, updatedAt: AT, archivedAt: null, archivedById: null,
  },
  labels: [{ id: "il1", issueId: "i1", labelId: "l1" }],
  comments: [
    {
      id: "c1", issueId: "i1", body: "Same here", authorId: "u2", parentId: null,
      reactions: [{ id: "r1", commentId: "c1", userId: "u3", emoji: "👍" }],
    },
  ],
  attachments: [{ id: "a1", issueId: "i1", name: "spec.png", size: 3 }],
  links: [],
  relationsFrom: [{ id: "rel1", issueId: "i1", toIssueId: "i2", type: "blockedBy" }],
  // A relation to this issue from i3: i3 blocks it.
  relationsTo: [{ id: "rel2", issueId: "i3", fromIssueId: "i3", type: "blocks" }],
  subscriptions: [{ id: "s1", issueId: "i1", userId: "u2" }],
  releases: [],
  requests: [],
  documentLinks: [],
  phaseRequirements: [],
  activities: [],
  stateHistory: [{ id: "h1", sourceId: "span1", issueId: "i1", name: "Review", type: "started", startedAt: AT }],
  children: ["child1"],
};

const deletion = (extra: Record<string, unknown> = {}) => ({
  issueId: "i1",
  teamId: "t1",
  deletedAt: new Date("2026-06-01T00:00:00.000Z"),
  deletedById: "u9",
  wasArchived: false,
  purgedAt: null,
  snapshot: SNAPSHOT,
  ...extra,
});

/** Fourteen days after the deletion: comfortably inside the recovery window. */
const NOW = new Date("2026-06-15T00:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const WINDOW_END = new Date(
  deletion().deletedAt.getTime() + DELETED_RETENTION_DAYS * DAY_MS,
);

beforeEach(() => {
  vi.clearAllMocks();
  db.$transaction.mockImplementation(async (run: (tx: typeof db) => unknown) => run(db));
  db.issueDeletion.findUnique.mockResolvedValue(deletion());
  db.issue.findFirst.mockResolvedValue({ id: "i1" });
  // The defaults `clearAllMocks` wiped: what a restore needs to still exist.
  db.issue.findMany.mockResolvedValue([{ id: "i2" }, { id: "i3" }]);
  db.membership.findMany.mockResolvedValue([{ userId: "u2" }]);
  db.label.findMany.mockResolvedValue([{ id: "l1", teamId: "t1" }]);
});

describe("restoreDeletedIssue", () => {
  it("only reinstates readers who still belong to this team",async()=>{
    db.issueDeletion.findUnique.mockResolvedValue(deletion({snapshot:{...SNAPSHOT,readers:[{userId:"active"},{userId:"left"}]}}));
    db.membership.findMany.mockResolvedValue([{userId:"active"}]);
    await restoreDeletedIssue("t1","i1","ADMIN","u9",NOW);
    expect(db.issueReader.createMany).toHaveBeenCalledWith({data:[{userId:"active",issueId:"i1"}]});
    expect(db.membership.findMany.mock.calls[0][0].where.teamId).toBe("t1");
  });
  it("brings the issue back as it was, with everything that left with it", async () => {
    const issue = await restoreDeletedIssue("t1", "i1", "ADMIN", "u9", NOW);
    const data = db.issue.create.mock.calls[0]![0].data;

    expect(data).toMatchObject({
      id: "i1", number: 7, title: "Fix login", createdAt: AT, archivedAt: null, revision: 4,
    });
    // It changed now: that is what carries it back to every offline cache.
    expect(data.updatedAt).toEqual(NOW);
    expect(db.issueStateHistory.createMany).toHaveBeenCalledWith({ data: SNAPSHOT.stateHistory });
    expect(db.issueLabel.createMany).toHaveBeenCalledWith({ data: SNAPSHOT.labels });
    const written = db.comment.createMany.mock.calls[0]![0].data;

    expect(written[0]).toMatchObject({ id: "c1", body: "Same here" });
    expect(written[0]).not.toHaveProperty("reactions");
    expect(db.commentReaction.createMany).toHaveBeenCalledWith({
      data: SNAPSHOT.comments[0].reactions,
    });
    expect(db.attachment.createMany).toHaveBeenCalledWith({ data: SNAPSHOT.attachments });
    expect(db.issueRelation.createMany).toHaveBeenCalledWith({
      data: [SNAPSHOT.relationsFrom[0], SNAPSHOT.relationsTo[0]],
    });
    expect(db.issueSubscription.createMany).toHaveBeenCalledWith({ data: SNAPSHOT.subscriptions });
    // Sub-issues get their parent back, unless they were given another one meanwhile.
    expect(db.issue.updateMany).toHaveBeenCalledWith({
      where: { id: { in: ["child1"] }, teamId: "t1", parentId: null },
      // The children changed, so their revision moves for every copy of them.
      data: { parentId: "i1", revision: { increment: 1 } },
    });
    // The tombstone said the issue is gone; it must not say so again.
    expect(db.issueDeletion.delete).toHaveBeenCalledWith({ where: { issueId: "i1" } });
    expect(issue).toEqual({ id: "i1" });
  });

  it("returns an issue to the archive it was deleted from", async () => {
    db.issueDeletion.findUnique.mockResolvedValue(
      deletion({
        wasArchived: true,
        snapshot: { ...SNAPSHOT, issue: { ...SNAPSHOT.issue, archivedAt: AT } },
      }),
    );

    await restoreDeletedIssue("t1", "i1", "ADMIN", "u9", NOW);

    expect(db.issue.create.mock.calls[0]![0].data.archivedAt).toBe(AT);
  });

  it("lets whoever deleted it restore it, and nobody else below admin", async () => {
    await restoreDeletedIssue("t1", "i1", "MEMBER", "u9", NOW);

    db.$transaction.mockClear();
    await expect(restoreDeletedIssue("t1", "i1", "MEMBER", "u7", NOW)).rejects.toThrow(
      /whoever deleted/,
    );
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("404s on an issue from another team", async () => {
    db.issueDeletion.findUnique.mockResolvedValue(deletion({ teamId: "t2" }));

    await expect(restoreDeletedIssue("t1", "i1", "ADMIN", "u9", NOW)).rejects.toThrow(/not found/i);
  });

  it("refuses a deletion the purge already emptied", async () => {
    db.issueDeletion.findUnique.mockResolvedValue(
      deletion({ purgedAt: new Date("2026-07-02T00:00:00.000Z") }),
    );

    await expect(restoreDeletedIssue("t1", "i1", "ADMIN", "u9", NOW)).rejects.toThrow(/too long ago/);
    expect(db.issue.create).not.toHaveBeenCalled();
  });

  it("holds the recovery window itself, before, on and after its last instant", async () => {
    // AT-05's boundary: the nightly purge has not run, so the snapshot is still there.
    const lastInstant = new Date(WINDOW_END.getTime() - 1);

    await restoreDeletedIssue("t1", "i1", "ADMIN", "u9", lastInstant);

    expect(db.issue.create).toHaveBeenCalledTimes(1);

    for (const at of [WINDOW_END, new Date(WINDOW_END.getTime() + 1)]) {
      db.issue.create.mockClear();
      await expect(restoreDeletedIssue("t1", "i1", "ADMIN", "u9", at)).rejects.toThrow(
        /too long ago/,
      );
    }

    // The tombstone is left as it was, for the purge to drop.
    expect(db.issue.create).not.toHaveBeenCalled();
    expect(db.issueDeletion.delete).toHaveBeenCalledTimes(1);
  });
});