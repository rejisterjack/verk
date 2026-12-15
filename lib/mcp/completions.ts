import { completable } from "@modelcontextprotocol/sdk/server/completable.js";
import { z } from "zod";

import { knowledgePrincipal, type McpContext } from "@/lib/mcp/context";
import { resolveWorkspaceId } from "@/lib/mcp/tools/shared";
import * as cyclesService from "@/lib/services/cycles";
import * as issuesService from "@/lib/services/issues";
import * as projectsService from "@/lib/services/projects";

/**
 * Argument completion: a host that shows a prompt's arguments (or a resource
 * URI's variables) can offer the team's real ids as the user types, instead of
 * making them paste one from get_team. Every completer reads through the same
 * services the tools do, in the caller's own team, so nothing is offered that
 * the caller could not list.
 *
 * Offering at most 20 values keeps an answer small; `hasMore` says when there
 * were others. A completer never throws: a failed lookup offers nothing, and
 * typing carries on.
 */

const MAX_VALUES = 20;

/** The values that start with, or contain, what was typed; ids first, then names. */
function matching<T extends { id: string }>(
  rows: readonly T[],
  typed: string,
  label: (row: T) => string,
): string[] {
  const needle = typed.trim().toLowerCase();
  const starts: string[] = [];
  const contains: string[] = [];

  for (const row of rows) {
    const id = row.id.toLowerCase();
    const name = label(row).toLowerCase();

    if (needle === "" || id.startsWith(needle) || name.startsWith(needle)) {
      starts.push(row.id);
    } else if (name.includes(needle)) {
      contains.push(row.id);
    }
  }

  return [...starts, ...contains].slice(0, MAX_VALUES);
}

async function safely(lookup: () => Promise<string[]>): Promise<string[]> {
  try {
    return await lookup();
  } catch {
    return [];
  }
}

export function projectIdCompleter(ctx: McpContext) {
  return (typed: string | undefined) =>
    safely(async () =>
      matching(
        // The caller's own view: a guest is offered only the projects it may see.
        await projectsService.listProjects(ctx.teamId, ctx.userId),
        typed ?? "",
        (p) => String(p.name ?? ""),
      ),
    );
}

export function cycleIdCompleter(ctx: McpContext) {
  return (typed: string | undefined) =>
    safely(async () =>
      matching(await cyclesService.listCycles(ctx.teamId), typed ?? "", (c) =>
        String(c.name ?? ""),
      ),
    );
}

export function issueIdCompleter(ctx: McpContext) {
  return (typed: string | undefined) =>
    safely(async () => {
      const text = (typed ?? "").trim();

      if (text.length < 2) return [];

      // Through listIssues, so a guest's scope applies as it does to the tools.
      const found = await issuesService.listIssues(
        ctx.teamId,
        { search: text, take: MAX_VALUES },
        { userId: ctx.userId },
      );

      return found.issues.map((issue) => issue.id).slice(0, MAX_VALUES);
    });
}

/**
 * Knowledge page ids, for `verk://knowledge/{pageId}`. Through the same search
 * the `search_knowledge` tool uses, which checks the caller's access before it
 * ranks, so a page the caller cannot view is never offered.
 */
export function pageIdCompleter(ctx: McpContext) {
  return (typed: string | undefined) =>
    safely(async () => {
      const text = (typed ?? "").trim();

      if (text.length < 2) return [];

      const workspaceId = await resolveWorkspaceId(ctx);

      if (!workspaceId) return [];

      const { searchKnowledgePages } =
        await import("@/lib/services/knowledge-pages");
      const found = await searchKnowledgePages(
        workspaceId,
        knowledgePrincipal(ctx),
        { query: text, limit: MAX_VALUES },
      );

      return found
        .map((page) => String((page as { id?: unknown }).id ?? ""))
        .filter(Boolean)
        .slice(0, MAX_VALUES);
    });
}

/** A string argument whose values a host can complete. Optional unless `required`. */
export function completableId(
  complete: (typed: string | undefined) => Promise<string[]>,
  description: string,
  required = false,
) {
  const base = required ? z.string() : z.string().optional();

  return completable(base.describe(description), complete);
}
