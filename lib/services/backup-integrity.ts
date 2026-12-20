import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import path from "node:path";

import { Prisma } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import {
  keyForFileUrl,
  listObjects,
  objectStorageConfigured,
} from "@/lib/object-storage";

/**
 * What a backup says about the database and the objects it pointed at when it was taken, and
 * the check that reads a restored target back against it. A manifest holds names, counts and
 * digests: never a row, never a secret value, never a storage address anyone could open.
 */

/** The tables a restore is counted by. Fixed names; none is ever built from input. */
export const COUNTED_TABLES = [
  "Workspace",
  "Team",
  "User",
  "Membership",
  "Issue",
  "Comment",
  "Project",
  "Cycle",
  "Document",
  "Attachment",
  "SourceMapping",
  "ImportRun",
  "ImportCheckpoint",
  "ImportManifest",
  "ReconciliationItem",
  "DeferredEdge",
] as const;

/** Secrets by name only, so a restore can be told which it must be given again. */
export const SECRET_NAMES = [
  "DATABASE_URL",
  "DIRECT_URL",
  "AUTH_SECRET",
  "AUTH_URL",
  "CRON_SECRET",
  "CREDENTIAL_ENCRYPTION_KEY",
  "S3_SECRET_ACCESS_KEY",
  "BLOB_READ_WRITE_TOKEN",
  "RESEND_API_KEY",
  "SLACK_BOT_TOKEN",
  "GITHUB_TOKEN",
  "SENTRY_DSN",
] as const;

export type BackupManifest = {
  version: 2;
  createdAt: string;
  sha256: string;
  bytes: number;
  /** The newest migration applied when the backup was taken. */
  migration: string | null;
  /** Rows by table when the backup was taken. */
  counts: Record<string, number>;
  /** The storage keys the database pointed at: how many, a digest of them, and the keys. */
  objects: { count: number; digest: string; keys: string[] };
  /** The release and configuration digest that served, with no secret in it. */
  deployment: {
    version: string;
    commit: string | null;
    migration: string | null;
    configuration: string;
  } | null;
  /** Which secrets the deployment needed, by name, and the key versions of stored credentials. */
  secretReferences: { env: string[]; credentialKeyVersions: number[] };
};

const digestOf = (values: string[]) =>
  createHash("sha256").update(values.join("\n")).digest("hex");

/** Every storage key the database points at: what a restore must find back in object storage. */
export async function referencedObjectKeys(): Promise<string[]> {
  const rows = await prisma.$queryRaw<{ url: string }[]>`
    SELECT "url" FROM "Attachment"
    UNION SELECT "url" FROM "DocumentAsset"
    UNION SELECT "url" FROM "ProjectFile"
  `;

  return [
    ...new Set(
      rows.flatMap((row) => {
        const key = keyForFileUrl(row.url);

        return key ? [key] : [];
      }),
    ),
  ].sort();
}

async function newestMigration(): Promise<string | null> {
  try {
    const rows = (await prisma.$queryRaw<{ migration_name: string }[]>`
      SELECT migration_name FROM "_prisma_migrations"
      WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
      ORDER BY completed_at DESC LIMIT 1
    `) as { migration_name: string }[];

    return rows[0]?.migration_name ?? null;
  } catch {
    return null;
  }
}

/** The facts of this deployment as it stands, in the shape a manifest keeps them. */
export async function backupFacts() {
  const counts: Record<string, number> = {};

  for (const table of COUNTED_TABLES) {
    const rows = (await prisma.$queryRaw<{ count: number }>(
      Prisma.sql`SELECT COUNT(*)::int AS count FROM ${Prisma.raw(`"${table}"`)}`,
    )) as { count: number }[];

    counts[table] = Number(rows[0]?.count ?? 0);
  }
  const [keys, migration, deployment, keyVersions] = await Promise.all([
    referencedObjectKeys(),
    newestMigration(),
    prisma.deploymentRevision.findFirst({
      orderBy: { recordedAt: "desc" },
      select: {
        version: true,
        commit: true,
        migration: true,
        configuration: true,
      },
    }),
    prisma.integrationCredential.findMany({
      distinct: ["keyVersion"],
      select: { keyVersion: true },
      orderBy: { keyVersion: "asc" },
    }),
  ]);

  return {
    counts,
    migration,
    objects: { count: keys.length, digest: digestOf(keys), keys },
    deployment,
    secretReferences: {
      env: SECRET_NAMES.filter((name) => Boolean(process.env[name])),
      credentialKeyVersions: keyVersions.map((row) => row.keyVersion),
    },
  };
}

