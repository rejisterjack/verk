import type { ReviewStatus } from "@/lib/generated/prisma/client";

import bcrypt from "bcryptjs";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { publicSharingEnabled } from "@/lib/feature-flags";
import { noteKnowledgeEvent } from "@/lib/services/knowledge-events";
import { randomToken, sha256 } from "@/lib/utils";
import {
  requireDocumentCapability,
  type PolicyPrincipal,
} from "@/lib/services/knowledge-policy";

/**
 * Knowledge governance: reviews of exact revisions, lifecycle transitions, share links,
 * comment resolution, and mention notifications. Every operation is policy-gated.
 */

// ---- Reviews ---------------------------------------------------------------------------

/** Opens a review pinned to the page's current revision. */
export async function requestPageReview(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  reviewerIds: string[],
) {
  await requireDocumentCapability(pageId, principal, "EDIT");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: { id: true, teamId: true, currentRevisionId: true },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);
  if (!page.currentRevisionId) {
    throw new AuthError(
      "Save the page before requesting review",
      "BAD_REQUEST",
      400,
    );
  }
  const pending = await prisma.documentReview.findFirst({
    where: { documentId: pageId, status: "PENDING" },
    select: { id: true },
  });

  if (pending) {
    throw new AuthError(
      "A review is already open for this page",
      "REVIEW_OPEN",
      409,
    );
  }

  const review = await prisma.$transaction(async (tx) => {
    const row = await tx.documentReview.create({
      data: {
        documentId: pageId,
        revisionId: page.currentRevisionId!,
        requestedById: userId,
        reviewerIds: [...new Set(reviewerIds)],
      },
    });

    await tx.document.update({
      where: { id: pageId },
      data: { lifecycle: "IN_REVIEW", updatedById: userId },
    });

    return row;
  });

  await noteKnowledgeEvent({
    teamId: page.teamId,
    userId,
    type: "knowledge.review.requested",
    pageId,
    payload: { reviewId: review.id, reviewerIds: [...new Set(reviewerIds)] },
  });

  return review;
}

async function decidePageReview(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  reviewId: string,
  status: "APPROVED" | "REJECTED",
  note?: string,
) {
  const access = await requireDocumentCapability(pageId, principal, "COMMENT");
  const review = await prisma.documentReview.findFirst({
    where: { id: reviewId, documentId: pageId },
  });

  if (!review) throw new AuthError("Review not found", "NOT_FOUND", 404);
  if (review.status !== "PENDING") {
    throw new AuthError(
      "This review is already decided",
      "REVIEW_SUPERSEDED",
      409,
    );
  }
  // Reviewers decide; admins (break-glass MANAGE) can decide any review.
  const isReviewer = review.reviewerIds.includes(userId);
  const isAdmin = access.capability === "MANAGE";

  if (!isReviewer && !isAdmin) {
    throw new AuthError("Only a named reviewer can decide", "FORBIDDEN", 403);
  }
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: {
      teamId: true,
      currentRevisionId: true,
      reviewIntervalDays: true,
      lifecycle: true,
    },
  });

  const superseded = page?.currentRevisionId !== review.revisionId;
  const result = await prisma.$transaction(async (tx) => {
    const decided = await tx.documentReview.update({
      where: { id: review.id },
      data: { status, decidedById: userId, decidedAt: new Date(), note },
    });

    // Approval pins the page's approved pointer to the reviewed revision — even when the
    // draft has moved on; the approved version is what agents and exports read.
    if (status === "APPROVED") {
      await tx.document.update({
        where: { id: pageId },
        data: {
          approvedRevisionId: review.revisionId,
          lifecycle: "APPROVED",
          reviewDueAt: page?.reviewIntervalDays
            ? new Date(Date.now() + page.reviewIntervalDays * 86_400_000)
            : null,
          updatedById: userId,
        },
      });
    } else if (page?.lifecycle === "IN_REVIEW") {
      await tx.document.update({
        where: { id: pageId },
        data: { lifecycle: "DRAFT", updatedById: userId },
      });
    }

    return { ...decided, superseded };
  });

  await noteKnowledgeEvent({
    teamId: page?.teamId ?? "",
    userId,
    type: `knowledge.review.${status === "APPROVED" ? "approved" : "rejected"}`,
    pageId,
    payload: { reviewId, superseded },
  });

  return result;
}

export async function approvePageReview(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  reviewId: string,
  note?: string,
) {
  return decidePageReview(
    userId,
    principal,
    pageId,
    reviewId,
    "APPROVED",
    note,
  );
}

