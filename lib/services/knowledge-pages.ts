import type { DocumentChangeSource } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { noteKnowledgeEvent } from "@/lib/services/knowledge-events";
import {
  extractHeadings,
  normalizeMarkdown,
  uniquePageSlug,
} from "@/lib/knowledge/markdown";
import { slugifyPageSlug } from "@/lib/knowledge/markdown";
import { resolveTemplate } from "@/lib/services/page-templates";
import {
  listPageReviews,
  notifyMentionedUsers,
} from "@/lib/services/knowledge-governance";
import {
  requireDocumentCapability,
  requireSpaceCapability,
  resolveDocumentAccess,
  type PolicyPrincipal,
} from "@/lib/services/knowledge-policy";
import { saveDocument } from "@/lib/services/surface";

/**
 * Workspace knowledge pages. Bodies are canonical normalized Markdown; every mutation
 * flows through surface.saveDocument so revisions, hashes, search indexing and the
 * three-way merge behave identically to the legacy team-docs surface.
 */

export type CreatePageInput = {
  spaceId: string;
  title: string;
  body?: string;
  parentId?: string | null;
  source?: DocumentChangeSource;
  /** Prefill from a template (editable defaults; ignored when body is given). */
  templateId?: string | null;
};

export async function createKnowledgePage(
  userId: string,
  principal: PolicyPrincipal,
  input: CreatePageInput,
) {
  const title = input.title.trim();

  if (!title) throw new AuthError("Title is required", "BAD_REQUEST", 400);
  await requireSpaceCapability(
    input.spaceId,
    principal,
    "EDIT",
    "Space not found",
  );

  const space = await prisma.knowledgeSpace.findUnique({
    where: { id: input.spaceId },
    include: { team: { select: { id: true } } },
  });

  if (!space) throw new AuthError("Space not found", "NOT_FOUND", 404);

  // Document.teamId stays mandatory until the deferred contract-cleanup migration, so a
  // space without a home team anchors to the workspace's first team — recorded on the
  // space so every page in it shares one anchor.
  let anchorTeamId = space.team?.id;

  if (!anchorTeamId) {
    const firstTeam = await prisma.team.findFirst({
      where: { workspaceId: space.workspaceId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    if (!firstTeam) {
      throw new AuthError(
        "This workspace has no teams to anchor pages to yet.",
        "BAD_REQUEST",
        400,
      );
    }
    anchorTeamId = firstTeam.id;
    await prisma.knowledgeSpace.update({
      where: { id: space.id },
      data: { teamId: anchorTeamId },
    });
  }
  if (input.parentId) {
    const parent = await prisma.document.findFirst({
      where: { id: input.parentId, spaceId: input.spaceId, archivedAt: null },
      select: { id: true },
    });

    if (!parent) {
      throw new AuthError("Parent page not found", "NOT_FOUND", 404);
    }
  }
  const siblings = await prisma.document.findMany({
    where: { spaceId: input.spaceId, parentId: input.parentId ?? null },
    select: { slug: true, position: true },
  });
  const slug = uniquePageSlug(
    slugifyPageSlug(title),
    siblings.map((s) => s.slug ?? ""),
  );
  const position =
    siblings.length > 0 ? Math.max(...siblings.map((s) => s.position)) + 1 : 0;

  const template = input.body
    ? null
    : await resolveTemplate(space.workspaceId, input.templateId);
  const created = await saveDocument(
    anchorTeamId,
    userId,
    {
      title,
      body: normalizeMarkdown(input.body || template?.markdown || ""),
    },
    undefined,
    {
      kind: "CHECKPOINT",
      source: input.source ?? "WEB",
      summary: template
        ? `Page created from template: ${template.name}`
        : "Page created",
    },
  );

  const createdPage = await prisma.document.update({
    where: { id: created.id },
    data: {
      workspaceId: space.workspaceId,
      spaceId: space.id,
      parentId: input.parentId ?? null,
      slug,
      position,
      ownerId: userId,
      reviewIntervalDays: space.reviewIntervalDays,
    },
    select: { id: true, teamId: true },
  });

  await noteKnowledgeEvent({
    teamId: createdPage.teamId,
    userId,
    type: "knowledge.page.created",
    pageId: createdPage.id,
    spaceId: space.id,
    payload: { templateId: input.templateId ?? null },
  });

  return prisma.document.findUnique({ where: { id: createdPage.id } });
}

export type UpdatePageInput = {
  title?: string;
  body?: string;
  /** The markdown this edit started from — enables the server three-way merge. */
  baseMarkdown?: string;
  /** Optimistic concurrency: must match the page's current revision counter. */
  revision?: number;
  /** Explicit conflict resolution: write this body as-is, skipping merge + revision checks. */
  force?: boolean;
  /** Stop inheriting the space's access (only direct grants and admins apply). */
  inheritAccess?: boolean;
  ownerId?: string | null;
};

export async function updateKnowledgePage(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  input: UpdatePageInput,
) {
  await requireDocumentCapability(pageId, principal, "EDIT");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: {
      id: true,
      teamId: true,
      title: true,
      body: true,
      revision: true,
      archivedAt: true,
      lifecycle: true,
    },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);
  if (page.archivedAt) {
    throw new AuthError("This page is archived", "BAD_REQUEST", 400);
  }
  if (
    !input.force &&
    input.revision !== undefined &&
    input.revision !== page.revision
  ) {
    throw new AuthError(
      "Someone else saved this page since you opened it. Reload, then re-apply your change.",
      "STALE_REVISION",
      412,
    );
  }
  // Access and ownership toggles are metadata edits: no revision, no merge.
  if (input.inheritAccess !== undefined || input.ownerId !== undefined) {
    return prisma.document.update({
      where: { id: page.id },
      data: {
        ...(input.inheritAccess !== undefined
          ? { inheritAccess: input.inheritAccess }
          : {}),
        ...(input.ownerId !== undefined ? { ownerId: input.ownerId } : {}),
      },
    });
  }

  // saveDocument requires the whole page: pass through whatever this edit leaves alone.
  return saveDocument(
    page.teamId,
    userId,
    {
      title: input.title !== undefined ? input.title.trim() : page.title,
      body:
        input.body !== undefined ? normalizeMarkdown(input.body) : page.body,
      ...(!input.force && input.baseMarkdown !== undefined
        ? { baseBody: normalizeMarkdown(input.baseMarkdown) }
        : {}),
    },
    page.id,
    // Knowledge bodies are canonical Markdown; a merge keeps the server's
    // verbatim text for unchanged regions, so canonicalize the result too.
    { canonicalizeBody: true },
  );
}

export type MovePageInput = {
  /** New parent inside the same space; null moves the page to the space root. */
  parentId?: string | null;
  /** New position among the new siblings; appended at the end when omitted. */
  position?: number;
};

/**
 * Moves a page inside its space (reparents and/or reorders). Guards: same space, no
 * cycles (a page can never become its own ancestor), and a bounded nesting depth.
 */
export async function moveKnowledgePage(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  input: MovePageInput,
) {
  await requireDocumentCapability(pageId, principal, "EDIT");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: { id: true, spaceId: true, parentId: true, archivedAt: true },
  });

  if (!page || !page.spaceId) {
    throw new AuthError("Document not found", "NOT_FOUND", 404);
  }
  if (page.archivedAt) {
    throw new AuthError("This page is archived", "BAD_REQUEST", 400);
  }
  const parentId =
    input.parentId === undefined ? page.parentId : input.parentId;

  if (parentId) {
    if (parentId === pageId) {
      throw new AuthError(
        "A page cannot be its own parent",
        "BAD_REQUEST",
        400,
      );
    }
    const parent = await prisma.document.findFirst({
      where: { id: parentId, spaceId: page.spaceId, archivedAt: null },
      select: { id: true },
    });

    if (!parent) {
      throw new AuthError("Parent page not found", "NOT_FOUND", 404);
    }
    // Walk up from the new parent: hitting ourselves means a cycle. Depth is bounded
    // so a pathological chain can't loop the walk (or the sidebar) forever.
    let cursor: string | null = parentId;
    const seen = new Set<string>();

    for (let depth = 0; cursor && depth < 32; depth++) {
      if (cursor === pageId) {
        throw new AuthError(
          "Moving this page there would create a cycle",
          "BAD_REQUEST",
          400,
        );
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
      const next: { parentId: string | null } | null =
        await prisma.document.findUnique({
          where: { id: cursor },
          select: { parentId: true },
        });

      cursor = next?.parentId ?? null;
    }
  }
  const siblings = await prisma.document.findMany({
    where: { spaceId: page.spaceId, parentId, id: { not: pageId } },
    select: { position: true },
    orderBy: { position: "asc" },
  });
  const position =
    input.position !== undefined && input.position >= 0
      ? input.position
      : siblings.length;

  return prisma.$transaction(async (tx) => {
    // Shift existing siblings at or after the target position to make room.
    await tx.document.updateMany({
      where: {
        spaceId: page.spaceId,
        parentId,
        id: { not: pageId },
        position: { gte: position },
      },
      data: { position: { increment: 1 } },
    });

    return tx.document.update({
      where: { id: pageId },
      data: { parentId, position, updatedById: userId },
      select: { id: true, parentId: true, position: true },
    });
  });
}

/**
 * Workspace binding for page routes: the path's workspaceId must own the page, answering
 * 404 otherwise — a page id from another workspace never resolves, existence included.
 */
export async function requirePageInWorkspace(
  pageId: string,
  workspaceId: string,
): Promise<void> {
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: { workspaceId: true },
  });

  if (!page || page.workspaceId !== workspaceId) {
    throw new AuthError("Document not found", "NOT_FOUND", 404);
  }
}

