import type { DomainEvent, Role } from "@/lib/generated/prisma/client";

import { z } from "zod";

import { nextCommentDepth, replyExceedsMax } from "@/lib/comment-depth";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { roleAtLeast } from "@/lib/roles";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { removeSearchDocument } from "@/lib/services/search-index";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";

const commentSchema = z.object({
  body: z.string().min(1).max(20000),
  parentId: z.string().cuid().nullable().optional(),
});

export async function listComments(teamId: string, issueId: string) {
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, teamId },
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);

  return prisma.comment.findMany({
    where: { issueId },
    include: {
      author: { select: { id: true, name: true, email: true, image: true } },
      reactions: { select: { userId: true, emoji: true } },
    },
    orderBy: { createdAt: "asc" },
  });
}

export async function addComment(
  teamId: string,
  issueId: string,
  authorId: string,
  input: unknown,
) {
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, teamId },
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const data = commentSchema.parse(input);

  if (data.parentId) {
    const parent = await prisma.comment.findFirst({
      where: { id: data.parentId, issueId },
    });

    if (!parent) throw new AuthError("Comment not found", "NOT_FOUND", 404);

    const chain = await prisma.comment.findMany({
      where: { issueId },
      select: { id: true, parentId: true },
    });
    const depth = nextCommentDepth(
      data.parentId,
      new Map(chain.map((row) => [row.id, row])),
    );

    if (replyExceedsMax(depth)) {
      throw new AuthError(
        "Replies are limited to three levels",
        "BAD_REQUEST",
        400,
      );
    }
  }

  let commentEvent: DomainEvent | undefined;
  const comment = await prisma.$transaction(async (tx) => {
    await tx.issueSubscription.upsert({
      where: { issueId_userId: { issueId, userId: authorId } },
      create: { issueId, userId: authorId },
      update: {},
    });

    const created = await tx.comment.create({
      data: {
        issueId,
        authorId,
        body: data.body,
        parentId: data.parentId ?? null,
      },
      include: {
        author: { select: { id: true, name: true, email: true, image: true } },
      },
    });

    commentEvent = await recordDomainEvent(
      {
        teamId,
        type: "comment.created",
        actorId: authorId,
        resourceType: "comment",
        resourceId: created.id,
        payload: {
          issueId,
          issueTitle: issue.title,
          parentId: created.parentId,
          body: created.body,
        },
      },
      tx,
    );

    return created;
  });

  // Inbox, mentions, webhooks, Slack and automations all react to the stored event.
  if (commentEvent) {
    await dispatchDomainEvent({
      event: commentEvent,
      snapshot: { comment, issueTitle: issue.title },
    });
  }

  return comment;
}

export async function deleteComment(
  teamId: string,
  commentId: string,
  userId: string,
  role: Role,
) {
  const comment = await prisma.comment.findFirst({
    where: { id: commentId },
    include: { issue: true },
  });

  if (!comment || comment.issue.teamId !== teamId) {
    throw new AuthError("Comment not found", "NOT_FOUND", 404);
  }
  if (comment.authorId !== userId && !roleAtLeast(role, "ADMIN")) {
    throw new AuthError("Cannot delete this comment", "FORBIDDEN", 403);
  }

  await prisma.comment.delete({ where: { id: commentId } });
  await removeSearchDocument(teamId, "comment", commentId);
}
