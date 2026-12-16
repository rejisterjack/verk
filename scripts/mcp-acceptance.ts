/**
 * Acceptance run for the Verk MCP server: what an agent does in a first
 * session, through the real HTTP endpoint against the real database. It makes
 * a temporary ADMIN key, labels everything it creates, and removes all of it
 * afterwards, whatever happens.
 *
 * Usage: bun run mcp:acceptance  (VERK_BASE_URL defaults to localhost:23817)
 *
 * It runs as a team that already exists and one of that team''s owners:
 * VERK_TEAM_SLUG and VERK_USER_EMAIL when set, else the first team and its
 * first owner — the whole database on a fresh install. Nothing is seeded.
 */
import "dotenv/config";
import { createHash, randomBytes } from "node:crypto";

import { PrismaClient } from "../lib/generated/prisma/client";
import { createPrismaAdapter } from "../lib/prisma-adapter";

const baseUrl = process.env.VERK_BASE_URL ?? "http://localhost:23817";
const stamp = Date.now().toString(36);
/** Every title the run creates starts with this, so cleanup can find them. */
const TAG = `[acceptance ${stamp}]`;
const KEY_PREFIX = `acceptance-${stamp}`;

const prisma = new PrismaClient({
  adapter: createPrismaAdapter(process.env.DATABASE_URL!),
});

type Data = Record<string, unknown>;
type CallResult = {
  content: { type: string; text?: string }[];
  structuredContent?: Data;
  isError?: boolean;
  _meta?: Data;
};
type ListedTool = {
  name: string;
  description?: string;
  annotations?: { readOnlyHint?: boolean };
  inputSchema?: { properties?: Record<string, unknown> };
};

let failed = 0;
let apiKey = "";

function check(name: string, ok: boolean, detail?: unknown) {
  if (ok) {
    console.log(`ok   ${name}`);
    return;
  }
  failed += 1;
  console.log(
    `FAIL ${name}`,
    detail === undefined ? "" : String(JSON.stringify(detail)).slice(0, 400),
  );
}

async function rpc(
  method: string,
  params: Record<string, unknown> = {},
): Promise<unknown> {
  const response = await fetch(`${baseUrl}/api/mcp`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: crypto.randomUUID(),
      method,
      params,
    }),
  });
  const text = await response.text();

  if (!response.ok) {
    throw new Error(
      `${method} answered HTTP ${response.status}: ${text.slice(0, 200)}`,
    );
  }
  const message = JSON.parse(text) as {
    result?: unknown;
    error?: { message: string };
  };

  if (message.error) {
    throw new Error(`${method} failed: ${message.error.message}`);
  }
  return message.result;
}

async function call(
  name: string,
  args: Record<string, unknown> = {},
): Promise<CallResult> {
  return (await rpc("tools/call", { name, arguments: args })) as CallResult;
}

/** A tool's payload: the structured form when there is one, else its text. */
function data(result: CallResult): Data {
  if (result.structuredContent) return result.structuredContent;
  const text = result.content.find((part) => part.type === "text")?.text ?? "";

  try {
    return JSON.parse(text) as Data;
  } catch {
    return { text };
  }
}

