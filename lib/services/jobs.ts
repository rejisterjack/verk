import { randomUUID } from "node:crypto";

import { Prisma, type BackgroundJob } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { teamWorkspaceId } from "@/lib/services/effective-access";
import { recordDuration } from "@/lib/services/metrics";
import {
  controlsForWorkspace,
  jobWorkerClass,
  jobWorkerHeldEverywhere,
  workerHeldBy,
} from "@/lib/services/workspace-controls";
import { runWithContext } from "@/lib/request-context";
import { getJobHandler, registerJobHandler } from "@/lib/services/job-handlers";

/**
 * Job kinds this module provides. The registry is the real source of truth — new kinds
 * register from their own modules with `registerJobHandler` — this union only keeps the
 * built-in kinds typed for producers that import them from here.
 */
export const JOB_KINDS = [
  "issue.remind",
  "issue.repeat",
  "maintenance.daily",
  "webhook.retry_due",
  "search.reindex_team",
  "search.repair_document",
  "search.embed_document",
  "search.embed_team",
  "analytics.snapshot_teams",
  "knowledge.review_reminders",
  "knowledge.stale_detect",
  "knowledge.compact_revisions",
  "knowledge.export_space",
  "import.run",
  "export.linear",
  "export.linear.cleanup",
  "automation.schedule",
] as const;

export type JobKind = (typeof JOB_KINDS)[number];
export type JobPayload = Record<string, unknown>;

const DEFAULT_LEASE_MS = 5 * 60_000;
const DEFAULT_RUN_BUDGET_MS = 8_000;

// The built-in handlers. Imports stay dynamic so this module never drags the whole
// service graph into every producer that only wants to enqueue.
registerJobHandler("maintenance.daily", async () => {
  const { runDailyMaintenance } = await import("@/lib/services/maintenance");

  await runDailyMaintenance();
});

registerJobHandler("webhook.retry_due", async ({ payload, teamId }) => {
  const { retryDueDeliveries } = await import("@/lib/services/webhooks");
  const limit =
    typeof payload.limit === "number" ? Math.min(200, payload.limit) : 100;

  await retryDueDeliveries(limit, teamId ?? undefined);
});

registerJobHandler("search.reindex_team", async ({ payload, teamId }) => {
  const { reindexTeam } = await import("@/lib/services/search-index");

  await reindexTeam(String(payload.teamId ?? teamId));
});

registerJobHandler("search.repair_document", async ({ payload }) => {
  const { repairSearchDocument } = await import("@/lib/services/search-index");

  await repairSearchDocument(payload);
});

registerJobHandler("search.embed_document", async ({ payload }) => {
  const { embedSearchDocument } = await import("@/lib/services/search-index");

  await embedSearchDocument(payload);
});

registerJobHandler("search.embed_team", async ({ payload, teamId }) => {
  const { embedTeamDocuments } = await import("@/lib/services/search-index");

  await embedTeamDocuments(String(payload.teamId ?? teamId), payload.cursor);
});

registerJobHandler("analytics.snapshot_teams", async () => {
  const { snapshotAllTeams } = await import("@/lib/services/analytics");

  await snapshotAllTeams();
});

registerJobHandler("knowledge.review_reminders", async () => {
  const { sendReviewReminders } =
    await import("@/lib/services/knowledge-maintenance");

  await sendReviewReminders();
});

registerJobHandler("knowledge.stale_detect", async () => {
  const { detectStalePages } =
    await import("@/lib/services/knowledge-maintenance");

  await detectStalePages();
});

registerJobHandler("knowledge.compact_revisions", async () => {
  const { compactRevisions } =
    await import("@/lib/services/knowledge-maintenance");

  await compactRevisions();
});

registerJobHandler("knowledge.export_space", async ({ id, payload }) => {
  const { exportSpaceJob } =
    await import("@/lib/services/knowledge-maintenance");

  await exportSpaceJob({
    jobId: id,
    spaceId: String(payload.spaceId),
    workspaceId: String(payload.workspaceId),
    pageIds: Array.isArray(payload.pageIds)
      ? (payload.pageIds as string[])
      : [],
    requestedById: String(payload.requestedById),
  });
});

