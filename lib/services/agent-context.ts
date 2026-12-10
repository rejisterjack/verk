import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { canSeeIssue } from "@/lib/services/guest-scope";
import { sha256 } from "@/lib/utils";
import {
  resolveDocumentAccess,
  type PolicyPrincipal,
} from "@/lib/services/knowledge-policy";

/**
 * Deterministic context packs for agents. Selection order, from the spec:
 *   1. Required and explicitly pinned content.
 *   2. Target and parent/child issue data.
 *   3. Directly linked approved documents.
 *   4. Phase requirements, evidence, dependencies, and baselines.
 *   5. Accessible full-text search results (optional embedding reranking later).
 * Every source is permission-filtered and pinned to the exact revision the agent starts
 * from; required/pinned sources are never silently dropped to fit the budget — strict
 * callers get a structured budget error naming the oversized items instead.
 *
 * Snapshots are genuinely immutable: the exact rendered Markdown and every item's fragment
 * are persisted with the pack, the manifest carries the real snapshot id (written in the
 * same transaction), and `getSnapshot` re-serves the stored bytes only to principals with
 * a right to them — never by re-rendering from live data.
 */

const DEFAULT_TOKEN_BUDGET = 32_000;

/** Rough token estimate: ~4 characters per token. */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

export type SelectedSource = {
  sourceType: string;
  sourceId: string;
  revisionId: string | null;
  contentHash: string | null;
  reason: string;
  freshness: Date | null;
  markdown: string;
  required: boolean;
  truncated?: boolean;
  /** Human-facing URL of the source at snapshot time. */
  url?: string | null;
};

const rev = (revision: number) => `r${revision}`;