export async function rejectPageReview(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  reviewId: string,
  note?: string,
) {
  return decidePageReview(
    userId,
    principal,
    pageId,
    reviewId,
    "REJECTED",
    note,
  );
}

/** The page's review history with superseded flags (later edits moved the draft on). */
export async function listPageReviews(
  pageId: string,
  currentRevisionId: string | null,
) {
  const reviews = await prisma.documentReview.findMany({
    where: { documentId: pageId },
    orderBy: { createdAt: "desc" },
    take: 20,
  });

  return reviews.map((review) => ({
    ...review,
    superseded:
      review.status === "PENDING" && review.revisionId !== currentRevisionId,
  }));
}

// ---- Lifecycle -------------------------------------------------------------------------

export async function deprecatePage(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
) {
  await requireDocumentCapability(pageId, principal, "EDIT");

  const page = await prisma.document.update({
    where: { id: pageId },
    data: { lifecycle: "DEPRECATED", updatedById: userId },
    select: { id: true, teamId: true },
  });

  await noteKnowledgeEvent({
    teamId: page.teamId,
    userId,
    type: "knowledge.page.deprecated",
    pageId,
  });

  return page;
}

// ---- Comments: resolve / reopen ----------------------------------------------------------

export async function resolvePageComment(
  userId: string,
  principal: PolicyPrincipal,
  commentId: string,
  reopen = false,
) {
  const comment = await prisma.documentComment.findUnique({
    where: { id: commentId },
    select: { id: true, documentId: true },
  });

  if (!comment) throw new AuthError("Comment not found", "NOT_FOUND", 404);
  await requireDocumentCapability(comment.documentId, principal, "COMMENT");

  return prisma.documentComment.update({
    where: { id: comment.id },
    data: reopen
      ? { resolvedAt: null, resolvedById: null }
      : { resolvedAt: new Date(), resolvedById: userId },
    include: { author: { select: { name: true } } },
  });
}

// ---- Share links ------------------------------------------------------------------------

/** The page fields a share view is allowed to render. */
const SHARE_PAGE_SELECT = {
  id: true,
  title: true,
  body: true,
  workspace: { select: { knowledgeSharesEnabled: true } },
} as const;

/**
 * Creates a share link; disabled workspace-wide until an admin enables sharing. The
 * passcode is hashed with the app's password hashing (bcrypt) — a leaked database row
 * must not recover human-chosen passcodes, so unsalted fast hashes are never used.
 */
export async function createPageShareLink(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  options: {
    scope?: "VIEW" | "COMMENT";
    passcode?: string;
    expiresAt?: Date | null;
  },
) {
  if (!publicSharingEnabled()) {
    throw new AuthError(
      "External share links are disabled for this deployment",
      "SHARES_DISABLED",
      403,
    );
  }
  await requireDocumentCapability(pageId, principal, "MANAGE");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: {
      teamId: true,
      workspace: {
        select: {
          knowledgeSharesEnabled: true,
          knowledgeMaxShareDays: true,
        },
      },
    },
  });

  if (!page?.workspace?.knowledgeSharesEnabled) {
    throw new AuthError(
      "External share links are disabled for this workspace. A workspace admin can enable them.",
      "SHARES_DISABLED",
      403,
    );
  }
  // The workspace's lifetime cap rules: links must expire, and never outlive the cap.
  const maxShareDays = page.workspace.knowledgeMaxShareDays;

  if (maxShareDays) {
    if (!options.expiresAt) {
      throw new AuthError(
        `This workspace requires share links to expire within ${maxShareDays} day${maxShareDays === 1 ? "" : "s"}`,
        "BAD_REQUEST",
        400,
      );
    }
    const cap = new Date(Date.now() + maxShareDays * 86_400_000);

    if (options.expiresAt > cap) {
      throw new AuthError(
        `Share links may last at most ${maxShareDays} day${maxShareDays === 1 ? "" : "s"} in this workspace`,
        "BAD_REQUEST",
        400,
      );
    }
  }
  const token = `vks_${randomToken(24)}`;
  const passcode = options.passcode?.trim();
  const link = await prisma.documentShareLink.create({
    data: {
      documentId: pageId,
      tokenHash: await sha256(token),
      tokenPrefix: token.slice(0, 8),
      scope: options.scope === "COMMENT" ? "COMMENT" : "VIEW",
      passcodeHash: passcode ? await bcrypt.hash(passcode, 10) : null,
      expiresAt: options.expiresAt ?? null,
      createdById: userId,
    },
    select: { id: true, scope: true, expiresAt: true, createdAt: true },
  });

  await noteKnowledgeEvent({
    teamId: page.teamId,
    userId,
    type: "knowledge.share.created",
    pageId,
    payload: { linkId: link.id, scope: link.scope, expiresAt: link.expiresAt },
  });

  return { ...link, token };
}

