import type {
  DocumentChangeSource,
  DocumentRevisionKind,
  Prisma,
  Role,
} from "@/lib/generated/prisma/client";

import { z } from "zod";
import { priorityInputSchema, estimateInputSchema } from "@/lib/validators";
import { isAllowedEstimate, normalizeScale } from "@/lib/estimate-points";
import {
  templateInclude,
  templateFields,
  templateLabels,
} from "./issue-template-labels";

import {
  guestIssueScope,
  readableIssueScope,
  discussionScope,
} from "./guest-scope";
import { onTeam, writeScope } from "@/lib/services/effective-access";

import { prisma } from "@/lib/db";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import { roleAtLeast } from "@/lib/roles";
import { AuthError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import {
  indexSearchDocument,
  removeSearchDocument,
} from "@/lib/services/search-index";
import { isValidEmoji, MAX_DISTINCT_EMOJI } from "@/lib/reactions";
import { assertRole } from "@/lib/roles";
import { postSlackMessage } from "@/lib/slack";
import { mergeThreeWay } from "@/lib/three-way-merge";
import { normalizeMarkdown } from "@/lib/knowledge/markdown";
import { sha256 } from "@/lib/utils";

export async function toggleReaction(
  teamId: string,
  commentId: string,
  userId: string,
  symbol: string,
  issueId?: string,
  role?: Role,
) {
  if (!isValidEmoji(symbol)) {
    throw new AuthError("That is not an emoji", "BAD_REQUEST", 400);
  }
  const comment = await prisma.comment.findFirst({
    where: {
      id: commentId,
      issueId,
      issue: await discussionScope(teamId, userId, role),
    },
  });

  if (!comment) throw new AuthError("Comment not found", "NOT_FOUND", 404);
  const existing = await prisma.commentReaction.findFirst({
    where: { commentId, userId, emoji: symbol },
  });

  if (existing) {
    await prisma.commentReaction.delete({ where: { id: existing.id } });

    return { on: false };
  }
  // Keep one comment from turning into an emoji wall.
  const distinct = await prisma.commentReaction.findMany({
    where: { commentId },
    distinct: ["emoji"],
    select: { emoji: true },
  });

  if (
    distinct.length >= MAX_DISTINCT_EMOJI &&
    !distinct.some((row) => row.emoji === symbol)
  ) {
    throw new AuthError(
      `A comment can have at most ${MAX_DISTINCT_EMOJI} different reactions`,
      "BAD_REQUEST",
      400,
    );
  }
  await prisma.commentReaction.create({
    data: { commentId, userId, emoji: symbol },
  });

  return { on: true };
}

/**
 * Idempotent reaction state (the offline outbox replays ops after crashes, and a
 * replayed blind toggle would un-react). With `active` the caller states the desired
 * end state; without it the behaviour stays a toggle for the live UI.
 */
export async function setReaction(
  teamId: string,
  commentId: string,
  userId: string,
  symbol: string,
  active: boolean,
  issueId?: string,
  role?: Role,
) {
  if (!isValidEmoji(symbol)) {
    throw new AuthError("That is not an emoji", "BAD_REQUEST", 400);
  }
  const comment = await prisma.comment.findFirst({
    where: {
      id: commentId,
      issueId,
      issue: await discussionScope(teamId, userId, role),
    },
  });

  if (!comment) throw new AuthError("Comment not found", "NOT_FOUND", 404);
  const existing = await prisma.commentReaction.findFirst({
    where: { commentId, userId, emoji: symbol },
  });

  if (!active) {
    if (existing) {
      await prisma.commentReaction.delete({ where: { id: existing.id } });
    }

    return { on: false };
  }
  if (existing) return { on: true };
  // Keep one comment from turning into an emoji wall.
  const distinct = await prisma.commentReaction.findMany({
    where: { commentId },
    distinct: ["emoji"],
    select: { emoji: true },
  });

  if (
    distinct.length >= MAX_DISTINCT_EMOJI &&
    !distinct.some((row) => row.emoji === symbol)
  ) {
    throw new AuthError(
      `A comment can have at most ${MAX_DISTINCT_EMOJI} different reactions`,
      "BAD_REQUEST",
      400,
    );
  }
  await prisma.commentReaction.create({
    data: { commentId, userId, emoji: symbol },
  });

  return { on: true };
}

export async function listProjectUpdates(
  teamId: string,
  projectId: string,
  includeArchived = false,
) {
  return prisma.projectUpdate.findMany({
    where: {
      projectId,
      archivedAt: includeArchived ? undefined : null,
      project: onTeam(teamId),
    },
    include: { author: { select: { id: true, name: true, email: true } } },
    orderBy: [{ createdAt: "desc" }, { id:"desc" }],
  });
}

export async function addProjectUpdate(
  teamId: string,
  projectId: string,
  authorId: string,
  input: unknown,
) {
  const project = await prisma.project.findFirst({
    where: { id: projectId, ...onTeam(teamId), archivedAt: null },
  });

  if (!project) throw new AuthError("Project not found", "NOT_FOUND", 404);
  const data = z
    .object({
      body: z.string().min(1).max(5000),
      health: z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]).optional(),
    })
    .parse(input);
  const result = await prisma.$transaction(async (tx) => {
    const update = await tx.projectUpdate.create({
      data: {
        projectId,
        authorId,
        body: data.body,
        health: data.health ?? "ON_TRACK",
      },
    });
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: authorId,
        resourceType: "projectUpdate",
        resourceId: update.id,
        type: "projectUpdate.created",
        payload: { projectId, health: update.health },
      },
      tx,
    );
    return { event, snapshot: { update, projectName: project.name } };
  });
  await dispatchDomainEvent(result);
  return result.snapshot.update;
}

