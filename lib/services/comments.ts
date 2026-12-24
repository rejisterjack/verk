import type { DomainEvent, Role } from "@/lib/generated/prisma/client";

import { z } from "zod";

import { nextCommentDepth, replyExceedsMax } from "@/lib/comment-depth";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { discussionScope } from "@/lib/services/guest-scope";
import { roleAtLeast } from "@/lib/roles";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";

const commentSchema = z.object({
  body: z.string().min(1).max(20000),
  parentId: z.string().cuid().nullable().optional(),
});

export async function listComments(
  teamId: string,
  issueId: string,
  userId: string,
  role?: Role,
  roots?:string[],
) {
  const access = await discussionScope(teamId, userId, role);
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, ...access },
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);

  const comments = await prisma.comment.findMany({
    where: { issueId, issue: access, ...(roots ? { OR:[
      {id:{in:roots}},
      {parentId:{in:roots}},
      {parent:{issueId,parentId:{in:roots}}},
    ]} : {}) },
    include: {
      author: { select: { id: true, name: true, email: true, image: true } },
      reactions: { select: { userId: true, emoji: true } },
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return comments.map((comment) => {
    if (!comment.sourceAuthorName) return comment;
    const id = "external:" + (comment.externalAuthorId ?? comment.id);
    return {
      ...comment,
      authorId: id,
      author: { id, name: comment.sourceAuthorName, email: "", image: null },
    };
  });
}

/** Page by root thread or field change. A thread always travels with its replies.
 * A change sorts before a thread with the same timestamp. Each branch uses its
 * own database ID ordering so even imported timestamps with many ties are safe. */
export async function issueTimeline(teamId:string,issueId:string,userId:string,role:Role,
  before?:{at:Date;kind:"discussion"|"change";id:string}) {
  const issue=await discussionScope(teamId,userId,role);
  const window=(kind:"discussion"|"change")=> {
    if(!before) return {};
    if(kind===before.kind) return {OR:[
      {createdAt:{lt:before.at}},{createdAt:before.at,id:{lt:before.id}},
    ]};
    return {createdAt:kind==="discussion"?{lte:before.at}:{lt:before.at}};
  };
  const limit=50;
  const [threads,changes]=await prisma.$transaction([
    prisma.comment.findMany({where:{issueId,issue,parentId:null,...window("discussion")},
      select:{id:true,createdAt:true},orderBy:[{createdAt:"desc"},{id:"desc"}],take:limit+1}),
    prisma.issueActivity.findMany({where:{issueId,issue,...window("change")},
      include:{actor:{select:{name:true,email:true}}},orderBy:[{createdAt:"desc"},{id:"desc"}],take:limit+1}),
  ],{isolationLevel:"RepeatableRead"});
  const ordered=[
    ...changes.map(row=>({...row,kind:"change" as const})),
    ...threads.map(row=>({...row,kind:"discussion" as const})),
  ].sort((a,b)=>b.createdAt.getTime()-a.createdAt.getTime());
  const page=ordered.slice(0,limit);
  const roots=page.filter(row=>row.kind==="discussion").map(row=>row.id);
  const comments=await listComments(teamId,issueId,userId,role,roots);
  const last=page.at(-1);
  return {comments,activity:page.filter(row=>row.kind==="change"),
    next:ordered.length>limit && last ? {at:last.createdAt.toISOString(),kind:last.kind,id:last.id}:null};
}

export async function addComment(
  teamId: string,
  issueId: string,
  authorId: string,
  input: unknown,
  role?: Role,
) {
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, ...(await discussionScope(teamId, authorId, role)) },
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
  let wakeEvent: DomainEvent | undefined;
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

    if (issue.triageAt && issue.triageAt > new Date()) {
      const now = new Date();

      const changed = await tx.issue.updateMany({
        where: {
          id: issueId,
          teamId,
          triageAt: { gt: now },
          archivedAt:null,
          status:"BACKLOG",assigneeId:null,
          team: { triageEnabled: true },
        },
        data: { triageAt: now, triageSnoozedAt:null, revision: { increment: 1 } },
      });
      if (changed.count) wakeEvent = await recordDomainEvent({teamId,actorId:authorId,type:"triage.awakened",resourceType:"issue",resourceId:issueId,payload:{reason:"comment",commentId:created.id}},tx);
    }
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
  if (wakeEvent) await dispatchDomainEvent({event:wakeEvent});
  if (commentEvent) {
    await dispatchDomainEvent({
      event: commentEvent,
      snapshot: { comment, issueTitle: issue.title },
    });
  }

  return comment;
}

const changeSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("edit"),
    body: z.string().max(20000).optional(),
    expectedUpdatedAt: z.coerce.date().optional(),
  }),
  z.object({
    action: z.literal("resolve"),
    resolvingCommentId: z.string().min(1).nullish(),
    expectedUpdatedAt: z.coerce.date().optional(),
  }),
  z.object({
    action: z.literal("reopen"),
    expectedUpdatedAt: z.coerce.date().optional(),
  }),
]);