registerJobHandler("export.linear", async (context) => {
  const { processExportPart } =
    await import("@/lib/services/linear-export-jobs");
  await processExportPart(context);
});
registerJobHandler("export.linear.cleanup", async ({ payload }) => {
  const { cleanLinearExport } =
    await import("@/lib/services/linear-export-jobs");
  if (typeof payload.runId === "string") await cleanLinearExport(payload.runId);
});

// One step of an import. The handler returns after a few seconds of work; the step queues its
// own continuation, so the run advances one job at a time even when nobody is watching it.
registerJobHandler("import.run", async ({ payload, teamId }) => {
  const { runImportStep } = await import("@/lib/services/import-run");

  await runImportStep({
    runId: String(payload.runId),
    teamId: teamId ?? undefined,
    viaJob: true,
  });
});

// The scheduled rules, each in its own timezone. The handler books its own next hour, so a
// long-lived worker keeps ticking even when the daily maintenance is late.
registerJobHandler("automation.schedule", async () => {
  const { runScheduledAutomations } = await import("@/lib/services/automations");

  await runScheduledAutomations();
  const nextHour = new Date();

  nextHour.setUTCMinutes(0, 0, 0);
  nextHour.setUTCHours(nextHour.getUTCHours() + 1);
  await enqueueJob({
    kind: "automation.schedule",
    payload: {},
    runAt: nextHour,
    dedupeKey: `automation:schedule:${nextHour.toISOString()}`,
  });
});

for (const kind of ["issue.remind", "issue.repeat"] as const) {
  registerJobHandler(kind, async (ctx) => {
    const { runSchedule } = await import("@/lib/services/issue-schedules");

    await runSchedule(kind, ctx);
  });
}

function jsonPayload(value: JobPayload): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue;
}

export async function enqueueJob(
  input: {
    kind: JobKind;
    payload?: JobPayload;
    teamId?: string | null;
    /** Carried onto the row for workspace-scoped queue views; resolved from the team. */
    workspaceId?: string | null;
    runAt?: Date;
    maxAttempts?: number;
    dedupeKey?: string | null;
  },
  db: Pick<Prisma.TransactionClient, "backgroundJob" | "team"> = prisma,
) {
  // Fail fast on a kind no module registered: a queued row nobody can run would only
  // surface as a permanently failing job.
  if (!getJobHandler(input.kind)) {
    throw new Error(`Unknown background job kind: ${input.kind}`);
  }
  let workspaceId = input.workspaceId ?? null;

  if (input.workspaceId === undefined && input.teamId) {
    try {
      const team = await db.team.findUnique({
        where: { id: input.teamId },
        select: { workspaceId: true },
      });

      workspaceId = team?.workspaceId ?? null;
    } catch {
      // Queueing must never fail over a missing denormalised column.
    }
  }
  const data = {
    kind: input.kind,
    payload: jsonPayload(input.payload ?? {}),
    teamId: input.teamId ?? null,
    workspaceId,
    runAt: input.runAt ?? new Date(),
    maxAttempts: Math.min(25, Math.max(1, input.maxAttempts ?? 8)),
    dedupeKey: input.dedupeKey ?? null,
  };

  if (!data.dedupeKey) return db.backgroundJob.create({ data });

  return db.backgroundJob.upsert({
    where: { dedupeKey: data.dedupeKey },
    create: data,
    // A duplicate producer may make a queued job eligible sooner, but it must
    // never resurrect a completed, failed, or currently running job.
    update: {},
  });
}

async function claimJobs(
  workerId: string,
  limit: number,
  now = new Date(),
  leaseMs = DEFAULT_LEASE_MS,
): Promise<BackgroundJob[]> {
  const stale = new Date(now.getTime() - leaseMs);

  return prisma.$queryRaw<BackgroundJob[]>(Prisma.sql`
    UPDATE "BackgroundJob" AS job
    SET
      "status" = 'running',
      "lockedAt" = ${now},
      "lockedBy" = ${workerId},
      "attempts" = job."attempts" + 1,
      "updatedAt" = ${now}
    WHERE job."id" IN (
      SELECT candidate."id"
      FROM "BackgroundJob" AS candidate
      WHERE (
        candidate."status" = 'queued'
        AND candidate."runAt" <= ${now}
      ) OR (
        candidate."status" = 'running'
        AND candidate."lockedAt" < ${stale}
      )
      ORDER BY candidate."runAt" ASC, candidate."createdAt" ASC
      FOR UPDATE SKIP LOCKED
      LIMIT ${Math.min(50, Math.max(1, limit))}
    )
    RETURNING job.*
  `);
}

