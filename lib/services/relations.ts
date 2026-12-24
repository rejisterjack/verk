import type { RelationType, Role } from "@/lib/generated/prisma/client";

import { lifecycleStamps } from "@/lib/cycle-stats";
import { recordStateTransition } from "./issue-state";
import { missingRequiredFields } from "@/lib/required-fields";
import { recordDomainEvent } from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import { z } from "zod";

import { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import {
  forwardEdge,
  inverseRelation,
  wouldCreateCycle,
} from "@/lib/relation-pairs";
import { rankSimilar } from "@/lib/similar-issues";
import { embed, embeddingsConfigured } from "@/lib/ai";
import {
  discussionScope,
  readableIssueScope,
} from "@/lib/services/guest-scope";

export const RELATION_TYPES = [
  "BLOCKS",
  "BLOCKED_BY",
  "RELATED",
  "PARENT",
  "CHILD",
  "DUPLICATE",
  "DUPLICATED_BY",
] as const;

const relationSchema = z.object({
  toIssueId: z.string().cuid(),
  type: z.enum(RELATION_TYPES),
});

type RelationActor = {
  userId: string;
  role: Role;
  session?: boolean;
  teamOnly?: boolean;
};

async function relationScope(teamId: string, actor: RelationActor) {
  const local = await discussionScope(teamId, actor.userId, actor.role);
  if (actor.teamOnly) {
    const scope = { ...local, visibility: "TEAM" as const };
    return { local: scope, visible: scope };
  }
  if (!actor.session) return { local, visible: local };
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { workspaceId: true },
  });
  if (!team?.workspaceId) return { local, visible: local };
  const others = await prisma.membership.findMany({
    where: {
      userId: actor.userId,
      teamId: { not: teamId },
      team: { workspaceId: team.workspaceId },
    },
    select: { teamId: true, role: true, guestProjectIds: true },
  });
  const scopes = await Promise.all(
    others.map(async (member) => {
      const scope = await readableIssueScope(
        member.teamId,
        actor.userId,
        member,
      );
      return { teamId: member.teamId, ...(scope ? { AND: [scope] } : {}) };
    }),
  );
  return { local, visible: { OR: [local, ...scopes] } };
}

export async function listRelations(
  teamId: string,
  issueId: string,
  actor: RelationActor,
) {
  const { local, visible } = await relationScope(teamId, actor);
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, ...local },
  });

  if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  const select = { id: true, number: true, title: true, status: true } as const;

  const [rows, parent, children] = await Promise.all([
    prisma.issueRelation.findMany({
      where: {
        OR: [
          { fromIssueId: issueId, toIssue: visible },
          { toIssueId: issueId, fromIssue: visible },
        ],
      },
      include: { fromIssue: { select }, toIssue: { select } },
    }),
    issue.parentId
      ? prisma.issue.findFirst({
          where: { id: issue.parentId, ...local },
          select,
        })
      : Promise.resolve(null),
    prisma.issue.findMany({
      where: { parentId: issueId, ...local, archivedAt: null },
      select,
      orderBy: { number: "asc" },
    }),
  ]);
  const self = {
    id: issue.id,
    number: issue.number,
    title: issue.title,
    status: issue.status,
  };

  // Parent and sub-issues are stored on `Issue.parentId`. Present them in the same shape as
  // other relations (`CHILD` runs parent -> child) so callers need no special case.
  const synthetic = [
    ...(parent
      ? [
          {
            id: `parent:${issue.id}`,
            fromIssueId: parent.id,
            toIssueId: issue.id,
            type: "CHILD" as const,
            createdAt: issue.createdAt,
            fromIssue: parent,
            toIssue: self,
          },
        ]
      : []),
    ...children.map((child) => ({
      id: `parent:${child.id}`,
      fromIssueId: issue.id,
      toIssueId: child.id,
      type: "CHILD" as const,
      createdAt: issue.createdAt,
      fromIssue: self,
      toIssue: child,
    })),
  ];

  return [...rows, ...synthetic];
}

/** Blocking edges between issues of the team, blocker first. */
async function loadEdges(teamId: string) {
  const rows = await prisma.issueRelation.findMany({
    where: { type: "BLOCKS", fromIssue: { teamId } },
    select: { fromIssueId: true, toIssueId: true },
  });

  return rows.map((row) => ({ from: row.fromIssueId, to: row.toIssueId }));
}