/** Records a backup that was taken. The same digest twice is the same backup. */
export async function recordBackup(input: {
  sha256: string;
  bytes: number;
  takenAt: Date;
  kind: "manual" | "scheduled";
  manifest: BackupManifest;
}) {
  return prisma.backupRecord.upsert({
    where: { sha256: input.sha256 },
    create: input,
    update: {},
    select: { id: true, takenAt: true, kind: true },
  });
}

/** Whether the newest backup is recent enough. Null dates mean no backup was ever recorded. */
export async function backupStatus(now = new Date(), maxAgeDays = 2) {
  const newest = await prisma.backupRecord.findFirst({
    orderBy: { takenAt: "desc" },
    select: { takenAt: true, kind: true, bytes: true },
  });
  const ageDays = newest
    ? Math.floor((now.getTime() - newest.takenAt.getTime()) / 86_400_000)
    : null;

  return {
    lastBackupAt: newest?.takenAt.toISOString() ?? null,
    lastBackupKind: newest?.kind ?? null,
    ageDays,
    /** No backup has been recorded in the allowed age, including none at all. */
    stale: ageDays === null || ageDays > maxAgeDays,
    ...(newest ? { bytes: newest.bytes } : {}),
  };
}

/** Where a migration name stands in this checkout's history, or -1 when it is not known here. */
function migrationRank(name: string | null): number {
  if (!name) return -1;

  try {
    const order = readdirSync(path.join(process.cwd(), "prisma", "migrations"))
      .filter((entry) => /^\d{14}_/.test(entry))
      .sort();

    return order.indexOf(order.find((entry) => entry.endsWith(`_${name}`)) ?? "");
  } catch {
    return -1;
  }
}

/**
 * Reads a restored target back against the manifest of the backup it was restored from. Run it
 * on an isolated target before anything writes to it: the counts are compared as they are now.
 *
 * It changes nothing. It reports every table whose count differs, a schema older than the
 * backup's (a newer one is fine: migrations are additive), and every object the database points
 * at that is not in storage.
 */
export async function verifyRestore(
  manifest: BackupManifest,
  options: { storage?: boolean } = {},
) {
  const problems: string[] = [];
  const facts = await backupFacts();
  const counts = Object.entries(manifest.counts ?? {}).map(([table, expected]) => {
    const actual = facts.counts[table] ?? null;

    if (actual !== expected)
      problems.push(
        `${table}: ${actual ?? "unknown"} rows here, ${expected} in the backup`,
      );
    return { table, expected, actual, ok: actual === expected };
  });

  const here = migrationRank(facts.migration);
  const there = migrationRank(manifest.migration);
  const migration = {
    expected: manifest.migration,
    actual: facts.migration,
    ok:
      facts.migration === manifest.migration ||
      (here >= 0 && there >= 0 ? here >= there : true),
  };

  if (!migration.ok)
    problems.push(
      `the schema here (${facts.migration}) is older than the backup's (${manifest.migration})`,
    );

  const keys = manifest.objects?.keys ?? [];
  let missing: string[] = [];
  let checked = false;

  if (options.storage !== false && objectStorageConfigured() && keys.length) {
    checked = true;
    const stored = new Set((await listObjects("")).map((object) => object.key));

    missing = keys.filter((key) => !stored.has(key));
    if (missing.length)
      problems.push(
        `${missing.length} of ${keys.length} stored objects the database points at are not in storage`,
      );
  } else if (keys.length) {
    problems.push(
      "object storage is not configured here, so the stored objects were not checked",
    );
  }

  return {
    ok: problems.length === 0,
    problems,
    counts,
    migration,
    objects: {
      expected: keys.length,
      checked,
      missingCount: missing.length,
      missing: missing.slice(0, 100),
    },
    /** Which secrets the backup needed that this deployment has not been given. */
    missingSecrets: manifest.secretReferences.env.filter(
      (name) => !process.env[name],
    ),
    checkedAt: new Date().toISOString(),
  };
}
