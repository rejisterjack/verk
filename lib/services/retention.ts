import { Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

/**
 * How long each class of record is kept. A workspace can keep a class longer or shorter from
 * its controls; while it holds a recovery (a rehearsal, a cutover, a rollback), nothing of it
 * is touched at all, so everything is where it was when the hold was set.
 *
 * A record something still refers to is kept whatever its age: an import run that carries a
 * checkpoint, a manifest, a parked edge or a reconciliation item is history, not clutter.
 */

/** The classes a retention policy names. */
export const RETENTION_CLASSES = [
  "importRuns",
  "deploymentRevisions",
  "backupRecords",
] as const;

export type RetentionClass = (typeof RETENTION_CLASSES)[number];

/** Days, per class. */
export const RETENTION_DEFAULTS: Record<RetentionClass, number> = {
  /** Finished import runs that nothing refers to any more. */
  importRuns: 180,
  /** What revision served; the newest twenty are always kept. */
  deploymentRevisions: 180,
  /** The record of a backup. The files are an operator's to keep. */
  backupRecords: 730,
};

const DAY_MS = 86_400_000;
const KEEP_NEWEST_REVISIONS = 20;
const MAX_RUNS_PER_SWEEP = 500;
const FINISHED = ["failed", "partial", "completed", "cancelled"];

/** A workspace's policy: the defaults with its own overrides on top. */
export function retentionPolicy(
  retention: unknown,
): Record<RetentionClass, number> {
  const policy: Record<RetentionClass, number> = { ...RETENTION_DEFAULTS };

  if (!retention || typeof retention !== "object" || Array.isArray(retention))
    return policy;
  for (const name of RETENTION_CLASSES) {
    const days = (retention as Record<string, unknown>)[name];

    if (typeof days === "number" && Number.isFinite(days) && days >= 1)
      policy[name] = Math.floor(days);
  }
  return policy;
}

/**
 * Finished import runs past their days that nothing refers to, and deletes them with
 * everything that is theirs. A run with a checkpoint, a manifest, a parked edge or a
 * reconciliation item is kept.
 */
async function pruneImportRuns(
  scope: Prisma.Sql,
  days: number,
  now: Date,
): Promise<number> {
  const before = new Date(now.getTime() - days * DAY_MS);
  const rows = (await prisma.$queryRaw<{ id: string }[]>(Prisma.sql`
    SELECT r."id" FROM "ImportRun" r
    JOIN "Team" t ON t."id" = r."teamId"
    WHERE ${scope}
      AND r."status" IN (${Prisma.join(FINISHED)})
      AND COALESCE(r."finishedAt", r."updatedAt") < ${before}
      AND r."updatedAt" < ${before}
      AND NOT EXISTS (SELECT 1 FROM "ImportCheckpoint" c WHERE c."runId" = r."id")
      AND NOT EXISTS (SELECT 1 FROM "ImportManifest" m WHERE m."runId" = r."id")
      AND NOT EXISTS (SELECT 1 FROM "DeferredEdge" d WHERE d."runId" = r."id")
      AND NOT EXISTS (SELECT 1 FROM "ReconciliationItem" i WHERE i."runId" = r."id")
    ORDER BY r."updatedAt" ASC
    LIMIT ${MAX_RUNS_PER_SWEEP}
  `)) as { id: string }[];

  if (!rows.length) return 0;
  const gone = await prisma.importRun.deleteMany({
    where: { id: { in: rows.map((row) => row.id) } },
  });

  return gone.count;
}

async function pruneDeploymentRevisions(days: number, now: Date) {
  const keep = await prisma.deploymentRevision.findMany({
    orderBy: { recordedAt: "desc" },
    take: KEEP_NEWEST_REVISIONS,
    select: { id: true },
  });
  const gone = await prisma.deploymentRevision.deleteMany({
    where: {
      recordedAt: { lt: new Date(now.getTime() - days * DAY_MS) },
      id: { notIn: keep.map((row) => row.id) },
    },
  });

  return gone.count;
}

async function pruneBackupRecords(days: number, now: Date) {
  const gone = await prisma.backupRecord.deleteMany({
    where: { takenAt: { lt: new Date(now.getTime() - days * DAY_MS) } },
  });

  return gone.count;
}

/**
 * The daily sweep. A workspace on a recovery hold is skipped whole; the deployment-wide classes
 * wait while any workspace is on hold. Each class is independent: one failing does not stop
 * the others.
 */
export async function retentionSweep(now = new Date()) {
  const result: Record<RetentionClass, number> = {
    importRuns: 0,
    deploymentRevisions: 0,
    backupRecords: 0,
  };
  let held: string[] = [];
  let controls: {
    workspaceId: string;
    retention: unknown;
    recoveryHoldUntil: Date | null;
  }[] = [];

  try {
    controls = await prisma.workspaceControl.findMany({
      select: { workspaceId: true, retention: true, recoveryHoldUntil: true },
    });
  } catch (error) {
    logger.warn("retention.controls_unreadable", {}, error);
  }
  const sweep = async (name: RetentionClass, run: () => Promise<number>) => {
    try {
      result[name] = await run();
    } catch (error) {
      logger.warn("retention.sweep_failed", { class: name }, error);
    }
  };

  for (const control of controls) {
    if (control.recoveryHoldUntil && control.recoveryHoldUntil > now) {
      held = [...held, control.workspaceId];
      continue;
    }
    const policy = retentionPolicy(control.retention);

    await sweep("importRuns", () =>
      pruneImportRuns(
        Prisma.sql`t."workspaceId" = ${control.workspaceId}`,
        policy.importRuns,
        now,
      ),
    );
  }
  // Workspaces without a control row follow the defaults and hold nothing.
  if (!held.length) {
    await sweep("importRuns", () =>
      pruneImportRuns(
        Prisma.sql`NOT EXISTS (
          SELECT 1 FROM "WorkspaceControl" c WHERE c."workspaceId" = t."workspaceId"
        )`,
        RETENTION_DEFAULTS.importRuns,
        now,
      ),
    );
    await sweep("deploymentRevisions", () =>
      pruneDeploymentRevisions(RETENTION_DEFAULTS.deploymentRevisions, now),
    );
    await sweep("backupRecords", () =>
      pruneBackupRecords(RETENTION_DEFAULTS.backupRecords, now),
    );
  }
  if (held.length) logger.info("retention.held", { workspaces: held.length });

  return { ...result, heldWorkspaces: held.length };
}
