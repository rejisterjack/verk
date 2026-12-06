import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { spawnSync } from "node:child_process";

function argument(name: string) {
  const at = process.argv.indexOf(name);

  return at >= 0 ? process.argv[at + 1] : undefined;
}

const connection = process.env.DIRECT_URL ?? process.env.DATABASE_URL;

if (!connection) throw new Error("DIRECT_URL or DATABASE_URL is required");
const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
const output = resolve(
  argument("--output") ?? `backups/verk-${timestamp}.dump`,
);

mkdirSync(dirname(output), { recursive: true });
const result = spawnSync(
  "pg_dump",
  ["--format=custom", "--no-owner", "--no-acl", `--file=${output}`],
  {
    stdio: "inherit",
    env: { ...process.env, PGDATABASE: connection },
  },
);

if (result.error) throw result.error;
if (result.status !== 0) throw new Error(`pg_dump exited ${result.status}`);
const sha256 = createHash("sha256").update(readFileSync(output)).digest("hex");
const manifest = {
  version: 1,
  createdAt: new Date().toISOString(),
  file: output,
  sha256,
};

writeFileSync(`${output}.json`, `${JSON.stringify(manifest, null, 2)}\n`, {
  mode: 0o600,
});
process.stdout.write(`Backup written to ${output}\nSHA-256: ${sha256}\n`);