async function collectIssueContext(
  issueId: string,
  principal: PolicyPrincipal,
  options: { allowDrafts?: boolean } = {},
): Promise<{
  teamId: string;
  workspaceId: string | null;
  sources: SelectedSource[];
}> {
  // Readability first: the target issue must be visible to this principal — users
  // need membership plus issue scope (restricted readers, guest project scope);
  // service accounts must be live, team-allowlisted holders of issues:read.
  const readable = await prisma.issue.findFirst({
    where: { id: issueId, archivedAt: null },
    select: {
      id: true,
      teamId: true,
      projectId: true,
      visibility: true,
      creatorId: true,
      assigneeId: true,
    },
  });

  if (!readable) {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  }
  await requireCollectorAccess(principal, readable.teamId);

  // canSeeIssue is a post-filter for already-authenticated routes; snapshots are
  // called from MCP/claims directly, so users are checked explicitly here.
  if (
    principal.type === "user" &&
    !(await canSeeIssue(readable.teamId, principal.userId, readable))
  ) {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  }
  const issue = await prisma.issue.findUnique({
    where: { id: issueId },
    include: {
      team: { select: { id: true, workspaceId: true, slug: true } },
      phase: {
        select: {
          id: true,
          name: true,
          goal: true,
          status: true,
          revision: true,
          projectId: true,
        },
      },
      parent: {
        select: {
          id: true,
          number: true,
          title: true,
          description: true,
          revision: true,
        },
      },
      children: {
        where: { archivedAt: null },
        select: {
          id: true,
          number: true,
          title: true,
          status: true,
          revision: true,
        },
        take: 20,
      },
      relationsFrom: {
        include: {
          toIssue: {
            select: { id: true, number: true, title: true, status: true },
          },
        },
        take: 20,
      },
    },
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const sources: SelectedSource[] = [];
  const issueUrl = (number: number) => `/t/${issue.team.slug}/issues/${number}`;

  sources.push({
    sourceType: "issue",
    sourceId: issue.id,
    revisionId: rev(issue.revision),
    contentHash: null,
    reason: "required",
    freshness: issue.updatedAt,
    required: true,
    markdown: `# Issue #${issue.number}: ${issue.title}\n\n- Status: ${issue.status} · Priority: ${issue.priority} · Kind: ${issue.kind}\n\n## Description\n\n${issue.description || "(empty)"}`,
    url: issueUrl(issue.number),
  });
  if (issue.parent) {
    sources.push({
      sourceType: "issue",
      sourceId: issue.parent.id,
      revisionId: rev(issue.parent.revision),
      contentHash: null,
      reason: "required",
      freshness: null,
      required: true,
      markdown: `# Parent: ${issue.parent.title}\n\n${issue.parent.description || "(empty)"}`,
      url: issueUrl(issue.parent.number),
    });
  }
  for (const child of issue.children) {
    sources.push({
      sourceType: "issue",
      sourceId: child.id,
      revisionId: rev(child.revision),
      contentHash: null,
      reason: "required",
      freshness: null,
      required: false,
      markdown: `## Child task: ${child.title} (${child.status.toLowerCase()})`,
      url: issueUrl(child.number),
    });
  }
  for (const relation of issue.relationsFrom) {
    sources.push({
      sourceType: "issue",
      sourceId: relation.toIssue.id,
      revisionId: null,
      contentHash: null,
      reason: relation.type === "BLOCKED_BY" ? "blocker" : "required",
      freshness: null,
      required: false,
      markdown: `- ${relation.type.toLowerCase().replace(/_/g, " ")}: ${relation.toIssue.title} (${relation.toIssue.status.toLowerCase()})`,
      url: issueUrl(relation.toIssue.number),
    });
  }
  if (issue.phase) {
    sources.push({
      sourceType: "phase",
      sourceId: issue.phase.id,
      revisionId: rev(issue.phase.revision),
      contentHash: null,
      reason: "required",
      freshness: null,
      required: true,
      markdown: `# Phase: ${issue.phase.name} (${issue.phase.status.toLowerCase()})\n\n${issue.phase.goal || "(no goal)"}`,
      url: `/t/${issue.team.slug}/projects/${issue.phase.projectId}/phases`,
    });
  }

  // Canonical-pinned pages first, then approved linked pages — via the issue, its
  // parent, its phase, and its project. Every page passes the knowledge policy.
  const anchors: Array<{ column: string; id: string }> = [
    { column: "issueId", id: issue.id },
    ...(issue.parentId ? [{ column: "issueId", id: issue.parentId }] : []),
    ...(issue.phaseId ? [{ column: "phaseId", id: issue.phaseId }] : []),
    ...(issue.projectId ? [{ column: "projectId", id: issue.projectId }] : []),
  ];
  const seen = new Set<string>();

  for (const anchor of anchors) {
    const links = await prisma.documentLink.findMany({
      where: {
        [anchor.column]: anchor.id,
        document: { archivedAt: null },
      },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            lifecycle: true,
            updatedAt: true,
            approvedRevisionId: true,
            currentRevisionId: true,
            workspace: { select: { slug: true } },
          },
        },
      },
      orderBy: { canonicalPin: "desc" },
      take: 10,
    });

    for (const link of links) {
      if (seen.has(link.documentId)) continue;

      const access = await resolveDocumentAccess(link.documentId, principal);

      if (!access.capability) continue;
      seen.add(link.documentId);

      // Agents read the approved revision by default. Draft content is included only
      // when the request explicitly permits drafts AND no approved revision exists —
      // and it is always labeled as a draft in the pack.
      let revisionId = link.document.approvedRevisionId;
      let revision = revisionId
        ? await prisma.documentRevision.findUnique({
            where: { id: revisionId },
            select: { body: true, contentHash: true },
          })
        : null;
      let draft = false;

      if (!revision && options.allowDrafts && link.document.currentRevisionId) {
        revisionId = link.document.currentRevisionId;
        revision = await prisma.documentRevision.findUnique({
          where: { id: revisionId },
          select: { body: true, contentHash: true },
        });
        draft = true;
      }
      sources.push({
        sourceType: "page",
        sourceId: link.documentId,
        revisionId,
        contentHash: revision?.contentHash ?? null,
        reason: link.canonicalPin ? "pinned" : "linked",
        freshness: link.document.updatedAt,
        required: link.canonicalPin,
        markdown: `# Page: ${link.document.title}\n- Lifecycle: ${link.document.lifecycle.toLowerCase()} · ${revisionId ? (draft ? "draft revision (drafts permitted by request)" : "approved revision") : "no approved revision (draft only)"}\n\n${revision?.body ?? "(draft — no approved content)"}`,
        url: link.document.workspace
          ? `/w/${link.document.workspace.slug}/knowledge/pages/${link.documentId}`
          : null,
      });
    }
  }

  // Step 5: permission-filtered full-text retrieval. The search service applies
  // the ACL in SQL before ranking, so an inaccessible page can never leak into a
  // pack — not even as a stub. Search sources are always optional and carry the
  // APPROVED revision only (agents never read drafts via search); embeddings may
  // rerank later but are never required.
  if (issue.team.workspaceId) {
    try {
      const { searchKnowledgePages } =
        await import("@/lib/services/knowledge-pages");
      const results = (await searchKnowledgePages(
        issue.team.workspaceId,
        principal,
        { query: issue.title, limit: 5 },
      )) as Array<{
        id: string;
        title: string;
        lifecycle: string;
        updatedAt: Date;
      }>;

      for (const result of results) {
        if (seen.has(result.id)) continue;

        const page = await prisma.document.findUnique({
          where: { id: result.id },
          select: {
            approvedRevisionId: true,
            workspace: { select: { slug: true } },
          },
        });

        // No approved revision → the page is draft-only; search never includes it.
        if (!page?.approvedRevisionId) continue;
        const revision = await prisma.documentRevision.findUnique({
          where: { id: page.approvedRevisionId },
          select: { body: true, contentHash: true },
        });

        if (!revision) continue;
        seen.add(result.id);
        sources.push({
          sourceType: "page",
          sourceId: result.id,
          revisionId: page.approvedRevisionId,
          contentHash: revision.contentHash,
          reason: "search",
          freshness: result.updatedAt,
          required: false,
          markdown: `# Search result: ${result.title}\n- Lifecycle: ${result.lifecycle.toLowerCase()} · approved revision\n\n${revision.body}`,
          url: page.workspace
            ? `/w/${page.workspace.slug}/knowledge/pages/${result.id}`
            : null,
        });
      }
    } catch {
      // Retrieval is an optional ranking signal — a search outage must never
      // fail a snapshot build; required and pinned sources still ship in full.
    }
  }

  return {
    teamId: issue.team.id,
    workspaceId: issue.team.workspaceId,
    sources,
  };
}

