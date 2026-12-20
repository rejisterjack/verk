import { Prisma } from "@/lib/generated/prisma/client";
import { deploymentHealth } from "@/lib/config-health";
import { prisma } from "@/lib/db";
import { metricsSnapshot } from "@/lib/services/metrics";
import { backupStatus } from "@/lib/services/backup-integrity";
import { recentDeploymentRevisions } from "@/lib/services/deployment-revision";
import { controlsForTeam } from "@/lib/services/workspace-controls";
import { jobHealth } from "@/lib/services/jobs";

const DAY_MS = 86_400_000;
const REMEMBERED_HANDLER_RUNS = 25;

async function databaseCheck() {
  const started = Date.now();

  try {
    await prisma.$queryRaw`SELECT 1`;

    return { ok: true, latencyMs: Date.now() - started };
  } catch (error) {
    return {
      ok: false,
      latencyMs: Date.now() - started,
      error: error instanceof Error ? error.message : "Database unreachable",
    };
  }
}

/** The newest applied migration, or null when the database was created with `db push`. */
async function lastMigration() {
  try {
    const rows = await prisma.$queryRaw<
      { migration_name: string; finished_at: Date }[]
    >(Prisma.sql`
      SELECT migration_name, finished_at
      FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY finished_at DESC
      LIMIT 1
    `);
    const row = rows[0];

    return row
      ? { name: row.migration_name, finishedAt: row.finished_at }
      : null;
  } catch {
    return null;
  }
}

async function eventStats(teamId: string, since: Date) {
  const [total, last24h, newest, byType] = await Promise.all([
    prisma.domainEvent.count({ where: { teamId } }),
    prisma.domainEvent.count({ where: { teamId, createdAt: { gte: since } } }),
    prisma.domainEvent.findFirst({
      where: { teamId },
      orderBy: { createdAt: "desc" },
      select: { createdAt: true },
    }),
    prisma.domainEvent.groupBy({
      by: ["type"],
      where: { teamId, createdAt: { gte: since } },
      _count: { _all: true },
    }),
  ]);

  return {
    total,
    last24h,
    newestAt: newest?.createdAt ?? null,
    byType: byType
      .map((row) => ({ type: row.type, count: row._count._all }))
      .sort((a, b) => b.count - a.count),
  };
}

/** The workspace the team belongs to, reported so diagnostics can be grouped by org. */
async function teamWorkspaceId(teamId: string) {
  try {
    const team = await prisma.team.findUnique({
      where: { id: teamId },
      select: { workspaceId: true },
    });

    return team?.workspaceId ?? null;
  } catch {
    return null;
  }
}

/** Handler outcomes read from the database, so diagnostics survive restarts and instances. */
async function handlerStats(teamId: string, since: Date) {
  const [failed24h, recent] = await Promise.all([
    prisma.eventHandlerRun.count({
      where: { teamId, ok: false, createdAt: { gte: since } },
    }),
    prisma.eventHandlerRun.findMany({
      where: { teamId },
      orderBy: { createdAt: "desc" },
      take: REMEMBERED_HANDLER_RUNS,
      select: {
        eventId: true,
        type: true,
        handler: true,
        ok: true,
        durationMs: true,
        error: true,
        createdAt: true,
      },
    }),
  ]);

  return {
    remembered: recent.length,
    failed: failed24h,
    recent: recent.map((run) => ({
      eventId: run.eventId,
      teamId,
      type: run.type,
      handler: run.handler,
      ok: run.ok,
      durationMs: run.durationMs,
      ...(run.error ? { error: run.error } : {}),
      at: run.createdAt.toISOString(),
    })),
  };
}

async function webhookStats(teamId: string, since: Date) {
  const [configured, enabled, pending, failed, delivered24h, attention] =
    await Promise.all([
      prisma.webhook.count({ where: { teamId } }),
      prisma.webhook.count({ where: { teamId, disabledAt: null } }),
      prisma.webhookDelivery.count({
        where: { teamId, status: "pending" },
      }),
      prisma.webhookDelivery.count({ where: { teamId, status: "failed" } }),
      prisma.webhookDelivery.count({
        where: { teamId, status: "delivered", deliveredAt: { gte: since } },
      }),
      prisma.webhookDelivery.findMany({
        where: { teamId, status: { in: ["failed", "pending"] } },
        orderBy: { createdAt: "desc" },
        take: 10,
        select: {
          id: true,
          event: true,
          status: true,
          attempts: true,
          lastCode: true,
          lastError: true,
          nextAttemptAt: true,
          createdAt: true,
          webhook: { select: { url: true } },
        },
      }),
    ]);

  return {
    configured,
    enabled,
    pending,
    failed,
    delivered24h,
    attention,
  };
}