function jobPayload(job: BackgroundJob): JobPayload {
  return job.payload &&
    typeof job.payload === "object" &&
    !Array.isArray(job.payload)
    ? (job.payload as JobPayload)
    : {};
}

async function performJob(job: BackgroundJob) {
  const handler = getJobHandler(job.kind);

  // A row queued before a handler was removed (or by an older deployment) fails loudly
  // and exhausts its retries instead of crashing the worker loop.
  if (!handler) throw new Error(`Unknown background job kind: ${job.kind}`);

  await handler({
    id: job.id,
    teamId: job.teamId,
    payload: jobPayload(job),
    attempts: job.attempts,
  });
}

/** How long a held job waits before the runner looks at it again. */
const HELD_FOR_MS = 60_000;

/** Puts a claimed job back without spending its attempt. */
async function releaseJob(job: BackgroundJob) {
  await prisma.backgroundJob.updateMany({
    where: { id: job.id, status: "running", lockedBy: job.lockedBy },
    data: {
      status: "queued",
      runAt: new Date(Date.now() + HELD_FOR_MS),
      attempts: { decrement: 1 },
      lockedAt: null,
      lockedBy: null,
    },
  });
}

function retryAt(attempts: number, now = new Date()) {
  const delay = Math.min(
    6 * 60 * 60_000,
    30_000 * 2 ** Math.max(0, attempts - 1),
  );

  return new Date(now.getTime() + delay);
}

async function completeJob(job: BackgroundJob) {
  const now = new Date();

  await prisma.backgroundJob.updateMany({
    where: { id: job.id, status: "running", lockedBy: job.lockedBy },
    data: {
      status: "completed",
      completedAt: now,
      lockedAt: null,
      lockedBy: null,
      lastError: null,
    },
  });
}

async function failJob(job: BackgroundJob, error: unknown) {
  const exhausted = job.attempts >= job.maxAttempts;
  const message =
    error instanceof Error
      ? error.message.slice(0, 500)
      : "Background job failed";

  await prisma.backgroundJob.updateMany({
    where: { id: job.id, status: "running", lockedBy: job.lockedBy },
    data: {
      status: exhausted ? "failed" : "queued",
      runAt: exhausted ? job.runAt : retryAt(job.attempts),
      lockedAt: null,
      lockedBy: null,
      lastError: message,
    },
  });
}