/**
 * The page tree of one space, filtered page by page. Inherited pages share the space's
 * access only when that access is not guest-scoped — a project guest holding a team
 * grant must still be filtered to pages linked to their allowed projects, so guest-scoped
 * viewers get a full per-page evaluation.
 */
export async function listSpacePages(
  spaceId: string,
  principal: PolicyPrincipal,
) {
  const spaceAccess = await requireSpaceCapability(
    spaceId,
    principal,
    "VIEW",
    "Space not found",
  );
  const pages = await prisma.document.findMany({
    where: { spaceId, archivedAt: null },
    select: {
      id: true,
      title: true,
      slug: true,
      parentId: true,
      position: true,
      lifecycle: true,
      inheritAccess: true,
      updatedAt: true,
      owner: { select: { name: true } },
    },
    orderBy: [{ parentId: "asc" }, { position: "asc" }, { title: "asc" }],
  });
  const visible = await Promise.all(
    pages.map(async (page) => ({
      page,
      access:
        page.inheritAccess && !spaceAccess.guestScoped
          ? spaceAccess
          : await resolveDocumentAccess(page.id, principal),
    })),
  );

  return visible
    .filter(({ access }) => access.capability)
    .map(({ page }) => page);
}

/** One page with everything the view/edit screen needs, access-checked. */
export async function getKnowledgePage(
  pageId: string,
  principal: PolicyPrincipal,
) {
  const access = await requireDocumentCapability(pageId, principal, "VIEW");

  // "Recently viewed" tracking: upsert after the access check so unauthorized
  // probes never create rows, and never let a tracking failure break the page.
  if (principal.type === "user") {
    void prisma.documentView
      .upsert({
        where: {
          documentId_userId: { documentId: pageId, userId: principal.userId },
        },
        create: { documentId: pageId, userId: principal.userId },
        update: { viewedAt: new Date() },
      })
      .catch(() => undefined);
  }
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    include: {
      space: { select: { id: true, name: true, slug: true } },
      owner: { select: { name: true } },
      updatedBy: { select: { name: true } },
      workspace: { select: { slug: true, name: true } },
      links: {
        include: {
          project: {
            select: {
              id: true,
              name: true,
              team: { select: { slug: true } },
            },
          },
          issue: {
            select: {
              id: true,
              number: true,
              title: true,
              team: { select: { slug: true } },
            },
          },
          initiative: {
            select: { id: true, name: true, team: { select: { slug: true } } },
          },
          milestone: {
            select: {
              id: true,
              name: true,
              project: {
                select: { name: true, team: { select: { slug: true } } },
              },
            },
          },
        },
      },
      comments: {
        where: { parentId: null },
        include: {
          author: { select: { name: true } },
          replies: {
            include: { author: { select: { name: true } } },
            orderBy: { createdAt: "asc" },
          },
        },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);

  // Backlinks: accessible pages in the workspace whose body references this page.
  const referrers = page.workspaceId
    ? await prisma.document.findMany({
        where: {
          workspaceId: page.workspaceId,
          id: { not: page.id },
          archivedAt: null,
          body: { contains: `/knowledge/pages/${page.id}` },
        },
        select: { id: true, title: true },
        take: 20,
      })
    : [];
  const backlinks = [];

  for (const referrer of referrers) {
    const referrerAccess = await resolveDocumentAccess(referrer.id, principal);

    if (referrerAccess.capability) backlinks.push(referrer);
  }

  const revisions = await prisma.documentRevision.findMany({
    where: { documentId: page.id },
    orderBy: { revisionNumber: "desc" },
    take: 30,
    select: {
      id: true,
      revisionNumber: true,
      kind: true,
      changeSummary: true,
      contentHash: true,
      createdAt: true,
    },
  });

  // Ancestor chain (root first) for breadcrumbs.
  const ancestors: Array<{ id: string; title: string }> = [];
  let cursor: string | null = page.parentId;

  for (let depth = 0; cursor && depth < 32; depth++) {
    const node = await prisma.document.findUnique({
      where: { id: cursor },
      select: { id: true, title: true, parentId: true },
    });

    if (!node) break;
    ancestors.unshift({ id: node.id, title: node.title });
    cursor = node.parentId;
  }

  return {
    page,
    access,
    ancestors,
    headings: extractHeadings(page.body),
    backlinks,
    revisions,
    reviews: await listPageReviews(page.id, page.currentRevisionId),
    approvedRevisionId: page.approvedRevisionId,
  };
}

/** Newest pages across the workspace the principal can view — the knowledge home feed. */
export async function recentKnowledgePages(
  workspaceId: string,
  principal: PolicyPrincipal,
  limit = 12,
) {
  const candidates = await prisma.document.findMany({
    where: { workspaceId, archivedAt: null },
    orderBy: { updatedAt: "desc" },
    take: limit * 3,
    select: {
      id: true,
      title: true,
      updatedAt: true,
      lifecycle: true,
      space: { select: { id: true, name: true, slug: true } },
    },
  });
  const visible = [];

  // Every candidate goes through the full page policy — no visibility shortcuts.
  for (const candidate of candidates) {
    if (visible.length >= limit) break;

    const access = await resolveDocumentAccess(candidate.id, principal);

    if (access.capability) visible.push(candidate);
  }

  return visible;
}

/**
 * Team documents for legacy surfaces (MCP, GraphQL), filtered through the knowledge
 * policy. Pages that live in a knowledge space are only returned when the principal's
 * page access allows VIEW; pre-knowledge team docs keep their legacy team visibility.
 */
export async function listTeamDocumentsForPrincipal(
  teamId: string,
  principal: PolicyPrincipal,
) {
  const docs = await prisma.document.findMany({
    where: { teamId, archivedAt: null },
    include: {
      comments: {
        include: { author: { select: { name: true, email: true } } },
        orderBy: { createdAt: "asc" },
      },
    },
    orderBy: { updatedAt: "desc" },
  });
  const visible = [];

  for (const doc of docs) {
    if (doc.spaceId) {
      const access = await resolveDocumentAccess(doc.id, principal);

      if (!access.capability) continue;
    }
    visible.push(doc);
  }

  return visible;
}

export async function archiveKnowledgePage(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
) {
  await requireDocumentCapability(pageId, principal, "EDIT");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: { id: true, archivedAt: true },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);

  const archivedPage = await prisma.document.update({
    where: { id: page.id },
    data: {
      archivedAt: new Date(),
      lifecycle: "ARCHIVED",
      updatedById: userId,
    },
    select: { id: true, teamId: true },
  });

  await noteKnowledgeEvent({
    teamId: archivedPage.teamId,
    userId,
    type: "knowledge.page.archived",
    pageId: page.id,
  });

  return prisma.document.findUnique({ where: { id: page.id } });
}

