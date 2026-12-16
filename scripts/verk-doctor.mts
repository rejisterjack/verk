/**
 * `bun run doctor`: is this checkout ready to develop and run Verk?
 *
 * Checks the environment, the database and its migrations, the generated
 * Prisma client (and whether a running dev server predates it), and the MCP
 * endpoint. Says what it found and what to do about it. Never prints a
 * credential, only whether one is set.
 */
import { existsSync, statSync } from "node:fs";
import { spawnSync } from "node:child_process";

import { PrismaClient } from "../lib/generated/prisma/client";
import { createPrismaAdapter } from "../lib/prisma-adapter";

type Level = "ok" | "warn" | "fail" | "info";

const results: Record<Level, number> = { ok: 0, warn: 0, fail: 0, info: 0 };
const MARK: Record<Level, string> = {
  ok: "ok  ",
  warn: "WARN",
  fail: "FAIL",
  info: "info",
};

function report(level: Level, name: string, detail: string, advice?: string) {
  results[level] += 1;
  console.log(`${MARK[level]}  ${name}: ${detail}`);
  if (advice) console.log(`       -> ${advice}`);
}

function run(command: string, args: string[], timeout = 120_000) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout });

  return {
    code: result.status ?? 1,
    text: `${result.stdout ?? ""}${result.stderr ?? ""}`,
  };
}

function mtime(path: string) {
  try {
    return statSync(path).mtimeMs;
  } catch {
    return 0;
  }
}

function checkEnvironment() {
  console.log("\nEnvironment");

  for (const name of ["DATABASE_URL", "AUTH_SECRET", "AUTH_URL"]) {
    report(
      process.env[name] ? "ok" : "fail",
      name,
      process.env[name] ? "set" : "not set",
    );
  }

  if (!process.env.DIRECT_URL) {
    report(
      "warn",
      "DIRECT_URL",
      "not set: migrations fall back to DATABASE_URL",
      "Set it to a direct, unpooled connection to the same database",
    );
  }

  const secret = process.env.AUTH_SECRET ?? "";

  if (secret && secret.length < 32) {
    report(
      "warn",
      "AUTH_SECRET",
      `${secret.length} characters`,
      "Use at least 32. It signs sessions, collaboration tokens and dry-run previews",
    );
  }
  for (const name of [
    "AI_API_KEY",
    "BLOB_READ_WRITE_TOKEN",
    "AUTH_GITHUB_ID",
  ]) {
    report(
      "info",
      name,
      process.env[name]
        ? "set"
        : "not set: the feature that needs it stays off",
    );
  }
}

function checkSchema() {
  console.log("\nSchema");

  const status = run("bunx", ["prisma", "migrate", "status"]);

  if (/up to date/i.test(status.text)) {
    report("ok", "migrations", "the database has every migration");
  } else {
    report(
      "warn",
      "migrations",
      status.text.trim().split("\n").slice(-2).join(" | ").slice(0, 160),
      "Run: bunx prisma migrate deploy",
    );
  }

  const drift = run("bun", ["scripts/check-migration-drift.mts"]);

  if (drift.code === 0) {
    report("ok", "drift", "the database matches prisma/schema.prisma");
  } else {
    report(
      "warn",
      "drift",
      "the database differs from prisma/schema.prisma",
      "Read the last lines of: bun scripts/check-migration-drift.mts",
    );
  }
}

/** When the process listening on port 23817 started, or null when none does. */
function devServerStartedAt(): number | null {
  const listening = run("lsof", ["-ti", "tcp:23817", "-sTCP:LISTEN"], 10_000)
    .text.trim()
    .split("\n")
    .filter(Boolean);

  if (listening.length === 0) return null;

  // `etime` reads [[days-]hh:]mm:ss.
  const parts = run("ps", ["-o", "etime=", "-p", listening[0]!], 10_000)
    .text.trim()
    .replace("-", ":")
    .split(":")
    .map(Number);

  if (parts.length === 0 || parts.some((part) => Number.isNaN(part))) {
    return null;
  }
  const seconds = parts.reduce((total, part) => total * 60 + part, 0);

  return Date.now() - seconds * 1000;
}