/** Every collector anchors on the caller's access before reading anything. */
async function requireCollectorAccess(
  principal: PolicyPrincipal,
  teamId: string,
) {
  if (principal.type === "serviceAccount") {
    const account = await prisma.serviceAccount.findUnique({
      where: { id: principal.serviceAccountId },
      select: {
        id: true,
        scopes: true,
        allowedTeamIds: true,
        expiresAt: true,
        revokedAt: true,
      },
    });

    if (
      !account ||
      account.revokedAt ||
      (account.expiresAt && account.expiresAt <= new Date()) ||
      !account.allowedTeamIds.includes(teamId) ||
      !account.scopes.includes("issues:read")
    ) {
      throw new AuthError("Not found", "NOT_FOUND", 404);
    }

    return;
  }
  await requireTeamMembership(teamId, principal.userId);
}

async function requireTeamMembership(teamId: string, userId: string) {
  const membership = await prisma.membership.findUnique({
    where: { userId_teamId: { userId, teamId } },
    select: { id: true },
  });

  if (!membership) {
    throw new AuthError("Not found", "NOT_FOUND", 404);
  }
}

/** Shared helper: linked pages of anchors, approved-revision-pinned, policy-filtered. */
async function collectLinkedPages(
  anchors: Array<{ column: string; id: string }>,
  principal: PolicyPrincipal,
  options: { allowDrafts?: boolean },
  seen: Set<string>,
): Promise<SelectedSource[]> {
  const sources: SelectedSource[] = [];

  for (const anchor of anchors) {
    const links = await prisma.documentLink.findMany({
      where: {
        [anchor.column]: anchor.id,
        document: { archivedAt: null },
      },
      include: {
        document: {
          select: {
            id: true,
            title: true,
            lifecycle: true,
            updatedAt: true,
            approvedRevisionId: true,
            currentRevisionId: true,
            workspace: { select: { slug: true } },
          },
        },
      },
      orderBy: { canonicalPin: "desc" },
      take: 10,
    });

    for (const link of links) {
      if (seen.has(link.documentId)) continue;

      const access = await resolveDocumentAccess(link.documentId, principal);

      if (!access.capability) continue;
      seen.add(link.documentId);

      let revisionId = link.document.approvedRevisionId;
      let revision = revisionId
        ? await prisma.documentRevision.findUnique({
            where: { id: revisionId },
            select: { body: true, contentHash: true },
          })
        : null;
      let draft = false;

      if (!revision && options.allowDrafts && link.document.currentRevisionId) {
        revisionId = link.document.currentRevisionId;
        revision = await prisma.documentRevision.findUnique({
          where: { id: revisionId },
          select: { body: true, contentHash: true },
        });
        draft = true;
      }
      sources.push({
        sourceType: "page",
        sourceId: link.documentId,
        revisionId,
        contentHash: revision?.contentHash ?? null,
        reason: link.canonicalPin ? "pinned" : "linked",
        freshness: link.document.updatedAt,
        required: link.canonicalPin,
        markdown: `# Page: ${link.document.title}\n- Lifecycle: ${link.document.lifecycle.toLowerCase()} · ${revisionId ? (draft ? "draft revision (drafts permitted by request)" : "approved revision") : "no approved revision (draft only)"}\n\n${revision?.body ?? "(draft — no approved content)"}`,
        url: link.document.workspace
          ? `/w/${link.document.workspace.slug}/knowledge/pages/${link.documentId}`
          : null,
      });
    }
  }

  return sources;
}

/** Phase target: the phase, its gate state, scope issues, and linked pages. */
async function collectPhaseContext(
  phaseId: string,
  principal: PolicyPrincipal,
  options: ContextBuildOptions,
): Promise<CollectedContext> {
  if (principal.type !== "user") {
    throw new AuthError(
      "Context snapshots require a user or team-scoped principal",
      "FORBIDDEN",
      403,
    );
  }
  const phase = await prisma.projectPhase.findUnique({
    where: { id: phaseId },
    select: {
      id: true,
      name: true,
      goal: true,
      status: true,
      revision: true,
      startDate: true,
      endDate: true,
      projectId: true,
      teamId: true,
      team: { select: { workspaceId: true, slug: true } },
      project: { select: { name: true } },
      requirements: {
        select: {
          type: true,
          label: true,
          satisfiedAt: true,
          issue: { select: { number: true, title: true, status: true } },
          dependsOnPhase: { select: { name: true, status: true } },
        },
      },
      issues: {
        where: { archivedAt: null },
        select: { number: true, title: true, status: true },
        take: 50,
      },
      _count: { select: { issues: true } },
    },
  });

  if (!phase) throw new AuthError("Phase not found", "NOT_FOUND", 404);
  await requireCollectorAccess(principal, phase.teamId);

  const sources: SelectedSource[] = [];

  sources.push({
    sourceType: "phase",
    sourceId: phase.id,
    revisionId: `r${phase.revision}`,
    contentHash: null,
    reason: "required",
    freshness: null,
    required: true,
    markdown: `# Phase: ${phase.name} (${phase.status.toLowerCase()})\n- Project: ${phase.project.name}\n${phase.startDate ? `- Start: ${phase.startDate.toISOString().slice(0, 10)}\n` : ""}${phase.endDate ? `- End: ${phase.endDate.toISOString().slice(0, 10)}\n` : ""}\n## Goal\n\n${phase.goal || "(no goal)"}`,
    url: `/t/${phase.team.slug}/projects/${phase.projectId}/phases`,
  });
  const requirementLines = phase.requirements.map((requirement) => {
    const state = requirement.satisfiedAt
      ? "satisfied"
      : requirement.issue
        ? requirement.issue.status.toLowerCase()
        : requirement.dependsOnPhase
          ? requirement.dependsOnPhase.status.toLowerCase()
          : "pending";

    return `- [${requirement.satisfiedAt ? "x" : " "}] ${requirement.type.toLowerCase()}: ${requirement.label || requirement.issue?.title || requirement.dependsOnPhase?.name || ""} (${state})`;
  });

  sources.push({
    sourceType: "phase_requirements",
    sourceId: phase.id,
    revisionId: `r${phase.revision}`,
    contentHash: null,
    reason: "required",
    freshness: null,
    required: true,
    markdown: `## Gate requirements (${phase.requirements.length})\n\n${requirementLines.join("\n") || "(none)"}`,
    url: null,
  });
  sources.push({
    sourceType: "phase_scope",
    sourceId: phase.id,
    revisionId: `r${phase.revision}`,
    contentHash: null,
    reason: "required",
    freshness: null,
    required: false,
    markdown: `## Scope issues (${phase._count.issues} total, showing ${phase.issues.length})\n\n${phase.issues.map((issue) => `- #${issue.number} ${issue.title} (${issue.status.toLowerCase()})`).join("\n") || "(none)"}`,
    url: null,
  });
  sources.push(
    ...(await collectLinkedPages(
      [{ column: "phaseId", id: phase.id }],
      principal,
      { allowDrafts: options.allowDrafts },
      new Set<string>(),
    )),
  );

  return {
    kind: "phase",
    targetId: phaseId,
    teamId: phase.teamId,
    workspaceId: phase.team.workspaceId,
    sources,
  };
}

