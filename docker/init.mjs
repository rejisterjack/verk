#!/usr/bin/env node
/**
 * `init` container (docker/Dockerfile, target `tools`): prepares a deployment
 * before the app serves, then exits. compose.yaml runs it once per
 * `docker compose up`, and `app` starts only after it succeeded.
 *
 *   1. wait for Postgres
 *   2. prisma migrate deploy — pending migrations only
 *   3. scripts/storage-init.mts — create the object-storage bucket and prove
 *      the credentials; retried while the store is still starting
 *
 * The database is never seeded: a new one stays empty until someone registers.
 *
 *   DATABASE_URL / DIRECT_URL   the database (required)
 */
import { spawnSync } from "node:child_process";
import net from "node:net";

const DATABASE_WAIT_MS = 120_000;
const STORAGE_WAIT_MS = 90_000;
const RETRY_DELAY_MS = 1_000;

function log(message) {
  console.log(`[verk] ${message}`);
}

function fail(message) {
  console.error(`[verk] ${message}`);
  process.exit(1);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** A TCP connection is enough: Postgres opens its listener only once it accepts queries. */
function acceptsConnections(hostname, port) {
  return new Promise((resolve) => {
    const socket = net.connect({ host: hostname, port });

    socket.setTimeout(2_000);
    socket.once("connect", () => {
      socket.end();
      resolve(true);
    });
    socket.once("error", () => {
      socket.destroy();
      resolve(false);
    });
    socket.once("timeout", () => {
      socket.destroy();
      resolve(false);
    });
  });
}

async function waitForDatabase(connectionString) {
  const { hostname, port } = new URL(connectionString);
  const deadline = Date.now() + DATABASE_WAIT_MS;

  while (!(await acceptsConnections(hostname, Number(port) || 5432))) {
    if (Date.now() >= deadline) {
      fail(
        `Postgres at ${hostname}:${port || 5432} accepted no connection within ${DATABASE_WAIT_MS / 1000}s`,
      );
    }
    await sleep(RETRY_DELAY_MS);
  }
}

/** Run one step in the foreground; a failure ends the container. */
function run(command, args) {
  const result = spawnSync(command, args, {
    stdio: "inherit",
    env: process.env,
  });

  if (result.error) fail(result.error.message);

  return result.status ?? 1;
}

const url = process.env.DIRECT_URL || process.env.DATABASE_URL;

if (!url) fail("DATABASE_URL is not set");

// The host never carries credentials; the URL itself stays out of the log.
log(`waiting for Postgres at ${new URL(url).host}`);
await waitForDatabase(url);

log("applying pending migrations: prisma migrate deploy");
if (
  run("node", ["node_modules/prisma/build/index.js", "migrate", "deploy"]) !== 0
) {
  process.exit(1);
}

log("the database is never seeded: it stays as it is");

// The store may still be starting next door: keep asking until it answers.
for (const started = Date.now(); ; await sleep(2_000)) {
  if (run("bun", ["scripts/storage-init.mts"]) === 0) break;

  if (Date.now() - started >= STORAGE_WAIT_MS) {
    fail(`object storage was not ready within ${STORAGE_WAIT_MS / 1000}s`);
  }
  log("object storage is not answering yet; retrying");
}

log("initialised: the app can start");