const statusEdit = z
  .object({
    body: z.string().trim().min(1).max(5000).optional(),
    health: z.enum(["ON_TRACK", "AT_RISK", "OFF_TRACK"]).optional(),
    archived: z.boolean().optional(),
    expectedUpdatedAt: z.coerce.date().optional(),
  })
  .refine(
    (data) =>
      data.body !== undefined ||
      data.health !== undefined ||
      data.archived !== undefined,
    "Supply a status change",
  );

export async function changeProjectUpdate(
  teamId: string,
  projectId: string,
  id: string,
  userId: string,
  role: Role,
  input: unknown,
) {
  assertRole(role, "MEMBER");
  const data = statusEdit.parse(input);
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.projectUpdate.findFirst({
      where: { id, projectId, project: { ...onTeam(teamId), archivedAt:null } },
      include: {project:{select:{teamId:true}}},
    });
    if (!row) throw new AuthError("Update not found", "NOT_FOUND", 404);
    if (
      data.expectedUpdatedAt &&
      data.expectedUpdatedAt.getTime() !== row.updatedAt.getTime()
    )
      throw new AuthError(
        "This update has changed. Refresh before editing.",
        "CONFLICT",
        409,
      );
    if (row.authorId !== userId && !(row.project.teamId === teamId && roleAtLeast(role, "ADMIN")))
      throw new AuthError(
        "Only the author or an admin can change this update",
        "FORBIDDEN",
        403,
      );
    if (
      data.archived !== undefined &&
      (data.body !== undefined || data.health !== undefined)
    )
      throw new AuthError(
        "Archive separately from editing",
        "BAD_REQUEST",
        400,
      );
    if (row.archivedAt && data.archived === undefined)
      throw new AuthError(
        "Restore this update before editing",
        "CONFLICT",
        409,
      );
    if (data.archived !== undefined && !!row.archivedAt === data.archived)
      return { snapshot: { update: row } };
    const saved = await tx.projectUpdate.updateMany({
      where: { id, updatedAt: row.updatedAt },
      data: {
        body: data.body,
        health: data.health,
        editedAt: data.archived === undefined ? new Date() : undefined,
        archivedAt:
          data.archived === undefined
            ? undefined
            : data.archived
              ? new Date()
              : null,
      },
    });
    if (!saved.count)
      throw new AuthError("This update has changed", "CONFLICT", 409);
    const update = await tx.projectUpdate.findUniqueOrThrow({ where: { id } });
    const previous = {
      body: row.body,
      health: row.health,
      archivedAt: row.archivedAt,
    };
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: userId,
        resourceType: "projectUpdate",
        resourceId: id,
        type: "projectUpdate.updated",
        payload: {
          projectId,
          health: update.health,
          archivedAt: update.archivedAt,
        },
      },
      tx,
    );
    return { event, snapshot: { update, previous } };
  });
  if (result.event)
    await dispatchDomainEvent({
      event: result.event,
      snapshot: result.snapshot,
    });
  return result.snapshot.update;
}

