import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  trackedSession: {
    create: vi.fn(),
    findFirst: vi.fn(),
    findMany: vi.fn(),
    updateMany: vi.fn(),
    deleteMany: vi.fn(),
  },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import {
  createTrackedSession,
  isSessionActive,
  listActiveSessions,
  parseUserAgent,
  pruneTrackedSessions,
  revokeAllSessions,
  revokeSession,
  touchTrackedSession,
} from "@/lib/services/sessions";

beforeEach(() => {
  vi.clearAllMocks();
  db.trackedSession.create.mockImplementation(async ({ data }) => ({
    id: "sess-1",
    ...data,
  }));
  db.trackedSession.updateMany.mockResolvedValue({ count: 1 });
  db.trackedSession.deleteMany.mockResolvedValue({ count: 0 });
});

describe("parseUserAgent", () => {
  it("recognises the common browsers and operating systems", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
      ),
    ).toEqual({ browser: "Chrome", os: "macOS", deviceType: "desktop" });

    expect(
      parseUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Firefox/133.0"),
    ).toEqual({ browser: "Firefox", os: "Windows", deviceType: "desktop" });
  });

  it("marks phones and tablets, and never throws on garbage", () => {
    expect(
      parseUserAgent(
        "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Safari/604.1",
      ).deviceType,
    ).toBe("mobile");
    expect(parseUserAgent("Mozilla/5.0 (iPad; CPU OS 17_0) Safari/604.1").deviceType).toBe(
      "tablet",
    );
    expect(parseUserAgent("")).toEqual({
      browser: "",
      os: "",
      deviceType: "desktop",
    });
  });
});

describe("createTrackedSession", () => {
  it("stores the device breakdown and an expiry matching the JWT lifetime", async () => {
    const row = await createTrackedSession({
      userId: "u1",
      userAgent: "Mozilla/5.0 (Macintosh) Chrome/131.0.0.0 Safari/537.36",
      ip: "203.0.113.7",
    });

    expect(row).toMatchObject({
      id: "sess-1",
      userId: "u1",
      browser: "Chrome",
      os: "macOS",
      deviceType: "desktop",
      ip: "203.0.113.7",
    });
    const data = db.trackedSession.create.mock.calls[0][0].data;

    expect(data.expiresAt.getTime() - Date.now()).toBeGreaterThan(29 * 86_400_000);
  });

  it("returns null instead of failing the sign-in when the write fails", async () => {
    db.trackedSession.create.mockRejectedValueOnce(new Error("db down"));

    await expect(
      createTrackedSession({ userId: "u1", userAgent: "", ip: "" }),
    ).resolves.toBeNull();
  });
});

describe("isSessionActive", () => {
  it("is true only for a live, unrevoked, unexpired row", async () => {
    db.trackedSession.findFirst.mockResolvedValueOnce({ id: "sess-1" });

    await expect(isSessionActive("sess-1")).resolves.toBe(true);
    expect(db.trackedSession.findFirst).toHaveBeenCalledWith({
      where: {
        id: "sess-1",
        revokedAt: null,
        expiresAt: { gt: expect.any(Date) },
      },
      select: { id: true },
    });

    db.trackedSession.findFirst.mockResolvedValueOnce(null);
    await expect(isSessionActive("revoked")).resolves.toBe(false);
  });
});

describe("revocation", () => {
  it("only revokes a session that belongs to the caller", async () => {
    db.trackedSession.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(revokeSession("u1", "someone-elses")).resolves.toBe(false);
    expect(db.trackedSession.updateMany).toHaveBeenCalledWith({
      where: { id: "someone-elses", userId: "u1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it("revokes every session but the kept one", async () => {
    db.trackedSession.updateMany.mockResolvedValueOnce({ count: 3 });

    await expect(revokeAllSessions("u1", "keep-me")).resolves.toBe(3);
    expect(db.trackedSession.updateMany).toHaveBeenCalledWith({
      where: { userId: "u1", revokedAt: null, NOT: { id: "keep-me" } },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it("revokes everything when nothing is kept", async () => {
    db.trackedSession.updateMany.mockResolvedValueOnce({ count: 2 });

    await expect(revokeAllSessions("u1")).resolves.toBe(2);
    expect(db.trackedSession.updateMany).toHaveBeenCalledWith({
      where: { userId: "u1", revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });
});

describe("listing and pruning", () => {
  it("lists only live sessions, newest activity first", async () => {
    db.trackedSession.findMany.mockResolvedValueOnce([{ id: "sess-1" }]);

    await expect(listActiveSessions("u1")).resolves.toEqual([{ id: "sess-1" }]);
    expect(db.trackedSession.findMany).toHaveBeenCalledWith({
      where: { userId: "u1", revokedAt: null, expiresAt: { gt: expect.any(Date) } },
      orderBy: { lastSeenAt: "desc" },
    });
  });

  it("touches lastSeenAt at most once per interval and never throws", async () => {
    db.trackedSession.updateMany.mockRejectedValueOnce(new Error("db down"));

    await expect(touchTrackedSession("sess-1")).resolves.toBeUndefined();
    expect(db.trackedSession.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ id: "sess-1", revokedAt: null }),
      }),
    );
  });

  it("prunes rows whose token expired or was revoked past the grace window", async () => {
    const now = new Date("2026-12-06T12:00:00.000Z");

    await pruneTrackedSessions(now);

    const arg = db.trackedSession.deleteMany.mock.calls[0][0];

    expect(arg.where.OR[0].expiresAt.lt.getTime()).toBe(
      now.getTime() - 7 * 86_400_000,
    );
  });
});