import { beforeEach, describe, expect, it, vi } from "vitest";
import { finishComposer } from "@/lib/services/drafts";
import { nextOccurrence } from "@/lib/recurrence";
import {
  changeSchedule,
  restoreSchedules,
  runSchedule,
} from "@/lib/services/issue-schedules";
import { inboxScope, updateInbox } from "@/lib/services/notifications";
import type { WorkspaceAccess } from "@/lib/services/workspace-access";

const db = vi.hoisted(() => ({
  $transaction: vi.fn(),
  membership: { findFirst: vi.fn(), findMany: vi.fn() },
  team: { findMany: vi.fn(async () => [{ id: "t", name: "T", slug: "t", key: "T" }]) },
  issue: { findFirst: vi.fn() },
  reminder: {
    findFirst: vi.fn(),
    create: vi.fn(),
    deleteMany: vi.fn(),
    count: vi.fn(),
  },
  notification: { create: vi.fn(), updateMany: vi.fn() },
  notificationPreference: { findUnique: vi.fn() },
  recurringIssue: { findFirst: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
}));
const jobs = vi.hoisted(() => vi.fn());
const create = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/issues", () => ({ createIssue: create }));
vi.mock("@/lib/services/jobs", () => ({ enqueueJob: jobs }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/email", () => ({ sendInboxEmail: vi.fn() }));
const now = new Date("2026-03-11T10:00:00Z");
const tomorrow = new Date("2026-03-12T10:00:00Z");
const rule = {
  anchor: new Date("2026-03-07T14:00:00Z"),
  timeZone: "America/New_York",
  frequency: "DAILY" as const,
  every: 1,
};
const job = {
  id: "j",
  teamId: "t",
  payload: { id: "r", revision: 2 },
  attempts: 0,
};
const member = {
  userId: "u",
  role: "MEMBER",
  guestProjectIds: [],
  team: { id: "t", workspaceId: "w", workspace: { id: "w" } },
};
beforeEach(() => {
  vi.resetAllMocks();
  db.$transaction.mockImplementation((fn) => fn(db));
  db.membership.findFirst.mockResolvedValue(member);
  db.membership.findMany.mockResolvedValue([member]);
  db.issue.findFirst.mockResolvedValue({
    id: "i",
    title: "Plan",
    visibility: "TEAM",
    revision: 5,
    labels: [{ labelId: "l" }],
  });
  db.reminder.findFirst.mockResolvedValue({
    id: "r",
    userId: "u",
    issueId: "i",
    note: "Note",
  });
  db.reminder.deleteMany.mockResolvedValue({ count: 1 });
  db.recurringIssue.findFirst.mockResolvedValue({
    ...rule,
    id: "r",
    revision: 2,
    userId: "u",
    issueId: "i",
  });
  create.mockImplementation(async (_t, _u, _input, commit) =>
    commit(db, "new"),
  );
});
describe("recurrence calendar", () => {
  it("preserves wall time through daylight saving and skips missed slots", () => {
    expect(nextOccurrence(rule, rule.anchor)?.toISOString()).toBe(
      "2026-03-08T13:00:00.000Z",
    );
    expect(nextOccurrence(rule, now)?.toISOString()).toBe(
      "2026-03-11T13:00:00.000Z",
    );
    expect(nextOccurrence({ ...rule, endsAt: now }, now)).toBeNull();
  });
  it("recovers month end and honours an inclusive end", () => {
    const monthly = {
      ...rule,
      anchor: new Date("2026-01-31T14:00:00Z"),
      frequency: "MONTHLY" as const,
    };
    const feb = new Date("2026-02-28T14:00:00Z");
    expect(nextOccurrence({ ...monthly, endsAt: feb }, monthly.anchor)).toEqual(
      feb,
    );
    expect(nextOccurrence(monthly, feb)?.toISOString()).toBe(
      "2026-03-31T13:00:00.000Z",
    );
    expect(() => nextOccurrence({ ...monthly, every: 0 }, now)).toThrow();
  });
});
describe("personal schedules", () => {
  it("replaces only the requesting user's reminders for a Linear reminder mutation", async () => {
    db.reminder.create.mockResolvedValue({ id: "new", revision: 0 });
    await changeSchedule(
      "t",
      "u",
      "i",
      { action: "remind", at: tomorrow },
      now,
      "MEMBER",
      undefined,
      true,
    );
    expect(db.reminder.deleteMany).toHaveBeenCalledWith({
      where: { issueId: "i", userId: "u" },
    });
    expect(jobs.mock.calls[0][0].dedupeKey).toBe("issue.remind:new:0");
  });
  it("creates the series in the issue transaction in the original time zone", async () => {
    db.recurringIssue.create.mockResolvedValue({ id: "r", revision: 0 });
    const commit = finishComposer("t", "u", {
      repeatFrequency: "WEEKLY",
      repeatZone: "Asia/Kolkata",
      repeatEvery: "2",
      repeatAt: "2099-04-05T09:30",
    });
    await commit!(db as never, "i");
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.recurringIssue.create.mock.calls[0][0].data).toMatchObject({
      issueId: "i",
      frequency: "WEEKLY",
      every: 2,
      anchor: new Date("2099-04-05T04:00:00Z"),
    });
    expect(jobs).toHaveBeenCalledWith(
      expect.objectContaining({ dedupeKey: "issue.repeat:r:0" }),
      db,
    );
  });
  it("rejects nonexistent local times instead of silently shifting the schedule", () => {
    expect(() =>
      finishComposer("t", "u", {
        repeatFrequency: "WEEKLY",
        repeatZone: "America/New_York",
        repeatAt: "2026-03-08T02:30",
        repeatEvery: "1",
      }),
    ).toThrow(/local time/);
  });
  it("commits the reminder and unique worker job together", async () => {
    db.reminder.create.mockResolvedValue({ id: "r", revision: 0 });
    await changeSchedule(
      "t",
      "u",
      "i",
      { action: "remind", note: "  Call ", at: tomorrow },
      now,
    );
    expect(db.reminder.create).toHaveBeenCalledWith({
      data: { userId: "u", issueId: "i", note: "Call", remindAt: tomorrow },
    });
    expect(jobs).toHaveBeenCalledWith(
      expect.objectContaining({
        dedupeKey: "issue.remind:r:0",
        runAt: tomorrow,
      }),
      db,
    );
  });
  it("rejects past times, guest keys, restricted repeats and invalid zones", async () => {
    const repeat = { action: "repeat", ...rule, at: tomorrow };
    await expect(
      changeSchedule("t", "u", "i", { action: "remind", at: now }, now),
    ).rejects.toThrow(/future/);
    await expect(
      changeSchedule("t", "u", "i", repeat, now, "GUEST"),
    ).rejects.toThrow(/Member/);
    await expect(
      changeSchedule("t", "u", "i", { ...repeat, timeZone: "invalid" }, now),
    ).rejects.toThrow(/zone/);
    db.membership.findFirst.mockResolvedValue({ ...member, role: "MEMBER" });
    db.issue.findFirst.mockResolvedValue({ visibility: "RESTRICTED" });
    await expect(changeSchedule("t", "u", "i", repeat, now)).rejects.toThrow(
      /team-visible/,
    );
    expect(jobs).not.toHaveBeenCalled();
  });
  it("does not send twice on job replay", async () => {
    db.reminder.deleteMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await runSchedule("issue.remind", job, now);
    await runSchedule("issue.remind", job, now);
    expect(db.notification.create).toHaveBeenCalledTimes(1);
    expect(db.notification.create.mock.calls[0][0].data).toMatchObject({
      userId: "u",
      body: "Note",
      type: "REMINDER",
    });
  });
  it("rechecks membership, visibility and preferences at delivery", async () => {
    db.membership.findFirst.mockResolvedValueOnce(null);
    await runSchedule("issue.remind", job, now);
    db.issue.findFirst.mockResolvedValueOnce(null);
    await runSchedule("issue.remind", job, now);
    db.notificationPreference.findUnique.mockResolvedValue({
      mutedTypes: ["REMINDER"],
    });
    await runSchedule("issue.remind", job, now);
    expect(db.notification.create).not.toHaveBeenCalled();
  });
  it("advances in the same transaction and rejects a lost lease", async () => {
    db.recurringIssue.updateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockResolvedValueOnce({ count: 0 });
    await runSchedule("issue.repeat", job, now);
    expect(create.mock.calls[0][2]).toMatchObject({
      title: "Plan",
      labelIds: ["l"],
      status: "TODO",
    });
    expect(jobs).toHaveBeenCalledWith(
      expect.objectContaining({ dedupeKey: "issue.repeat:r:3" }),
      db,
    );
    await expect(runSchedule("issue.repeat", job, now)).rejects.toThrow(
      /changed/,
    );
    expect(jobs).toHaveBeenCalledTimes(1);
  });
  it("restores future reminders for current members and pauses the series", async () => {
    db.reminder.create.mockImplementation(({ data }) => data);
    const reminder = {
      id: "r",
      userId: "u",
      issueId: "i",
      revision: 2,
      remindAt: tomorrow,
    };
    await restoreSchedules(
      db as never,
      "t",
      "i",
      [
        reminder,
        { ...reminder, userId: "left" },
        { ...reminder, remindAt: now },
      ],
      { ...rule, userId: "u", issueId: "i", nextAt: now },
      now,
    );
    expect(jobs).toHaveBeenCalledTimes(1);
    expect(jobs.mock.calls[0][0].dedupeKey).toEqual("issue.remind:r:3");
    expect(db.recurringIssue.create.mock.calls[0][0].data.paused).toBe(true);
  });
});
describe("workspace notifications", () => {
  it("uses complementary time boundaries while retaining issue scope", () => {
    const ctx = {
      userId: "u",
      teamIds: ["t"],
      // The service reads each team's role to decide what the member may see.
      teams: new Map([["t", { role: "MEMBER" }]]),
      issues: { teamId: "t" },
    } as WorkspaceAccess;
    // The scope also carries a rule for planning notifications, so check the
    // two conditions this test is about, not the whole list.
    expect(inboxScope(ctx, false, now).AND).toEqual(
      expect.arrayContaining([
        { OR: [{ issueId: null }, { issue: ctx.issues }] },
        { OR: [{ snoozedUntil: null }, { snoozedUntil: { lte: now } }] },
      ]),
    );
    expect(inboxScope(ctx, true, now).AND).toContainEqual({
      snoozedUntil: { gt: now },
    });
  });
  it("limits a credential to its team and resets read state for snoozes", async () => {
    const until = new Date(Date.now() + 60000);
    await updateInbox("u", "w", ["n"], "snooze", until, {
      teamId: "t",
      roleCap: "MEMBER",
    });
    expect(db.membership.findMany.mock.calls[0][0].where).toMatchObject({
      userId: "u",
    });
    expect(db.notification.updateMany.mock.calls[0][0]).toMatchObject({
      where: { userId: "u", teamId: { in: ["t"] }, id: { in: ["n"] } },
      data: { snoozedUntil: until, readAt: null },
    });
  });
});