async function main() {
  const team = process.env.VERK_TEAM_SLUG
    ? await prisma.team.findUnique({
        where: { slug: process.env.VERK_TEAM_SLUG },
      })
    : await prisma.team.findFirst({ orderBy: { createdAt: "asc" } });
  const user = team
    ? process.env.VERK_USER_EMAIL
      ? await prisma.user.findUnique({
          where: { email: process.env.VERK_USER_EMAIL.toLowerCase() },
        })
      : (
          await prisma.membership.findFirst({
            where: { teamId: team.id, role: "OWNER" },
            orderBy: { createdAt: "asc" },
            include: { user: true },
          })
        )?.user
    : undefined;

  if (!team || !user) {
    throw new Error(
      "No team to run as: register an account and create a team first, or point VERK_TEAM_SLUG and VERK_USER_EMAIL at a team that exists",
    );
  }

  // Anything of this user's made from here on belongs to the run.
  const startedAt = new Date(Date.now() - 5_000);

  const secret = `verk_${randomBytes(24).toString("hex")}`;
  const keyPrefix = secret.slice(0, 12);

  // ADMIN, so the run can read what only the settings pages show.
  await prisma.apiKey.create({
    data: {
      teamId: team.id,
      name: "acceptance run",
      prefix: keyPrefix,
      keyHash: createHash("sha256").update(secret).digest("hex"),
      createdById: user.id,
      role: "ADMIN",
    },
  });
  apiKey = secret;

  try {
    const hello = (await rpc("initialize", {
      protocolVersion: "2025-06-18",
      capabilities: {},
      clientInfo: { name: "verk-acceptance", version: "0" },
    })) as { instructions?: string };

    check(
      "the server greets an agent with how to use its tools",
      (hello.instructions ?? "").includes("get_team"),
      hello.instructions?.slice(0, 80),
    );

    const { tools } = (await rpc("tools/list")) as { tools: ListedTool[] };

    check("at least 70 tools are offered", tools.length >= 70, tools.length);
    check(
      "every tool says when to use it and when not to",
      tools.every(
        (tool) =>
          /Use when /.test(tool.description ?? "") &&
          /Don't use when /.test(tool.description ?? ""),
      ),
      tools
        .filter(
          (tool) => !/Use when |Don't use when /.test(tool.description ?? ""),
        )
        .map((tool) => tool.name),
    );
    check(
      "every tool carries annotations",
      tools.every(
        (tool) => typeof tool.annotations?.readOnlyHint === "boolean",
      ),
    );
    const writes = tools.filter(
      (tool) => tool.annotations?.readOnlyHint === false,
    );
    const reads = tools.filter(
      (tool) => tool.annotations?.readOnlyHint === true,
    );

    check(
      "every write takes an idempotency key, and no read does",
      writes.every(
        (tool) => "idempotencyKey" in (tool.inputSchema?.properties ?? {}),
      ) &&
        reads.every(
          (tool) => !("idempotencyKey" in (tool.inputSchema?.properties ?? {})),
        ),
      writes.length,
    );

    const teamView = data(await call("get_team"));

    check(
      "get_team answers the team's ids in one call",
      ["statuses", "labels", "members", "projects", "cycles"].every((key) =>
        Array.isArray(teamView[key]),
      ),
      Object.keys(teamView),
    );

    const statuses = data(await call("list_statuses")) as {
      statuses?: unknown[];
    };

    check(
      "list_statuses answers with an object, like every tool",
      Array.isArray(statuses.statuses),
      Object.keys(statuses),
    );

    const batch = {
      issues: [1, 2, 3].map((n) => ({
        title: `${TAG} issue ${n}`,
        description:
          "Created by the MCP acceptance run. It removes everything it made.",
      })),
      idempotencyKey: `${KEY_PREFIX}-bulk`,
    };
    const created = data(await call("bulk_create_issues", batch)) as {
      created?: Array<{ id: string }>;
      failed?: unknown[];
    };

    check(
      "bulk_create_issues files the whole batch",
      created.created?.length === 3 && created.failed?.length === 0,
      created,
    );

    const ids = (created.created ?? []).map((issue) => issue.id);
    const again = await call("bulk_create_issues", batch);
    const replayed = data(again) as { created?: Array<{ id: string }> };

    check(
      "a repeat with the same key replays instead of running again",
      again._meta?.idempotentReplay === true &&
        replayed.created?.map((issue) => issue.id).join() === ids.join(),
      again._meta,
    );

    const target = ids[0];
    const preview = data(
      await call("update_issue", {
        id: target,
        priority: "HIGH",
        dryRun: true,
      }),
    ) as {
      dryRun?: boolean;
      changes?: Array<{ field: string }>;
      previewToken?: string;
    };

    check(
      "a dry run shows the change and seals it",
      preview.dryRun === true &&
        preview.changes?.[0]?.field === "priority" &&
        typeof preview.previewToken === "string",
      preview,
    );

    const landed = data(
      await call("update_issue", {
        id: target,
        priority: "HIGH",
        previewToken: preview.previewToken,
      }),
    ) as { changes?: Array<{ field: string }> };

    check(
      "the previewToken lands the change it showed",
      landed.changes?.some((change) => change.field === "priority") === true,
      landed,
    );

    const stale = data(
      await call("update_issue", {
        id: target,
        priority: "HIGH",
        previewToken: preview.previewToken,
      }),
    ) as { error?: { code?: string } };

    check(
      "a token is refused once the issue has moved on",
      stale.error?.code === "PREVIEW_STALE",
      stale.error,
    );

    const conflict = data(
      await call("update_issue", {
        id: target,
        priority: "LOW",
        expectedRevision: 0,
      }),
    ) as {
      error?: { code?: string };
      conflict?: { issue?: { id: string }; currentRevision?: number };
    };

    check(
      "a stale revision is refused, with the current issue as data",
      conflict.error?.code === "REVISION_CONFLICT" &&
        conflict.conflict?.issue?.id === target &&
        typeof conflict.conflict?.currentRevision === "number",
      conflict.error,
    );

    await call("add_comment", { issueId: target, body: `${TAG} a note` });
    const whole = data(
      await call("get_issue", {
        id: target,
        include: ["comments", "subIssues", "relations"],
      }),
    ) as { comments?: unknown[]; subIssues?: unknown; relations?: unknown };

    check(
      "get_issue brings the discussion, sub-issues and relations in one call",
      whole.comments?.length === 1 &&
        "subIssues" in whole &&
        "relations" in whole,
      Object.keys(whole),
    );

    const page = data(
      await call("list_issues", {
        search: TAG,
        updatedSince: new Date(Date.now() - 60_000).toISOString(),
        withTotal: true,
        take: 2,
      }),
    ) as { issues?: unknown[]; total?: number; hasMore?: boolean };

    check(
      "list_issues narrows by text and time, counts, and says whether more follow",
      page.issues?.length === 2 && page.total === 3 && page.hasMore === true,
      page,
    );

    const health = data(await call("get_diagnostics"));
    const sections = [
      "database",
      "migration",
      "config",
      "jobs",
      "events",
      "webhooks",
    ];

    check(
      "get_diagnostics reports several parts of the team's health",
      sections.filter((section) => section in health).length >= 3,
      Object.keys(health),
    );

    const queue = data(await call("list_jobs")) as {
      health?: { queued?: number };
      jobs?: unknown[];
    };

    check(
      "list_jobs shows the queue and recent jobs",
      typeof queue.health?.queued === "number" && Array.isArray(queue.jobs),
      queue.health,
    );

    const bye = data(
      await call("bulk_update_issues", { ids, action: "delete", dryRun: true }),
    ) as { count?: number; warnings?: string[]; previewToken?: string };

    check(
      "a bulk dry run names every issue and says that delete is permanent",
      bye.count === 3 &&
        (bye.warnings ?? []).some((warning) => /permanent/.test(warning)),
      bye,
    );

    const removed = await call("bulk_update_issues", {
      ids,
      action: "delete",
      previewToken: bye.previewToken,
    });
    const left = data(await call("list_issues", { search: TAG, take: 10 })) as {
      issues?: unknown[];
    };

    check(
      "the bulk change lands with its token, and takes the issues with it",
      removed.isError !== true && left.issues?.length === 0,
      data(removed),
    );
    // A run: open it, make a few changes (one issue twice), close it, and
    // put them all back.
    const opened = data(await call("begin_run")) as {
      runId?: string;
      resumed?: boolean;
    };

    check(
      "begin_run opens a run",
      typeof opened.runId === "string" && opened.resumed === false,
      opened,
    );

    const filed = data(
      await call("bulk_create_issues", {
        issues: [1, 2].map((n) => ({ title: `${TAG} run issue ${n}` })),
        idempotencyKey: `${KEY_PREFIX}-run`,
      }),
    ) as { created?: Array<{ id: string }> };
    const runIds = (filed.created ?? []).map((issue) => issue.id);

    await call("update_issue", { id: runIds[0], priority: "URGENT" });
    await call("update_issue", { id: runIds[0], priority: "LOW" });
    await call("add_comment", {
      issueId: runIds[0],
      body: `${TAG} a note the run made`,
    });

    const ended = data(await call("end_run")) as {
      ops?: number;
      canUndo?: boolean;
    };

    check(
      "end_run counts what the run did",
      ended.ops === 5 && ended.canUndo === true,
      ended,
    );

    const report = data(await call("undo_run")) as {
      undone?: string[];
      skipped?: unknown[];
      notUndone?: unknown[];
      neverUndone?: string[];
    };

    check(
      "undo_run puts every change back, the earlier edits too",
      report.undone?.length === 5 &&
        report.skipped?.length === 0 &&
        report.notUndone?.length === 0 &&
        report.neverUndone?.length === 3,
      { undone: report.undone?.length, skipped: report.skipped },
    );

    const afterUndo = data(
      await call("list_issues", { search: TAG, take: 10 }),
    ) as { issues?: unknown[] };

    check(
      "nothing the run made is left",
      afterUndo.issues?.length === 0,
      afterUndo.issues?.length,
    );
  } finally {
    await cleanUp(team.id, user.id, keyPrefix, startedAt);
  }
}