/** Project target: the plan (phases overview), open work, and linked pages. */
async function collectProjectContext(
  projectId: string,
  principal: PolicyPrincipal,
  options: ContextBuildOptions,
): Promise<CollectedContext> {
  if (principal.type !== "user") {
    throw new AuthError(
      "Context snapshots require a user or team-scoped principal",
      "FORBIDDEN",
      403,
    );
  }
  const project = await prisma.project.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      name: true,
      summary: true,
      status: true,
      teamId: true,
      team: { select: { workspaceId: true, slug: true } },
    },
  });

  if (!project) throw new AuthError("Project not found", "NOT_FOUND", 404);
  await requireCollectorAccess(principal, project.teamId);
  const [phases, openIssues] = await Promise.all([
    prisma.projectPhase.findMany({
      where: { projectId },
      orderBy: { position: "asc" },
      select: {
        name: true,
        status: true,
        startDate: true,
        _count: { select: { issues: true } },
      },
    }),
    prisma.issue.findMany({
      where: {
        projectId,
        archivedAt: null,
        status: { notIn: ["DONE", "CANCELLED"] },
      },
      select: { number: true, title: true, status: true },
      take: 50,
    }),
  ]);
  const sources: SelectedSource[] = [
    {
      sourceType: "project",
      sourceId: project.id,
      revisionId: null,
      contentHash: null,
      reason: "required",
      freshness: null,
      required: true,
      markdown: `# Project: ${project.name} (${project.status.toLowerCase()})\n\n${project.summary || "(no summary)"}`,
      url: `/t/${project.team.slug}/projects/${project.id}`,
    },
    {
      sourceType: "phases",
      sourceId: project.id,
      revisionId: null,
      contentHash: null,
      reason: "required",
      freshness: null,
      required: true,
      markdown: `## Phases (${phases.length})\n\n${phases.map((phase, index) => `${index + 1}. ${phase.name} — ${phase.status.toLowerCase()} (${phase._count.issues} issues)${phase.startDate ? ` · starts ${phase.startDate.toISOString().slice(0, 10)}` : ""}`).join("\n") || "(no phases planned)"}`,
      url: `/t/${project.team.slug}/projects/${project.id}/phases`,
    },
    {
      sourceType: "open_issues",
      sourceId: project.id,
      revisionId: null,
      contentHash: null,
      reason: "recent",
      freshness: null,
      required: false,
      markdown: `## Open work (showing ${openIssues.length})\n\n${openIssues.map((issue) => `- #${issue.number} ${issue.title} (${issue.status.toLowerCase()})`).join("\n") || "(all clear)"}`,
      url: null,
    },
  ];

  sources.push(
    ...(await collectLinkedPages(
      [{ column: "projectId", id: project.id }],
      principal,
      { allowDrafts: options.allowDrafts },
      new Set<string>(),
    )),
  );

  return {
    kind: "project",
    targetId: projectId,
    teamId: project.teamId,
    workspaceId: project.team.workspaceId,
    sources,
  };
}