export async function addRelation(
  teamId: string,
  fromIssueId: string,
  input: unknown,
  actorId?: string,
  /**
   * Named by a caller that may relate an issue of another team of the same workspace, as an
   * import does for a relation Linear had. The API never names it: for it, a relation stays
   * inside the team.
   */
  workspaceId?: string,
  options?: { replay?: boolean; role?: Role;triageRevision?:number },
) {
  const data = relationSchema.parse(input);
  const local =
    actorId && !options?.replay
      ? await discussionScope(teamId, actorId, options?.role)
      : { teamId };
  const [from, to] = await Promise.all([
    prisma.issue.findFirst({ where: { id: fromIssueId, ...local } }),
    workspaceId && options?.replay
      ? prisma.issue.findFirst({
          where: {
            id: data.toIssueId,
            OR: [{ teamId }, { team: { workspaceId } }],
          },
        })
      : prisma.issue.findFirst({ where: { id: data.toIssueId, ...local } }),
  ]);

  if (!from || !to) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  if (from.id === to.id) {
    throw new AuthError("An issue cannot relate to itself", "BAD_REQUEST", 400);
  }

  const type = data.type as RelationType;

  // A relation to another team's issue is kept as the source had it. A parent, a sub-issue or
  // a duplicate changes that other issue itself, so those stay inside one team.
  if (
    to.teamId !== teamId &&
    (type === "CHILD" ||
      type === "PARENT" ||
      type === "DUPLICATE" ||
      type === "DUPLICATED_BY")
  ) {
    throw new AuthError(
      "A parent, a sub-issue or a duplicate must be in the same team",
      "BAD_REQUEST",
      400,
    );
  }

  // Parent and child live on the issue itself (`Issue.parentId`), not in relation rows.
  // Setting a new parent replaces the old one; loops and over-deep nesting are rejected.
  if (type === "CHILD" || type === "PARENT") {
    const { setParent } = await import("@/lib/services/sub-issues");
    const childId = type === "CHILD" ? to.id : from.id;
    const parentId = type === "CHILD" ? from.id : to.id;

    await setParent(
      teamId,
      childId,
      parentId,
      options?.role ?? "MEMBER",
      actorId ?? from.creatorId,
    );

    return {
      id: `parent:${childId}`,
      fromIssueId: parentId,
      toIssueId: childId,
      type: "CHILD" as const,
    };
  }

  const inverse = inverseRelation(type);
  const forward = forwardEdge(type, from.id, to.id);

  // A blocks B blocks A can never resolve.
  if (forward) {
    // Blocks across teams can close a loop through the other team, so its edges are read too.
    const edges = (
      await Promise.all(
        to.teamId === teamId
          ? [loadEdges(teamId)]
          : [loadEdges(teamId), loadEdges(to.teamId)],
      )
    ).flat();

    if (wouldCreateCycle(edges, forward.edge.from, forward.edge.to)) {
      throw new AuthError(
        "That would make the issues block each other in a loop",
        "BAD_REQUEST",
        400,
      );
    }
  }

  const isDuplicate = type === "DUPLICATE" || type === "DUPLICATED_BY";
  const duplicateId = type === "DUPLICATE" ? from.id : to.id;
  const canonicalId = type === "DUPLICATE" ? to.id : from.id;
  const created = await prisma.$transaction(async (tx) => {
    if (isDuplicate) {
      // Both directions use the same lock order. Two simultaneous marks must agree.
      await tx.$queryRaw`SELECT id FROM "Issue" WHERE "teamId"=${teamId} AND id IN (${duplicateId},${canonicalId}) ORDER BY id FOR UPDATE`;
      if(options?.triageRevision!==undefined) {
        const count=await tx.issue.count({where:{...local,archivedAt:null,team:{triageEnabled:true},OR:[
          {id:duplicateId,revision:options.triageRevision,triageAt:{lte:new Date()},assigneeId:null,status:"BACKLOG"},
          {id:canonicalId},
        ]}});
        if(count!==2) throw new AuthError("The queue or canonical issue changed","CONFLICT",409);
      }
      const conflict = await tx.issueRelation.findFirst({
        where: {
          type: "DUPLICATE",
          OR: [
            { fromIssueId: duplicateId, toIssueId: { not: canonicalId } },
            { fromIssueId: canonicalId },
            { toIssueId: duplicateId },
          ],
        },
        select: { id: true },
      });
      if (conflict)
        throw new AuthError(
          "Choose a single canonical issue. Remove any conflicting duplicate links first.",
          "CONFLICT",
          409,
        );
    }
    const existing = await tx.issueRelation.findFirst({
      where: { fromIssueId, toIssueId: data.toIssueId, type },
    });
    if(existing && options?.triageRevision!==undefined)
      throw new AuthError("This duplicate link already exists","CONFLICT",409);

    const row =
      existing ??
      (await tx.issueRelation.create({
        data: { fromIssueId, toIssueId: data.toIssueId, type },
      }));

    if (inverse) {
      await tx.issueRelation.upsert({
        where: {
          fromIssueId_toIssueId_type: {
            fromIssueId: data.toIssueId,
            toIssueId: fromIssueId,
            type: inverse,
          },
        },
        create: {
          fromIssueId: data.toIssueId,
          toIssueId: fromIssueId,
          type: inverse,
        },
        update: {},
      });
    }

    const change =
      isDuplicate && !options?.replay && !existing
        ? await markDuplicate(tx, teamId, duplicateId, canonicalId, actorId)
        : null;
    return { row, change };
  });
  if (created.change) await dispatchDomainEvent(created.change);
  return created.row;
}

