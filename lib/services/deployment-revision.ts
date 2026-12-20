import { randomUUID } from "node:crypto";

import { environmentName } from "@/lib/environment";
import { deploymentHealth } from "@/lib/config-health";
import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { sha256 } from "@/lib/utils";

/**
 * Records what revision an instance serves: the app version, the commit, the newest migration
 * applied and a digest of which capabilities are configured. One row per distinct revision an
 * instance meets in an hour, so a serverless fleet of many short-lived instances still writes
 * a handful of rows. Names and booleans only: no secret value is ever written here.
 */

const instance = randomUUID();
const HOUR_MS = 60 * 60 * 1000;
let recording: Promise<string | null> | null = null;

async function newestMigration(): Promise<string | null> {
  try {
    const rows = (await prisma.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY completed_at DESC LIMIT 1
    `) as { migration_name: string }[];

    return rows[0]?.migration_name ?? null;
  } catch {
    // A target without the migrations table (a fresh or a managed one) has none to name.
    return null;
  }
}

async function write(): Promise<string | null> {
  const health = deploymentHealth();
  const environment = environmentName();
  const version =
    process.env.VERK_RELEASE ??
    process.env.npm_package_version ??
    process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 12) ??
    "unknown";
  const commit = process.env.VERK_COMMIT ?? process.env.VERCEL_GIT_COMMIT_SHA ?? null;
  const migration = await newestMigration();
  const configuration = await sha256(
    JSON.stringify({
      integrations: health.integrations.map((row) => [row.key, row.configured]),
      storage: [
        Boolean(process.env.BLOB_READ_WRITE_TOKEN),
        Boolean(process.env.S3_ENDPOINT),
      ].join(),
      auth: ["AUTH_GITHUB_ID", "AUTH_GOOGLE_ID", "AUTH_OIDC_ISSUER", "SAML_IDP_SSO_URL"]
        .map((name) => Boolean(process.env[name]))
        .join(),
      outboundEffects: process.env.VERK_OUTBOUND_EFFECTS !== "0",
    }),
  );
  const since = new Date(Date.now() - HOUR_MS);
  const known = await prisma.deploymentRevision.findFirst({
    where: {
      environment,
      version,
      commit,
      migration,
      configuration,
      recordedAt: { gte: since },
    },
    select: { id: true },
  });

  if (known) return known.id;
  const row = await prisma.deploymentRevision.create({
    data: { environment, version, commit, migration, configuration, instance },
    select: { id: true },
  });

  logger.info("deployment.revision_recorded", { environment, version, migration });
  return row.id;
}

/**
 * Called once per instance when the server starts. Resolves to the row's id, or null when the
 * database could not take it; a failure here is logged and never stops the server.
 */
export function recordDeploymentRevision(): Promise<string | null> {
  recording ??= write().catch((error) => {
    logger.warn("deployment.revision_failed", {}, error);
    return null;
  });
  return recording;
}

/** The newest revisions, for the system page and an operator reading what ran where. */
export async function recentDeploymentRevisions(take = 10) {
  return prisma.deploymentRevision.findMany({
    orderBy: { recordedAt: "desc" },
    take: Math.min(50, Math.max(1, take)),
    select: {
      environment: true,
      version: true,
      commit: true,
      migration: true,
      recordedAt: true,
    },
  });
}