/** Whatever the run left behind goes, by the database it used. */
async function cleanUp(
  teamId: string,
  userId: string,
  keyPrefix: string,
  startedAt: Date,
) {
  const left = await prisma.issue.findMany({
    where: { teamId, title: { startsWith: TAG } },
    select: { id: true },
  });

  if (left.length > 0) {
    console.log(`     removing ${left.length} issue(s) the run did not get to`);
    await prisma.issue
      .deleteMany({ where: { id: { in: left.map((issue) => issue.id) } } })
      .catch((error: unknown) => console.log("     could not:", error));
  }
  await prisma.mutationReceipt
    .deleteMany({
      where: { teamId, clientMutationId: { startsWith: KEY_PREFIX } },
    })
    .catch(() => undefined);
  await prisma.toolIdempotencyKey
    .deleteMany({ where: { teamId, key: { startsWith: KEY_PREFIX } } })
    .catch(() => undefined);
  await prisma.apiKey
    .deleteMany({ where: { teamId, prefix: keyPrefix } })
    .catch(() => undefined);
  // The run the script opened and put back is a record of its own work.
  await prisma.agentRun
    .deleteMany({ where: { teamId, userId, createdAt: { gte: startedAt } } })
    .catch(() => undefined);
}

main()
  .catch((error: unknown) => {
    failed += 1;
    console.log("FAIL the run itself:", error);
  })
  .finally(async () => {
    await prisma.$disconnect();
    console.log(
      failed === 0 ? "MCP acceptance run passed" : `${failed} check(s) failed`,
    );
    if (failed > 0) process.exitCode = 1;
  });