async function markDuplicate(
  tx: Prisma.TransactionClient,
  teamId: string,
  duplicateId: string,
  canonicalId: string,
  actorId?: string,
) {
  const before = await tx.issue.findFirstOrThrow({
    where: { id: duplicateId, teamId },
  });
  const target = await tx.issue.findFirstOrThrow({
    where: { id: canonicalId, teamId },
    select: {
      visibility: true,
      creatorId: true,
      assigneeId: true,
      projectId: true,
      readers: { select: { userId: true } },
    },
  });
  const subscribers = await tx.issueSubscription.findMany({
    where: { issueId: duplicateId },
    select: { userId: true },
  });
  if (subscribers.length) {
    const members = await tx.membership.findMany({
      where: { teamId, userId: { in: subscribers.map((s) => s.userId) } },
      select: { role: true, userId: true, guestProjectIds: true },
    });
    const readers = new Set([
      target.creatorId,
      target.assigneeId,
      ...target.readers.map((r) => r.userId),
    ]);
    const allowed = members.filter((member) => {
      if (
        member.role === "GUEST" &&
        member.guestProjectIds.length &&
        (!target.projectId ||
          !member.guestProjectIds.includes(target.projectId))
      )
        return false;
      return (
        target.visibility === "TEAM" ||
        member.role === "ADMIN" ||
        member.role === "OWNER" ||
        readers.has(member.userId)
      );
    });
    if (allowed.length)
      await tx.issueSubscription.createMany({
        data: allowed.map(({ userId }) => ({ issueId: canonicalId, userId })),
        skipDuplicates: true,
      });
  }
  const duplicateState =
    (await tx.workflowStatus.findFirst({
      where: { teamId, key: "duplicate" },
    })) ??
    (await tx.workflowStatus.findFirst({
      where: { teamId, type: "canceled" },
      orderBy: { position: "asc" },
    }));
  const missing=missingRequiredFields(duplicateState?.requiredFields??[],before);
  if(missing.length) throw new AuthError("Required before this status: "+missing.join(", "),"BAD_REQUEST",400);
  const changes = {
    status: "CANCELLED" as const,
    workflowStatusId: duplicateState?.id ?? null,
    triageAt: null,
    autoClosedAt: null,
  };
  const after = await tx.issue.update({
    where: { id: duplicateId, teamId, revision: before.revision },
    data: {
      ...changes,
      ...lifecycleStamps(before.status, "CANCELLED", before, new Date()),
      revision: { increment: 1 },
    },
  });
  if(duplicateState) await recordStateTransition(tx,duplicateId,duplicateState,new Date());
  if (actorId)
    await tx.issueActivity.create({
      data: {
        issueId: duplicateId,
        actorId,
        field: "duplicate",
        fromValue: "",
        toValue: canonicalId,
      },
    });
  const event = await recordDomainEvent(
    {
      teamId,
      type: "issue.updated",
      actorId,
      resourceType: "issue",
      resourceId: duplicateId,
      payload: {
        previousRevision: before.revision,
        revision: after.revision,
        changes,
        canonicalId,
        before: {
          status: before.status,
          workflowStatusId: before.workflowStatusId,
        },
      },
    },
    tx,
  );
  return { event, snapshot: { before, after, changes } };
}

/** Convenience used by the "Mark as duplicate" action. */
export async function markIssueAsDuplicate(
  teamId: string,
  duplicateId: string,
  canonicalId: string,
  role: Role,
  actorId?: string,
) {
  const { assertRole } = await import("@/lib/rbac");

  assertRole(role, "MEMBER");

  return addRelation(
    teamId,
    duplicateId,
    { toIssueId: canonicalId, type: "DUPLICATE" },
    actorId,
    undefined,
    { role },
  );
}

