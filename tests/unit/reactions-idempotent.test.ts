import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  membership: { findUnique: vi.fn(async () => ({ role: "MEMBER", guestProjectIds: [], user: { disabled: false } })) },
  comment: { findFirst: vi.fn() },
  commentReaction: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    delete: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import { setReaction } from "@/lib/services/surface";

const comment = { id: "c1", issueId: "i1" };

beforeEach(() => {
  vi.clearAllMocks();
  db.comment.findFirst.mockResolvedValue(comment);
  db.commentReaction.findMany.mockResolvedValue([]);
  db.commentReaction.create.mockResolvedValue({});
  db.commentReaction.delete.mockResolvedValue({});
});

/**
 * The offline outbox replays ops after crashes; a replayed blind toggle would remove a
 * reaction the user just added. `setReaction` is the idempotent state-based path.
 */
describe("setReaction (idempotent)", () => {
  it("active=true adds once and is a no-op when already present", async () => {
    db.commentReaction.findFirst.mockResolvedValueOnce(null);

    await expect(setReaction("t1", "c1", "u1", "🎉", true)).resolves.toEqual({
      on: true,
    });
    expect(db.commentReaction.create).toHaveBeenCalledTimes(1);

    db.commentReaction.findFirst.mockResolvedValueOnce({ id: "r1" });
    await expect(setReaction("t1", "c1", "u1", "🎉", true)).resolves.toEqual({
      on: true,
    });
    expect(db.commentReaction.create).toHaveBeenCalledTimes(1); // still once
  });

  it("active=false removes once and is a no-op when absent", async () => {
    db.commentReaction.findFirst.mockResolvedValueOnce({ id: "r1" });

    await expect(setReaction("t1", "c1", "u1", "🎉", false)).resolves.toEqual({
      on: false,
    });
    expect(db.commentReaction.delete).toHaveBeenCalledTimes(1);

    db.commentReaction.findFirst.mockResolvedValueOnce(null);
    await expect(setReaction("t1", "c1", "u1", "🎉", false)).resolves.toEqual({
      on: false,
    });
    expect(db.commentReaction.delete).toHaveBeenCalledTimes(1); // still once
  });

  it("rejects non-emoji and foreign comments", async () => {
    await expect(
      setReaction("t1", "c1", "u1", "not-an-emoji", true),
    ).rejects.toMatchObject({ status: 400 });

    db.comment.findFirst.mockResolvedValueOnce(null);
    await expect(setReaction("t1", "c1", "u1", "🎉", true)).rejects.toMatchObject({
      status: 404,
    });
  });
});