export async function addKnowledgePageComment(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  body: string,
  parentId?: string | null,
  anchor?: { quote: string; prefix?: string; suffix?: string } | null,
) {
  await requireDocumentCapability(pageId, principal, "COMMENT");
  const text = body.trim();

  if (!text) throw new AuthError("Comment is empty", "BAD_REQUEST", 400);
  if (text.length > 10_000) {
    throw new AuthError("Comment is too long", "BAD_REQUEST", 400);
  }
  // Inline anchors store Tiptap positions plus the selected text and surrounding
  // context so threads can re-attach after edits; malformed input is dropped
  // rather than rejected — an anchor is decoration, the comment is the payload.
  const safeAnchor =
    anchor && typeof anchor.quote === "string" && anchor.quote.trim()
      ? {
          quote: anchor.quote.slice(0, 500),
          ...(typeof anchor.prefix === "string"
            ? { prefix: anchor.prefix.slice(0, 200) }
            : {}),
          ...(typeof anchor.suffix === "string"
            ? { suffix: anchor.suffix.slice(0, 200) }
            : {}),
        }
      : null;

  if (parentId) {
    const parent = await prisma.documentComment.findFirst({
      where: { id: parentId, documentId: pageId },
      select: { id: true },
    });

    if (!parent) {
      throw new AuthError("Comment thread not found", "NOT_FOUND", 404);
    }
  }

  const comment = await prisma.documentComment.create({
    data: {
      documentId: pageId,
      authorId: userId,
      body: text,
      parentId,
      ...(safeAnchor ? { anchor: safeAnchor } : {}),
    },
    include: {
      author: { select: { name: true } },
      document: { select: { teamId: true } },
    },
  });

  // Mentions are additive side effects: notify after the row exists, never fail the comment.
  void notifyMentionedUsers(comment.document.teamId, userId, text).catch(
    () => {},
  );

  return comment;
}

