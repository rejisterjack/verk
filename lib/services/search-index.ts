import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

/**
 * The search index writer. One `SearchDocument` row per searchable thing, kept fresh by
 * indexing right after each mutation (well under the five-second freshness target) and
 * repaired by a durable job when that write fails. Vectors and typo tolerance live in
 * PostgreSQL: a trigger maintains `searchVector` and GIN indexes serve both it and the
 * trigram column. Reads never touch the source tables.
 */

export const SEARCH_DOC_KINDS = [
  "issue",
  "comment",
  "project",
  "initiative",
  "doc",
  "customer",
  "cycle",
  "release",
  "person",
] as const;

export type SearchDocKind = (typeof SEARCH_DOC_KINDS)[number];

export type SearchDocInput = {
  teamId: string;
  workspaceId?: string | null;
  kind: SearchDocKind;
  resourceId: string;
  issueId?: string | null;
  issueNumber?: number | null;
  projectId?: string | null;
  creatorId?: string | null;
  assigneeId?: string | null;
  isRestricted?: boolean;
  title: string;
  body?: string | null;
  archivedAt?: Date | null;
};

function docData(input: SearchDocInput) {
  return {
    teamId: input.teamId,
    workspaceId: input.workspaceId ?? null,
    kind: input.kind,
    resourceId: input.resourceId,
    issueId: input.issueId ?? null,
    issueNumber: input.issueNumber ?? null,
    projectId: input.projectId ?? null,
    creatorId: input.creatorId ?? null,
    assigneeId: input.assigneeId ?? null,
    isRestricted: input.isRestricted ?? false,
    // Cap what lands in the index: nobody searches novel-length bodies, and the row
    // stays small for the trigram scan.
    title: input.title.slice(0, 500),
    body: (input.body ?? "").slice(0, 20_000),
    archivedAt: input.archivedAt ?? null,
  };
}

/** Re-index one thing now; a failed write queues a durable repair instead of losing it. */
export async function indexSearchDocument(
  input: SearchDocInput,
): Promise<void> {
  try {
    await prisma.searchDocument.upsert({
      where: {
        teamId_kind_resourceId: {
          teamId: input.teamId,
          kind: input.kind,
          resourceId: input.resourceId,
        },
      },
      create: docData(input),
      update: docData(input),
    });
  } catch (error) {
    logger.warn(
      "search.index_failed",
      { teamId: input.teamId, kind: input.kind, resourceId: input.resourceId },
      error,
    );
    const { enqueueJob } = await import("@/lib/services/jobs");

    await enqueueJob({
      kind: "search.repair_document",
      teamId: input.teamId,
      payload: { doc: input },
      dedupeKey: `search-repair:${input.teamId}:${input.kind}:${input.resourceId}`,
    }).catch(() => undefined);
  }
}

/** Drop one thing from the index; a failed delete queues a repair too. */
export async function removeSearchDocument(
  teamId: string,
  kind: SearchDocKind,
  resourceId: string,
): Promise<void> {
  try {
    await prisma.searchDocument.deleteMany({
      where: { teamId, kind, resourceId },
    });
  } catch (error) {
    logger.warn("search.remove_failed", { teamId, kind, resourceId }, error);
    const { enqueueJob } = await import("@/lib/services/jobs");

    await enqueueJob({
      kind: "search.repair_document",
      teamId,
      payload: { remove: { teamId, kind, resourceId } },
      dedupeKey: `search-repair:${teamId}:${kind}:${resourceId}`,
    }).catch(() => undefined);
  }
}

/** Job body: apply one queued repair (an upsert or a removal). */
export async function repairSearchDocument(payload: unknown): Promise<void> {
  const job = (payload ?? {}) as {
    doc?: SearchDocInput;
    remove?: { teamId: string; kind: SearchDocKind; resourceId: string };
  };

  if (job.remove) {
    await prisma.searchDocument.deleteMany({
      where: {
        teamId: job.remove.teamId,
        kind: job.remove.kind,
        resourceId: job.remove.resourceId,
      },
    });

    return;
  }
  if (job.doc) {
    await prisma.searchDocument.upsert({
      where: {
        teamId_kind_resourceId: {
          teamId: job.doc.teamId,
          kind: job.doc.kind,
          resourceId: job.doc.resourceId,
        },
      },
      create: docData(job.doc),
      update: docData(job.doc),
    });
  }
}

const CHUNK = 500;

/**
 * Rebuild a team's whole index from the source tables. One transaction replaces the
 * rows, so search never observes a half-empty index; safe to run again at any time.
 */