export async function changeComment(
  teamId: string,
  commentId: string,
  userId: string,
  role: Role,
  input: unknown,
  issueId?: string,
) {
  const change = changeSchema.parse(input);
  const scope = await discussionScope(teamId, userId, role);
  const result = await prisma.$transaction(async (tx) => {
    const current = await tx.comment.findFirst({
      where: { id: commentId, issueId, issue: scope },
    });
    if (!current) throw new AuthError("Comment not found", "NOT_FOUND", 404);
    if (
      change.expectedUpdatedAt &&
      current.updatedAt.getTime() !== change.expectedUpdatedAt.getTime()
    )
      throw new AuthError(
        "This comment changed. Refresh before saving.",
        "CONFLICT",
        409,
      );
    const now = new Date();
    let data:
      | { body: string; editedAt: Date }
      | {
          resolvedAt: Date | null;
          resolvingCommentId: string | null;
          resolvingUserId: string | null;
        };
    if (change.action === "edit") {
      if (
        current.authorId !== userId ||
        current.sourceAuthorName ||
        current.externalAuthorId
      )
        throw new AuthError(
          "Only the author can edit a comment",
          "FORBIDDEN",
          403,
        );
      if (change.body === undefined || change.body === current.body)
        return { comment: current };
      data = { body: change.body, editedAt: now };
    } else {
      if (current.parentId)
        throw new AuthError(
          "Choose the root comment of the thread",
          "BAD_REQUEST",
          400,
        );
      const replyId =
        change.action === "resolve"
          ? (change.resolvingCommentId ?? null)
          : null;
      if (replyId) {
        const rows = await tx.comment.findMany({
          where: { issueId: current.issueId },
          select: { id: true, parentId: true },
        });
        const parents = new Map(rows.map((row) => [row.id, row.parentId]));
        const seen = new Set<string>();
        let id = parents.get(replyId);
        while (id && id !== commentId && !seen.has(id)) {
          seen.add(id);
          id = parents.get(id);
        }
        if (id !== commentId || replyId === commentId)
          throw new AuthError(
            "Choose a reply in this thread",
            "BAD_REQUEST",
            400,
          );
      }
      if (
        change.action === "resolve" &&
        current.resolvedAt &&
        current.resolvingCommentId === replyId
      )
        return { comment: current };
      if (change.action === "reopen" && !current.resolvedAt)
        return { comment: current };
      data = {
        resolvedAt: change.action === "resolve" ? now : null,
        resolvingUserId: change.action === "resolve" ? userId : null,
        resolvingCommentId: replyId,
      };
    }
    const saved = await tx.comment.updateMany({
      where: { id: commentId, updatedAt: current.updatedAt, issue: scope },
      data,
    });
    if (!saved.count)
      throw new AuthError(
        "This comment changed. Refresh before saving.",
        "CONFLICT",
        409,
      );
    const comment = await tx.comment.findUniqueOrThrow({
      where: { id: commentId },
    });
    const previous =
      change.action === "edit"
        ? { body: current.body }
        : {
            resolvedAt: current.resolvedAt,
            resolvingUserId: current.resolvingUserId,
            resolvingCommentId: current.resolvingCommentId,
          };
    const event = await recordDomainEvent(
      {
        teamId,
        type: "comment.updated",
        actorId: userId,
        resourceId: comment.id,
        resourceType: "comment",
        payload: {
          issueId: current.issueId,
          body: comment.body,
          action: change.action,
          previous,
        },
      },
      tx,
    );
    return { comment, event, previous };
  });
  if (result.event)
    await dispatchDomainEvent({
      event: result.event,
      snapshot: { comment: result.comment, previous: result.previous },
    });
  return result.comment;
}

export async function deleteComment(
  teamId: string,
  commentId: string,
  userId: string,
  role: Role,
  issueId?: string,
) {
  const comment = await prisma.comment.findFirst({
    where: {
      id: commentId,
      issueId,
      issue: await discussionScope(teamId, userId, role),
    },
    include: { issue: true },
  });

  if (!comment || comment.issue.teamId !== teamId) {
    throw new AuthError("Comment not found", "NOT_FOUND", 404);
  }
  if (
    (comment.sourceAuthorName || comment.authorId !== userId) &&
    !roleAtLeast(role, "ADMIN")
  ) {
    throw new AuthError("Cannot delete this comment", "FORBIDDEN", 403);
  }

  const event = await prisma.$transaction(async (tx) => {
    // The parent foreign key cascades. Remove the associated search rows as well.
    const removed = await tx.$queryRaw<{ id: string }[]>`
      WITH RECURSIVE thread AS (
        SELECT id FROM "Comment" WHERE id=${commentId} AND "issueId"=${comment.issueId}
        UNION SELECT c.id FROM "Comment" c JOIN thread t ON c."parentId"=t.id WHERE c."issueId"=${comment.issueId}
      ) SELECT id FROM thread`;
    await tx.comment.delete({ where: { id: commentId } });
    return recordDomainEvent(
      {
        teamId,
        type: "comment.deleted",
        actorId: userId,
        resourceId: commentId,
        resourceType: "comment",
        payload: { issueId: comment.issueId, ids: removed.map((r) => r.id) },
      },
      tx,
    );
  });
  await dispatchDomainEvent({ event });
}