/** Restores one revision as a new RESTORE revision; history stays append-only. */
export async function restoreKnowledgePageRevision(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  revisionId: string,
) {
  await requireDocumentCapability(pageId, principal, "EDIT");
  const revision = await prisma.documentRevision.findFirst({
    where: { id: revisionId, documentId: pageId },
    include: { document: { select: { teamId: true } } },
  });

  if (!revision) throw new AuthError("Revision not found", "NOT_FOUND", 404);

  const restored = await saveDocument(
    revision.document.teamId,
    userId,
    { title: revision.title, body: revision.body },
    pageId,
    {
      kind: "RESTORE",
      source: "RESTORE",
      summary: `Restored revision #${revision.revisionNumber}`,
    },
  );

  await noteKnowledgeEvent({
    teamId: revision.document.teamId,
    userId,
    type: "knowledge.page.restored",
    pageId,
    payload: { revisionId, revisionNumber: revision.revisionNumber },
  });

  return restored;
}

// ---- Home views: owned, review inbox, stale, recently viewed ------------------------------

const PAGE_CARD_SELECT = {
  id: true,
  title: true,
  updatedAt: true,
  lifecycle: true,
  reviewDueAt: true,
  space: { select: { id: true, name: true } },
} as const;

/** Pages in the workspace owned by the principal, access-filtered. */
export async function ownedKnowledgePages(
  workspaceId: string,
  principal: PolicyPrincipal,
  limit = 20,
) {
  if (principal.type !== "user") return [];
  const candidates = await prisma.document.findMany({
    where: { workspaceId, ownerId: principal.userId, archivedAt: null },
    select: PAGE_CARD_SELECT,
    orderBy: { updatedAt: "desc" },
    take: limit,
  });
  const visible = [];

  for (const candidate of candidates) {
    const access = await resolveDocumentAccess(candidate.id, principal);

    if (access.capability) visible.push(candidate);
  }

  return visible;
}