/** Workspace target: the knowledge map (spaces + recent pages), policy-filtered. */
async function collectWorkspaceContext(
  workspaceId: string,
  principal: PolicyPrincipal,
  _options: ContextBuildOptions,
): Promise<CollectedContext> {
  if (principal.type === "serviceAccount") {
    const account = await prisma.serviceAccount.findUnique({
      where: { id: principal.serviceAccountId },
      select: {
        workspaceId: true,
        scopes: true,
        expiresAt: true,
        revokedAt: true,
      },
    });

    if (
      !account ||
      account.revokedAt ||
      (account.expiresAt && account.expiresAt <= new Date()) ||
      account.workspaceId !== workspaceId ||
      !(
        account.scopes.includes("issues:read") ||
        account.scopes.includes("knowledge:read")
      )
    ) {
      throw new AuthError("Workspace not found", "NOT_FOUND", 404);
    }
  } else {
    const membership = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: principal.userId } },
      select: { id: true },
    });

    if (!membership) {
      throw new AuthError("Workspace not found", "NOT_FOUND", 404);
    }
  }
  const anchorTeam = await prisma.team.findFirst({
    where: { workspaceId },
    orderBy: { createdAt: "asc" },
    select: { id: true },
  });

  if (!anchorTeam) {
    throw new AuthError("Workspace has no teams yet", "BAD_REQUEST", 400);
  }
  const [spaces, recent] = await Promise.all([
    prisma.knowledgeSpace.findMany({
      where: { workspaceId },
      orderBy: { name: "asc" },
      select: { name: true, visibility: true },
    }),
    prisma.document.findMany({
      where: { workspaceId, archivedAt: null },
      orderBy: { updatedAt: "desc" },
      take: 30,
      select: {
        id: true,
        title: true,
        lifecycle: true,
        approvedRevisionId: true,
        space: { select: { name: true } },
      },
    }),
  ]);
  const included: string[] = [];

  for (const page of recent) {
    if (included.length >= 10) break;

    const access = await resolveDocumentAccess(page.id, principal);

    if (!access.capability) continue;
    included.push(
      `- ${page.title} (${page.lifecycle.toLowerCase()}${page.approvedRevisionId ? ", approved" : ""}) · ${page.space?.name ?? "no space"}`,
    );
  }
  const sources: SelectedSource[] = [
    {
      sourceType: "workspace",
      sourceId: workspaceId,
      revisionId: null,
      contentHash: null,
      reason: "required",
      freshness: null,
      required: true,
      markdown: `# Workspace knowledge map\n\n## Spaces (${spaces.length})\n\n${spaces.map((space) => `- ${space.name} (${space.visibility.toLowerCase()})`).join("\n") || "(no spaces)"}`,
      url: null,
    },
    {
      sourceType: "recent_pages",
      sourceId: workspaceId,
      revisionId: null,
      contentHash: null,
      reason: "recent",
      freshness: null,
      required: false,
      markdown: `## Recently updated pages you can access (showing ${included.length})\n\n${included.join("\n") || "(none)"}`,
      url: null,
    },
  ];

  return {
    kind: "workspace",
    targetId: workspaceId,
    teamId: anchorTeam.id,
    workspaceId,
    sources,
  };
}

export type ContextPack = {
  snapshotId: string;
  contentHash: string;
  tokenBudget: number;
  tokenEstimate: number;
  markdown: string;
  manifest: {
    format: "verk-context";
    version: 1;
    kind: string;
    targetId: string;
    snapshotId: string;
    contentHash: string;
    tokenBudget: number;
    tokenEstimate: number;
    items: Array<{
      rank: number;
      sourceType: string;
      sourceId: string;
      revisionId: string | null;
      contentHash: string | null;
      reason: string;
      truncated: boolean;
      tokenEstimate: number;
    }>;
  };
};

/** Everything a context target resolves to before ranking and persisting. */
type CollectedContext = {
  kind: string;
  targetId: string;
  teamId: string;
  workspaceId: string | null;
  sources: SelectedSource[];
};

export type ContextBuildOptions = {
  createdById?: string;
  serviceAccountId?: string;
  agentClaimIssueId?: string;
  tokenBudget?: number;
  /** Include draft page content when no approved revision exists. Off by default. */
  allowDrafts?: boolean;
  /**
   * Strict budget: when required + pinned sources exceed the budget, fail with a
   * structured CONTEXT_BUDGET_EXCEEDED error naming the oversized items instead of
   * shipping an over-budget pack. Interactive callers (claims) stay lenient.
   */
  strictBudget?: boolean;
};

/**
 * Ranks and budgets a collected context without writing anything: deterministic
 * for the same source revisions. Required and pinned sources always ship in
 * full; optional sources that do not fit degrade to one-line stubs recorded as
 * truncated in the manifest. Shared by snapshot builds and UI previews.
 */