export async function runDueJobs(
  options: {
    maxJobs?: number;
    budgetMs?: number;
    workerId?: string;
    /** Skip the summary line when nothing was due — for drains that follow every write. */
    quietWhenIdle?: boolean;
  } = {},
) {
  const maxJobs = Math.min(100, Math.max(1, options.maxJobs ?? 25));
  const deadline =
    Date.now() + Math.max(250, options.budgetMs ?? DEFAULT_RUN_BUDGET_MS);
  const workerId = options.workerId ?? randomUUID();
  const startedAt = Date.now();
  let claimed = 0;
  let completed = 0;
  let failed = 0;
  let deferred = 0;
  // One decision per team and class for the whole run.
  const holds = new Map<string, string | null>();

  // Why a claimed job is held, or null. A job with no team (the daily upkeep) follows the
  // deployment-wide switch alone.
  const holdOn = async (job: BackgroundJob) => {
    if (!job.teamId) return jobWorkerHeldEverywhere(job.kind);
    const worker = jobWorkerClass(job.kind);
    const key = `${job.teamId}:${worker}`;

    if (!holds.has(key)) {
      const workspace = await teamWorkspaceId(job.teamId).catch(() => null);

      holds.set(
        key,
        workspace
          ? (jobWorkerHeldEverywhere(job.kind) ??
            workerHeldBy(await controlsForWorkspace(workspace), worker))
          : "paused",
      );
    }
    return holds.get(key) ?? null;
  };

  while (claimed < maxJobs && Date.now() < deadline) {
    const batch = await claimJobs(workerId, Math.min(10, maxJobs - claimed));

    if (!batch.length) break;
    claimed += batch.length;
    for (const job of batch) {
      const jobStarted = Date.now();

      // The workspace's controls hold this class of work: the job goes back to the queue
      // with its attempt returned, to run when the hold is lifted.
      const held = await holdOn(job);

      if (held) {
        await releaseJob(job);
        deferred += 1;
        logger.debug("job.held", { kind: job.kind, teamId: job.teamId, held });
        continue;
      }
      try {
        // Every log line written while the job runs carries the worker, job and team ids.
        await runWithContext({ workerId, jobId: job.id }, () =>
          performJob(job),
        );
        await completeJob(job);
        completed += 1;
        const durationMs = Date.now() - jobStarted;

        recordDuration("job", job.kind, durationMs);
        logger.info("job.completed", {
          kind: job.kind,
          teamId: job.teamId,
          attempts: job.attempts,
          durationMs,
        });
      } catch (error) {
        await failJob(job, error);
        failed += 1;
        recordDuration("job", job.kind, Date.now() - jobStarted, false);
        logger.error(
          "job.failed",
          {
            kind: job.kind,
            teamId: job.teamId,
            attempts: job.attempts,
            maxAttempts: job.maxAttempts,
            durationMs: Date.now() - jobStarted,
          },
          error,
        );
      }
    }
  }

  // A drain that follows every write only speaks when it found something to do.
  if (claimed > 0 || !options.quietWhenIdle) {
    logger.info("jobs.run", {
      claimed,
      completed,
      failed,
      deferred,
      durationMs: Date.now() - startedAt,
    });
  }

  return { workerId, claimed, completed, failed, deferred };
}

export async function jobHealth(teamId?: string) {
  const where = teamId ? { teamId } : {};
  const [queued, running, failed, oldestQueued, recentFailures] =
    await Promise.all([
      prisma.backgroundJob.count({ where: { ...where, status: "queued" } }),
      prisma.backgroundJob.count({ where: { ...where, status: "running" } }),
      prisma.backgroundJob.count({ where: { ...where, status: "failed" } }),
      prisma.backgroundJob.findFirst({
        where: { ...where, status: "queued" },
        orderBy: { runAt: "asc" },
        select: { runAt: true },
      }),
      prisma.backgroundJob.findMany({
        where: { ...where, status: "failed" },
        orderBy: { updatedAt: "desc" },
        take: 10,
        select: {
          id: true,
          kind: true,
          attempts: true,
          lastError: true,
          updatedAt: true,
        },
      }),
    ]);

  // Which kinds of job are held right now, so the page can say why a queue is not moving.
  const workspace = teamId
    ? await teamWorkspaceId(teamId).catch(() => null)
    : null;
  const controls = workspace
    ? await controlsForWorkspace(workspace)
    : null;
  const held = JOB_KINDS.filter(
    (kind) =>
      jobWorkerHeldEverywhere(kind) ??
      (controls ? workerHeldBy(controls, jobWorkerClass(kind)) : null),
  );

  return {
    queued,
    running,
    failed,
    oldestQueuedAt: oldestQueued?.runAt ?? null,
    recentFailures,
    ...(held.length ? { held } : {}),
  };
}

/** The team's most recent jobs: what is queued, what failed, and why. */
export async function listJobs(teamId: string, take = 20) {
  return prisma.backgroundJob.findMany({
    where: { teamId },
    orderBy: { createdAt: "desc" },
    take: Math.min(100, take),
    select: {
      id: true,
      kind: true,
      status: true,
      attempts: true,
      maxAttempts: true,
      runAt: true,
      lastError: true,
      completedAt: true,
      createdAt: true,
    },
  });
}

export async function pruneJobs(now = new Date()): Promise<number> {
  const completedCutoff = new Date(now.getTime() - 14 * 86_400_000);
  const failedCutoff = new Date(now.getTime() - 30 * 86_400_000);
  const result = await prisma.backgroundJob.deleteMany({
    where: {
      OR: [
        { status: "completed", updatedAt: { lt: completedCutoff } },
        { status: "failed", updatedAt: { lt: failedCutoff } },
      ],
    },
  });

  return result.count;
}