/** Open reviews waiting on the principal as a named reviewer. */
export async function reviewInboxPages(
  workspaceId: string,
  principal: PolicyPrincipal,
  limit = 20,
) {
  if (principal.type !== "user") return [];
  const reviews = await prisma.documentReview.findMany({
    where: {
      status: "PENDING",
      reviewerIds: { has: principal.userId },
      document: { workspaceId, archivedAt: null },
    },
    select: {
      id: true,
      createdAt: true,
      revisionId: true,
      document: { select: { ...PAGE_CARD_SELECT, currentRevisionId: true } },
    },
    orderBy: { createdAt: "asc" },
    take: limit,
  });
  const visible = [];

  for (const review of reviews) {
    const access = await resolveDocumentAccess(review.document.id, principal);

    if (access.capability) {
      visible.push({
        reviewId: review.id,
        requestedAt: review.createdAt,
        superseded: review.document.currentRevisionId !== review.revisionId,
        page: review.document,
      });
    }
  }

  return visible;
}

/** Pages whose scheduled review is overdue. */
export async function staleKnowledgePages(
  workspaceId: string,
  principal: PolicyPrincipal,
  limit = 20,
) {
  const candidates = await prisma.document.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      reviewDueAt: { lt: new Date() },
    },
    select: PAGE_CARD_SELECT,
    orderBy: { reviewDueAt: "asc" },
    take: limit,
  });
  const visible = [];

  for (const candidate of candidates) {
    const access = await resolveDocumentAccess(candidate.id, principal);

    if (access.capability) visible.push(candidate);
  }

  return visible;
}

