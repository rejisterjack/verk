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
 * The manifest and dump read the same exported database snapshot.
 * With `--scheduled` the backup is recorded as
 * scheduled; either way a record of it is left in the database when the table exists, which is
 * how the daily sweep tells whether backups are still being taken.
 */
import { createHash, randomUUID } from "node:crypto";
import {
  mkdirSync,
  createReadStream,
  readdirSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";
import { Client } from "pg";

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

async function backup(db: Client) {
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const output = resolve(argument("--output") ?? `backups/verk-${timestamp}.dump`);
const takenAt = new Date();
const temporary = output + "." + randomUUID() + ".partial";
const query = async (text: string) => (await db.query<unknown[]>({ text, rowMode: "array" })).rows;
mkdirSync(dirname(output), { recursive: true, mode: 0o700 });
await db.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
const snapshot = await db.query<{ id: string }>("SELECT pg_export_snapshot() AS id");
try {
const tables = new Set((await query(
  "SELECT tablename FROM pg_tables WHERE schemaname = current_schema()",
)).map(row => String(row[0])));
const counts: Record<string, number> = {};
const included = COUNTED.filter(table => tables.has(table));
const counted = included.length ? await query(
  included.map(
    (table) => `SELECT '${table}', COUNT(*)::text FROM "${table}"`,
  ).join(" UNION ALL "),
) : [];
for (const [table, count] of counted) counts[String(table)] = Number(count);

// Every storage key the database points at, as the app's own function would read it.
const keys = new Set<string>();
const assetTables = ["Attachment", "DocumentAsset", "ProjectFile"].filter(table => tables.has(table));
const addresses = assetTables.length
  ? await query(assetTables.map(table => `SELECT "url" FROM "${table}"`).join(" UNION "))
  : [];

for (const [url] of addresses ?? []) {
  if (typeof url !== "string" || !url.startsWith("/api/files/")) continue;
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
const migrationRow = tables.has("_prisma_migrations") ? await query(
  'SELECT "migration_name" FROM "_prisma_migrations" WHERE "finished_at" IS NOT NULL AND "rolled_back_at" IS NULL ORDER BY "finished_at" DESC LIMIT 1',
) : [];
const deploymentRow = tables.has("DeploymentRevision") ? (await query(
  'SELECT "version", COALESCE("commit", \'\'), COALESCE("migration", \'\'), "configuration" FROM "DeploymentRevision" ORDER BY "recordedAt" DESC LIMIT 1',
) as string[][]) : [];
const keyVersionRows = tables.has("IntegrationCredential") ? await query(
  'SELECT DISTINCT "keyVersion" FROM "IntegrationCredential" ORDER BY "keyVersion"',
) : [];
writeFileSync(temporary, "", { flag: "wx", mode: 0o600 });
const result = spawnSync(
  "pg_dump",
  ["--format=custom", "--no-owner", "--no-acl", `--snapshot=${snapshot.rows[0]!.id}`, `--file=${temporary}`],
  { stdio: "inherit", env },
);

if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`pg_dump exited ${result.status}`);
await db.query("COMMIT");
const bytes = statSync(temporary).size;
const digest = createHash("sha256");
for await (const chunk of createReadStream(temporary)) digest.update(chunk);
const sha256 = digest.digest("hex");
const manifest = {
  version: 2,
  createdAt: takenAt.toISOString(),
  file: output,
  sha256,
  bytes,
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

writeFileSync(`${temporary}.json`, `${JSON.stringify(manifest, null, 2)}\n`, {
  mode: 0o600,
});
renameSync(temporary, output);
renameSync(`${temporary}.json`, `${output}.json`);

// The record lets the daily sweep tell whether backups are still being taken.
if (tables.has("BackupRecord")) await db.query(
  'INSERT INTO "BackupRecord" ("id", "sha256", "bytes", "takenAt", "kind", "manifest") VALUES ($1,$2,$3,$4,$5,$6)',
  [randomUUID(), sha256, bytes, takenAt, process.argv.includes("--scheduled") ? "scheduled" : "manual", JSON.stringify(manifest)],
);
process.stdout.write(`Backup written to ${output}\nSHA-256: ${sha256}\n`);
} finally {
  for (const file of [temporary, temporary + ".json"]) {
    try { unlinkSync(file); } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
}
}

const db = new Client({ connectionString: connection });
await db.connect();
try { await backup(db); } finally { await db.end(); }