async function rankAndBudgetContext(
  collected: CollectedContext,
  options: ContextBuildOptions,
) {
  const tokenBudget = options.tokenBudget ?? DEFAULT_TOKEN_BUDGET;
  let remaining = tokenBudget;
  const ranked = collected.sources.map((source, index) => ({
    ...source,
    rank: index + 1,
    tokens: estimateTokens(source.markdown),
    truncated: false,
  }));
  const requiredTokens = ranked
    .filter((source) => source.required)
    .reduce((sum, source) => sum + source.tokens, 0);

  if (options.strictBudget && requiredTokens > tokenBudget) {
    // Never silently omit required content: name the items and let the caller decide.
    throw new AuthError(
      `Required context needs ~${requiredTokens} tokens but the budget is ${tokenBudget}. Raise tokenBudget (up to 200k) or unpin sources.`,
      "CONTEXT_BUDGET_EXCEEDED",
      422,
      {
        requiredTokens,
        tokenBudget,
        oversized: ranked
          .filter((source) => source.required)
          .map((source) => ({
            sourceType: source.sourceType,
            sourceId: source.sourceId,
            tokens: source.tokens,
          }))
          .sort((a, b) => b.tokens - a.tokens),
      },
    );
  }

  for (const source of ranked) {
    if (source.required) {
      remaining -= source.tokens;
      continue;
    }
    if (source.tokens <= remaining && remaining > 0) {
      remaining -= source.tokens;
      continue;
    }
    source.markdown = `_(omitted from pack: ${source.sourceType} ${source.sourceId})_`;
    source.tokens = estimateTokens(source.markdown);
    source.truncated = true;
    remaining -= source.tokens;
  }

  const markdown =
    ranked.map((source) => source.markdown).join("\n\n---\n\n") + "\n";
  const contentHash = await sha256(markdown);
  const tokenEstimate = ranked.reduce((sum, source) => sum + source.tokens, 0);
  const manifest: ContextPack["manifest"] = {
    format: "verk-context",
    version: 1,
    kind: collected.kind,
    targetId: collected.targetId,
    snapshotId: "",
    contentHash,
    tokenBudget,
    tokenEstimate,
    items: ranked.map((source) => ({
      rank: source.rank,
      sourceType: source.sourceType,
      sourceId: source.sourceId,
      revisionId: source.revisionId,
      contentHash: source.contentHash,
      reason: source.reason,
      truncated: source.truncated,
      tokenEstimate: source.tokens,
    })),
  };

  return {
    markdown,
    contentHash,
    tokenBudget,
    tokenEstimate,
    ranked,
    manifest,
  };
}

/**
 * Persists a ranked context as an immutable snapshot: the row, its ordered item
 * fragments, and the manifest stamped with the real snapshot id land in one
 * transaction — the persisted manifest self-identifies exactly like the
 * returned one.
 */
async function persistContextSnapshot(
  collected: CollectedContext,
  options: ContextBuildOptions,
): Promise<ContextPack> {
  const {
    markdown,
    contentHash,
    tokenBudget,
    tokenEstimate,
    ranked,
    manifest,
  } = await rankAndBudgetContext(collected, options);
  const snapshot = await prisma.$transaction(async (tx) => {
    const created = await tx.contextSnapshot.create({
      data: {
        teamId: collected.teamId,
        workspaceId: collected.workspaceId,
        kind: collected.kind,
        targetId: collected.targetId,
        createdById: options.createdById,
        serviceAccountId: options.serviceAccountId,
        agentClaimIssueId: options.agentClaimIssueId,
        tokenBudget,
        tokenEstimate,
        contentHash,
        manifest,
        markdown,
        items: {
          create: ranked.map((source) => ({
            rank: source.rank,
            sourceType: source.sourceType,
            sourceId: source.sourceId,
            revisionId: source.revisionId,
            contentHash: source.contentHash,
            reason: source.reason,
            freshness: source.freshness,
            tokenEstimate: source.tokens,
            elided: source.truncated,
            content: source.markdown,
            sourceUrl: source.url ?? null,
          })),
        },
      },
    });
    const storedManifest = { ...manifest, snapshotId: created.id };

    await tx.contextSnapshot.update({
      where: { id: created.id },
      data: { manifest: storedManifest },
    });

    return { ...created, manifest: storedManifest };
  });

  return {
    snapshotId: snapshot.id,
    contentHash,
    tokenBudget,
    tokenEstimate,
    markdown,
    manifest: snapshot.manifest as ContextPack["manifest"],
  };
}

/** Resolves a target to its collected sources — shared by snapshot builds and previews. */
async function collectContextTarget(
  target:
    | { kind: "issue" | "feature"; id: string }
    | { kind: "phase"; id: string }
    | { kind: "project"; id: string }
    | { kind: "workspace"; id: string },
  principal: PolicyPrincipal,
  options: ContextBuildOptions = {},
): Promise<CollectedContext> {
  if (target.kind === "issue" || target.kind === "feature") {
    const { teamId, workspaceId, sources } = await collectIssueContext(
      target.id,
      principal,
      { allowDrafts: options.allowDrafts },
    );

    return {
      kind: target.kind,
      targetId: target.id,
      teamId,
      workspaceId,
      sources,
    };
  }
  if (target.kind === "phase") {
    return collectPhaseContext(target.id, principal, options);
  }
  if (target.kind === "project") {
    return collectProjectContext(target.id, principal, options);
  }

  return collectWorkspaceContext(target.id, principal, options);
}

/**
 * Builds and persists a context snapshot for any supported target. Issue and feature
 * targets share the issue collector (a feature IS a parent issue); phase, project, and
 * workspace targets have their own collectors with the same deterministic ordering.
 */
export async function buildContextSnapshot(
  target:
    | { kind: "issue" | "feature"; id: string }
    | { kind: "phase"; id: string }
    | { kind: "project"; id: string }
    | { kind: "workspace"; id: string },
  principal: PolicyPrincipal,
  options: ContextBuildOptions = {},
): Promise<ContextPack> {
  const collected = await collectContextTarget(target, principal, options);

  return persistContextSnapshot(collected, options);
}

/**
 * A human-readable preview of exactly what a context pack would contain: the same
 * collection, ranking, and budgeting as buildContextSnapshot, but nothing is
 * persisted. Powers the "Agent brief" pages; agents still receive persisted
 * snapshots only. Always lenient — over-budget optional sources degrade to
 * stubs (visible in the manifest) instead of failing the preview.
 */
