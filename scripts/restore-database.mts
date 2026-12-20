import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { spawnSync } from "node:child_process";

function argument(name: string) {
  const at = process.argv.indexOf(name);

  return at >= 0 ? process.argv[at + 1] : undefined;
}

const connection = process.env.DIRECT_URL ?? process.env.DATABASE_URL;
const inputArg = argument("--input");

if (!connection) throw new Error("DIRECT_URL or DATABASE_URL is required");
if (!inputArg) throw new Error("Pass the explicit dump path with --input");
const database = new URL(connection).pathname.replace(/^\//, "");
const confirmation = argument("--confirm-database");

if (!database || confirmation !== database) {
  throw new Error(
    `Restore is destructive. Re-run with --confirm-database ${database || "<database>"}`,
  );
}
const input = resolve(inputArg);
const manifest = JSON.parse(readFileSync(`${input}.json`, "utf8")) as {
  sha256?: string;
};
const actual = createHash("sha256").update(readFileSync(input)).digest("hex");

if (!manifest.sha256 || manifest.sha256 !== actual) {
  throw new Error("Backup checksum does not match its manifest");
}
const inspect = spawnSync("pg_restore", ["--list", input], {
  stdio: "ignore",
});

if (inspect.error) throw inspect.error;
if (inspect.status !== 0) throw new Error("Backup archive is not readable");
const result = spawnSync(
  "pg_restore",
  ["--clean", "--if-exists", "--no-owner", "--no-acl", input],
  {
    stdio: "inherit",
    env: { ...process.env, PGDATABASE: connection },
  },
);

if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`pg_restore exited ${result.status}`);
process.stdout.write(
  `Restore completed for database ${database}.\n` +
    "Before anything writes to it, read the target back against the backup's manifest:\n" +
    "  POST <origin>/api/workspaces/<workspaceId>/backups/verify with the .json file as the body\n",
);