export async function listTemplates(teamId: string) {
  return (
    await prisma.issueTemplate.findMany({
      where: { teamId },
      include: templateInclude,
      orderBy: [{ name: "asc" }, { id: "asc" }],
    })
  ).map(templateFields);
}
const templateSchema = z.object({
  name: z.string().trim().min(1).max(80),
  title: z.string().trim().min(1).max(200),
  description: z.string().max(20000).optional().default(""),
  priority: priorityInputSchema.optional(),
  estimate: estimateInputSchema.optional(),
  labelId: z.string().cuid().nullable().optional(),
  labelIds: z.array(z.string().cuid()).max(100).optional(),
});
async function templateData(teamId: string, input: unknown) {
  const { labelId, labelIds, ...base } = templateSchema.parse(input);
  const ids =
    labelIds ?? (labelId === undefined ? undefined : labelId ? [labelId] : []);
  const team = await prisma.team.findUniqueOrThrow({
    where: { id: teamId },
    select: { estimateScale: true },
  });
  if (!isAllowedEstimate(normalizeScale(team.estimateScale), base.estimate))
    throw new AuthError(
      "Choose an estimate on the team's scale",
      "BAD_REQUEST",
      400,
    );
  if (
    ids?.length &&
    (await prisma.label.count({
      where: { teamId, isGroup: false, retiredAt: null, id: { in: ids } },
    })) !== new Set(ids).size
  )
    throw new AuthError("Unknown template label", "BAD_REQUEST", 400);
  return { base, ids };
}
export async function createTemplate(teamId: string, input: unknown) {
  const { base, ids } = await templateData(teamId, input);
  return templateFields(
    await prisma.issueTemplate.create({
      data: { teamId, ...base, ...templateLabels(ids ?? []) },
      include: templateInclude,
    }),
  );
}
export async function updateTemplate(
  teamId: string,
  templateId: string,
  input: unknown,
) {
  const { base, ids } = await templateData(teamId, input);
  const existing = await prisma.issueTemplate.findFirst({
    where: { id: templateId, teamId },
    select: { id: true },
  });
  if (!existing) throw new AuthError("Template not found", "NOT_FOUND", 404);
  const replacement = ids ? templateLabels(ids) : null;
  return templateFields(
    await prisma.issueTemplate.update({
      where: { id: templateId, teamId },
      data: {
        ...base,
        ...(replacement
          ? {
              labelId: replacement.labelId,
              templateLabels: { deleteMany: {}, ...replacement.templateLabels },
            }
          : {}),
      },
      include: templateInclude,
    }),
  );
}

export async function deleteTemplate(teamId: string, templateId: string) {
  const existing = await prisma.issueTemplate.findFirst({
    where: { id: templateId, teamId },
  });

  if (!existing) throw new AuthError("Template not found", "NOT_FOUND", 404);
  await prisma.issueTemplate.delete({ where: { id: templateId } });
}

