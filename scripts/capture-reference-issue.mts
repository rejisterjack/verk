// Run with Bun in the desktop checkout. The child runs in a fresh Git archive.
// All database writes go to an ephemeral, loopback-only PostgreSQL instance.
import { copyFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { strict as assert } from "node:assert";

const commit = "aa58159c0d6cd5de8fc0dce8e6fab019a830ca4e";
if (!process.argv.includes("--inside-archive")) {
  const root = resolve(import.meta.dir, "..");
  const dir = mkdtempSync(join(tmpdir(), "verk-legacy-"));
  function run(cwd: string, command: string[]) {
    const result = Bun.spawnSync(command, { cwd, stdout: "inherit", stderr: "inherit" });
    if (result.exitCode !== 0) throw new Error(command[0] + " failed in the reference comparison");
  }
  try {
    const archive = join(dir, "reference.tar");
    run(root, ["git", "archive", "--format=tar", "--output=" + archive, commit]);
    run(dir, ["tar", "-xf", archive]);
    copyFileSync(import.meta.path, join(dir, "capture.mts"));
    run(dir, ["bun", "install", "--frozen-lockfile"]);
    run(dir, ["bun", "capture.mts", "--inside-archive"]);
    const captured = await Bun.file(join(dir, "issue.capture.json")).json();
    const target = join(root, "docs/status/reference/issue.json");
    if (process.argv.includes("--write")) {
      await Bun.write(target, JSON.stringify(captured, null, 2) + "\n");
    } else {
      assert.deepEqual(captured, await Bun.file(target).json());
    }
    console.log("Reference issue capture matches " + commit);
  } finally {
    rmSync(dir, { recursive: true, force: true, maxRetries: 4 });
  }
  process.exit(0);
}

assert.equal(import.meta.dir, process.cwd());
assert.equal((await Bun.file("package.json").json()).version, "0.1.0");
const secret = () => randomBytes(32).toString("hex");

function docker(args: string[], env = {}) {
  const result = Bun.spawnSync(["docker", ...args], { env: { ...process.env, ...env } });
  if (result.exitCode !== 0) throw new Error("Docker " + args[0] + " failed");
  return result.stdout.toString().trim();
}

async function capture() {
  const { prisma } = await import("./lib/db");
  const { sha256 } = await import("./lib/utils");
  const { NextRequest } = await import("next/server");
  const list = await import("./app/api/teams/[teamId]/issues/route");
  const item = await import("./app/api/teams/[teamId]/issues/[issueId]/route");
  const name = "Reference";
  const slug = "reference";
  try {
    const user = await prisma.user.create({ data: { name, email: "fixture@example.invalid" } });
    const workspace = await prisma.workspace.create({ data: { name, slug } });
    const team = await prisma.team.create({
      data: { name, slug, key: "REF", workspaceId: workspace.id },
    });
    const teamId = team.id;
    await prisma.membership.create({ data: { userId: user.id, teamId, role: "OWNER" } });
    const token = "verk_" + secret();
    await prisma.apiKey.create({
      data: {
        teamId,
        name,
        keyHash: await sha256(token),
        prefix: token.slice(0, 12),
        createdById: user.id,
      },
    });
    const create = { title: "Compare this issue", status: "TODO" };
    const update = { title: "Accepted edit" };
    const stale = { title: "Rejected edit" };
    const path = "http://127.0.0.1/api/teams/" + teamId + "/issues";
    function request(url: string, method: string, data?: object, revision?: number, key = token) {
      const headers = new Headers({
        authorization: "Bearer " + key,
        "content-type": "application/json",
      });
      if (revision !== undefined) headers.set("if-match", '"' + revision + '"');
      return new NextRequest(url, { method, headers, body: JSON.stringify(data) });
    }
    async function success(response: Response, expected: number, title: string) {
      assert.equal(response.status, expected);
      const issue = await response.json();
      assert.equal(issue.title, title);
      assert.equal(issue.status, create.status);
      assert.equal(typeof issue.id, "string");
      assert(Number.isSafeInteger(issue.revision));
      return issue;
    }
    async function rejection(response: Response, status: number, code: string) {
      assert.equal(response.status, status);
      assert.equal((await response.json()).code, code);
      return { status, code };
    }
    const created = await success(
      await list.POST(request(path, "POST", create), { params: Promise.resolve({ teamId }) }),
      201,
      create.title,
    );
    const url = path + "/" + created.id;
    const context = { params: Promise.resolve({ teamId, issueId: created.id }) };
    const unauthenticated = await rejection(
      await item.GET(request(url, "GET", undefined, undefined, "verk_" + secret()), context),
      401,
      "UNAUTHORIZED",
    );
    const edited = await success(
      await item.PATCH(request(url, "PATCH", update, created.revision), context),
      200,
      update.title,
    );
    assert.equal(edited.revision, created.revision + 1);
    const conflict = await rejection(
      await item.PATCH(request(url, "PATCH", stale, created.revision), context),
      409,
      "CONFLICT",
    );
    const current = await success(await item.GET(request(url, "GET"), context), 200, update.title);
    assert.equal(current.revision, edited.revision);
    // Only validated fields are persisted. Never serialize headers, raw bodies or database IDs.
    const project = ({
      title,
      status,
      revision,
    }: {
      title: string;
      status: string;
      revision: number;
    }) => ({ title, status, revision });
    return {
      commit,
      provenance: "Tagged Next.js route handlers with isolated PostgreSQL 17 and an API key",
      create,
      update,
      stale,
      unauthenticated,
      conflict,
      responses: {
        created: project(created),
        updated: project(edited),
        afterConflict: project(current),
      },
    };
  } finally {
    await prisma.$disconnect();
  }
}

const password = secret();
const id = docker(
  [
    "run",
    "--rm",
    "-d",
    "-p",
    "127.0.0.1::5432",
    "-e",
    "POSTGRES_PASSWORD",
    "--tmpfs",
    "/var/lib/postgresql/data",
    "pgvector/pgvector:pg17",
  ],
  { POSTGRES_PASSWORD: password },
);
try {
  const endpoint = docker(["port", id, "5432/tcp"]);
  assert.match(endpoint, /^127\.0\.0\.1:\d+$/);
  process.env.DATABASE_URL = process.env.DIRECT_URL =
    "postgresql://postgres:" + password + "@" + endpoint + "/postgres";
  process.env.AUTH_SECRET = secret();
  for (let attempt = 0; ; attempt++) {
    try {
      docker(["exec", id, "pg_isready", "-h", "127.0.0.1", "-U", "postgres"]);
      break;
    } catch (error) {
      if (attempt >= 60) throw error;
      await Bun.sleep(500);
    }
  }
  const { Client } = await import("pg");
  const connection = new Client({ connectionString: process.env.DATABASE_URL });
  await connection.connect();
  await connection.end();
  const migrate = Bun.spawnSync(["bun", "run", "db:deploy"], { env: { ...process.env } });
  if (migrate.exitCode !== 0) throw new Error("Reference migration failed");
  await Bun.write("issue.capture.json", JSON.stringify(await capture(), null, 2) + "\n");
} finally {
  docker(["stop", "-t", "2", id]);
}