export async function previewContext(
  target:
    | { kind: "issue" | "feature"; id: string }
    | { kind: "phase"; id: string }
    | { kind: "project"; id: string },
  principal: PolicyPrincipal,
  options: ContextBuildOptions = {},
) {
  const collected = await collectContextTarget(target, principal, options);
  const ranked = await rankAndBudgetContext(collected, {
    ...options,
    strictBudget: false,
  });

  return {
    kind: collected.kind,
    targetId: collected.targetId,
    markdown: ranked.markdown,
    manifest: ranked.manifest,
    contentHash: ranked.contentHash,
    tokenEstimate: ranked.tokenEstimate,
    tokenBudget: ranked.tokenBudget,
  };
}

/** Back-compat entry point for issue-targeted packs (claims, legacy callers). */
export async function buildIssueContextSnapshot(
  issueId: string,
  principal: PolicyPrincipal,
  options: ContextBuildOptions = {},
): Promise<ContextPack> {
  return buildContextSnapshot(
    { kind: "issue", id: issueId },
    principal,
    options,
  );
}

/**
 * Context drift for heartbeats: compares each snapshot item's pinned revision against
 * the live source. Agents refresh only what moved. Authorized exactly like a
 * snapshot read — drift data reveals source ids and revision pins, so an
 * unauthorized caller gets the same 404 as for the snapshot itself.
 */
export async function contextDelta(
  snapshotId: string,
  principal: PolicyPrincipal,
) {
  const snapshot = await getSnapshot(snapshotId, principal);
  const changed: Array<{
    sourceType: string;
    sourceId: string;
    was: string | null;
    now: string | null;
    /** revision = same source moved; removed = gone/archived; inaccessible =
     * access revoked since the snapshot; added = newly pinned or linked. */
    change: "revision" | "removed" | "inaccessible" | "added";
  }> = [];

  for (const item of snapshot.items) {
    if (item.sourceType === "issue" && item.revisionId) {
      const issue = await prisma.issue.findUnique({
        where: { id: item.sourceId },
        select: {
          revision: true,
          teamId: true,
          archivedAt: true,
          projectId: true,
          visibility: true,
          creatorId: true,
          assigneeId: true,
        },
      });

      if (!issue || issue.archivedAt) {
        changed.push({
          sourceType: "issue",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: null,
          change: "removed",
        });
        continue;
      }
      // Guest project scope can shrink after a snapshot: report it rather than
      // serving drift about an issue the caller can no longer open.
      if (
        principal.type === "user" &&
        !(await canSeeIssue(issue.teamId, principal.userId, {
          id: item.sourceId,
          projectId: issue.projectId,
          visibility: issue.visibility,
          creatorId: issue.creatorId,
          assigneeId: issue.assigneeId,
        }))
      ) {
        changed.push({
          sourceType: "issue",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: null,
          change: "inaccessible",
        });
        continue;
      }
      if (`r${issue.revision}` !== item.revisionId) {
        changed.push({
          sourceType: "issue",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: `r${issue.revision}`,
          change: "revision",
        });
      }
    } else if (item.sourceType === "page") {
      const page = await prisma.document.findUnique({
        where: { id: item.sourceId },
        select: {
          approvedRevisionId: true,
          currentRevisionId: true,
          archivedAt: true,
        },
      });

      if (!page || page.archivedAt) {
        changed.push({
          sourceType: "page",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: null,
          change: "removed",
        });
        continue;
      }
      // Grants can be revoked after a snapshot: an inaccessible page is reported
      // as such — never with content or revision detail.
      const access = await resolveDocumentAccess(item.sourceId, principal);

      if (!access.capability) {
        changed.push({
          sourceType: "page",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: null,
          change: "inaccessible",
        });
        continue;
      }
      // Unchanged while either pointer still matches the pinned revision:
      // approved-pinned items survive draft edits, draft-pinned items track the
      // moving draft.
      if (
        item.revisionId !== page.approvedRevisionId &&
        item.revisionId !== page.currentRevisionId
      ) {
        changed.push({
          sourceType: "page",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: page.approvedRevisionId ?? page.currentRevisionId,
          change: "revision",
        });
      }
    } else if (item.sourceType === "phase" && item.revisionId) {
      const phase = await prisma.projectPhase.findUnique({
        where: { id: item.sourceId },
        select: { revision: true },
      });

      if (!phase) {
        changed.push({
          sourceType: "phase",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: null,
          change: "removed",
        });
        continue;
      }
      if (`r${phase.revision}` !== item.revisionId) {
        changed.push({
          sourceType: "phase",
          sourceId: item.sourceId,
          was: item.revisionId,
          now: `r${phase.revision}`,
          change: "revision",
        });
      }
    }
  }

  // Newly relevant: pages pinned or linked to the target since the snapshot.
  const linkAnchor =
    snapshot.kind === "issue" || snapshot.kind === "feature"
      ? { issueId: snapshot.targetId }
      : snapshot.kind === "phase"
        ? { phaseId: snapshot.targetId }
        : snapshot.kind === "project"
          ? { projectId: snapshot.targetId }
          : null;

  if (linkAnchor) {
    const links = await prisma.documentLink.findMany({
      where: { ...linkAnchor, document: { archivedAt: null } },
      select: { documentId: true },
      take: 20,
    });
    const known = new Set(
      snapshot.items
        .filter((item) => item.sourceType === "page")
        .map((item) => item.sourceId),
    );

    for (const link of links) {
      if (known.has(link.documentId)) continue;

      const access = await resolveDocumentAccess(link.documentId, principal);

      if (!access.capability) continue;
      known.add(link.documentId);
      changed.push({
        sourceType: "page",
        sourceId: link.documentId,
        was: null,
        now: null,
        change: "added",
      });
    }
  }

  return {
    snapshotId,
    contextChanged: changed.length > 0,
    changed,
    deltaUri: changed.length ? `verk://context/${snapshotId}/delta` : null,
  };
}

