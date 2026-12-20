import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  $queryRaw: vi.fn(),
  backgroundJob: { count: vi.fn(), findFirst: vi.fn(), findMany: vi.fn() },
  domainEvent: { count: vi.fn(), findFirst: vi.fn(), groupBy: vi.fn() },
  eventHandlerRun: { count: vi.fn(), findMany: vi.fn() },
  webhook: { count: vi.fn() },
  webhookDelivery: { count: vi.fn(), findMany: vi.fn() },
  // Knowledge / phases / agent-control-plane health counters.
  documentReview: { count: vi.fn() },
  document: { count: vi.fn() },
  documentShareLink: { count: vi.fn() },
  auditLog: { count: vi.fn() },
  contextSnapshot: { count: vi.fn() },
  changeProposal: { groupBy: vi.fn() },
  backupRecord: { findFirst: vi.fn() },
  deploymentRevision: { findMany: vi.fn() },
  workspaceControl: { findUnique: vi.fn() },
  team: { findUnique: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));

import { resetRecentHandlerRuns } from "@/lib/services/event-handlers";
import { teamDiagnostics } from "@/lib/services/diagnostics";

const now = new Date("2026-12-05T12:00:00.000Z");

describe("team diagnostics", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    resetRecentHandlerRuns();
    db.$queryRaw.mockResolvedValue([]);
    db.backgroundJob.count.mockResolvedValue(0);
    db.backgroundJob.findFirst.mockResolvedValue(null);
    db.backgroundJob.findMany.mockResolvedValue([]);
    db.domainEvent.count.mockResolvedValue(0);
    db.domainEvent.findFirst.mockResolvedValue({ createdAt: now });
    db.domainEvent.groupBy.mockResolvedValue([
      { type: "issue.updated", _count: { _all: 4 } },
      { type: "comment.created", _count: { _all: 9 } },
    ]);
    db.eventHandlerRun.count.mockResolvedValue(0);
    db.eventHandlerRun.findMany.mockResolvedValue([]);
    db.webhook.count.mockResolvedValue(0);
    db.webhookDelivery.count.mockResolvedValue(0);
    db.webhookDelivery.findMany.mockResolvedValue([]);
    db.documentReview.count.mockResolvedValue(0);
    db.document.count.mockResolvedValue(0);
    db.documentShareLink.count.mockResolvedValue(0);
    db.auditLog.count.mockResolvedValue(0);
    db.contextSnapshot.count.mockResolvedValue(0);
    db.changeProposal.groupBy.mockResolvedValue([]);
    db.backupRecord.findFirst.mockResolvedValue(null);
    db.deploymentRevision.findMany.mockResolvedValue([]);
    db.workspaceControl.findUnique.mockResolvedValue(null);
    db.team.findUnique.mockResolvedValue({ workspaceId: "ws-1" });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("aggregates queue, events, webhooks, database and configuration", async () => {
    db.backgroundJob.count
      .mockResolvedValueOnce(3) // team queued
      .mockResolvedValueOnce(1) // team running
      .mockResolvedValueOnce(2) // team failed
      .mockResolvedValueOnce(5) // workspace queued
      .mockResolvedValueOnce(1) // workspace running
      .mockResolvedValueOnce(4); // workspace failed
    db.backgroundJob.findMany.mockResolvedValue([
      {
        id: "job-1",
        kind: "webhook.retry_due",
        attempts: 3,
        lastError: "HTTP 502",
        updatedAt: now,
      },
    ]);
    db.domainEvent.count
      .mockResolvedValueOnce(120) // total
      .mockResolvedValueOnce(13); // last 24h
    db.webhook.count
      .mockResolvedValueOnce(2) // configured
      .mockResolvedValueOnce(1); // enabled
    db.webhookDelivery.count
      .mockResolvedValueOnce(7) // pending
      .mockResolvedValueOnce(1) // failed
      .mockResolvedValueOnce(40); // delivered 24h
    db.webhookDelivery.findMany.mockResolvedValue([
      {
        id: "d-1",
        event: "issue.created",
        status: "pending",
        attempts: 2,
        lastCode: 502,
        lastError: "HTTP 502",
        nextAttemptAt: now,
        createdAt: now,
        webhook: { url: "https://hooks.example.com/verk" },
      },
    ]);
    db.$queryRaw
      .mockResolvedValueOnce([]) // SELECT 1
      .mockResolvedValueOnce([
        { migration_name: "20261201000000_init", finished_at: now },
      ]);
    vi.stubEnv("DATABASE_URL", "postgres://verk");
    vi.stubEnv("AUTH_SECRET", "a-secret-value");
    vi.stubEnv("AUTH_URL", "http://localhost:23817");
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-very-secret");

    const result = await teamDiagnostics("team-1", now);

    expect(result.generatedAt).toBe(now.toISOString());
    expect(result.database).toMatchObject({ ok: true });
    expect(typeof result.database.latencyMs).toBe("number");
    expect(result.migration).toEqual({
      name: "20261201000000_init",
      finishedAt: now,
    });
    expect(result.jobs).toMatchObject({
      queued: 3,
      running: 1,
      failed: 2,
      recentFailures: [{ kind: "webhook.retry_due" }],
      workspace: { queued: 5, running: 1, failed: 4 },
    });
    expect(result.events).toMatchObject({
      total: 120,
      last24h: 13,
      newestAt: now,
      byType: [
        { type: "comment.created", count: 9 },
        { type: "issue.updated", count: 4 },
      ],
      handlers: { remembered: 0, failed: 0, recent: [] },
    });
    expect(result.webhooks).toMatchObject({
      configured: 2,
      enabled: 1,
      pending: 7,
      failed: 1,
      delivered24h: 40,
      attention: [{ id: "d-1", status: "pending" }],
    });
    expect(result.config.missingRequired).toEqual([]);
    expect(
      result.config.integrations.find(
        (integration) => integration.key === "slack",
      ),
    ).toEqual({ key: "slack", label: "Slack", configured: true });
    expect(
      result.config.integrations.find((integration) => integration.key === "ai")
        ?.configured,
    ).toBe(false);
    expect(
      result.config.integrations.find(
        (integration) => integration.key === "credentialVault",
      )?.configured,
    ).toBe(false);
  });

  it("never leaks a credential value", async () => {
    vi.stubEnv("SLACK_BOT_TOKEN", "xoxb-very-secret");
    vi.stubEnv("RESEND_API_KEY", "rekey-hidden");

    const result = await teamDiagnostics("team-1", now);
    const serialized = JSON.stringify(result);

    expect(serialized).not.toContain("xoxb-very-secret");
    expect(serialized).not.toContain("rekey-hidden");
    expect(serialized).not.toContain("postgres://");
  });

  it("reports missing required variables and survives a missing migrations table", async () => {
    vi.stubEnv("DATABASE_URL", "");
    vi.stubEnv("AUTH_SECRET", "");
    vi.stubEnv("AUTH_URL", "");
    db.$queryRaw
      .mockResolvedValueOnce([]) // SELECT 1
      .mockRejectedValueOnce(
        new Error('relation "_prisma_migrations" does not exist'),
      );

    const result = await teamDiagnostics("team-1", now);

    expect(result.config.missingRequired).toEqual([
      "DATABASE_URL",
      "AUTH_SECRET",
      "AUTH_URL",
    ]);
    expect(result.migration).toBeNull();
  });

  it("reports an unreachable database without throwing", async () => {
    db.$queryRaw.mockRejectedValue(new Error("connect ECONNREFUSED"));

    const result = await teamDiagnostics("team-1", now);

    expect(result.database).toMatchObject({
      ok: false,
      error: "connect ECONNREFUSED",
    });
  });

  it("reads persisted handler outcomes, scoped to the team", async () => {
    db.eventHandlerRun.count.mockResolvedValue(1); // failed in the last 24h
    db.eventHandlerRun.findMany.mockResolvedValue([
      {
        eventId: "evt-1",
        type: "issue.updated",
        handler: "webhooks",
        ok: false,
        durationMs: 12,
        error: "HTTP 502",
        createdAt: now,
      },
      {
        eventId: "evt-1",
        type: "issue.updated",
        handler: "activity",
        ok: true,
        durationMs: 3,
        error: null,
        createdAt: now,
      },
    ]);

    const result = await teamDiagnostics("team-1", now);

    expect(result.events.handlers.remembered).toBe(2);
    expect(result.events.handlers.failed).toBe(1);
    expect(result.events.handlers.recent[0]).toMatchObject({
      eventId: "evt-1",
      teamId: "team-1",
      handler: "webhooks",
      ok: false,
      error: "HTTP 502",
    });
    expect(db.eventHandlerRun.findMany).toHaveBeenCalledWith(
      expect.objectContaining({ where: { teamId: "team-1" } }),
    );
    expect(db.eventHandlerRun.count).toHaveBeenCalledWith({
      where: {
        teamId: "team-1",
        ok: false,
        createdAt: { gte: new Date(now.getTime() - 86_400_000) },
      },
    });
  });
});
