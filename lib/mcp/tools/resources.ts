import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";

import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";

import { issueIdCompleter, pageIdCompleter } from "@/lib/mcp/completions";
import { knowledgePrincipal, type McpContext } from "@/lib/mcp/context";
import { resolveWorkspaceId } from "@/lib/mcp/tools/shared";
import * as cyclesService from "@/lib/services/cycles";
import { canSeeIssue } from "@/lib/services/guest-scope";
import * as issuesService from "@/lib/services/issues";

/**
 * Resources, read by URI: backlog, cycles, issues, phases, knowledge and context snapshots.
 */
export function registerResources(server: McpServer, ctx: McpContext): void {
  server.registerResource(
    "backlog",
    "verk://backlog",
    {
      description: "Current team backlog issues",
      mimeType: "application/json",
    },
    async () => {
      // Scoped to the caller: a limited guest's projects and restricted issues apply here too.
      const result = await issuesService.listIssues(
        ctx.teamId,
        { status: ["BACKLOG", "TODO", "IN_PROGRESS"], take: 100 },
        { userId: ctx.userId },
      );

      return {
        contents: [
          {
            uri: "verk://backlog",
            mimeType: "application/json",
            text: JSON.stringify(result, null, 2),
          },
        ],
      };
    },
  );

  server.registerResource(
    "cycles",
    "verk://cycles",
    {
      description: "Team cycles",
      mimeType: "application/json",
    },
    async () => {
      const cycles = await cyclesService.listCycles(ctx.teamId);

      return {
        contents: [
          {
            uri: "verk://cycles",
            mimeType: "application/json",
            text: JSON.stringify({ cycles }, null, 2),
          },
        ],
      };
    },
  );
  // The advertised context URI is a real resource: reading verk://context/{snapshotId}
  // re-serves the exact stored pack (Markdown + manifest) through the same snapshot
  // authorization as the REST route — never a re-render from live data.
  server.registerResource(
    "context_snapshot",
    new ResourceTemplate("verk://context/{snapshotId}", {
      list: undefined,
    }),
    {
      title: "Context snapshot",
      description:
        "An immutable context snapshot: the exact Markdown pack and manifest an agent received when it claimed or requested context.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      try {
        const snapshotId = String(variables.snapshotId ?? "");
        const { getSnapshot } = await import("@/lib/services/agent-context");
        const snapshot = await getSnapshot(snapshotId, knowledgePrincipal(ctx));

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `${snapshot.markdown ?? "(snapshot predates stored content)"}\n\n---\n\n<!-- verk-context manifest\n${JSON.stringify(
                {
                  snapshotId: snapshot.snapshotId,
                  contentHash: snapshot.contentHash,
                  tokenBudget: snapshot.tokenBudget,
                  tokenEstimate: snapshot.tokenEstimate,
                  manifest: snapshot.manifest,
                },
                null,
                2,
              )}\n-->`,
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `Error: ${error instanceof Error ? error.message : "Snapshot not available"}`,
            },
          ],
        };
      }
    },
  );
  // Knowledge and planning resources: retrievable, access-controlled, and stable.
  server.registerResource(
    "knowledge_page",
    new ResourceTemplate("verk://knowledge/{pageId}", {
      list: undefined,
      complete: { pageId: pageIdCompleter(ctx) },
    }),
    {
      title: "Knowledge page (approved revision)",
      description:
        "A knowledge page's approved revision — the canonical content agents should read. Access-checked through the knowledge policy.",
      mimeType: "text/markdown",
    },
    async (uri, variables) => {
      try {
        const { prisma } = await import("@/lib/db");
        const { requireDocumentCapability } =
          await import("@/lib/services/knowledge-policy");
        const pageId = String(variables.pageId ?? "");

        await requireDocumentCapability(
          pageId,
          knowledgePrincipal(ctx),
          "VIEW",
        );
        const page = await prisma.document.findUnique({
          where: { id: pageId },
          select: {
            title: true,
            lifecycle: true,
            approvedRevision: { select: { body: true } },
          },
        });

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `# ${page?.title ?? "Page"}\n\n${page?.approvedRevision?.body ?? "(no approved revision)"}`,
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "text/markdown",
              text: `Error: ${error instanceof Error ? error.message : "Not available"}`,
            },
          ],
        };
      }
    },
  );

  server.registerResource(
    "issue",
    new ResourceTemplate("verk://issue/{issueId}", {
      list: undefined,
      complete: { issueId: issueIdCompleter(ctx) },
    }),
    {
      title: "Issue",
      description:
        "One issue with its current state, readable within the team's permissions.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      try {
        const issue = await issuesService.getIssueById(
          ctx.teamId,
          String(variables.issueId ?? ""),
          { userId: ctx.userId },
        );

        if (!issue || !(await canSeeIssue(ctx.teamId, ctx.userId, issue)))
          throw new Error("Issue not found");

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(issue, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({
                error: error instanceof Error ? error.message : "Not available",
              }),
            },
          ],
        };
      }
    },
  );

  server.registerResource(
    "project_phase",
    new ResourceTemplate("verk://phase/{phaseId}", { list: undefined }),
    {
      title: "Project phase",
      description:
        "A phase with its gate evaluation, baseline drift, and approvals (same payload as the phase detail API).",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      try {
        const { phaseReport } = await import("@/lib/services/phases");
        const report = await phaseReport(
          String(variables.phaseId ?? ""),
          ctx.teamId,
        );

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(report, null, 2),
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({
                error: error instanceof Error ? error.message : "Not available",
              }),
            },
          ],
        };
      }
    },
  );
  // The spec'd context templates are read-only: they serve the freshest existing
  // snapshot for a target through the same authorization as verk://context/{id}.
  // Building a pack is a mutation — that stays with the request_context tool.
  async function latestSnapshotText(kind: string, targetId: string) {
    const { prisma } = await import("@/lib/db");
    const row = await prisma.contextSnapshot.findFirst({
      where: { kind, targetId, teamId: ctx.teamId },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });

    if (!row) {
      return `No context snapshot exists for this ${kind} yet. Call the request_context tool (kind=${kind}, targetId=${targetId}) to build one.`;
    }
    const { getSnapshot } = await import("@/lib/services/agent-context");
    const snapshot = await getSnapshot(row.id, knowledgePrincipal(ctx));

    return `${snapshot.markdown ?? "(snapshot predates stored content)"}\n\n---\n\n<!-- verk-context manifest\n${JSON.stringify(
      {
        snapshotId: snapshot.snapshotId,
        contentHash: snapshot.contentHash,
        tokenBudget: snapshot.tokenBudget,
        tokenEstimate: snapshot.tokenEstimate,
        manifest: snapshot.manifest,
      },
      null,
      2,
    )}\n-->`;
  }

  for (const [name, kind] of [
    ["project_context", "project"],
    ["phase_context", "phase"],
    ["issue_context", "issue"],
  ] as const) {
    server.registerResource(
      name,
      new ResourceTemplate(`verk://${kind}/{targetId}/context`, {
        list: undefined,
      }),
      {
        title: `Latest ${kind} context snapshot`,
        description: `The freshest context snapshot for a ${kind}: the exact Markdown pack and manifest an agent received, access-checked. Read-only — request_context builds new packs.`,
        mimeType: "text/markdown",
      },
      async (uri, variables) => {
        try {
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: "text/markdown",
                text: await latestSnapshotText(
                  kind,
                  String(variables.targetId ?? ""),
                ),
              },
            ],
          };
        } catch (error) {
          return {
            contents: [
              {
                uri: uri.href,
                mimeType: "text/markdown",
                text: `Error: ${error instanceof Error ? error.message : "Not available"}`,
              },
            ],
          };
        }
      },
    );
  }

  server.registerResource(
    "workspace_knowledge",
    new ResourceTemplate("verk://workspace/{workspaceId}/knowledge", {
      list: undefined,
    }),
    {
      title: "Workspace knowledge map",
      description:
        "The access-filtered map of a workspace's knowledge: every space the caller can see plus the recent pages feed. Page bodies come from verk://knowledge/{pageId}.",
      mimeType: "application/json",
    },
    async (uri, variables) => {
      try {
        const workspaceId = String(variables.workspaceId ?? "");
        const current = await resolveWorkspaceId(ctx);

        if (!current || workspaceId !== current) {
          throw new Error("Workspace not accessible from this team");
        }
        const { listKnowledgeSpaces } =
          await import("@/lib/services/knowledge-spaces");
        const { recentKnowledgePages } =
          await import("@/lib/services/knowledge-pages");
        const principal = knowledgePrincipal(ctx);
        const [spaces, recentPages] = await Promise.all([
          listKnowledgeSpaces(workspaceId, principal),
          recentKnowledgePages(workspaceId, principal),
        ]);

        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify(
                { spaces, recentPages: recentPages.slice(0, 20) },
                null,
                2,
              ),
            },
          ],
        };
      } catch (error) {
        return {
          contents: [
            {
              uri: uri.href,
              mimeType: "application/json",
              text: JSON.stringify({
                error: error instanceof Error ? error.message : "Not available",
              }),
            },
          ],
        };
      }
    },
  );
}