export async function reindexTeam(
  teamId: string,
): Promise<Record<string, number>> {
  const team = await prisma.team.findUniqueOrThrow({
    where: { id: teamId },
    select: { workspaceId: true },
  });
  const base = { teamId, workspaceId: team.workspaceId };
  const [
    issues,
    comments,
    projects,
    initiatives,
    documents,
    customers,
    cycles,
    releases,
    people,
  ] = await Promise.all([
    prisma.issue.findMany({
      where: { teamId },
      select: {
        id: true,
        number: true,
        title: true,
        description: true,
        archivedAt: true,
        projectId: true,
        creatorId: true,
        assigneeId: true,
        visibility: true,
      },
    }),
    prisma.comment.findMany({
      where: { issue: { teamId } },
      select: {
        id: true,
        body: true,
        issue: {
          select: {
            id: true,
            number: true,
            title: true,
            archivedAt: true,
            projectId: true,
            creatorId: true,
            assigneeId: true,
            visibility: true,
          },
        },
      },
    }),
    prisma.project.findMany({
      where: { teamId },
      select: { id: true, name: true, summary: true },
    }),
    prisma.initiative.findMany({
      where: { teamId },
      select: { id: true, name: true },
    }),
    prisma.document.findMany({
      where: { teamId },
      select: { id: true, title: true, body: true, projectId: true },
    }),
    prisma.customer.findMany({
      where: { teamId },
      select: { id: true, name: true, domain: true },
    }),
    prisma.cycle.findMany({
      where: { teamId },
      select: { id: true, name: true, startDate: true, endDate: true },
    }),
    prisma.release.findMany({
      where: { teamId },
      select: { id: true, name: true, targetDate: true },
    }),
    prisma.membership.findMany({
      where: { teamId },
      select: {
        userId: true,
        user: { select: { name: true, email: true } },
      },
    }),
  ]);
  const docs: ReturnType<typeof docData>[] = [];

  for (const issue of issues) {
    docs.push(
      docData({
        ...base,
        kind: "issue",
        resourceId: issue.id,
        issueId: issue.id,
        issueNumber: issue.number,
        projectId: issue.projectId,
        creatorId: issue.creatorId,
        assigneeId: issue.assigneeId,
        isRestricted: issue.visibility === "RESTRICTED",
        title: issue.title,
        body: issue.description,
        archivedAt: issue.archivedAt,
      }),
    );
  }
  for (const comment of comments) {
    docs.push(
      docData({
        ...base,
        kind: "comment",
        resourceId: comment.id,
        issueId: comment.issue.id,
        issueNumber: comment.issue.number,
        projectId: comment.issue.projectId,
        creatorId: comment.issue.creatorId,
        assigneeId: comment.issue.assigneeId,
        isRestricted: comment.issue.visibility === "RESTRICTED",
        // The comment row presents as its issue: title for display and title matching,
        // body for the actual comment text.
        title: comment.issue.title,
        body: comment.body,
        archivedAt: comment.issue.archivedAt,
      }),
    );
  }
  for (const project of projects) {
    docs.push(
      docData({
        ...base,
        kind: "project",
        resourceId: project.id,
        projectId: project.id,
        title: project.name,
        body: project.summary,
      }),
    );
  }
  for (const initiative of initiatives) {
    docs.push(
      docData({
        ...base,
        kind: "initiative",
        resourceId: initiative.id,
        title: initiative.name,
      }),
    );
  }
  for (const document of documents) {
    docs.push(
      docData({
        ...base,
        kind: "doc",
        resourceId: document.id,
        projectId: document.projectId,
        title: document.title,
        body: document.body,
      }),
    );
  }
  for (const customer of customers) {
    docs.push(
      docData({
        ...base,
        kind: "customer",
        resourceId: customer.id,
        title: customer.name,
        body: customer.domain,
      }),
    );
  }
  for (const cycle of cycles) {
    docs.push(
      docData({
        ...base,
        kind: "cycle",
        resourceId: cycle.id,
        title: cycle.name,
        body: `${cycle.startDate.toISOString().slice(0, 10)} → ${cycle.endDate.toISOString().slice(0, 10)}`,
      }),
    );
  }
  for (const release of releases) {
    docs.push(
      docData({
        ...base,
        kind: "release",
        resourceId: release.id,
        title: release.name,
        body: release.targetDate
          ? `Target ${release.targetDate.toISOString().slice(0, 10)}`
          : "",
      }),
    );
  }
  for (const person of people) {
    docs.push(
      docData({
        ...base,
        kind: "person",
        resourceId: person.userId,
        title: person.user.name || person.user.email,
        body: person.user.email,
      }),
    );
  }
  const counts: Record<string, number> = {};

  for (const doc of docs) counts[doc.kind] = (counts[doc.kind] ?? 0) + 1;

  await prisma.$transaction(async (tx) => {
    await tx.searchDocument.deleteMany({ where: { teamId } });
    for (let i = 0; i < docs.length; i += CHUNK) {
      await tx.searchDocument.createMany({ data: docs.slice(i, i + CHUNK) });
    }
  });

  logger.info("search.reindexed", { teamId, total: docs.length });

  return counts;
}

/** What an admin sees on the reindex panel, and what decides whether a team is stale. */
export async function searchIndexStatus(teamId: string) {
  const [total, byKind, oldest, pendingJobs] = await Promise.all([
    prisma.searchDocument.count({ where: { teamId } }),
    prisma.searchDocument.groupBy({
      by: ["kind"],
      where: { teamId },
      _count: { _all: true },
    }),
    prisma.searchDocument.findFirst({
      where: { teamId },
      orderBy: { updatedAt: "asc" },
      select: { updatedAt: true },
    }),
    prisma.backgroundJob.count({
      where: {
        teamId,
        kind: { startsWith: "search." },
        status: { in: ["queued", "running"] },
      },
    }),
  ]);

  return {
    total,
    byKind: Object.fromEntries(
      byKind.map((row) => [row.kind, row._count._all]),
    ),
    oldestIndexedAt: oldest?.updatedAt ?? null,
    pendingJobs,
  };
}

/** Daily maintenance: teams whose index is empty get a durable reindex queued. */
export async function reindexEmptyTeams(): Promise<string[]> {
  const teams = await prisma.team.findMany({
    select: {
      id: true,
      _count: { select: { issues: true, searchDocuments: true } },
    },
  });
  const stale = teams.filter(
    (team) => team._count.searchDocuments === 0 && team._count.issues > 0,
  );
  const { enqueueJob } = await import("@/lib/services/jobs");

  for (const team of stale) {
    await enqueueJob({
      kind: "search.reindex_team",
      teamId: team.id,
      payload: { teamId: team.id },
      dedupeKey: `search-reindex:${team.id}`,
    }).catch(() => undefined);
  }

  return stale.map((team) => team.id);
}