export async function listActivity(
  teamId: string,
  issueId: string,
  actor?: { userId: string; role?: Role },
) {
  // Comment bodies are issue content: a caller who cannot read the issue gets nothing here.
  const readable = await writeScope(teamId, actor?.userId, actor?.role);
  const [changes, comments] = await Promise.all([
    prisma.issueActivity.findMany({
      where: { issueId, issue: readable },
      include: { actor: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
    prisma.comment.findMany({
      where: { issueId, issue: readable },
      include: { author: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return [
    ...changes.map((row) => ({
      id: row.id,
      kind: "change" as const,
      field: row.field,
      fromValue: row.fromValue,
      toValue: row.toValue,
      createdAt: row.createdAt,
      actor: row.actor,
    })),
    ...comments.map((row) => ({
      id: `comment-${row.id}`,
      kind: "comment" as const,
      field: "comment",
      fromValue: "",
      toValue: row.body.slice(0, 180),
      createdAt: row.createdAt,
      actor: row.author,
    })),
  ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}

export async function listIssueChanges(
  teamId: string,
  issueId: string,
  actor: { userId: string; role: Role },
  before?: { at: Date; id: string },
) {
  const issue = await discussionScope(teamId, actor.userId, actor.role);
  const changes = await prisma.issueActivity.findMany({
    where: {
      issueId, issue,
      OR: before ? [
        { createdAt: { lt: before.at } },
        { createdAt: before.at, id: { lt: before.id } },
      ] : undefined,
    },
    include: { actor: { select: { name: true, email: true } } },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 51,
  });
  const activity = changes.slice(0, 50);
  const last = activity.at(-1);
  return {
    activity,
    next: changes.length > 50 && last ? { at: last.createdAt.toISOString(), id: last.id } : null,
  };
}

export async function listDocuments(teamId: string, userId?: string | null) {
  // A guest limited to projects reaches a document through an allowed project, or a space page.
  const limited = await guestIssueScope(teamId, userId);

  return prisma.document.findMany({
    // Archived knowledge pages keep their history but leave the team list.
    where: {
      teamId,
      archivedAt: null,
      ...(limited
        ? {
            OR: [
              {
                projectId:
                  limited.projectId as unknown as Prisma.StringNullableFilter<"Document">,
              },
              { spaceId: { not: null } },
            ],
          }
        : {}),
    },
    include: {
      comments: {
        include: {
          author: { select: { name: true, email: true } },
        },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { updatedAt: "desc" },
  });
}

export type SaveDocumentOptions = {
  /** What kind of revision this save records. Autosave unless part of a special flow. */
  kind?: DocumentRevisionKind;
  /** Which surface produced the save. */
  source?: DocumentChangeSource;
  summary?: string;
  /**
   * Store the body in canonical Markdown form (`normalizeMarkdown`). Knowledge
   * pages, whose bodies are canonical by contract, set this; the legacy docs
   * surface stores what it is sent.
   */
  canonicalizeBody?: boolean;
};

/** How many autosave revisions a page keeps; other kinds are retained indefinitely. */
const MAX_AUTOSAVE_REVISIONS = 50;

const isUniqueViolation = (error: unknown) =>
  (error as { code?: string } | null)?.code === "P2002";

/**
 * Conflict telemetry: a true same-line merge conflict is the one save outcome the
 * user experiences as friction. Recorded best-effort (ids only) for diagnostics
 * and webhooks; never allowed to mask the conflict error itself.
 */
async function noteSaveConflict(
  teamId: string,
  userId: string,
  documentId: string,
  conflicts: number,
) {
  try {
    const { noteKnowledgeEvent } =
      await import("@/lib/services/knowledge-events");

    await noteKnowledgeEvent({
      teamId,
      userId,
      type: "knowledge.save.conflict",
      pageId: documentId,
      payload: { conflicts },
    });
  } catch {
    // Telemetry is best-effort.
  }
}

/**
 * Runs a document write as one transaction: the revision row, the page update, and the
 * link dual-write commit or roll back together, so a partial failure can never leave an
 * orphan revision or mismatched links. A concurrent save racing for the same revision
 * number retries the whole transaction once against the new max.
 */
async function runSaveTransaction<T>(
  fn: (tx: Prisma.TransactionClient) => Promise<T>,
): Promise<T> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await prisma.$transaction(fn);
    } catch (error) {
      if (attempt === 0 && isUniqueViolation(error)) continue;
      throw error;
    }
  }
  throw new AuthError("Could not record the revision", "CONFLICT", 409);
}

/**
 * Appends the next immutable revision for a page inside a save transaction:
 * revisionNumber = max + 1, a SHA-256 content hash, and the kind/source of the change.
 */
async function appendDocumentRevision(
  tx: Prisma.TransactionClient,
  params: {
    documentId: string;
    title: string;
    body: string;
    authorId: string;
    kind: DocumentRevisionKind;
    source: DocumentChangeSource;
    summary?: string;
  },
) {
  const max = await tx.documentRevision.aggregate({
    where: { documentId: params.documentId },
    _max: { revisionNumber: true },
  });

  return tx.documentRevision.create({
    data: {
      documentId: params.documentId,
      title: params.title,
      body: params.body,
      authorId: params.authorId,
      revisionNumber: (max._max.revisionNumber ?? 0) + 1,
      contentHash: await sha256(params.body),
      kind: params.kind,
      changeSource: params.source,
      changeSummary: params.summary,
    },
  });
}

/** Prune autosaves beyond the newest 50; reviewed/published/restored kinds stay forever. */
async function pruneDocumentRevisions(documentId: string) {
  const stale = await prisma.documentRevision.findMany({
    where: { documentId, kind: "AUTOSAVE" },
    orderBy: { revisionNumber: "desc" },
    skip: MAX_AUTOSAVE_REVISIONS,
    select: { id: true },
  });

  if (stale.length) {
    await prisma.documentRevision.deleteMany({
      where: { id: { in: stale.map((row) => row.id) } },
    });
  }
}

/**
 * Dual-write: the legacy scalar project/initiative columns stay authoritative for old
 * clients, and every scalar write keeps the matching DocumentLink in step (created when
 * missing, removed when the scalar is cleared). Existing links — including human canonical
 * pins — are never modified here.
 */
async function syncScalarDocumentLink(
  tx: Prisma.TransactionClient,
  params: {
    documentId: string;
    kind: "PROJECT" | "INITIATIVE";
    targetId: string | null;
    userId: string;
  },
) {
  if (params.targetId === null) {
    await tx.documentLink.deleteMany({
      where: { documentId: params.documentId, kind: params.kind },
    });

    return;
  }
  const targetField = params.kind === "PROJECT" ? "projectId" : "initiativeId";
  const existing = await tx.documentLink.findFirst({
    where: {
      documentId: params.documentId,
      [targetField]: params.targetId,
    },
    select: { id: true },
  });

  if (!existing) {
    await tx.documentLink.create({
      data: {
        documentId: params.documentId,
        kind: params.kind,
        [targetField]: params.targetId,
        createdById: params.userId,
      },
    });
  }
}

export async function saveDocument(
  teamId: string,
  userId: string,
  input: unknown,
  id?: string,
  options: SaveDocumentOptions = {},
) {
  const data = z
    .object({
      title: z.string().min(1).max(160),
      body: z.string().max(50000).optional().default(""),
      /** The body this edit started from. Lets the server merge with a save made in between. */
      baseBody: z.string().max(50000).optional(),
      projectId: z.string().cuid().nullable().optional(),
      initiativeId: z.string().cuid().nullable().optional(),
    })
    .parse(input);

  if (id) {
    // Scoped to the team: an id from another team must never be editable here.
    const existing = await prisma.document.findFirst({ where: { id, teamId } });

    if (!existing) throw new AuthError("Document not found", "NOT_FOUND", 404);
    // Someone else saved since this editor opened the page: merge their change with mine
    // instead of overwriting it. Different parts of the text combine; the same lines conflict.
    if (data.baseBody !== undefined && data.baseBody !== existing.body) {
      const merged = mergeThreeWay(data.baseBody, data.body, existing.body);

      if (!merged.ok) {
        await noteSaveConflict(teamId, userId, id, merged.conflicts);
        throw new AuthError(
          `Someone else edited this document at the same time, in the same place (${merged.conflicts} conflict${merged.conflicts === 1 ? "" : "s"}). Reload to see their version, then re-apply your change.`,
          "CONFLICT",
          409,
        );
      }
      data.body = merged.text;
    }
    // The write is one transaction: re-read the row inside it, re-merge when someone
    // saved after the read above, then commit revision + page + links together.
    const kind = options.kind ?? "AUTOSAVE";
    const source = options.source ?? "WEB";
    const { updated, contentChanged } = await runSaveTransaction(async (tx) => {
      const fresh = await tx.document.findFirst({
        where: { id, teamId },
        select: {
          title: true,
          body: true,
          currentRevisionId: true,
          lifecycle: true,
        },
      });

      if (!fresh) throw new AuthError("Document not found", "NOT_FOUND", 404);

      let bodyToWrite = data.body;

      if (data.baseBody !== undefined && fresh.body !== existing.body) {
        const reMerged = mergeThreeWay(data.baseBody, data.body, fresh.body);

        if (!reMerged.ok) {
          await noteSaveConflict(teamId, userId, id, reMerged.conflicts);
          throw new AuthError(
            `Someone else edited this document at the same time, in the same place (${reMerged.conflicts} conflict${reMerged.conflicts === 1 ? "" : "s"}). Reload to see their version, then re-apply your change.`,
            "CONFLICT",
            409,
          );
        }
        bodyToWrite = reMerged.text;
      }

      // The stored form is canonical Markdown whatever path produced it: a
      // three-way merge keeps the server's verbatim text for unchanged regions,
      // which may predate a canonicalization rule (embed URLs). Only applied
      // when the save already changes the body, so a no-op save stays a no-op.
      if (options.canonicalizeBody && fresh.body !== bodyToWrite) {
        bodyToWrite = normalizeMarkdown(bodyToWrite);
      }
      const changed = fresh.title !== data.title || fresh.body !== bodyToWrite;
      let currentRevisionId = fresh.currentRevisionId;

      if (changed) {
        currentRevisionId = (
          await appendDocumentRevision(tx, {
            documentId: id,
            title: data.title,
            body: bodyToWrite,
            authorId: userId,
            kind,
            source,
            summary: options.summary,
          })
        ).id;
      }

      const row = await tx.document.update({
        where: { id },
        data: {
          title: data.title,
          body: bodyToWrite,
          updatedById: userId,
          ...(changed ? { currentRevisionId, revision: { increment: 1 } } : {}),
          // Editing an approved page returns the working copy to DRAFT while
          // approvedRevisionId keeps pointing at the last approved revision — the
          // approved version stays what agents and exports read until a new review.
          ...(changed && fresh.lifecycle === "APPROVED"
            ? { lifecycle: "DRAFT" as const }
            : {}),
          ...(data.projectId !== undefined
            ? { projectId: data.projectId }
            : {}),
          ...(data.initiativeId !== undefined
            ? { initiativeId: data.initiativeId }
            : {}),
        },
      });

      if (data.projectId !== undefined) {
        await syncScalarDocumentLink(tx, {
          documentId: id,
          kind: "PROJECT",
          targetId: data.projectId,
          userId,
        });
      }
      if (data.initiativeId !== undefined) {
        await syncScalarDocumentLink(tx, {
          documentId: id,
          kind: "INITIATIVE",
          targetId: data.initiativeId,
          userId,
        });
      }

      return { updated: row, contentChanged: changed };
    });

    if (contentChanged) await pruneDocumentRevisions(id);

    // Collaboration bridge: live Yjs rooms listen for this event and apply the
    // change as a single transaction, so every peer converges on the one
    // canonical writer — the save. Browser edits (WEB) and the room's own
    // autosaves (COLLABORATION) never loop back through here.
    if (contentChanged && source !== "WEB" && source !== "COLLABORATION") {
      const { noteKnowledgeEvent } =
        await import("@/lib/services/knowledge-events");

      await noteKnowledgeEvent({
        teamId,
        userId,
        type: "knowledge.page.canonical_changed",
        pageId: id,
        payload: { revision: updated.revision },
      });
    }

    await indexSearchDocument({
      teamId,
      kind: "doc",
      resourceId: updated.id,
      projectId: updated.projectId,
      title: updated.title,
      body: updated.body,
    });

    return updated;
  }

  const created = await runSaveTransaction(async (tx) => {
    const document = await tx.document.create({
      data: {
        teamId,
        title: data.title,
        body: data.body,
        updatedById: userId,
        projectId: data.projectId ?? null,
        initiativeId: data.initiativeId ?? null,
        revision: 1,
      },
    });

    // The initial save is revision 1 and the page's current revision.
    const revision = await appendDocumentRevision(tx, {
      documentId: document.id,
      title: data.title,
      body: data.body,
      authorId: userId,
      kind: options.kind ?? "AUTOSAVE",
      source: options.source ?? "WEB",
      summary: options.summary,
    });

    const row = await tx.document.update({
      where: { id: document.id },
      data: { currentRevisionId: revision.id },
    });

    if (data.projectId !== undefined) {
      await syncScalarDocumentLink(tx, {
        documentId: row.id,
        kind: "PROJECT",
        targetId: data.projectId ?? null,
        userId,
      });
    }
    if (data.initiativeId !== undefined) {
      await syncScalarDocumentLink(tx, {
        documentId: row.id,
        kind: "INITIATIVE",
        targetId: data.initiativeId ?? null,
        userId,
      });
    }

    return row;
  });

  await indexSearchDocument({
    teamId,
    kind: "doc",
    resourceId: created.id,
    projectId: created.projectId,
    title: created.title,
    body: created.body,
  });

  return created;
}

export async function listDocumentRevisions(
  teamId: string,
  documentId: string,
) {
  const doc = await prisma.document.findFirst({
    where: { id: documentId, teamId },
    select: { id: true },
  });

  if (!doc) throw new AuthError("Document not found", "NOT_FOUND", 404);

  return prisma.documentRevision.findMany({
    where: { documentId },
    orderBy: { createdAt: "desc" },
    take: 50,
  });
}

/** Put an old revision back as a new RESTORE revision; history stays append-only. */
export async function restoreDocumentRevision(
  teamId: string,
  userId: string,
  revisionId: string,
) {
  const revision = await prisma.documentRevision.findFirst({
    where: { id: revisionId, document: { teamId } },
  });

  if (!revision) throw new AuthError("Revision not found", "NOT_FOUND", 404);

  return saveDocument(
    teamId,
    userId,
    { title: revision.title, body: revision.body },
    revision.documentId,
    {
      kind: "RESTORE",
      source: "RESTORE",
      summary: `Restored revision #${revision.revisionNumber}`,
    },
  );
}

export async function listSavedInsights(teamId: string) {
  return prisma.savedInsight.findMany({
    where: { teamId },
    orderBy: { createdAt: "desc" },
  });
}

export async function saveInsight(
  teamId: string,
  name: string,
  filter: InsightFilter,
) {
  const title = name.trim();

  if (!title) throw new AuthError("Name is required", "BAD_REQUEST", 400);

  return prisma.savedInsight.create({
    data: { teamId, name: title, filterJson: filter },
  });
}

export async function deleteSavedInsight(teamId: string, insightId: string) {
  const existing = await prisma.savedInsight.findFirst({
    where: { id: insightId, teamId },
  });

  if (!existing) throw new AuthError("Insight not found", "NOT_FOUND", 404);
  await prisma.savedInsight.delete({ where: { id: insightId } });
}

export async function deleteDocument(teamId: string, documentId: string) {
  const existing = await prisma.document.findFirst({
    where: { id: documentId, teamId },
  });

  if (!existing) throw new AuthError("Document not found", "NOT_FOUND", 404);
  await prisma.document.delete({ where: { id: documentId } });
  await removeSearchDocument(teamId, "doc", documentId);
}

export {
  listCustomers,
  addCustomerRequest,
  deleteCustomerRequest,
} from "./customer-requests";

const customerValueSchema = {
  tier: z.string().trim().max(60).optional(),
  /** Whole currency units per year. Accepts "50000" from a form. */
  arr: z.coerce.number().int().min(0).max(2_147_483_647).optional(),
};

export async function createCustomer(teamId: string, input: unknown) {
  const data = z
    .object({
      name: z.string().min(1).max(120),
      domain: z.string().max(120).optional().default(""),
      ...customerValueSchema,
    })
    .parse(input);

  const customer = await prisma.customer.create({
    data: {
      teamId,
      name: data.name,
      domain: data.domain,
      domains: data.domain ? [data.domain] : [],
      tier: data.tier ?? "",
      arr: data.arr ?? 0,
    },
  });

  await indexSearchDocument({
    teamId,
    kind: "customer",
    resourceId: customer.id,
    title: customer.name,
    body: customer.domain,
  });

  return customer;
}

/** Change a customer's tier or annual revenue. Scoped to the team. */
export async function updateCustomerValue(
  teamId: string,
  customerId: string,
  input: unknown,
  role: Role,
) {
  assertRole(role, "MEMBER");
  const existing = await prisma.customer.findFirst({
    where: { id: customerId, teamId },
  });

  if (!existing) throw new AuthError("Customer not found", "NOT_FOUND", 404);
  const data = z.object(customerValueSchema).parse(input);

  const updated = await prisma.customer.update({
    where: { id: customerId },
    data: {
      ...(data.tier !== undefined ? { tier: data.tier } : {}),
      ...(data.arr !== undefined ? { arr: data.arr } : {}),
    },
  });

  await indexSearchDocument({
    teamId,
    kind: "customer",
    resourceId: updated.id,
    title: updated.name,
    body: updated.domains.join(" ")||updated.domain,
  });

  return updated;
}

export async function deleteCustomer(teamId: string, customerId: string) {
  const existing = await prisma.customer.findFirst({
    where: { id: customerId, teamId },
  });

  if (!existing) throw new AuthError("Customer not found", "NOT_FOUND", 404);
  await prisma.customer.delete({ where: { id: customerId } });
  await removeSearchDocument(teamId, "customer", customerId);
}

export async function listIssueLinks(teamId: string, issueId: string) {
  return prisma.issueLink.findMany({
    where: { issueId, issue: { teamId } },
    orderBy: { createdAt: "desc" },
  });
}

export async function addIssueLink(
  teamId: string,
  issueId: string,
  input: unknown,
) {
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, teamId },
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const data = z
    .object({
      kind: z.enum(["figma", "sentry", "link", "github"]),
      url: z.string().url(),
    })
    .parse(input);

  let title = "";
  let description = "";

  try {
    const response = await fetch(data.url, {
      headers: { "User-Agent": "verk" },
      signal: AbortSignal.timeout(4000),
    });
    const html = await response.text();
    const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
    const descriptionMatch = html.match(
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i,
    );

    title = match?.[1]?.trim().slice(0, 180) ?? "";
    description = descriptionMatch?.[1]?.trim().slice(0, 280) ?? "";
  } catch {
    title = "";
  }

  return prisma.issueLink.create({
    data: { issueId, kind: data.kind, url: data.url, title, description },
  });
}

export async function deleteIssueLink(
  teamId: string,
  issueId: string,
  linkId: string,
) {
  const link = await prisma.issueLink.findFirst({
    where: { id: linkId, issueId, issue: { teamId } },
  });

  if (!link) throw new AuthError("Link not found", "NOT_FOUND", 404);
  await prisma.issueLink.delete({ where: { id: linkId } });
}

export async function recordActivity(
  issueId: string,
  actorId: string,
  field: string,
  fromValue: string,
  toValue: string,
) {
  if (fromValue === toValue) return;

  await prisma.issueActivity.create({
    data: { issueId, actorId, field, fromValue, toValue },
  });
}

export type InsightFilter = {
  status?: string;
  priority?: string;
  assigneeId?: string;
  projectId?: string;
  cycleId?: string;
  labelId?: string;
  from?: string;
  to?: string;
  group?: string;
};

export async function insightCounts(
  teamId: string,
  filter: InsightFilter = {},
) {
  const since = filter.from ? new Date(filter.from) : new Date();

  if (!filter.from) since.setDate(since.getDate() - 56);
  const until = filter.to ? new Date(filter.to) : new Date();
  const issueWhere = {
    teamId,
    archivedAt: null,
    createdAt: { gte: since, lte: until },
    ...(filter.status ? { status: filter.status as never } : {}),
    ...(filter.priority ? { priority: filter.priority as never } : {}),
    ...(filter.assigneeId ? { assigneeId: filter.assigneeId } : {}),
    ...(filter.projectId ? { projectId: filter.projectId } : {}),
    ...(filter.cycleId ? { cycleId: filter.cycleId } : {}),
    ...(filter.labelId
      ? { labels: { some: { labelId: filter.labelId } } }
      : {}),
  };
  const weekStarts: Date[] = [];

  for (let i = 7; i >= 0; i -= 1) {
    const start = new Date();

    start.setHours(0, 0, 0, 0);
    start.setDate(start.getDate() - i * 7);
    weekStarts.push(start);
  }

  const [
    created,
    done,
    statusGroups,
    assigneeGroups,
    projectGroups,
    cycles,
    recentIssues,
  ] = await Promise.all([
    prisma.issue.count({ where: issueWhere }),
    filter.status && filter.status !== "DONE"
      ? Promise.resolve(0)
      : prisma.issue.count({
          where: { ...issueWhere, status: "DONE" },
        }),
    prisma.issue.groupBy({
      by: ["status"],
      where: issueWhere,
      _count: { _all: true },
    }),
    prisma.issue.groupBy({
      by: ["assigneeId"],
      where: issueWhere,
      _count: { _all: true },
    }),
    prisma.issue.groupBy({
      by: ["projectId"],
      where: issueWhere,
      _count: { _all: true },
    }),
    prisma.cycle.findMany({
      where: { teamId },
      include: { issues: { select: { status: true } } },
      orderBy: { startDate: "desc" },
      take: 6,
    }),
    prisma.issue.findMany({
      where: issueWhere,
      select: { createdAt: true, status: true, updatedAt: true },
    }),
  ]);

  const weekly = weekStarts.map((start, index) => {
    const end =
      index < weekStarts.length - 1
        ? weekStarts[index + 1]!
        : new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000);
    const createdCount = recentIssues.filter(
      (issue) => issue.createdAt >= start && issue.createdAt < end,
    ).length;
    const doneCount = recentIssues.filter(
      (issue) =>
        issue.status === "DONE" &&
        issue.updatedAt >= start &&
        issue.updatedAt < end,
    ).length;

    return {
      label: start.toISOString().slice(5, 10),
      created: createdCount,
      done: doneCount,
    };
  });

  return {
    created,
    done,
    weekly,
    byStatus: Object.fromEntries(
      statusGroups.map((row) => [row.status, row._count._all]),
    ),
    byAssignee: assigneeGroups.map((row) => ({
      assigneeId: row.assigneeId,
      count: row._count._all,
    })),
    byProject: projectGroups.map((row) => ({
      projectId: row.projectId,
      count: row._count._all,
    })),
    byLabel: (
      await prisma.issueLabel.groupBy({
        by: ["labelId"],
        where: { issue: issueWhere },
        _count: { _all: true },
      })
    ).map((row) => ({
      labelId: row.labelId,
      count: row._count._all,
    })),
    cycles: cycles.map((cycle) => {
      const total = cycle.issues.length;
      const finished = cycle.issues.filter(
        (issue) => issue.status === "DONE",
      ).length;

      return {
        id: cycle.id,
        name: cycle.name,
        percent: total ? Math.round((finished / total) * 100) : 0,
      };
    }),
  };
}

export async function listDocumentComments(documentId: string) {
  return prisma.documentComment.findMany({
    where: { documentId },
    include: {
      author: { select: { id: true, name: true, email: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function addDocumentComment(
  teamId: string,
  documentId: string,
  authorId: string,
  body: string,
) {
  const document = await prisma.document.findFirst({
    where: { id: documentId, teamId },
  });

  if (!document) throw new AuthError("Document not found", "NOT_FOUND", 404);
  const text = body.trim();

  if (!text) throw new AuthError("Comment is empty", "BAD_REQUEST", 400);

  return prisma.documentComment.create({
    data: { documentId, authorId, body: text },
  });
}

export async function listPulse(teamId: string, userId: string) {
  const restricted = await guestIssueScope(teamId,userId);
  const projectIds = restricted?.projectId as {in:string[]} | undefined;
  const issue = { teamId, ...(await readableIssueScope(teamId, userId)) };
  const [activity, updates, comments] = await Promise.all([
    prisma.issueActivity.findMany({
      where: { issue },
      include: {
        actor: { select: { name: true, email: true } },
        issue: { select: { number: true, title: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
    prisma.projectUpdate.findMany({
      where: { archivedAt: null, project: { ...onTeam(teamId), id:projectIds, archivedAt:null } },
      include: {
        author: { select: { name: true, email: true } },
        project: { select: { id: true, name: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
    prisma.comment.findMany({
      where: { issue },
      include: {
        author: { select: { name: true, email: true } },
        issue: { select: { number: true, title: true } },
      },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);

  return [
    ...activity.map((item) => ({
      id: `issue-${item.id}`,
      at: item.createdAt,
      href: item.issue.number,
      title: item.issue.title,
      detail: `${item.actor.name ?? item.actor.email} ${item.field}`,
      kind: "issue" as const,
    })),
    ...comments.map((item) => ({
      id: `comment-${item.id}`,
      at: item.createdAt,
      href: item.issue.number,
      title: item.issue.title,
      detail: `${item.author.name ?? item.author.email} commented`,
      kind: "issue" as const,
    })),
    ...updates.map((item) => ({
      id: `project-${item.id}`,
      at: item.createdAt,
      href: item.project.id,
      title: item.project.name,
      detail: `${item.author.name ?? item.author.email} posted an update`,
      kind: "project" as const,
    })),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 20);
}

type SlackTarget = {
  slackWebhookUrl?: string | null;
  slackChannelId?: string | null;
};

/**
 * Post a team notification to Slack exactly once.
 *   - bot token + team channel  -> chat.postMessage to that channel
 *   - otherwise                 -> the team's incoming webhook (the fallback)
 * Never both, so nothing double-posts, and it never throws, so a Slack outage
 * can't fail the issue update that triggered it.
 */
export async function notifyTeamSlack(
  team: SlackTarget | null | undefined,
  text: string,
  deps: { token?: string | null; post?: typeof postSlackMessage } = {},
) {
  if (!team) return "skipped" as const;
  const token =
    deps.token === undefined ? process.env.SLACK_BOT_TOKEN : deps.token;
  const channel = team.slackChannelId || process.env.SLACK_CHANNEL;

  if (token && channel) {
    const posted = await (deps.post ?? postSlackMessage)({
      token,
      channel,
      text,
    });

    if (posted) return "bot" as const;
    // The bot couldn't post (bad channel, not invited...). Fall through to the webhook.
  }
  if (team.slackWebhookUrl) {
    await notifySlack(team.slackWebhookUrl, text);

    return "webhook" as const;
  }

  return "skipped" as const;
}

export async function notifySlack(
  url: string | null | undefined,
  text: string,
) {
  if (!url) return;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ text }),
    });

    if (!response.ok) {
      logger.error("slack.webhook_failed", { status: response.status });
    }
  } catch (error) {
    logger.error("slack.webhook_failed", {}, error);
  }
}