export async function revokePageShareLink(
  principal: PolicyPrincipal,
  pageId: string,
  linkId: string,
) {
  await requireDocumentCapability(pageId, principal, "MANAGE");
  const link = await prisma.documentShareLink.findFirst({
    where: { id: linkId, documentId: pageId },
  });

  if (!link) throw new AuthError("Share link not found", "NOT_FOUND", 404);

  const revoked = await prisma.documentShareLink.update({
    where: { id: link.id },
    data: { revokedAt: new Date() },
    select: {
      id: true,
      documentId: true,
      document: { select: { teamId: true } },
    },
  });

  await noteKnowledgeEvent({
    teamId: revoked.document.teamId,
    userId: principal.type === "user" ? principal.userId : "",
    type: "knowledge.share.revoked",
    pageId: revoked.documentId,
    payload: { linkId: revoked.id },
  });

  return revoked;
}

/**
 * Resolves a live (not revoked, not expired, sharing still enabled) share token. Null for
 * every dead end — revoked, expired, disabled, unknown — so none can be distinguished.
 */
export async function getLiveShareLink(token: string) {
  if (!publicSharingEnabled()) return null;
  const link = await prisma.documentShareLink.findUnique({
    where: { tokenHash: await sha256(token) },
    include: { document: { select: SHARE_PAGE_SELECT } },
  });

  if (
    !link ||
    link.revokedAt ||
    (link.expiresAt && link.expiresAt <= new Date()) ||
    !link.document.workspace?.knowledgeSharesEnabled
  ) {
    return null;
  }

  return link;
}

/**
 * Constant-time passcode check against the bcrypt hash. Links without a passcode are
 * open; a passcode-protected link never reveals whether the guess was close.
 */
export async function verifySharePasscode(
  link: { passcodeHash: string | null },
  passcode: string | null | undefined,
): Promise<boolean> {
  if (!link.passcodeHash) return true;
  if (!passcode) return false;

  return bcrypt.compare(passcode, link.passcodeHash);
}

/** Bumps the access counter once content is actually served. */
export async function recordShareAccess(linkId: string) {
  await prisma.documentShareLink.update({
    where: { id: linkId },
    data: { accessCount: { increment: 1 }, lastAccessAt: new Date() },
  });
}

/**
 * Resolves a public share token for a request that proved passcode access. Kept for
 * non-interactive callers; the share page uses the split functions so the passcode can
 * travel by POST and live in a signed session cookie instead of the URL.
 */
export async function accessPageByShareToken(token: string, passcode?: string) {
  const link = await getLiveShareLink(token);

  if (!link) return null;
  if (!(await verifySharePasscode(link, passcode))) {
    return {
      passcodeRequired: true as const,
      page: null,
      scope: "VIEW" as const,
    };
  }
  void recordShareAccess(link.id);

  return {
    passcodeRequired: false as const,
    page: link.document,
    scope: link.scope as "VIEW" | "COMMENT",
  };
}

// ---- Mentions ---------------------------------------------------------------------------

const MENTION = /@([a-zA-Z0-9._-]{2,40})/g;

/** Notifies team members whose name or email-local-part matches an @mention. */
export async function notifyMentionedUsers(
  teamId: string,
  authorId: string,
  body: string,
) {
  const handles = [
    ...new Set([...body.matchAll(MENTION)].map((m) => m[1]!.toLowerCase())),
  ];

  if (handles.length === 0) return 0;
  const members = await prisma.membership.findMany({
    where: { teamId },
    include: { user: { select: { id: true, name: true, email: true } } },
  });
  const targets = members.filter((m) => {
    const name = m.user.name?.toLowerCase().replace(/\s+/g, "");
    const local = m.user.email.split("@")[0]?.toLowerCase();

    return (
      m.userId !== authorId &&
      (handles.includes(name ?? "") || handles.includes(local ?? ""))
    );
  });

  if (targets.length === 0) return 0;
  await prisma.notification.createMany({
    data: targets.map((m) => ({
      userId: m.user.id,
      teamId,
      type: "MENTIONED" as const,
      title: "You were mentioned in a page",
      body: "Someone mentioned you in a knowledge page comment.",
    })),
  });

  return targets.length;
}

export type { ReviewStatus };
