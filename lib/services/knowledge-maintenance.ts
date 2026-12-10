import type { Prisma } from "@/lib/generated/prisma/client";

import { put } from "@vercel/blob";

import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { noteKnowledgeEvent } from "@/lib/services/knowledge-events";

/**
 * Knowledge background maintenance: review reminders, stale-page detection,
 * revision compaction, and asynchronous large exports. Everything runs through
 * the durable job queue (leases + nextAttemptAt scheduling) from the daily
 * maintenance sweep. Payloads, events and notifications carry ids and counts
 * only — never page bodies or storage URLs.
 */

const SCAN_LIMIT = 500;
const COMPACT_AGE_DAYS = 7;

/** Active pages whose scheduled review is overdue. */
function overduePages(now: Date): Prisma.DocumentWhereInput {
  return {
    archivedAt: null,
    reviewDueAt: { lt: now },
    lifecycle: { notIn: ["DEPRECATED", "ARCHIVED"] },
  };
}

// ---- Review reminders -------------------------------------------------------------------

/**
 * Notifies each overdue page's owner once per day. Reuses the MENTIONED
 * notification type (the enum has no knowledge-specific value yet) — the title
 * carries the page so inbox rendering stays generic. Dedupe is per owner per
 * title per calendar day, which makes job retries no-ops.
 */
export async function sendReviewReminders(now = new Date()) {
  const startOfDay = new Date(now);

  startOfDay.setHours(0, 0, 0, 0);

  const overdue = await prisma.document.findMany({
    where: { ...overduePages(now), ownerId: { not: null } },
    select: { id: true, title: true, teamId: true, ownerId: true },
    take: SCAN_LIMIT,
  });
  let notified = 0;

  for (const page of overdue) {
    const title = `Review overdue: ${page.title}`;
    const alreadyToday = await prisma.notification.count({
      where: {
        userId: page.ownerId!,
        teamId: page.teamId,
        title,
        createdAt: { gte: startOfDay },
      },
    });

    if (alreadyToday > 0) continue;

    await prisma.notification.create({
      data: {
        userId: page.ownerId!,
        teamId: page.teamId,
        type: "MENTIONED",
        title,
        body: "This page's scheduled review is overdue. Re-verify the content or extend the review interval from the page's review settings.",
      },
    });
    notified += 1;
  }

  if (overdue.length > 0) {
    logger.info("knowledge.review.reminders", {
      notified,
      scanned: overdue.length,
    });
  }

  return { notified, scanned: overdue.length };
}

// ---- Stale detection ----------------------------------------------------------------------

/**
 * Emits one `knowledge.review.overdue` domain event per newly-overdue page per
 * day — the auditable stale signal behind diagnostics and webhooks, independent
 * of whether an owner could be notified.
 */
export async function detectStalePages(now = new Date()) {
  const startOfDay = new Date(now);

  startOfDay.setHours(0, 0, 0, 0);

  const overdue = await prisma.document.findMany({
    where: overduePages(now),
    select: { id: true, teamId: true, reviewDueAt: true },
    take: SCAN_LIMIT,
  });
  let marked = 0;

  for (const page of overdue) {
    const alreadyToday = await prisma.domainEvent.findFirst({
      where: {
        teamId: page.teamId,
        type: "knowledge.review.overdue",
        resourceId: page.id,
        createdAt: { gte: startOfDay },
      },
      select: { id: true },
    });

    if (alreadyToday) continue;

    await noteKnowledgeEvent({
      teamId: page.teamId,
      userId: "system",
      type: "knowledge.review.overdue",
      pageId: page.id,
      payload: { reviewDueAt: page.reviewDueAt?.toISOString() ?? null },
    });
    marked += 1;
  }

  if (marked > 0) {
    logger.info("knowledge.review.stale_detected", {
      marked,
      scanned: overdue.length,
    });
  }

  return { marked, scanned: overdue.length };
}

// ---- Revision compaction --------------------------------------------------------------------

/**
 * Background complement to the inline newest-50 prune in surface.ts: removes
 * AUTOSAVE revisions older than COMPACT_AGE_DAYS that are byte-duplicates (same
 * content hash) of a newer surviving revision. Unique old content always
 * survives and non-autosave kinds (checkpoint/review/publish/restore/agent
 * proposal) are never candidates. The document's current/approved revisions and
 * any revision pinned by a review are excluded defensively.
 */