/**
 * The user's favorited pages in this workspace (kind "doc" favorites across its
 * teams), policy-filtered — a revoked grant removes the page from the list even
 * though the favorite row remains.
 */
export async function favoriteKnowledgePages(
  workspaceId: string,
  userId: string,
  principal: PolicyPrincipal,
) {
  const favorites = await prisma.favorite.findMany({
    where: { userId, kind: "doc", team: { workspaceId } },
    select: { targetId: true },
  });

  if (!favorites.length) return [];
  const pages = await prisma.document.findMany({
    where: {
      id: { in: favorites.map((row) => row.targetId) },
      workspaceId,
      archivedAt: null,
    },
    select: {
      id: true,
      title: true,
      slug: true,
      lifecycle: true,
      updatedAt: true,
      space: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 20,
  });
  const visible = [];

  for (const page of pages) {
    const access = await resolveDocumentAccess(page.id, principal);

    if (access.capability) visible.push(page);
  }

  return visible;
}

/** Pages the principal opened recently, newest view first. */
export async function recentlyViewedPages(
  workspaceId: string,
  principal: PolicyPrincipal,
  limit = 10,
) {
  if (principal.type !== "user") return [];
  const views = await prisma.documentView.findMany({
    where: {
      userId: principal.userId,
      document: { workspaceId, archivedAt: null },
    },
    select: {
      viewedAt: true,
      document: { select: PAGE_CARD_SELECT },
    },
    orderBy: { viewedAt: "desc" },
    take: limit,
  });
  const visible = [];

  for (const view of views) {
    const access = await resolveDocumentAccess(view.document.id, principal);

    if (access.capability)
      visible.push({ ...view.document, viewedAt: view.viewedAt });
  }

  return visible;
}

// ---- Knowledge search ----------------------------------------------------------------------

export type KnowledgeSearchFilters = {
  query?: string;
  spaceId?: string;
  lifecycle?: string;
  ownerId?: string;
  projectId?: string;
  phaseId?: string;
  updatedWithinDays?: number;
  limit?: number;
};

function buildSnippet(body: string, q: string): string {
  const index = body.toLowerCase().indexOf(q);

  if (index === -1) return body.slice(0, 140);
  const start = Math.max(0, index - 60);

  return `${start > 0 ? "…" : ""}${body.slice(start, index + 100).replace(/\s+/g, " ")}`;
}

/**
 * Permission-filtered page search with metadata filters. The ACL is applied BEFORE the
 * limit: accessible ids are resolved first, then ranked — an unauthorized row can never
 * displace an accessible result. Plain `contains` matching keeps this fully functional
 * without a vector provider.
 */
export async function searchKnowledgePages(
  workspaceId: string,
  principal: PolicyPrincipal,
  filters: KnowledgeSearchFilters,
) {
  const limit = Math.min(filters.limit ?? 25, 50);
  const q = filters.query?.trim().toLowerCase();
  // Candidate set: the workspace's pages narrowed by every non-ACL filter first.
  const candidates = await prisma.document.findMany({
    where: {
      workspaceId,
      archivedAt: null,
      ...(filters.spaceId ? { spaceId: filters.spaceId } : {}),
      ...(filters.lifecycle ? { lifecycle: filters.lifecycle as never } : {}),
      ...(filters.ownerId ? { ownerId: filters.ownerId } : {}),
      ...(filters.updatedWithinDays
        ? {
            updatedAt: {
              gte: new Date(
                Date.now() - filters.updatedWithinDays * 86_400_000,
              ),
            },
          }
        : {}),
      ...(filters.projectId || filters.phaseId
        ? {
            links: {
              some: {
                ...(filters.projectId ? { projectId: filters.projectId } : {}),
                ...(filters.phaseId ? { phaseId: filters.phaseId } : {}),
              },
            },
          }
        : {}),
      ...(q
        ? {
            OR: [
              { title: { contains: q, mode: "insensitive" } },
              { body: { contains: q, mode: "insensitive" } },
            ],
          }
        : {}),
    },
    select: {
      id: true,
      title: true,
      body: true,
      updatedAt: true,
      lifecycle: true,
      spaceId: true,
      space: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 400,
  });

  // ACL before ranking and limiting: rank only pages the principal may see.
  const accessible: Array<Record<string, unknown>> = [];

  for (const candidate of candidates) {
    const access = await resolveDocumentAccess(candidate.id, principal);

    if (!access.capability) continue;
    const rank =
      (q && candidate.title.toLowerCase().includes(q) ? 2 : 0) +
      (q && candidate.body.toLowerCase().includes(q) ? 1 : 0);

    accessible.push({
      id: candidate.id,
      title: candidate.title,
      updatedAt: candidate.updatedAt,
      lifecycle: candidate.lifecycle,
      space: candidate.space,
      snippet: q
        ? buildSnippet(candidate.body, q)
        : candidate.body.slice(0, 140),
      rank,
    });
  }
  accessible.sort(
    (a, b) =>
      Number(b.rank) - Number(a.rank) ||
      new Date(b.updatedAt as Date).getTime() -
        new Date(a.updatedAt as Date).getTime(),
  );

  return accessible.slice(0, limit).map(({ rank: _rank, ...page }) => {
    void _rank;

    return page;
  });
}
