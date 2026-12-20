/**
 * A logical backup of the Verk database, and the manifest that describes it.
 *
 *   bun run db:backup [--output <file.dump>] [--scheduled]
 *   bun run db:backup --prune <directory> --keep-days <n>
 *
 * The dump is taken with `pg_dump`. Beside it a version 2 manifest records what the backup
 * holds, so a restored target can be read back against it (docs/runbooks/backup-restore.md):
 * the dump's digest and size, the newest migration, the rows by table, every storage key the
 * database pointed at, the release that served and which secrets the deployment needed — by
 * name only. No row and no secret value is ever written to the manifest.
 *
 * The database facts come from `psql`. Where it is not available the dump is still taken and
 * the manifest says what it could not read. With `--scheduled` the backup is recorded as
 * scheduled; either way a record of it is left in the database when the table exists, which is
 * how the daily sweep tells whether backups are still being taken.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function argument(name: string) {
  const at = process.argv.indexOf(name);

  return at >= 0 ? process.argv[at + 1] : undefined;
}

/** Deletes backups older than the given days from a directory. Only this script's files go. */
function prune(directory: string, keepDays: number) {
  const before = Date.now() - keepDays * 86_400_000;
  let removed = 0;

  for (const name of readdirSync(directory)) {
    if (!/^verk-.*\.dump(\.json)?$/.test(name)) continue;
    const file = resolve(directory, name);

    if (statSync(file).mtimeMs >= before) continue;
    unlinkSync(file);
    removed += 1;
  }
  process.stdout.write(`Removed ${removed} backup file(s) older than ${keepDays} days.\n`);
}

if (process.argv.includes("--prune")) {
  const directory = argument("--prune");
  const keepDays = Number(argument("--keep-days"));

  if (!directory || !Number.isInteger(keepDays) || keepDays < 1)
    throw new Error("Pass --prune <directory> and --keep-days <n>");
  prune(directory, keepDays);
  process.exit(0);
}

const connection = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

if (!connection) throw new Error("DIRECT_URL or DATABASE_URL is required");

const env = { ...process.env, PGDATABASE: connection };

/** One query through `psql`, as rows of columns; null when psql is missing or the query fails. */
function psql(sql: string): string[][] | null {
  const result = spawnSync(
    "psql",
    [
      "--no-psqlrc",
      "--quiet",
      "--tuples-only",
      "--no-align",
      "--field-separator",
      "\t",
      "--set",
      "ON_ERROR_STOP=1",
      "--command",
      sql,
    ],
    { encoding: "utf8", env },
  );

  if (result.error || result.status !== 0) return null;
  return result.stdout.split("\n").filter(Boolean).map((line) => line.split("\t"));
}

/** The tables a restore is counted by. The same list the verification reads. */
const COUNTED = [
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
];

/** Secrets by name only: which of them this deployment was given. */
const SECRET_NAMES = [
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
];

const counts: Record<string, number> = {};
const counted = psql(
  COUNTED.map(
    (table) => `SELECT '${table}', COUNT(*)::text FROM "${table}"`,
  ).join(" UNION ALL "),
);

if (counted)
  for (const [table, count] of counted)
    if (table) counts[table] = Number(count);
else process.stderr.write("The rows by table could not be read; the manifest has no counts.\n");

// Every storage key the database points at, as the app's own function would read it.
const keys = new Set<string>();
const addresses = psql(
  'SELECT "url" FROM "Attachment" UNION SELECT "url" FROM "DocumentAsset" UNION SELECT "url" FROM "ProjectFile"',
);

for (const [url] of addresses ?? []) {
  if (!url?.startsWith("/api/files/")) continue;
  try {
    keys.add(
      url
        .slice("/api/files/".length)
        .split("/")
        .map((segment) => decodeURIComponent(segment))
        .join("/"),
    );
  } catch {
    // An address that does not decode is not one of ours.
  }
}
const sortedKeys = [...keys].sort();
const migrationRow = psql(
  'SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "completed_at" DESC LIMIT 1',
);
const deploymentRow = psql(
  'SELECT "version", COALESCE("commit", \'\'), COALESCE("migration", \'\'), "configuration" FROM "DeploymentRevision" ORDER BY "recordedAt" DESC LIMIT 1',
);
const keyVersionRows = psql(
  'SELECT DISTINCT "keyVersion" FROM "IntegrationCredential" ORDER BY "keyVersion"',
);

const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const output = resolve(
  argument("--output") ?? `backups/verk-${timestamp}.dump`,
);
const takenAt = new Date();

mkdirSync(dirname(output), { recursive: true });
const result = spawnSync(
  "pg_dump",
  ["--format=custom", "--no-owner", "--no-acl", `--file=${output}`],
  { stdio: "inherit", env },
);

if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`pg_dump exited ${result.status}`);
const bytes = readFileSync(output);
const sha256 = createHash("sha256").update(bytes).digest("hex");
const manifest = {
  version: 2,
  createdAt: takenAt.toISOString(),
  file: output,
  sha256,
  bytes: bytes.length,
  migration: migrationRow?.[0]?.[0] ?? null,
  counts,
  objects: {
    count: sortedKeys.length,
    digest: createHash("sha256").update(sortedKeys.join("\n")).digest("hex"),
    keys: sortedKeys,
  },
  deployment: deploymentRow
    ? {
        version: deploymentRow[0] ?? "",
        commit: deploymentRow[1] || null,
        migration: deploymentRow[2] || null,
        configuration: deploymentRow[3] ?? "",
      }
    : null,
  secretReferences: {
    env: SECRET_NAMES.filter((name) => Boolean(process.env[name])),
    credentialKeyVersions: (keyVersionRows ?? []).flatMap((row) =>
      Number.isFinite(Number(row[0])) ? [Number(row[0])] : [],
    ),
  },
};

writeFileSync(`${output}.json`, `${JSON.stringify(manifest, null, 2)}\n`, {
  mode: 0o600,
});

// The record lets the daily sweep tell whether backups are still being taken.
const recorded = psql(
  `INSERT INTO "BackupRecord" ("id", "sha256", "bytes", "takenAt", "kind", "manifest") VALUES ('${randomUUID()}', '${sha256}', ${bytes.length}, '${takenAt.toISOString()}', '${process.argv.includes("--scheduled") ? "scheduled" : "manual"}', '${JSON.stringify(manifest).replace(/'/g, "''")}')`,
);

if (!recorded)
  process.stderr.write("The backup was not recorded in the database.\n");
process.stdout.write(`Backup written to ${output}\nSHA-256: ${sha256}\n`);
