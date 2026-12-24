import type { ImportRun } from "@/lib/generated/prisma/client";
import { createHash } from "node:crypto";
import { prisma } from "@/lib/db";
import {
  fetchLinearProjectStatuses,
  fetchLinearProjects,
  fetchLinearCycles,
  fetchLinearWorkflowStates,
  fetchLinearLabels,
  fetchLinearTeamMembers,
} from "@/lib/import/linear-pages";
import { nextLinearCursor } from "@/lib/import/linear-cursor";

const kinds = ["state", "label", "cycle", "user", "project-state", "project"] as const;
type Kind = (typeof kinds)[number];
type Source = {
  id: string;
  name?: string | null;
  active?: boolean;
  type?: string;
  isGroup?: boolean;
};

function fingerprint(row: Source) {
  // Paging cursors and signed download URLs can change while the record stays unchanged.
  const stable = (value: unknown): unknown => {
    if (Array.isArray(value))
      return value
        .map(stable)
        .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
    if (value && typeof value === "object") {
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .filter(([key]) => key !== "pageInfo")
          .map(([key, item]) => [key, stable(item)]),
      );
    }
    if (
      typeof value === "string" &&
      /^https:\/\/uploads\.linear\.app\//i.test(value)
    )
      return value.split("?")[0];
    return value;
  };
  return createHash("sha256")
    .update(JSON.stringify(stable(row)))
    .digest("hex");
}

/** First observation wins, including a lease retry during the same run. */
export async function rememberInventory(
  runId: string,
  kind: Kind,
  rows: Source[],
) {
  for (let i = 0; i < rows.length; i += 500)
    await prisma.importMapping.createMany({
      data: rows.slice(i, i + 500).map((row) => ({
        runId,
        targetType: "inventory:" + kind,
        sourceId: "inventory:" + kind + ":" + row.id,
        targetId: fingerprint(row),
      })),
      skipDuplicates: true,
    });
}

async function current(
  kind: Kind,
  key: string,
  teamKey: string,
): Promise<Source[]> {
  switch (kind) {
    case "state":
      return (await fetchLinearWorkflowStates(key, teamKey)).nodes;
    case "label":
      return fetchLinearLabels(key, teamKey);
    case "cycle":
      return fetchLinearCycles(key, teamKey);
    case "user":
      return fetchLinearTeamMembers(key, teamKey);
    case "project-state":
      return fetchLinearProjectStatuses(key);
    case "project": {
      const rows: Source[] = [];
      const cursors = new Set<string>();
      let after: string | undefined;
      do {
        const page = await fetchLinearProjects(key, teamKey, { after });
        rows.push(...page.nodes);
        after = nextLinearCursor(page, cursors);
      } while (after);
      return rows;
    }
  }
}

async function targets(kind: Kind, teamId: string, ids: string[]) {
  const where = { teamId, id: { in: ids } };
  const select = { id: true };
  switch (kind) {
    case "user":
      return (
        await prisma.membership.findMany({
          where: { teamId, userId: { in: ids }, user: { disabled: false } },
          select: { userId: true },
        })
      ).map((row) => ({ id: row.userId }));
    case "state":
      return prisma.workflowStatus.findMany({ where, select });
    case "project-state":
      return prisma.projectState.findMany({
        where: { id: where.id, workspace: { teams: { some: { id: teamId } } } }, select,
      });
    case "project":
      return prisma.project.findMany({ where, select });
    case "label":
      return prisma.label.findMany({ where, select });
    case "cycle":
      return prisma.cycle.findMany({ where, select });
  }
}

export async function reconcileInventory(
  run: ImportRun,
  key: string,
  teamKey: string,
  say: (message: string) => void,
) {
  const index = run.cursor ? kinds.findIndex((kind) => kind === run.cursor) : 0;
  const kind = kinds[index];
  if (!kind) throw new Error("Unknown inventory cursor");
  const rows = await current(kind, key, teamKey);
  const prefix = "inventory:" + kind + ":";
  const records = await prisma.importMapping.findMany({
    where: { runId: run.id, targetType: { in: [kind, "inventory:" + kind] } },
    select: { targetType: true, targetId: true, sourceId: true },
  });
  const seen = new Map<string, string>();
  const mapped = new Map<string, string>();
  for (const record of records) {
    if (record.targetType === kind)
      mapped.set(record.sourceId, record.targetId);
    else seen.set(record.sourceId.slice(prefix.length), record.targetId);
  }
  const ids = [...mapped.values()];
  const valid = new Set<string>();
  for (let i = 0; i < ids.length; i += 500)
    for (const target of await targets(kind, run.teamId, ids.slice(i, i + 500)))
      valid.add(target.id);
  let changed = 0,
    added = 0,
    missing = 0;
  const unique = new Set<string>();
  for (const row of rows) {
    if (unique.has(row.id)) continue;
    unique.add(row.id);
    const label = kind + " " + (row.name || row.id) + " (" + row.id + ")";
    const before = seen.get(row.id);
    if (!before) {
      added++;
      say(label + " appeared after this import read the source");
    } else if (before !== fingerprint(row)) {
      changed++;
      say(label + " changed in Linear during the import");
    }
    seen.delete(row.id);
    if (
      (kind === "state" && row.type === "triage") ||
      (kind === "user" && !row.active)
    )
      continue;
    if (!valid.has(mapped.get(row.id) ?? "")) {
      missing++;
      say(
        label +
          (kind === "user"
            ? " has no active membership in this team"
            : " has no destination in this team"),
      );
    }
  }
  for (const id of seen.keys())
    say(kind + " " + id + " is no longer visible in the source team");
  return {
    kind,
    next: kinds[index + 1],
    summary: {
      source: unique.size,
      missing,
      changed,
      added,
      removed: seen.size,
    },
  };
}