export async function removeRelation(
  teamId: string,
  relationId: string,
  actor: RelationActor,
  issueId?: string,
) {
  const { local, visible } = await relationScope(teamId, actor);
  // Synthetic parent/child rows: `parent:<childId>` clears that issue's parent.
  if (relationId.startsWith("parent:")) {
    const childId = relationId.slice("parent:".length);
    const { setParent } = await import("@/lib/services/sub-issues");
    const child = await prisma.issue.findFirst({
      where: { id: childId, ...local, parent: { is: local } },
      select: { parentId: true },
    });

    if (
      !child ||
      (issueId && childId !== issueId && child.parentId !== issueId)
    )
      throw new AuthError("Relation not found", "NOT_FOUND", 404);
    await setParent(
      teamId,
      childId,
      null,
      actor.role,
      actor.userId,
      child.parentId,
    );

    return;
  }
  const rel = await prisma.issueRelation.findFirst({
    where: {
      id: relationId,
      OR: [
        { fromIssueId: issueId, fromIssue: local, toIssue: visible },
        { toIssueId: issueId, toIssue: local, fromIssue: visible },
      ],
    },
  });

  if (!rel) {
    throw new AuthError("Relation not found", "NOT_FOUND", 404);
  }
  const inverse = inverseRelation(rel.type);

  await prisma.issueRelation.deleteMany({
    where: {
      OR: [
        { id: relationId },
        ...(inverse
          ? [
              {
                fromIssueId: rel.toIssueId,
                toIssueId: rel.fromIssueId,
                type: inverse,
              },
            ]
          : []),
      ],
    },
  });
}

/** Open issues in the team whose title looks like `title`. Used to warn before filing a duplicate. */
export async function findSimilarIssues(
  teamId: string,
  title: string,
  opts: {
    excludeId?: string;
    limit?: number;
    userId?: string | null;
    role?: Role;
  } = {},
) {
  const clean = title.trim();

  if (clean.length < 4) return [];
  const limit = Math.min(20, Math.max(1, opts.limit ?? 5));
  const scope = await readableIssueScope(teamId, opts.userId);

  if (embeddingsConfigured() && opts.role !== "GUEST") {
    const vector = await embed(clean);

    if (vector) {
      const literal = `[${vector.join(",")}]`;
      const userId = opts.userId ?? "";
      const isAdmin = opts.role === "ADMIN" || opts.role === "OWNER";

      try {
        const semantic = await prisma.$queryRaw<
          Array<{
            id: string;
            number: number;
            title: string;
            status: string;
            score: number;
          }>
        >(Prisma.sql`
          SELECT i."id", i."number", i."title", i."status"::text,
            (1 - (d."embedding" <=> ${literal}::vector))::float8 AS "score"
          FROM "SearchDocument" d
          JOIN "Issue" i ON i."id" = d."resourceId"
          WHERE d."teamId" = ${teamId}
            AND d."kind" = 'issue'
            AND d."archivedAt" IS NULL
            AND d."embedding" IS NOT NULL
            AND (${opts.excludeId ?? ""} = '' OR i."id" <> ${opts.excludeId ?? ""})
            AND (
              i."visibility" = 'TEAM'
              OR i."creatorId" = ${userId}
              OR i."assigneeId" = ${userId}
              OR ${isAdmin}::boolean
              OR EXISTS (
                SELECT 1 FROM "IssueReader" r
                WHERE r."issueId" = i."id" AND r."userId" = ${userId}
              )
            )
          ORDER BY d."embedding" <=> ${literal}::vector
          LIMIT ${limit}
        `);

        if (semantic.length) return semantic;
      } catch {
        // Upgrade windows and providers without pgvector keep the lexical fallback.
      }
    }
  }
  const candidates = await prisma.issue.findMany({
    where: {
      teamId,
      archivedAt: null,
      ...(opts.excludeId ? { id: { not: opts.excludeId } } : {}),
      ...(scope ?? {}),
    },
    select: { id: true, number: true, title: true, status: true },
    orderBy: { updatedAt: "desc" },
    take: 500,
  });

  return rankSimilar(clean, candidates, limit);
}

/** For each issue id: is it blocked by an issue that is not finished yet? */
export async function blockedIssueIds(teamId: string, issueIds: string[]) {
  if (!issueIds.length) return new Set<string>();
  const rows = await prisma.issueRelation.findMany({
    where: {
      type: "BLOCKED_BY",
      fromIssueId: { in: issueIds },
      fromIssue: { teamId },
      toIssue: { status: { notIn: ["DONE", "CANCELLED"] } },
    },
    select: { fromIssueId: true },
  });

  return new Set(rows.map((row) => row.fromIssueId));
}
