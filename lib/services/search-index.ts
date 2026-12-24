import { createHash } from "node:crypto";

import { Prisma } from "@/lib/generated/prisma/client";
import { embed, embeddingsConfigured } from "@/lib/ai";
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

function embeddingHash(title: string, body: string) {
  return createHash("sha256")
    .update(`${title}\n${body}`)
    .digest("hex")
    .slice(0, 24);
}

async function queueDocumentEmbedding(input: {
  id: string;
  teamId: string;
  title: string;
  body: string;
}) {
  if (!embeddingsConfigured()) return;
  const hash = embeddingHash(input.title, input.body);
  const { enqueueJob } = await import("@/lib/services/jobs");

  await enqueueJob({
    kind: "search.embed_document",
    teamId: input.teamId,
    payload: { documentId: input.id, hash },
    dedupeKey: `search-embed:${input.id}:${hash}`,
  });
}

/** Re-index one thing now; a failed write queues a durable repair instead of losing it. */
export async function indexSearchDocument(
  input: SearchDocInput,
): Promise<void> {
  try {
    const row = await prisma.searchDocument.upsert({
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

    await prisma.$executeRaw(Prisma.sql`
      UPDATE "SearchDocument" SET "embedding" = NULL WHERE "id" = ${row.id}
    `);
    await queueDocumentEmbedding({
      id: row.id,
      teamId: row.teamId,
      title: row.title,
      body: row.body,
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
    const row = await prisma.searchDocument.upsert({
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

    await prisma.$executeRaw(Prisma.sql`
      UPDATE "SearchDocument" SET "embedding" = NULL WHERE "id" = ${row.id}
    `);
    await queueDocumentEmbedding({
      id: row.id,
      teamId: row.teamId,
      title: row.title,
      body: row.body,
    });
  }
}

type EmbeddingRow = {
  id: string;
  teamId: string;
  title: string;
  body: string;
};

/** Durable job body. A content hash prevents an older job overwriting a newer edit. */
export async function embedSearchDocument(payload: unknown): Promise<void> {
  if (!embeddingsConfigured()) return;
  const data = (payload ?? {}) as { documentId?: unknown; hash?: unknown };

  if (typeof data.documentId !== "string" || typeof data.hash !== "string") {
    throw new Error("Invalid embedding job payload");
  }
  const rows = await prisma.$queryRaw<EmbeddingRow[]>(Prisma.sql`
    SELECT "id", "teamId", "title", "body"
    FROM "SearchDocument"
    WHERE "id" = ${data.documentId}
    LIMIT 1
  `);
  const row = rows[0];

  if (!row) return;
  if (embeddingHash(row.title, row.body) !== data.hash) return;
  const vector = await embed(`${row.title}\n\n${row.body}`);

  if (!vector) throw new Error("Embedding provider unavailable");
  const literal = `[${vector.join(",")}]`;

  await prisma.$executeRaw(Prisma.sql`
    UPDATE "SearchDocument"
    SET "embedding" = ${literal}::vector
    WHERE "id" = ${row.id}
  `);
}

/** Backfill null vectors in bounded batches, continuing through the durable queue. */
export async function embedTeamDocuments(
  teamId: string,
  rawCursor?: unknown,
): Promise<void> {
  if (!teamId || !embeddingsConfigured()) return;
  const cursor = typeof rawCursor === "string" ? rawCursor : "";
  const rows = await prisma.$queryRaw<EmbeddingRow[]>(Prisma.sql`
    SELECT "id", "teamId", "title", "body"
    FROM "SearchDocument"
    WHERE "teamId" = ${teamId}
      AND "embedding" IS NULL
      AND "id" > ${cursor}
    ORDER BY "id" ASC
    LIMIT 50
  `);

  for (const row of rows) {
    await embedSearchDocument({
      documentId: row.id,
      hash: embeddingHash(row.title, row.body),
    });
  }
  if (rows.length === 50) {
    const next = rows.at(-1)!.id;
    const { enqueueJob } = await import("@/lib/services/jobs");

    await enqueueJob({
      kind: "search.embed_team",
      teamId,
      payload: { teamId, cursor: next },
      dedupeKey: `search-embed-team:${teamId}:${next}`,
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
      where: { archivedAt: null, teamId },
      select: { id: true, name: true, domain: true,domains:true },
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
        body: customer.domains.join(" ")||customer.domain,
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

  if (embeddingsConfigured() && docs.length) {
    const { enqueueJob } = await import("@/lib/services/jobs");

    await enqueueJob({
      kind: "search.embed_team",
      teamId,
      payload: { teamId },
      dedupeKey: `search-embed-team:${teamId}:start:${Date.now()}`,
    }).catch(() => undefined);
  }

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

/**
 * Daily maintenance: teams whose index is empty or has fallen behind — fewer issue rows
 * than live issues, which is what an interrupted rebuild leaves — get a durable
 * reindex queued. Search already answers from the live tables for such a team.
 */
export async function reindexEmptyTeams(): Promise<string[]> {
  const teams = await prisma.team.findMany({
    select: {
      id: true,
      _count: {
        select: {
          issues: { where: { archivedAt: null } },
          searchDocuments: { where: { kind: "issue" } },
        },
      },
    },
  });
  const stale = teams.filter(
    (team) => team._count.searchDocuments < team._count.issues,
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