export async function compactRevisions(now = new Date()) {
  const cutoff = new Date(now.getTime() - COMPACT_AGE_DAYS * 86_400_000);
  const staleDocuments = await prisma.documentRevision.findMany({
    where: { kind: "AUTOSAVE", createdAt: { lt: cutoff } },
    select: { documentId: true },
    distinct: ["documentId"],
    take: 200,
  });
  let removed = 0;

  for (const { documentId } of staleDocuments) {
    const [rows, page, reviews] = await Promise.all([
      prisma.documentRevision.findMany({
        where: { documentId, kind: "AUTOSAVE" },
        orderBy: { revisionNumber: "desc" },
        select: { id: true, contentHash: true, createdAt: true },
      }),
      prisma.document.findUnique({
        where: { id: documentId },
        select: { currentRevisionId: true, approvedRevisionId: true },
      }),
      prisma.documentReview.findMany({
        where: { documentId },
        select: { revisionId: true },
      }),
    ]);
    const pinned = new Set<string>(
      [
        page?.currentRevisionId,
        page?.approvedRevisionId,
        ...reviews.map((review) => review.revisionId),
      ].filter((id): id is string => Boolean(id)),
    );

    // Newest first: a row dies only when it is BOTH older than the cutoff AND a
    // duplicate of a newer surviving revision.
    const survivingHashes = new Set<string>();
    const doomed: string[] = [];

    for (const row of rows) {
      if (
        row.contentHash &&
        row.createdAt < cutoff &&
        survivingHashes.has(row.contentHash) &&
        !pinned.has(row.id)
      ) {
        doomed.push(row.id);
      } else if (row.contentHash) {
        survivingHashes.add(row.contentHash);
      }
    }

    for (let i = 0; i < doomed.length; i += 100) {
      const result = await prisma.documentRevision.deleteMany({
        where: { id: { in: doomed.slice(i, i + 100) } },
      });

      removed += result.count;
    }
  }

  if (removed > 0) {
    logger.info("knowledge.revisions.compacted", {
      removed,
      documents: staleDocuments.length,
    });
  }

  return { removed, documents: staleDocuments.length };
}

// ---- Async large exports -----------------------------------------------------------------------

/** Spaces at or above this many visible pages export through the job queue. */
export const ASYNC_EXPORT_MIN_PAGES = 150;

/**
 * Builds a large space export in the background and stores the ZIP in blob
 * storage; the completed job row doubles as the download record (its payload
 * gains blobUrl/bytes) for `GET …/knowledge/exports/{jobId}`, which authorizes
 * the original requester and redirects. The blob URL never appears in any API
 * response. Downloads live as long as completed job rows do (~14 days).
 */
export async function exportSpaceJob(input: {
  jobId: string;
  spaceId: string;
  workspaceId: string;
  pageIds: string[];
  requestedById: string;
}) {
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    throw new Error("Large knowledge exports need BLOB_READ_WRITE_TOKEN");
  }
  const { exportSpaceMarkdown } =
    await import("@/lib/services/knowledge-export");
  const zip = await exportSpaceMarkdown(input.spaceId, input.pageIds);
  const blob = await put(
    `verk-exports/${input.spaceId}/${input.jobId}.zip`,
    Buffer.from(zip),
    {
      access: "public",
      addRandomSuffix: false,
      contentType: "application/zip",
      token: process.env.BLOB_READ_WRITE_TOKEN,
    },
  );

  await prisma.backgroundJob.update({
    where: { id: input.jobId },
    data: {
      payload: {
        spaceId: input.spaceId,
        workspaceId: input.workspaceId,
        requestedById: input.requestedById,
        pageIds: input.pageIds,
        pages: input.pageIds.length,
        bytes: zip.byteLength,
        blobUrl: blob.url,
      },
    },
  });

  const [space, anchorTeam] = await Promise.all([
    prisma.knowledgeSpace.findUnique({
      where: { id: input.spaceId },
      select: { name: true },
    }),
    prisma.team.findFirst({
      where: { workspaceId: input.workspaceId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    }),
  ]);

  if (anchorTeam) {
    await prisma.notification.create({
      data: {
        userId: input.requestedById,
        teamId: anchorTeam.id,
        type: "MENTIONED",
        title: `Knowledge export ready: ${space?.name ?? "space"}`,
        body: `Your export of ${input.pageIds.length} pages is ready. Download it from the space's Export settings within 14 days.`,
      },
    });
    await noteKnowledgeEvent({
      teamId: anchorTeam.id,
      userId: input.requestedById,
      type: "knowledge.export.ready",
      spaceId: input.spaceId,
      payload: {
        jobId: input.jobId,
        pages: input.pageIds.length,
        bytes: zip.byteLength,
      },
    });
  }

  return { pages: input.pageIds.length, bytes: zip.byteLength };
}