/** A stored snapshot with its ordered items — the immutable record, never re-rendered. */
export type SnapshotRecord = {
  snapshotId: string;
  kind: string;
  targetId: string;
  teamId: string;
  workspaceId: string | null;
  createdAt: Date;
  tokenBudget: number;
  tokenEstimate: number;
  contentHash: string;
  manifest: unknown;
  /** The exact Markdown the agent received. Null only for snapshots predating stage 0. */
  markdown: string | null;
  items: Array<{
    rank: number;
    sourceType: string;
    sourceId: string;
    revisionId: string | null;
    contentHash: string | null;
    reason: string;
    elided: boolean;
    tokenEstimate: number;
    content: string | null;
    sourceUrl: string | null;
  }>;
};

/**
 * Retrieves a stored context snapshot, serving the persisted bytes (never live data).
 * Authorization, by principal:
 *   - users: team membership, then snapshot ownership — the creator, the agent holding
 *     the linked claim, or break-glass team/workspace admins.
 *   - service accounts: live (not revoked/expired) and either the snapshot's creator or
 *     team-allowlisted in the snapshot's workspace with an issues:read scope.
 * Everything else answers 404 — an unauthorized caller learns nothing, not even existence.
 */
export async function getSnapshot(
  snapshotId: string,
  principal: PolicyPrincipal,
): Promise<SnapshotRecord> {
  const snapshot = await prisma.contextSnapshot.findUnique({
    where: { id: snapshotId },
    include: {
      team: { select: { workspaceId: true } },
      items: { orderBy: { rank: "asc" } },
    },
  });

  if (!snapshot) throw new AuthError("Snapshot not found", "NOT_FOUND", 404);

  if (principal.type === "serviceAccount") {
    const account = await prisma.serviceAccount.findUnique({
      where: { id: principal.serviceAccountId },
      select: {
        id: true,
        workspaceId: true,
        scopes: true,
        allowedTeamIds: true,
        expiresAt: true,
        revokedAt: true,
      },
    });

    if (
      !account ||
      account.revokedAt ||
      (account.expiresAt && account.expiresAt <= new Date())
    ) {
      throw new AuthError("Snapshot not found", "NOT_FOUND", 404);
    }
    const owns = snapshot.serviceAccountId === account.id;
    const teamAllowed =
      snapshot.workspaceId === account.workspaceId &&
      account.allowedTeamIds.includes(snapshot.teamId) &&
      account.scopes.includes("issues:read");

    if (!owns && !teamAllowed) {
      throw new AuthError("Snapshot not found", "NOT_FOUND", 404);
    }
  } else {
    const membership = await prisma.membership.findUnique({
      where: {
        userId_teamId: { userId: principal.userId, teamId: snapshot.teamId },
      },
      select: { role: true },
    });

    if (!membership) {
      throw new AuthError("Snapshot not found", "NOT_FOUND", 404);
    }
    const isAdmin = membership.role === "ADMIN" || membership.role === "OWNER";
    const isCreator = snapshot.createdById === principal.userId;
    let allowed = isAdmin || isCreator;

    if (!allowed && snapshot.agentClaimIssueId) {
      const claim = await prisma.agentClaim.findUnique({
        where: { issueId: snapshot.agentClaimIssueId },
        select: { agentUserId: true },
      });

      allowed = claim?.agentUserId === principal.userId;
    }
    if (!allowed && snapshot.workspaceId) {
      const workspaceMember = await prisma.workspaceMember.findUnique({
        where: {
          workspaceId_userId: {
            workspaceId: snapshot.workspaceId,
            userId: principal.userId,
          },
        },
        select: { role: true },
      });

      allowed =
        workspaceMember?.role === "ADMIN" || workspaceMember?.role === "OWNER";
    }
    if (!allowed) {
      throw new AuthError("Snapshot not found", "NOT_FOUND", 404);
    }
  }

  return {
    snapshotId: snapshot.id,
    kind: snapshot.kind,
    targetId: snapshot.targetId,
    teamId: snapshot.teamId,
    workspaceId: snapshot.workspaceId,
    createdAt: snapshot.createdAt,
    tokenBudget: snapshot.tokenBudget,
    tokenEstimate: snapshot.tokenEstimate,
    contentHash: snapshot.contentHash,
    manifest: snapshot.manifest,
    markdown: snapshot.markdown,
    items: snapshot.items.map((item) => ({
      rank: item.rank,
      sourceType: item.sourceType,
      sourceId: item.sourceId,
      revisionId: item.revisionId,
      contentHash: item.contentHash,
      reason: item.reason,
      elided: item.elided,
      tokenEstimate: item.tokenEstimate,
      content: item.content,
      sourceUrl: item.sourceUrl,
    })),
  };
}