/**
 * Everything an admin needs to judge whether this team's background work is healthy:
 * the queue, the events and their handlers, webhook deliveries, the database and the
 * deployment's configuration. Never throws on a single missing piece.
 */
export async function teamDiagnostics(teamId: string, now = new Date()) {
  const since = new Date(now.getTime() - DAY_MS);
  const [
    database,
    migration,
    config,
    jobs,
    workspaceJobs,
    events,
    handlers,
    webhooks,
    workspaceId,
    knowledge,
    controls,
    deployment,
    metrics,
    backup,
  ] = await Promise.all([
    databaseCheck(),
    lastMigration(),
    deploymentHealth(),
    jobHealth(teamId),
    jobHealth(),
    eventStats(teamId, since),
    handlerStats(teamId, since),
    webhookStats(teamId, since),
    teamWorkspaceId(teamId),
    knowledgeHealth(teamId, since),
    controlsForTeam(teamId).then((current) => ({
      revision: current.revision,
      outboundEffects: current.outboundEffects,
      pausedWorkers: [...current.paused].sort(),
      recoveryHoldUntil: current.recoveryHoldUntil?.toISOString() ?? null,
      retention: current.retention,
    })),
    backupStatus(),
    recentDeploymentRevisions(),
    Promise.resolve(metricsSnapshot()),
  ]);

  return {
    generatedAt: now.toISOString(),
    workspaceId,
    database,
    migration,
    config,
    jobs: { ...jobs, workspace: workspaceJobs },
    events: { ...events, handlers },
    webhooks,
    knowledge,
    // Which classes of work are held, what revision is serving, this instance's counters,
    // and how recent the last backup is.
    controls,
    deployment,
    metrics,
    backup,
  };
}

/**
 * Knowledge/phases/agent-control-plane counters — ids and counts only; never document
 * bodies, passcodes, credentials, or snapshot content. Covers document conflicts and
 * review backlog, share attempts, phase gate failures/overrides, context build outcomes,
 * claim compensation, and proposal decisions.
 */
async function knowledgeHealth(teamId: string, since: Date) {
  const [
    openReviews,
    staleReviews,
    shareAttempts,
    shareLimitDenies,
    gateBlocked,
    gateOverrides,
    contextSnapshots24h,
    claimCompensations,
    proposalsByStatus,
    exportFailures,
    saveConflicts,
  ] = await Promise.all([
    prisma.documentReview.count({
      where: { status: "PENDING", document: { teamId } },
    }),
    prisma.document.count({
      where: { teamId, archivedAt: null, reviewDueAt: { lt: new Date() } },
    }),
    prisma.documentShareLink.count({
      where: { document: { teamId }, lastAccessAt: { gte: since } },
    }),
    prisma.domainEvent.count({
      where: {
        teamId,
        type: "knowledge.share.denied",
        createdAt: { gte: since },
      },
    }),
    prisma.domainEvent.count({
      where: { teamId, type: "phase.gate.blocked", createdAt: { gte: since } },
    }),
    prisma.auditLog.count({
      where: {
        teamId,
        action: "phase.gate.override",
        createdAt: { gte: since },
      },
    }),
    prisma.contextSnapshot.count({
      where: { teamId, createdAt: { gte: since } },
    }),
    prisma.domainEvent.count({
      where: {
        teamId,
        type: "agent.claim.compensated",
        createdAt: { gte: since },
      },
    }),
    prisma.changeProposal.groupBy({
      by: ["status"],
      where: { teamId },
      _count: { _all: true },
    }),
    prisma.backgroundJob.count({
      where: {
        teamId,
        kind: "knowledge.export_space",
        status: "failed",
        updatedAt: { gte: since },
      },
    }),
    prisma.domainEvent.count({
      where: {
        teamId,
        type: "knowledge.save.conflict",
        createdAt: { gte: since },
      },
    }),
  ]);

  return {
    reviewBacklog: { openReviews, staleReviews },
    sharing: { activeLinksUsed24h: shareAttempts, denied24h: shareLimitDenies },
    phases: { gateBlocked24h: gateBlocked, overrides24h: gateOverrides },
    context: { snapshots24h: contextSnapshots24h },
    claims: { compensations24h: claimCompensations },
    exports: { failed24h: exportFailures },
    saves: { conflicts24h: saveConflicts },
    proposals: proposalsByStatus.map((row) => ({
      status: row.status,
      count: row._count._all,
    })),
  };
}

export type TeamDiagnostics = Awaited<ReturnType<typeof teamDiagnostics>>;