function checkGeneratedClient() {
  console.log("\nGenerated code");

  const schema = mtime("prisma/schema.prisma");
  const client = mtime("lib/generated/prisma/internal/class.ts");

  if (client === 0 || schema > client) {
    report(
      "warn",
      "prisma client",
      client === 0 ? "not generated" : "older than prisma/schema.prisma",
      "Run: bunx prisma generate",
    );
    return;
  }
  report("ok", "prisma client", "generated after the last schema change");

  const started = devServerStartedAt();

  if (started !== null && started < client) {
    report(
      "warn",
      "dev server",
      "the one on port 23817 started before the Prisma client was generated",
      "Restart it: bun run dev. A server keeps the client it loaded, so new tables are missing from it",
    );
  }
}

async function checkDatabase() {
  console.log("\nDatabase");

  const url = process.env.DATABASE_URL;

  if (!url) return;

  let host = "unreadable";

  try {
    host = new URL(url).hostname;
  } catch {
    // Reported below by the failed connection.
  }
  const local = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(host);
  const prisma = new PrismaClient({ adapter: createPrismaAdapter(url) });

  try {
    const samples: number[] = [];

    for (let i = 0; i < 3; i++) {
      const started = performance.now();

      await prisma.$queryRawUnsafe("SELECT 1");
      samples.push(Math.round(performance.now() - started));
    }
    const best = Math.min(...samples);

    report(
      "ok",
      "connection",
      `${host} (${local ? "local" : "remote"}). A round query takes ${best} ms`,
    );
    if (!local && best > 80) {
      report(
        "warn",
        "latency",
        `${best} ms for the simplest possible query`,
        "Every page, test and tool call pays this. A local Postgres makes development many times faster: docs/local-database.md",
      );
    }
  } catch (error) {
    report("fail", "connection", String(error).slice(0, 160));
  } finally {
    await prisma.$disconnect();
  }
}

const MCP_HEADERS = {
  "Content-Type": "application/json",
  Accept: "application/json, text/event-stream",
};
const INITIALIZE = JSON.stringify({
  jsonrpc: "2.0",
  id: "doctor",
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "verk-doctor", version: "0" },
  },
});

async function checkMcp() {
  console.log("\nMCP");

  const base = process.env.VERK_BASE_URL ?? "http://localhost:23817";
  let health: Response;

  try {
    health = await fetch(`${base}/api/health`, {
      signal: AbortSignal.timeout(8_000),
    });
  } catch {
    report(
      "info",
      "server",
      `nothing answers at ${base}`,
      "Start it: bun run dev",
    );
    return;
  }
  report(
    health.ok ? "ok" : "fail",
    "health",
    `${base}/api/health answers ${health.status}`,
  );

  const anonymous = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: MCP_HEADERS,
    body: INITIALIZE,
    signal: AbortSignal.timeout(15_000),
  });

  if (anonymous.status === 401) {
    report("ok", "authentication", "a call without a key is refused");
  } else {
    report(
      "fail",
      "authentication",
      `expected 401 without a key, got ${anonymous.status}`,
    );
  }

  const key = process.env.VERK_API_KEY;

  if (!key) {
    report(
      "info",
      "tool list",
      "not checked",
      "Set VERK_API_KEY to list the tools, or run: bun run mcp:acceptance",
    );
    return;
  }

  const listed = await fetch(`${base}/api/mcp`, {
    method: "POST",
    headers: { ...MCP_HEADERS, Authorization: `Bearer ${key}` },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: "doctor",
      method: "tools/list",
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const payload = (await listed.json()) as {
    result?: { tools?: unknown[] };
  };

  // A key that is set and refused is a stale key, not a broken checkout.
  // A server error is.
  const refused = listed.status === 401 || listed.status === 403;

  report(
    listed.ok && payload.result?.tools ? "ok" : refused ? "warn" : "fail",
    "tool list",
    listed.ok
      ? `${payload.result?.tools?.length ?? 0} tools for this key`
      : refused
        ? "the key in VERK_API_KEY is refused: revoked, or made for another database"
        : `HTTP ${listed.status}`,
    refused
      ? "Set VERK_API_KEY to a current team key, or unset it to skip this check"
      : undefined,
  );
}

function checkJobs() {
  console.log("\nBackground jobs");

  report(
    "info",
    "queue",
    "jobs run when /api/cron/jobs is called",
    'Nothing calls it in development unless you do. To run what is due: curl -H "Authorization: Bearer $CRON_SECRET" http://localhost:23817/api/cron/jobs',
  );
}

console.log("Verk doctor");

checkEnvironment();
await checkDatabase();
checkSchema();
checkGeneratedClient();
await checkMcp();
checkJobs();

console.log(
  `\n${results.fail} failed, ${results.warn} to look at, ${results.ok} checks passed`,
);
if (results.fail > 0) process.exitCode = 1;
