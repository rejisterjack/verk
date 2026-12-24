import type { IssueAccess } from "@/lib/services/guest-scope";
import type { DomainEvent } from "@/lib/generated/prisma/client";

import {
  IssueStatus,
  Prisma,
  Priority,
  Role,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import {
  patchLabelsInTransaction,
  type LabelPatch,
} from "@/lib/services/labels";
import { lifecycleStamps } from "@/lib/cycle-stats";
import { assertStartNotAfterDue } from "@/lib/dates";
import { missingRequiredFields } from "@/lib/required-fields";
import {
  discussionScope,
  readableIssueScope,
} from "@/lib/services/guest-scope";
import { onTeam, writeScope } from "@/lib/services/effective-access";
import {
  recordStateTransition,
  settleTriage,
  triageRefusal,
} from "@/lib/services/issue-state";
import {
  emitDomainEvent,
  recordDomainEvent,
} from "@/lib/services/domain-events";
import { dispatchDomainEvent } from "@/lib/services/event-handlers";
import {
  isAllowedEstimate,
  normalizeScale,
  SCALE_LABELS,
} from "@/lib/estimate-points";
import {
  STATUS_TO_TYPE,
  TYPE_TO_STATUS,
  defaultForType,
  triageStateOf,
  type StatusRow,
} from "@/lib/workflow";
import { getWorkflow, resolveStatus } from "@/lib/services/workflow";
import { nextTriageAt } from "@/lib/triage";
import { AuthError, ConflictError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { parseAttachmentIds } from "@/lib/services/pending-uploads";
import {
  bulkIssuesSchema,
  createIssueSchema,
  listIssuesQuerySchema,
  reorderIssueSchema,
  updateIssueSchema,
} from "@/lib/validators";

const issueInclude = {
  assignee: { select: { id: true, name: true, email: true, image: true } },
  cycle: { select: { id: true, name: true, isActive: true } },
  creator: { select: { id: true, name: true, email: true } },
  project: { select: { id: true, name: true, status: true } },
  labels: { include: { label: true } },
} as const;

function parseRevision(
  input: unknown,
  header?: string | null,
): number | undefined {
  if (typeof input === "object" && input && "revision" in input) {
    const rev = (input as { revision?: unknown }).revision;

    if (typeof rev === "number" && Number.isFinite(rev)) return rev;
  }
  if (header) {
    const m = header.match(/"?(\d+)"?/);

    if (m) return Number(m[1]);
  }

  return undefined;
}

/**
 * `opts.userId` is who "me" means inside a `filter`. A `filter` may be a filter tree or a
 * JSON string of one; it is validated here, so callers can pass user input straight in.
 */
export async function listIssues(
  teamId: string,
  query: unknown,
  opts: { userId?: string | null; access?: IssueAccess } = {},
) {
  const q = listIssuesQuerySchema.parse(query);
  const where: Prisma.IssueWhereInput = {
    teamId,
    archivedAt: q.archived ? { not: null } : null,
  };
  const readScope = await readableIssueScope(teamId, opts.userId, opts.access);

  if (readScope) where.AND = [readScope];

  if (q.filter !== undefined && q.filter !== null && q.filter !== "") {
    const { compileFilter, parseFilter } = await import("@/lib/issue-filter");
    const { parseIssueQuery } = await import("@/lib/issue-query");
    const compiled = compileFilter(
      typeof q.filter === "string"
        ? parseIssueQuery(q.filter)
        : parseFilter(q.filter),
      {
        userId: opts.userId,
      },
    );

    if (Object.keys(compiled).length) {
      where.AND = [...(Array.isArray(where.AND) ? where.AND : []), compiled];
    }
  }

  if (q.status) {
    where.status = Array.isArray(q.status) ? { in: q.status } : q.status;
  }
  if (q.priority) where.priority = q.priority;
  if (q.cycleId) where.cycleId = q.cycleId;
  if (q.assigneeId) where.assigneeId = q.assigneeId;
  if (q.projectId) where.projectId = q.projectId;
  if (q.workflowStatusId) where.workflowStatusId = q.workflowStatusId;
  if (q.labelGroup) {
    where.labels = { some: { label: { group: q.labelGroup } } };
  }
  if (q.number) where.number = q.number;
  if (q.parentId) where.parentId = q.parentId;
  else if (q.topLevel) where.parentId = null;
  if (q.triage) {
    const now = new Date();

    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : []),
      {
        team: { triageEnabled: true },
        triageAt: { lte: now },
        status: { notIn: ["DONE", "CANCELLED"] },
      },
    ];
  }
  if (q.search) {
    const digitMatch = /^\d+$/.test(q.search) ? Number(q.search) : null;
    const searchOr: Prisma.IssueWhereInput[] = [
      { title: { contains: q.search, mode: "insensitive" } },
      { description: { contains: q.search, mode: "insensitive" } },
    ];

    if (digitMatch != null && Number.isFinite(digitMatch)) {
      searchOr.push({ number: digitMatch });
    }

    where.AND = [
      ...(Array.isArray(where.AND) ? where.AND : []),
      { OR: searchOr },
    ];
  }

  if (q.updatedSince) where.updatedAt = { gt: q.updatedSince };

  const issues = await prisma.issue.findMany({
    where,
    include: issueInclude,
    orderBy: [{ order: "asc" }, { number: "desc" }],
    take: q.take + 1,
    ...(q.cursor ? { cursor: { id: q.cursor }, skip: 1 } : {}),
  });

  let nextCursor: string | undefined;

  if (issues.length > q.take) {
    issues.pop();
    nextCursor = issues.at(-1)?.id;
  }

  // Opt-in: a count is one more round trip, and most callers only page.
  const total = q.withTotal ? await prisma.issue.count({ where }) : undefined;

  return { issues, nextCursor, ...(total === undefined ? {} : { total }) };
}

/** The caller supplies cache keys it already holds. Returning only denied keys
 * avoids disclosing tombstones and restricted identifiers to new clients. */
export async function pullIssuePage(teamId:string,userId:string,role:Role,request:{
  since:Date; through?:Date; after?:{at:Date;id:string}; cachedIds:string[];
}) {
  const scope=await discussionScope(teamId,userId,role);
  const through=new Date(Math.min(request.through?.getTime()??Date.now(),Date.now()));
  const after=request.after;
  const where={...scope,archivedAt:null};
  const [page,retained]=await prisma.$transaction([
    prisma.issue.findMany({
      where:{...where,updatedAt:{gte:request.since,lte:through},...(after?{OR:[
        {updatedAt:{gt:after.at}},{updatedAt:after.at,id:{gt:after.id}},
      ]}:{})},
      include:issueInclude,orderBy:[{updatedAt:"asc"},{id:"asc"}],take:201,
    }),
    prisma.issue.findMany({where:{...where,id:{in:request.cachedIds}},select:{id:true}}),
  ],{isolationLevel:"RepeatableRead"});
  const keep=new Set(retained.map(i=>i.id));
  const issues=page.slice(0,200);
  const last=issues.at(-1);
  return {issues,deletedIds:request.cachedIds.filter(id=>!keep.has(id)),through:through.toISOString(),
    next:page.length>200 && last ? {at:last.updatedAt.toISOString(),id:last.id}:null};
}

export async function syncIssues(
  teamId: string,
  sinceIso: string,
  userId?: string | null,
) {
  const since = new Date(sinceIso);

  if (Number.isNaN(since.getTime())) {
    throw new AuthError("Invalid since timestamp", "BAD_REQUEST", 400);
  }
  const scope = userId ? await readableIssueScope(teamId, userId) : null;

  const [issues, deletions, archived, moves] = await Promise.all([
    prisma.issue.findMany({
      where: {
        teamId,
        archivedAt: null,
        updatedAt: { gt: since },
        ...(scope ? { AND: [scope] } : {}),
      },
      include: issueInclude,
      orderBy: { updatedAt: "asc" },
      take: 200,
    }),
    prisma.issueDeletion.findMany({
      where: { teamId, deletedAt: { gt: since } },
      select: { issueId: true },
      take: 500,
    }),
    // An archived issue leaves the offline cache the same way a deleted one does.
    // Restoring bumps `updatedAt`, so it comes back through `issues` above.
    prisma.issue.findMany({
      where: { teamId, archivedAt: { not: null }, updatedAt: { gt: since } },
      select: { id: true },
      take: 500,
    }),
    prisma.issueNumberAlias.findMany({
      where: { teamId, movedAt: { gt: since }, issue: { teamId: { not: teamId } } },
      select: { issueId: true },
    }),
  ]);

  return {
    issues,
    deletedIds: [
      ...deletions.map((d) => d.issueId),
      ...archived.map((a) => a.id),
      ...moves.map(m => m.issueId),
    ],
    serverTime: new Date().toISOString(),
  };
}

export async function listIssueReaderIds(issueId: string) {
  const rows = await prisma.issueReader.findMany({
    where: { issueId },
    select: { userId: true },
  });

  return rows.map((row) => row.userId);
}

export async function issueNeighbors(
  teamId: string,
  userId: string,
  access: IssueAccess,
  number: number,
  archived: boolean,
) {
  const scope = await readableIssueScope(teamId, userId, access);
  const where: Prisma.IssueWhereInput = {
    teamId,
    archivedAt: archived ? { not: null } : null,
    ...scope,
  };
  const [previous, next] = await Promise.all([
    prisma.issue.findFirst({
      where: { ...where, number: { lt: number } },
      orderBy: { number: "desc" },
      select: { number: true },
    }),
    prisma.issue.findFirst({
      where: { ...where, number: { gt: number } },
      orderBy: { number: "asc" },
      select: { number: true },
    }),
  ]);

  return { previous: previous?.number ?? null, next: next?.number ?? null };
}

type IssueActor = { userId: string; role?: Role };

const actorScope = (teamId: string, actor?: IssueActor) =>
  actor ? writeScope(teamId, actor.userId, actor.role) : { teamId };

/** One issue by number. With an actor, null unless that actor can read it. */
export async function getIssueByNumber(
  teamId: string,
  number: number,
  actor?: IssueActor,
) {
  const where = await actorScope(teamId, actor);

  return prisma.issue.findFirst({
    where: { teamId, number, ...where },
    include: issueInclude,
  });
}

/** One issue by id. With an actor, null unless that actor can read it. */
export async function getIssueById(
  teamId: string,
  issueId: string,
  actor?: IssueActor,
) {
  const where = await actorScope(teamId, actor);

  return prisma.issue.findFirst({
    where: { id: issueId, ...where },
    include: issueInclude,
  });
}

/** A batch of the team's issues by id, for callers that already hold the ids. */
export async function listIssuesByIds(
  teamId: string,
  ids: string[],
  actor?: IssueActor,
) {
  if (ids.length === 0) return [];
  const where = await actorScope(teamId, actor);

  return prisma.issue.findMany({
    where: { id: { in: ids }, ...where },
    include: issueInclude,
  });
}

async function checkIssueProject(
  tx: Prisma.TransactionClient,
  teamId: string,
  projectId?: string | null,
  milestoneId?: string | null,
) {
  if (!projectId) {
    if (milestoneId)
      throw new AuthError(
        "Choose a project before setting a milestone",
        "BAD_REQUEST",
        400,
      );
    return;
  }
  // Serialize issue assignment with contributor removal. Check membership after acquiring the project lock.
  await tx.$queryRaw`SELECT id FROM "Project" WHERE id=${projectId} FOR SHARE`;
  const row = await tx.project.findFirst({
    where: {
      id: projectId,
      archivedAt: null,
      OR: [{ teamId }, { contributors: { some: { teamId } } }],
    },
    select: { id: true },
  });
  if (!row)
    throw new AuthError("Project unavailable to this team", "BAD_REQUEST", 400);
  if (
    milestoneId &&
    !(await tx.milestone.count({ where: { id: milestoneId, projectId } }))
  )
    throw new AuthError(
      "Select a milestone in this project",
      "BAD_REQUEST",
      400,
    );
}
export async function createIssue(
  teamId: string,
  userId: string,
  input: unknown,
  onCreated?: (tx: Prisma.TransactionClient, id: string) => Promise<void>,
) {
  const raw =
    typeof input === "object" && input
      ? (input as Record<string, unknown>)
      : {};
  const clientMutationId =
    typeof raw.clientMutationId === "string" ? raw.clientMutationId : undefined;
  // Files uploaded from the composer before the issue existed (pasted pictures).
  const attachmentIds = parseAttachmentIds(raw.attachmentIds);

  if (clientMutationId) {
    const receipt = await prisma.mutationReceipt.findUnique({
      where: {
        teamId_clientMutationId: { teamId, clientMutationId },
      },
    });

    if (receipt?.issueId) {
      const existing = await getIssueById(teamId, receipt.issueId);

      if (existing) return existing;
    }
  }

  const data = createIssueSchema.parse(input);
  const {
    labelIds: parsedLabels,
    clientMutationId: _cm,
    readerIds,
    ...issueData
  } = data;

  assertStartNotAfterDue(issueData.startDate, issueData.dueDate);
  let labelIds = parsedLabels ? [...parsedLabels] : [];

  void _cm;

  // A sub-issue starts from its parent: same project and cycle, and its labels when the
  // team wants that. Anything the caller set explicitly wins.
  const parentScope = issueData.parentId
    ? await discussionScope(teamId, userId)
    : undefined;
  if (issueData.parentId) {
    const { assertValidParent } = await import("@/lib/services/sub-issues");

    await assertValidParent(teamId, null, issueData.parentId, parentScope);
    const [teamRow, parentRow] = await Promise.all([
      prisma.team.findUnique({
        where: { id: teamId },
        select: { subIssueInherit: true },
      }),
      prisma.issue.findFirst({
        where: { id: issueData.parentId, ...parentScope },
        select: {
          projectId: true,
          cycleId: true,
          milestoneId: true,
          phaseId: true,
          labels: {
            where: { label: { retiredAt: null, isGroup: false } },
            select: { labelId: true },
          },
        },
      }),
    ]);

    // A child inherits its parent feature's phase by default (explicit wins; moving a
    // child elsewhere is allowed later and surfaces as cross-phase scope).
    if (issueData.phaseId === undefined && parentRow?.phaseId) {
      issueData.phaseId = parentRow.phaseId;
    }

    if (teamRow?.subIssueInherit && parentRow) {
      if (issueData.projectId === undefined) {
        issueData.projectId = parentRow.projectId;
      }
      if (issueData.cycleId === undefined)
        issueData.cycleId = parentRow.cycleId;
      if (
        issueData.milestoneId === undefined &&
        issueData.projectId === parentRow.projectId
      ) {
        issueData.milestoneId = parentRow.milestoneId;
      }
      if (parsedLabels === undefined) {
        labelIds = parentRow.labels.map((row) => row.labelId);
      }
    }
  }

  const { matchTriageRule, applyMatchedRule } =
    await import("@/lib/services/triage-rules");
  const rule = await matchTriageRule(teamId, {
    title: issueData.title,
    priority: issueData.priority ?? "NONE",
    labelIds,
  });

  if (rule) {
    const applied = applyMatchedRule(rule, {
      assigneeId: issueData.assigneeId,
      status: issueData.status,
      labelIds,
    });

    issueData.assigneeId = applied.assigneeId;
    if (applied.status) issueData.status = applied.status;
    if (rule.setStatus) issueData.workflowStatusId = undefined;
    labelIds = applied.labelIds;
  }

  // An estimate has to be one the team's scale offers (or "no estimate").
  if (issueData.estimate && issueData.estimate !== "NONE") {
    await assertEstimateAllowed(teamId, issueData.estimate);
  }

  // The workflow status is the source of truth; `status` is its type. Resolve both together so
  // a new issue always has a valid pair, whichever one the caller gave.
  const namedState = issueData.workflowStatusId ?? null;
  const resolved = await resolveStatus(teamId, {
    workflowStatusId: issueData.workflowStatusId,
    status: issueData.status,
    creating: true,
  });

  if (resolved) {
    issueData.status = resolved.status;
    issueData.workflowStatusId = resolved.workflowStatusId;
  }
  // Triage is a state: a new unassigned backlog issue of a team with Triage on starts there.
  const states = await getWorkflow(teamId);
  const triageState = triageStateOf(states);
  const backlogState = defaultForType(states, "backlog");

  let createdEvent: DomainEvent | undefined;
  const issue = await prisma.$transaction(
    async (tx) => {
      const team = await tx.team.update({
        where: { id: teamId },
        data: { issueCounter: { increment: 1 } },
      });

      if (labelIds.length) {
        const requested = [...new Set(labelIds)];
        // The team's own labels and the workspace's shared ones (the same rule as
        // `patchLabelsInTransaction`); a label of another team is not found.
        const active = await tx.label.findMany({
          where: {
            id: { in: requested },
            retiredAt: null,
            isGroup: false,
            OR: [
              { teamId },
              { teamId: null, workspace: { teams: { some: { id: teamId } } } },
            ],
          },
          select: { id: true },
        });
        const allowed = new Set(active.map((row) => row.id));
        if (parsedLabels?.some((id) => !allowed.has(id)))
          throw new AuthError(
            "Choose active labels in this team",
            "BAD_REQUEST",
            400,
          );
        labelIds = requested.filter((id) => allowed.has(id));
      }
      if (issueData.parentId) {
        const { assertValidParent } = await import("@/lib/services/sub-issues");
        await assertValidParent(
          teamId,
          null,
          issueData.parentId,
          parentScope,
          tx,
        );
      }
      await checkIssueProject(
        tx,
        teamId,
        issueData.projectId,
        issueData.milestoneId,
      );
      const queued =
        team.triageEnabled &&
        issueData.status === "BACKLOG" &&
        !issueData.assigneeId
          ? new Date()
          : null;
      const atCreate = {
        status: issueData.status ?? ("BACKLOG" as const),
        assigneeId: issueData.assigneeId ?? null,
        triageAt: queued,
        workflowStatusId: issueData.workflowStatusId ?? null,
      };

      if (issueData.workflowStatusId === triageState?.id) {
        const refusal = triageRefusal(atCreate);

        if (refusal) throw new AuthError(refusal, "BAD_REQUEST", 400);
      }
      const settled = settleTriage({
        enabled: team.triageEnabled,
        triageStateId: triageState?.id ?? null,
        backlogStateId: backlogState?.id ?? null,
        before: atCreate,
        after: atCreate,
        namedState:
          namedState !== null &&
          namedState !== triageState?.id &&
          namedState !== backlogState?.id,
      });
      const initialState =
        states.find((row) => row.id === settled.workflowStatusId) ?? null;
      const missing = missingRequiredFields(initialState?.requiredFields ?? [], issueData);
      if (missing.length) throw new AuthError("Required before this status: "+missing.join(", "), "BAD_REQUEST",400);
      const maxOrder = await tx.issue.aggregate({
        where: { teamId, status: atCreate.status },
        _max: { order: true },
      });

      const created = await tx.issue.create({
        data: {
          teamId,
          number: team.issueCounter,
          title: issueData.title,
          description: issueData.description ?? "",
          status: issueData.status ?? "BACKLOG",
          priority: issueData.priority ?? "NONE",
          estimate: issueData.estimate ?? "NONE",
          dueDate: issueData.dueDate ?? null,
          startDate: issueData.startDate ?? null,
          visibility: issueData.visibility ?? "TEAM",
          readers: readerIds?.length
            ? { create: readerIds.map((readerId) => ({ userId: readerId })) }
            : undefined,
          assigneeId: issueData.assigneeId ?? null,
          cycleId: issueData.cycleId ?? null,
          projectId: issueData.projectId ?? null,
          milestoneId: issueData.milestoneId ?? null,
          phaseId: issueData.phaseId ?? null,
          kind: issueData.kind ?? "TASK",
          workflowStatusId: settled.workflowStatusId,
          parentId: issueData.parentId ?? null,
          creatorId: userId,
          // An issue created already started or finished still gets its timestamps.
          ...lifecycleStamps(
            "BACKLOG",
            issueData.status ?? "BACKLOG",
            { startedAt: null, completedAt: null, canceledAt: null },
            new Date(),
          ),
          triageAt: settled.triageAt,
          order: (maxOrder._max.order ?? 0) + 1,
          revision: 0,
          stateHistory: initialState
            ? {
                create: {
                  sourceId: "verk:initial",
                  stateId: initialState.id,
                  name: initialState.name,
                  type: initialState.type,
                  startedAt: new Date(),
                },
              }
            : undefined,
          labels: labelIds?.length
            ? { create: labelIds.map((labelId) => ({ labelId })) }
            : undefined,
        },
        include: issueInclude,
      });

      await tx.issueSubscription.create({
        data: { issueId: created.id, userId },
      });

      if (attachmentIds.length) {
        const { linkPendingUploads } = await import(
          "@/lib/services/pending-uploads"
        );

        await linkPendingUploads(
          tx,
          teamId,
          created.id,
          userId,
          attachmentIds,
        );
      }

      if (issueData.assigneeId && issueData.assigneeId !== userId) {
        await tx.issueSubscription.upsert({
          where: {
            issueId_userId: {
              issueId: created.id,
              userId: issueData.assigneeId,
            },
          },
          create: { issueId: created.id, userId: issueData.assigneeId },
          update: {},
        });
        const assigneePrefs = await tx.notificationPreference.findUnique({
          where: { userId: issueData.assigneeId },
          select: { mutedTypes: true },
        });

        if (!assigneePrefs?.mutedTypes.includes("ASSIGNED")) {
          await tx.notification.create({
            data: {
              userId: issueData.assigneeId,
              teamId,
              issueId: created.id,
              type: "ASSIGNED",
              title: `Assigned: ${created.title}`,
            },
          });
        }
      }

      if (clientMutationId) {
        await tx.mutationReceipt.create({
          data: {
            teamId,
            clientMutationId,
            issueId: created.id,
          },
        });
      }

      // Worker-owned schedule advancement must commit with the generated issue.
      await onCreated?.(tx, created.id);
      createdEvent = await recordDomainEvent(
        {
          teamId,
          type: "issue.created",
          actorId: userId,
          resourceType: "issue",
          resourceId: created.id,
          payload: {
            number: created.number,
            title: created.title,
            status: created.status,
            priority: created.priority,
            assigneeId: created.assigneeId,
            projectId: created.projectId,
            cycleId: created.cycleId,
            workflowStatusId: created.workflowStatusId,
            revision: created.revision,
          },
        },
        tx,
      );

      return created;
    },
    { maxWait: 10_000, timeout: 20_000 },
  );

  if (issue.visibility === "RESTRICTED") {
    const { recordAudit } = await import("@/lib/audit");

    await recordAudit({
      teamId,
      actor: { id: userId },
      action: "issue.restricted",
      targetType: "issue",
      targetId: issue.id,
      summary: `Restricted ${issue.title}`,
    });
  }

  // Everything that reacts to a new issue hangs off the stored event, in one place.
  const result = createdEvent
    ? await dispatchDomainEvent({
        event: createdEvent,
        snapshot: { issue },
      })
    : { automationsRan: 0 };

  // Automations ran last from the event and write straight to the row, so they can't
  // re-trigger themselves. The caller gets the issue as they left it.
  if (result.automationsRan > 0) {
    const fresh = await prisma.issue.findFirst({
      where: { id: issue.id, teamId },
      include: issueInclude,
    });

    if (fresh) return fresh;
  }

  return issue;
}

export async function snoozeIssueTriage(
  teamId: string,
  issueId: string,
  until: Date,
  actor: { userId:string; role: Role },
) {
  const { snoozeQueueItem } = await import("./triage-queue");
  await snoozeQueueItem(teamId, issueId, until,actor.userId,actor.role);
  return getIssueById(teamId, issueId, actor);
}

export async function updateIssue(
  teamId: string,
  issueId: string,
  input: unknown,
  role: Role,
  userId: string,
  ifMatch?: string | null,
  labels?: LabelPatch,
  triageDecision?:"accept"|"decline",
) {
  const existing = await prisma.issue.findFirst({
    // What the actor may read is what the actor may change.
    where: { id: issueId, ...(await writeScope(teamId, userId, role)) },
  });

  if (!existing) {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  }
  assertRole(role, "MEMBER");

  const expected = parseRevision(input, ifMatch);
  const parsed = updateIssueSchema.parse(input);
  const {
    revision: ignoredRevision,
    clientMutationId: ignoredMutationId,
    ...data
  } = parsed;

  void ignoredRevision;
  void ignoredMutationId;

  // Changing the estimate must use a value from the team's scale. Leaving it as it is stays
  // allowed, so an issue estimated under an older scale can still be edited.
  if (
    data.estimate !== undefined &&
    data.estimate !== "NONE" &&
    data.estimate !== existing.estimate
  ) {
    await assertEstimateAllowed(teamId, data.estimate);
  }

  assertStartNotAfterDue(
    data.startDate === undefined ? existing.startDate : data.startDate,
    data.dueDate === undefined ? existing.dueDate : data.dueDate,
  );

  const parentScope =
    data.parentId !== undefined
      ? await discussionScope(teamId, userId, role)
      : undefined;

  let triageAt = nextTriageAt(existing, {
    status: data.status,
    assigneeId: data.assigneeId,
  });

  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { triageEnabled: true },
  });

  if (triageAt && !team?.triageEnabled) triageAt = null;

  let ruleComment: string | undefined;
  let ruleLabel: string | undefined;
  let workflowRuleId: string | null = null;

  // The team's statuses are read once and reused for every check below. A
  // status change used to read the same row up to three times, and each read
  // is a database round trip.
  const statuses = await getWorkflow(teamId);

  // Keep `status` and `workflowStatusId` a matching pair on every change.
  if (data.workflowStatusId) {
    const hit = statuses.find((row) => row.id === data.workflowStatusId);

    if (!hit) {
      throw new AuthError("Unknown status for this team", "BAD_REQUEST", 400);
    }

    data.status = TYPE_TO_STATUS[hit.type];
    workflowRuleId = hit.statusRuleId ?? null;
  }

  if (
    data.status &&
    data.status !== existing.status &&
    !data.workflowStatusId
  ) {
    const resolved = await resolveStatus(teamId, { status: data.status });
    if (resolved) {
      data.workflowStatusId = resolved.workflowStatusId;
      workflowRuleId =
        statuses.find((row) => row.id === data.workflowStatusId)
          ?.statusRuleId ?? null;
    }
  }
  const nextWorkflowId =
    data.workflowStatusId === undefined
      ? existing.workflowStatusId
      : data.workflowStatusId;

  if (data.status && data.status !== existing.status) {
    const { matchStatusRule } = await import("@/lib/services/status-rules");
    const rule = workflowRuleId
      ? await prisma.statusRule.findFirst({where:{id:workflowRuleId,teamId}})
      : await matchStatusRule(teamId,data.status);
    if (rule?.setAssigneeId && data.assigneeId === undefined) data.assigneeId=rule.setAssigneeId;
    if (rule?.setPriority && data.priority === undefined) data.priority=rule.setPriority;
    if (rule?.setCycleId && data.cycleId === undefined) data.cycleId=rule.setCycleId;
    ruleComment=rule?.commentBody ?? undefined;
    ruleLabel=rule?.addLabelId ?? undefined;
  }
  if (data.status || data.workflowStatusId !== undefined ||
    ["assigneeId","estimate","dueDate","startDate","projectId","cycleId"].some(key=>Object.hasOwn(data,key))) {
    const workflow = nextWorkflowId
      ? (statuses.find((row) => row.id === nextWorkflowId) ?? null)
      : null;
    const missing = missingRequiredFields(workflow?.requiredFields ?? [], {
      assigneeId:
        data.assigneeId === undefined ? existing.assigneeId : data.assigneeId,
      estimate: data.estimate ?? existing.estimate,
      dueDate: data.dueDate === undefined ? existing.dueDate : data.dueDate,
      startDate:
        data.startDate === undefined ? existing.startDate : data.startDate,
      projectId:
        data.projectId === undefined ? existing.projectId : data.projectId,
      cycleId: data.cycleId === undefined ? existing.cycleId : data.cycleId,
    });

    if (missing.length) {
      throw new AuthError(
        `Required before this status: ${missing.join(", ")}`,
        "BAD_REQUEST",
        400,
      );
    }
  }

  // Triage is a state: settle it against what this write leaves, with the rule's assignee too.
  const triageState = triageStateOf(statuses);
  const backlogState = defaultForType(statuses, "backlog");
  const before = {
    status: existing.status,
    assigneeId: existing.assigneeId,
    triageAt: existing.triageAt,
    workflowStatusId: existing.workflowStatusId,
  };
  const triageAfter = {
    status: data.status ?? existing.status,
    assigneeId:
      data.assigneeId === undefined ? existing.assigneeId : data.assigneeId,
    triageAt: triageAt === undefined ? existing.triageAt : triageAt,
    workflowStatusId:
      data.workflowStatusId === undefined
        ? existing.workflowStatusId
        : data.workflowStatusId,
  };
  const namedState = data.workflowStatusId !== undefined &&
    data.workflowStatusId !== triageState?.id &&
    (parsed.workflowStatusId != null || data.workflowStatusId !== backlogState?.id);

  if (data.workflowStatusId && data.workflowStatusId === triageState?.id) {
    const refusal = triageRefusal(triageAfter);

    if (refusal) throw new AuthError(refusal, "BAD_REQUEST", 400);
  }
  const settled = settleTriage({
    enabled: team?.triageEnabled ?? false,
    triageStateId: triageState?.id ?? null,
    backlogStateId: backlogState?.id ?? null,
    before,
    after: triageAfter,
    namedState,
  });
  const settledState =
    statuses.find((row) => row.id === settled.workflowStatusId) ?? null;

  if (settledState && settled.workflowStatusId !== triageAfter.workflowStatusId) {
    data.workflowStatusId = settledState.id;
    data.status = TYPE_TO_STATUS[settledState.type];
  }
  triageAt = settled.triageAt;
  if (triageAt && existing.triageAt && existing.triageAt > new Date() &&
      ((data.priority && data.priority !== existing.priority) || (data.description !== undefined && data.description !== existing.description)))
    triageAt = new Date();

  if (expected != null && existing.revision !== expected) {
    const current = await getIssueById(teamId, issueId);

    throw new ConflictError("Issue revision conflict", current);
  }

  let updatedEvent: DomainEvent | undefined;
  let labelEvent: DomainEvent | null = null;
  const { readerIds, ...columnData } = data;
  const updated = await prisma.$transaction(async (tx) => {
    if (parentScope) {
      await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
      const current = await tx.issue.findFirst({
        where: { id: issueId, ...parentScope },
        select: { parentId: true },
      });
      if (!current) throw new AuthError("Issue not found", "NOT_FOUND", 404);
      if (current.parentId !== existing.parentId)
        throw new AuthError(
          "The parent changed. Refresh and try again.",
          "CONFLICT",
          409,
        );
      if (data.parentId && current.parentId !== data.parentId) {
        const { assertValidParent } = await import("@/lib/services/sub-issues");
        await assertValidParent(
          teamId,
          issueId,
          data.parentId,
          parentScope,
          tx,
        );
      }
    }
    if (
      data.projectId !== undefined &&
      data.projectId !== existing.projectId &&
      data.milestoneId === undefined
    )
      columnData.milestoneId = null;
    if (data.projectId !== undefined || data.milestoneId) {
      await checkIssueProject(
        tx,
        teamId,
        data.projectId === undefined ? existing.projectId : data.projectId,
        data.milestoneId,
      );
    }
    const result = await tx.issue.updateMany({
      where: {
        id: issueId,
        teamId,
        ...(expected != null ? { revision: expected } : {}),
        ...(triageDecision ? {archivedAt:null,triageAt:{lte:new Date()},assigneeId:null,status:"BACKLOG" as const,team:{triageEnabled:true}} : {}),
        ...(data.milestoneId && data.projectId === undefined
          ? { projectId: existing.projectId }
          : {}),
      },
      data: {
        ...columnData,
        assigneeId: data.assigneeId === undefined ? undefined : data.assigneeId,
        cycleId: data.cycleId === undefined ? undefined : data.cycleId,
        ...(triageAt !== undefined ? { triageAt } : {}),
        ...(triageAt && triageAt <= new Date() && existing.triageSnoozedAt ? {triageSnoozedAt:null} : {}),
        ...(data.status
          ? lifecycleStamps(existing.status, data.status, existing, new Date())
          : {}),
        // Somebody moved the issue: it is no longer one a rule closed after inactivity.
        ...(data.status !== undefined && data.status !== existing.status
          ? { autoClosedAt: null }
          : {}),
        revision: { increment: 1 },
      },
    });

    if (result.count === 0) return result;

    // A move to another state opens a new history interval, wherever the move came from.
    if (settledState && settled.workflowStatusId !== existing.workflowStatusId)
      await recordStateTransition(tx, issueId, settledState, new Date());

    if (data.assigneeId && data.assigneeId !== existing.assigneeId) {
      const assignee = await tx.membership.findFirst({
        where: { teamId, userId: data.assigneeId, user: { disabled: false } },
        select: { userId: true },
      });
      if (!assignee)
        throw new AuthError(
          "Assignee is not an active member of this team",
          "BAD_REQUEST",
          400,
        );
      const assignment = { issueId, userId: assignee.userId };
      await tx.issueSubscription.upsert({
        where: { issueId_userId: assignment },
        create: assignment,
        update: {},
      });
    }
    if (ruleComment)
      await tx.comment.create({
        data: { issueId, authorId: userId, body: ruleComment },
      });
    if (
      ruleLabel &&
      (await tx.label.count({
        where: { id: ruleLabel, teamId, retiredAt: null, isGroup: false },
      }))
    ) {
      labels = labels?.labelIds
        ? { labelIds: [...labels.labelIds, ruleLabel] }
        : {
            ...labels,
            addedLabelIds: [...(labels?.addedLabelIds ?? []), ruleLabel],
            removedLabelIds: labels?.removedLabelIds?.filter(
              (id) => id !== ruleLabel,
            ),
          };
    }
    if (labels)
      labelEvent = await patchLabelsInTransaction(
        tx,
        teamId,
        issueId,
        labels,
        userId,
      );
    if (readerIds) {
      await tx.issueReader.deleteMany({ where: { issueId } });
      if (readerIds.length) {
        await tx.issueReader.createMany({
          data: readerIds.map((readerId) => ({ issueId, userId: readerId })),
        });
      }
    }

    updatedEvent = await recordDomainEvent(
      {
        teamId,
        type: "issue.updated",
        actorId: userId,
        resourceType: "issue",
        resourceId: issueId,
        payload: {
          previousRevision: existing.revision,
          revision: existing.revision + 1,
          changes: data,
          ...(triageDecision ? {triageDecision}:{}),
          // What the changed fields held before, so the fact alone can explain the change.
          before: {
            title: existing.title,
            status: existing.status,
            priority: existing.priority,
            assigneeId: existing.assigneeId,
            cycleId: existing.cycleId,
            projectId: existing.projectId,
            dueDate: existing.dueDate,
          },
        },
      },
      tx,
    );

    return result;
  });

  if (updated.count === 0) {
    const current = await getIssueById(teamId, issueId);

    throw new ConflictError("Issue revision conflict", current);
  }

  if (
    data.visibility === "RESTRICTED" &&
    existing.visibility !== "RESTRICTED"
  ) {
    const { recordAudit } = await import("@/lib/audit");

    await recordAudit({
      teamId,
      actor: { id: userId },
      action: "issue.restricted",
      targetType: "issue",
      summary: `Restricted ${existing.title}`,
    });
  }

  const saved = await getIssueById(teamId, issueId);

  // Notifications, activity, Slack, GitHub, webhooks and automations all hang off the
  // stored event, in that order, each isolated from the others.
  const result = updatedEvent
    ? await dispatchDomainEvent({
        event: updatedEvent,
        snapshot: { before: existing, after: saved, changes: data },
      })
    : { automationsRan: 0 };

  const labelEffects = labelEvent
    ? await dispatchDomainEvent({ event: labelEvent })
    : null;
  if (result.automationsRan > 0 || labelEffects?.automationsRan) {
    const fresh = await getIssueById(teamId, issueId);

    if (fresh) return fresh;
  }

  // A finished sub-issue may finish its parent (team setting).
  if (
    saved?.parentId &&
    data.status &&
    data.status !== existing.status &&
    (data.status === "DONE" || data.status === "CANCELLED")
  ) {
    try {
      const { completeParentIfDone } =
        await import("@/lib/services/sub-issues");

      await completeParentIfDone(teamId, saved.parentId, userId);
    } catch {
      // non-blocking
    }
  }

  return saved;
}

export async function reorderIssue(
  teamId: string,
  input: unknown,
  ifMatch?: string | null,
  actor?: { role: Role; userId: string },
) {
  const data = reorderIssueSchema.parse(input);
  // A caller that names its actor may only move an issue that actor can read.
  const scope = actor
    ? await writeScope(teamId, actor.userId, actor.role)
    : { teamId };
  const existing = await prisma.issue.findFirst({
    where: { id: data.issueId, ...scope },
  });

  if (!existing) {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  }

  const expected = parseRevision(input, ifMatch);

  if (expected != null && existing.revision !== expected) {
    throw new ConflictError("Issue revision conflict", existing);
  }

  // Dropping a card on a column sets its workflow status. With no column id, fall back to the
  // first status of the dropped-on type, so the pair never drifts apart.
  const placed = await resolveStatus(teamId, {
    workflowStatusId: data.workflowStatusId,
    status: data.status,
  });
  // Triage is a state: a drop on its column puts the issue in the queue, and a drop on any
  // other column takes it out, the backlog column included.
  const states = await getWorkflow(teamId);
  const triageState = triageStateOf(states);
  const backlogState = defaultForType(states, "backlog");
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { triageEnabled: true },
  });
  const status = placed?.status ?? data.status;
  const after = {
    status,
    assigneeId: existing.assigneeId,
    triageAt: existing.triageAt,
    workflowStatusId:
      placed?.workflowStatusId ?? existing.workflowStatusId ?? null,
  };

  if (after.workflowStatusId === triageState?.id) {
    const refusal = triageRefusal(after);

    if (refusal) throw new AuthError(refusal, "BAD_REQUEST", 400);
  }
  const settled = settleTriage({
    enabled: team?.triageEnabled ?? false,
    triageStateId: triageState?.id ?? null,
    backlogStateId: backlogState?.id ?? null,
    before: {
      status: existing.status,
      assigneeId: existing.assigneeId,
      triageAt: existing.triageAt,
      workflowStatusId: existing.workflowStatusId,
    },
    after,
    namedState: after.workflowStatusId !== triageState?.id,
  });
  const target =
    states.find((row) => row.id === settled.workflowStatusId) ?? null;
  const statusAfter = target ? TYPE_TO_STATUS[target.type] : status;
  const missing = missingRequiredFields(target?.requiredFields ?? [],existing);
  if (missing.length && target?.id !== existing.workflowStatusId)
    throw new AuthError("Required before this status: "+missing.join(", "),"BAD_REQUEST",400);
  const now = new Date();

  const updated = await prisma.$transaction(async (tx) => {
    const result = await tx.issue.updateMany({
      where: {
        id: data.issueId,
        ...scope,
        ...(expected != null ? { revision: expected } : {}),
      },
      data: {
        status: statusAfter,
        order: data.order,
        ...(target
          ? { workflowStatusId: target.id }
          : placed
            ? { workflowStatusId: placed.workflowStatusId }
            : {}),
        ...lifecycleStamps(existing.status, statusAfter, existing, now),
        // A column change can keep the coarse status; the rule's stamp still goes.
        ...(placed &&
        (placed.workflowStatusId !== existing.workflowStatusId ||
          placed.status !== existing.status)
          ? { autoClosedAt: null }
          : {}),
        ...(settled.triageAt !== existing.triageAt
          ? { triageAt: settled.triageAt }
          : {}),
        revision: { increment: 1 },
      },
    });

    if (result.count === 0) return result;
    if (target && target.id !== existing.workflowStatusId)
      await recordStateTransition(tx, data.issueId, target, now);
    return result;
  });

  if (updated.count === 0) {
    const current = await getIssueById(teamId, data.issueId);

    throw new ConflictError("Issue revision conflict", current);
  }

  return getIssueById(teamId, data.issueId);
}

/**
 * The rows that leave with a deleted issue and come back with a restore. Anything not listed
 * here is not restored: notifications, presence, read state and agent claims describe a moment
 * that has passed. A relation on `Issue` that should survive deletion belongs here, and
 * `tests/unit/deleted-issues.test.ts` pins the list.
 */
export const DELETED_ISSUE_INCLUDE = {
  previousNumbers:true,
  readers: true,
  reminders: true,
  recurrence: true,
  labels: true,
  comments: { include: { reactions: true } },
  attachments: true,
  links: true,
  relationsFrom: true,
  relationsTo: true,
  subscriptions: true,
  releases: true,
  requests: { select: { id: true, customerId: true } },
  documentLinks: true,
  phaseRequirements: true,
  activities: true,
  stateHistory: true,
  children: { select: { id: true } },
} as const;

/** What a deleted issue keeps so it can be restored: its own columns, and the rows above. */
function deletionSnapshot(
  row: Prisma.IssueGetPayload<{ include: typeof DELETED_ISSUE_INCLUDE }>,
): Prisma.InputJsonValue {
  const {
    previousNumbers,
    labels,
    comments,
    attachments,
    links,
    relationsFrom,
    relationsTo,
    subscriptions,
    releases,
    requests,
    documentLinks,
    phaseRequirements,
    activities,
    stateHistory,
    readers,
    reminders,
    recurrence,
    children,
    ...issue
  } = row;

  // Plain JSON, so every date comes back as text a restore can write again.
  return JSON.parse(
    JSON.stringify({
      version: 1,
      issue,
      previousNumbers,
      labels,
      comments,
      attachments,
      links,
      relationsFrom,
      relationsTo,
      subscriptions,
      releases,
      requests,
      documentLinks,
      phaseRequirements,
      activities,
      stateHistory,
      readers,
      reminders,
      recurrence,
      children: children.map((child) => child.id),
    }),
  ) as Prisma.InputJsonValue;
}

export async function deleteIssue(
  teamId: string,
  issueId: string,
  role: Role,
  userId: string,
  input?: unknown,
  ifMatch?: string | null,
) {
  const existing = await prisma.issue.findFirst({
    // What the actor may read is what the actor may change.
    where: { id: issueId, ...(await writeScope(teamId, userId, role)) },
  });

  if (!existing) {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  }
  if (role !== "ADMIN" && role !== "OWNER" && existing.creatorId !== userId) {
    throw new AuthError(
      "Only admins or the creator can delete issues",
      "FORBIDDEN",
      403,
    );
  }

  const expected = parseRevision(input, ifMatch);

  if (expected != null && existing.revision !== expected) {
    throw new ConflictError("Issue revision conflict", existing);
  }

  const deletedAt = new Date();

  await prisma.$transaction(async (tx) => {
    // Everything the issue owns is read before it goes, so a restore inside the recovery
    // window brings the issue back as it was.
    const snapshot = await tx.issue.findFirst({
      where: {
        id: issueId,
        teamId,
        ...(expected != null ? { revision: expected } : {}),
      },
      include: DELETED_ISSUE_INCLUDE,
    });

    if (!snapshot) {
      throw new ConflictError("Issue revision conflict", existing);
    }
    // Detached requests remain private and retain their timeline for undo.
    await tx.customerRequest.updateMany({
      where: { issueId, customer: { teamId } },
      data: {
        detachedIssueId: issueId,
        shareDigest: null,
        shareExpiresAt: null,
        revision: { increment: 1 },
      },
    });
    const deleted = await tx.issue.deleteMany({
      where: { id: issueId, teamId },
    });

    if (deleted.count === 0) {
      throw new ConflictError("Issue revision conflict", existing);
    }

    const wasArchived = snapshot.archivedAt !== null;

    await tx.issueDeletion.upsert({
      where: { issueId },
      create: {
        issueId,
        teamId,
        deletedAt,
        deletedById: userId,
        wasArchived,
        snapshot: deletionSnapshot(snapshot),
      },
      update: {
        deletedAt,
        deletedById: userId,
        wasArchived,
        snapshot: deletionSnapshot(snapshot),
        purgedAt: null,
      },
    });
  });

  await emitDomainEvent(
    {
      teamId,
      type: "issue.deleted",
      actorId: userId,
      resourceType: "issue",
      resourceId: issueId,
      payload: { number: existing.number },
    },
    { bestEffort: true },
  );
}

export const BOARD_STATUSES: IssueStatus[] = [
  "BACKLOG",
  "TODO",
  "IN_PROGRESS",
  "DONE",
];

export async function getBoardIssues(
  teamId: string,
  filters?: {
    cycleId?: string;
    priority?: Priority;
    search?: string;
    labelGroup?: string;
    /** A filter tree (object or JSON string). Validated here. */
    filter?: unknown;
  },
  opts: { userId?: string | null } = {},
) {
  const where: Prisma.IssueWhereInput = {
    teamId,
    archivedAt: null,
    status: { in: [...BOARD_STATUSES, "CANCELLED"] },
  };
  const boardScope = await readableIssueScope(teamId, opts.userId);

  if (boardScope) where.AND = [boardScope];

  if (
    filters?.filter !== undefined &&
    filters.filter !== null &&
    filters.filter !== ""
  ) {
    const { compileFilter, parseFilter } = await import("@/lib/issue-filter");
    const { parseIssueQuery } = await import("@/lib/issue-query");
    const compiled = compileFilter(
      typeof filters.filter === "string"
        ? parseIssueQuery(filters.filter)
        : parseFilter(filters.filter),
      {
        userId: opts.userId,
      },
    );

    if (Object.keys(compiled).length) {
      const current = Array.isArray(where.AND)
        ? where.AND
        : where.AND
          ? [where.AND]
          : [];

      where.AND = [...current, compiled];
    }
  }
  if (filters?.cycleId) where.cycleId = filters.cycleId;
  if (filters?.priority) where.priority = filters.priority;
  if (filters?.labelGroup) {
    where.labels = { some: { label: { group: filters.labelGroup } } };
  }
  if (filters?.search) {
    where.OR = [
      { title: { contains: filters.search, mode: "insensitive" } },
      { description: { contains: filters.search, mode: "insensitive" } },
    ];
  }

  return prisma.issue.findMany({
    where,
    select: {
      id: true,
      number: true,
      title: true,
      description: true,
      status: true,
      priority: true,
      estimate: true,
      dueDate: true,
      order: true,
      revision: true,
      createdAt: true,
      updatedAt: true,
      assigneeId: true,
      cycleId: true,
      projectId: true,
      workflowStatusId: true,
      project: { select: { id: true, name: true } },
      labels: { select: { labelId: true } },
      children: {
        where: { archivedAt: null },
        select: { status: true },
      },
      _count: { select: { comments: true } },
      creatorId: true,
      assignee: { select: { id: true, name: true, email: true, image: true } },
    },
    orderBy: [{ order: "asc" }, { number: "asc" }],
  });
}

/** Reject an estimate the team's scale does not offer. */
async function assertEstimateAllowed(teamId: string, estimate: string) {
  const team = await prisma.team.findUnique({
    where: { id: teamId },
    select: { estimateScale: true },
  });
  const scale = normalizeScale(team?.estimateScale);

  if (!isAllowedEstimate(scale, estimate)) {
    throw new AuthError(
      scale === "off"
        ? "This team does not use estimates"
        : `That estimate is not on this team's ${SCALE_LABELS[scale].split(" (")[0]!.toLowerCase()} scale`,
      "BAD_REQUEST",
      400,
    );
  }
}

function canDelete(
  role: Role,
  issue: { creatorId: string },
  userId: string,
): boolean {
  return role === "ADMIN" || role === "OWNER" || issue.creatorId === userId;
}

/** Hide an issue from lists, boards, counts and sync. It keeps its number and history, and
 * stays in the archive until somebody deletes it. */
export async function archiveIssue(
  teamId: string,
  issueId: string,
  role: Role,
  userId: string,
) {
  assertRole(role, "MEMBER");
  const existing = await prisma.issue.findFirst({
    // What the actor may read is what the actor may change.
    where: { id: issueId, ...(await writeScope(teamId, userId, role)) },
  });

  if (!existing) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  if (existing.archivedAt) return getIssueById(teamId, issueId);

  await prisma.issue.update({
    where: { id: issueId },
    data: {
      archivedAt: new Date(),
      archivedById: userId,
      revision: { increment: 1 },
    },
  });
  const saved = await getIssueById(teamId, issueId);

  await emitDomainEvent(
    {
      teamId,
      type: "issue.archived",
      actorId: userId,
      resourceType: "issue",
      resourceId: issueId,
      payload: {},
    },
    { snapshot: { issue: saved }, bestEffort: true },
  );

  return saved;
}

export async function restoreIssue(
  teamId: string,
  issueId: string,
  role: Role,
  userId: string,
) {
  assertRole(role, "MEMBER");
  const existing = await prisma.issue.findFirst({
    // What the actor may read is what the actor may change.
    where: { id: issueId, ...(await writeScope(teamId, userId, role)) },
  });

  if (!existing) throw new AuthError("Issue not found", "NOT_FOUND", 404);
  if (!existing.archivedAt) return getIssueById(teamId, issueId);

  await prisma.issue.update({
    where: { id: issueId },
    data: {
      archivedAt: null,
      archivedById: null,
      // Restored is restored: it was not a rule's archive any more, whoever archived it.
      autoArchivedAt: null,
      revision: { increment: 1 },
    },
  });
  const saved = await getIssueById(teamId, issueId);

  await emitDomainEvent(
    {
      teamId,
      type: "issue.restored",
      actorId: userId,
      resourceType: "issue",
      resourceId: issueId,
      payload: {},
    },
    { snapshot: { issue: saved }, bestEffort: true },
  );

  return saved;
}

/** A deleted issue can be restored for this many days; after that only its tombstone stays. */
export const DELETED_RETENTION_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

/** The instant before which a deletion can no longer be restored. */
function restoreCutoff(now: Date): Date {
  return new Date(now.getTime() - DELETED_RETENTION_DAYS * DAY_MS);
}

/** A deletion as it is stored while the issue can still be brought back. */
export type DeletedIssueSnapshot = {
  version: 1;
  previousNumbers?:Prisma.IssueNumberAliasCreateManyInput[];
  issue: Record<string, unknown>;
  labels: Prisma.IssueLabelCreateManyInput[];
  comments: Array<
    Prisma.CommentCreateManyInput & {
      reactions: Prisma.CommentReactionCreateManyInput[];
    }
  >;
  attachments: Prisma.AttachmentCreateManyInput[];
  links: Prisma.IssueLinkCreateManyInput[];
  relationsFrom: Prisma.IssueRelationCreateManyInput[];
  relationsTo: Prisma.IssueRelationCreateManyInput[];
  subscriptions: Prisma.IssueSubscriptionCreateManyInput[];
  releases: Prisma.IssueReleaseCreateManyInput[];
  requests: { id: string; customerId: string }[];
  documentLinks: Prisma.DocumentLinkCreateManyInput[];
  phaseRequirements: Prisma.PhaseRequirementCreateManyInput[];
  activities: Prisma.IssueActivityCreateManyInput[];
  stateHistory?: Prisma.IssueStateHistoryCreateManyInput[];
  readers?: Prisma.IssueReaderCreateManyInput[];
  reminders?: Prisma.ReminderCreateManyInput[];
  recurrence?: Prisma.RecurringIssueCreateManyInput | null;
  /** The sub-issues that lost this issue as their parent. */
  children: string[];
};

/** A tombstone that can still be restored, with its snapshot read back. */
async function restorableDeletion(teamId: string, issueId: string, now: Date) {
  const deletion = await prisma.issueDeletion.findUnique({
    where: { issueId },
  });

  if (!deletion || deletion.teamId !== teamId) {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  }

  // The window is enforced here and not only by the nightly purge, so nothing comes back
  // after the team was told it is gone for good.
  const expired =
    now.getTime() - deletion.deletedAt.getTime() >=
    DELETED_RETENTION_DAYS * DAY_MS;

  if (!deletion.snapshot || deletion.purgedAt || expired) {
    throw new AuthError(
      "This issue was deleted too long ago to be restored",
      "CONFLICT",
      409,
    );
  }

  return {
    ...deletion,
    snapshot: deletion.snapshot as unknown as DeletedIssueSnapshot,
  };
}

export type DeletedIssue = {
  id: string;
  number: number | null;
  title: string;
  status: string | null;
  deletedAt: Date;
  deletedById: string | null;
  /** Who deleted it, so the list can say so; null when a job or an import did. */
  deletedBy: { id: string; name: string | null } | null;
  /** Whole days left before the issue is gone for good. */
  daysLeft: number;
};

/**
 * The team's recently deleted issues, newest first: the ones that can still be restored.
 * Nothing is listed that a restore would refuse.
 */
export async function listDeletedIssues(
  teamId: string,
  role: Role,
  now = new Date(),
  userId?: string,
): Promise<DeletedIssue[]> {
  assertRole(role, "MEMBER");
  const cutoff = restoreCutoff(now);
  const rows = await prisma.issueDeletion.findMany({
    where: {
      teamId,
      purgedAt: null,
      snapshot: { not: Prisma.DbNull },
      deletedAt: { gt: cutoff },
    },
    orderBy: { deletedAt: "desc" },
    take: 200,
  });
  const deleters = [
    ...new Set(
      rows.flatMap((row) => (row.deletedById ? [row.deletedById] : [])),
    ),
  ];
  const users = deleters.length
    ? await prisma.user.findMany({
        where: { id: { in: deleters } },
        select: { id: true, name: true },
      })
    : [];
  const nameOf = new Map(users.map((user) => [user.id, user.name]));

  // A row that reached the window's end while the list was being read is not offered.
  return rows
    .filter((row) => row.deletedAt.getTime() > cutoff.getTime())
    .filter((row) => {
      const snap = row.snapshot as unknown as DeletedIssueSnapshot | null;

      if (
        snap?.issue?.visibility !== "RESTRICTED" ||
        role === "ADMIN" ||
        role === "OWNER"
      )
        return true;

      return (
        !!userId &&
        (snap.issue.creatorId === userId ||
          snap.issue.assigneeId === userId ||
          snap.readers?.some((r) => r.userId === userId))
      );
    })
    .map((row) => {
      const snapshot = row.snapshot as unknown as DeletedIssueSnapshot | null;
      const elapsed = now.getTime() - row.deletedAt.getTime();
      const text = (value: unknown) =>
        typeof value === "string" ? value : null;

      return {
        id: row.issueId,
        number:
          typeof snapshot?.issue.number === "number"
            ? snapshot.issue.number
            : null,
        title: text(snapshot?.issue.title) ?? "",
        status: text(snapshot?.issue.status),
        deletedAt: row.deletedAt,
        deletedById: row.deletedById,
        deletedBy: row.deletedById
          ? { id: row.deletedById, name: nameOf.get(row.deletedById) ?? null }
          : null,
        daysLeft: Math.max(
          0,
          Math.ceil((DELETED_RETENTION_DAYS * DAY_MS - elapsed) / DAY_MS),
        ),
      };
    });
}

/** The comments without their reactions, which are written once the comments exist. */
function commentsOf(snapshot: DeletedIssueSnapshot) {
  return snapshot.comments.map((comment) => {
    const row: Record<string, unknown> = { ...comment };

    delete row.reactions;

    return row as Prisma.CommentCreateManyInput;
  });
}

/**
 * Brings a deleted issue back as it was, inside the recovery window: its own columns, its
 * comments with their reactions, files, links, relations, subscribers and sub-issues. All of
 * it or none of it. When something it refers to has since been deleted the restore is refused
 * and the tombstone stays, so nothing ever comes back half-attached. On the window's last
 * instant the answer is the same refusal the purge leaves behind.
 */
export async function restoreDeletedIssue(
  teamId: string,
  issueId: string,
  role: Role,
  userId: string,
  now = new Date(),
) {
  const { snapshot, deletedById } = await restorableDeletion(
    teamId,
    issueId,
    now,
  );

  if (role !== "ADMIN" && role !== "OWNER" && deletedById !== userId) {
    throw new AuthError(
      "Only admins or whoever deleted an issue can restore it",
      "FORBIDDEN",
      403,
    );
  }
  const restoredAt = now;
  // What could not come back, named for whoever restored the issue.
  const conflicts: string[] = [];
  const lost = (what: string, before: number, after: number) => {
    if (before !== after) conflicts.push(`${before - after} ${what}`);
  };

  await prisma.$transaction(async (tx) => {
    // A relationship comes back only when what it points to still exists and still belongs
    // here. Everything else is left out and reported, never silently and never half-attached.
    const comments = commentsOf(snapshot);
    const reactions = snapshot.comments.flatMap((comment) => comment.reactions);
    const users = new Set<string>();

    for (const id of [
      snapshot.issue.creatorId,
      snapshot.issue.assigneeId,
      snapshot.issue.archivedById,
    ])
      if (id) users.add(String(id));
    for (const comment of comments)
      for (const id of [comment.authorId, comment.resolvingUserId])
        if (id) users.add(id);
    for (const reaction of reactions) users.add(reaction.userId);
    for (const row of snapshot.subscriptions) users.add(row.userId);
    const others = [
      ...new Set([
        ...snapshot.relationsFrom.map((row) => row.toIssueId),
        ...snapshot.relationsTo.map((row) => row.fromIssueId),
      ]),
    ];
    const [aliveRows, seats, states, labels, releases, documents, phases, related, parent, cycle, project] =
      await Promise.all([
        tx.user.findMany({
          where: { id: { in: [...users] } },
          select: { id: true },
        }),
        tx.membership.findMany({
          where: { teamId, user: { disabled: false } },
          select: { userId: true },
        }),
        tx.workflowStatus.findMany({
          where: { teamId },
          select: { id: true, key: true, type: true, position: true },
        }),
        tx.label.findMany({
          where: {
            id: { in: snapshot.labels.map((row) => row.labelId) },
            OR: [
              { teamId },
              { teamId: null, workspace: { teams: { some: { id: teamId } } } },
            ],
          },
          select: { id: true },
        }),
        tx.release.findMany({
          where: {
            id: { in: snapshot.releases.map((row) => row.releaseId) },
            teamId,
          },
          select: { id: true },
        }),
        tx.document.findMany({
          where: {
            id: { in: snapshot.documentLinks.map((row) => row.documentId) },
          },
          select: { id: true },
        }),
        tx.projectPhase.findMany({
          where: {
            id: { in: snapshot.phaseRequirements.map((row) => row.phaseId) },
          },
          select: { id: true },
        }),
        others.length
          ? tx.issue.findMany({
              where: { id: { in: others }, teamId },
              select: { id: true },
            })
          : [],
        snapshot.issue.parentId
          ? tx.issue.findFirst({
              where: { id: snapshot.issue.parentId, teamId },
              select: { id: true },
            })
          : null,
        snapshot.issue.cycleId
          ? tx.cycle.findFirst({
              where: { id: snapshot.issue.cycleId, teamId },
              select: { id: true },
            })
          : null,
        snapshot.issue.projectId
          ? tx.project.findFirst({
              where: {
                id: snapshot.issue.projectId,
                ...onTeam(teamId),
              },
              select: { id: true },
            })
          : null,
      ]);

    const alive = new Set(aliveRows.map((row) => row.id));
    // A seat on the team today is what lets a subscription come back; access that was
    // revoked while the issue was deleted is not reinstated by restoring it.
    const seated = new Set(seats.map((row) => row.userId));

    if (!alive.has(String(snapshot.issue.creatorId)))
      throw new AuthError(
        "The account that created this issue is gone, so it cannot be restored as it was",
        "CONFLICT",
        409,
      );

    const keptComments = comments.filter((comment) =>
      alive.has(comment.authorId),
    );

    lost("comment(s) whose author is gone", comments.length, keptComments.length);
    const commentIds = new Set(keptComments.map((row) => row.id));

    for (const comment of keptComments) {
      // A reply whose thread root is gone keeps its place as a top-level comment.
      if (comment.parentId && !commentIds.has(comment.parentId))
        comment.parentId = null;
      if (comment.resolvingUserId && !alive.has(comment.resolvingUserId))
        comment.resolvingUserId = null;
    }
    const keptReactions = reactions.filter(
      (row) => alive.has(row.userId) && commentIds.has(row.commentId),
    );

    lost("reaction(s)", reactions.length, keptReactions.length);
    const keptSubscriptions = snapshot.subscriptions.filter((row) =>
      seated.has(row.userId),
    );

    lost(
      "subscription(s) of people who left the team",
      snapshot.subscriptions.length,
      keptSubscriptions.length,
    );
    const keep = <T, K>(rows: T[], key: (row: T) => K, among: Set<K>, what: string) => {
      const kept = rows.filter((row) => among.has(key(row)));

      lost(what, rows.length, kept.length);
      return kept;
    };
    const keptLabels = keep(
      snapshot.labels,
      (row) => row.labelId,
      new Set(labels.map((row) => row.id)),
      "label(s) that no longer exist",
    );
    const keptReleases = keep(
      snapshot.releases,
      (row) => row.releaseId,
      new Set(releases.map((row) => row.id)),
      "release(s) that no longer exist",
    );
    const keptLinks = keep(
      snapshot.documentLinks,
      (row) => row.documentId,
      new Set(documents.map((row) => row.id)),
      "document link(s) to documents that are gone",
    );
    const keptRequirements = keep(
      snapshot.phaseRequirements,
      (row) => row.phaseId,
      new Set(phases.map((row) => row.id)),
      "phase requirement(s) of phases that are gone",
    );
    const relatedIds = new Set(related.map((row) => row.id));
    const keptRelations = [
      ...snapshot.relationsFrom.filter((row) => relatedIds.has(row.toIssueId)),
      ...snapshot.relationsTo.filter((row) => relatedIds.has(row.fromIssueId)),
    ];

    lost(
      "relation(s) to issues that are gone",
      snapshot.relationsFrom.length + snapshot.relationsTo.length,
      keptRelations.length,
    );

    // A file whose object is gone comes back as no attachment at all rather than a dead link.
    let keptAttachments = snapshot.attachments;

    if (snapshot.attachments.length) {
      const { objectStorageConfigured, openObject } = await import(
        "@/lib/object-storage"
      );

      if (objectStorageConfigured()) {
        const present = await Promise.all(
          snapshot.attachments.map(async (row) => {
            try {
              const object = await openObject(row.url);

              if (object?.body) await object.body.cancel();
              return true;
            } catch {
              return false;
            }
          }),
        );

        keptAttachments = snapshot.attachments.filter(
          (_, index) => present[index],
        );
      }
    }
    lost(
      "attachment(s) whose file is gone",
      snapshot.attachments.length,
      keptAttachments.length,
    );

    const issueRow = {
      ...snapshot.issue,
      revision: Number(snapshot.issue.revision ?? 0) + 1,
      // The issue changed now, and that is what carries it back to every offline cache.
      updatedAt: restoredAt,
    } as Prisma.IssueUncheckedCreateInput;

    if (issueRow.assigneeId && !seated.has(issueRow.assigneeId)) {
      issueRow.assigneeId = null;
      conflicts.push("the assignee, who is no longer on the team");
    }
    if (issueRow.archivedById && !alive.has(issueRow.archivedById))
      issueRow.archivedById = null;
    if (!states.some((row) => row.id === issueRow.workflowStatusId)) {
      issueRow.workflowStatusId =
        defaultForType(
          states as StatusRow[],
          STATUS_TO_TYPE[issueRow.status ?? "BACKLOG"],
        )?.id ?? null;
      if (snapshot.issue.workflowStatusId)
        conflicts.push("the status it was in, which no longer exists");
    }
    if (issueRow.parentId && !parent) {
      issueRow.parentId = null;
      conflicts.push("the parent issue");
    }
    if (issueRow.cycleId && !cycle) {
      issueRow.cycleId = null;
      conflicts.push("the cycle");
    }
    if (issueRow.projectId && !project) {
      issueRow.projectId = null;
      issueRow.milestoneId = null;
      conflicts.push("the project");
    }

    await tx.issue.create({ data: issueRow });
    if(snapshot.previousNumbers?.length) {
      const previous=snapshot.previousNumbers;
      const sources=await tx.team.findMany({where:{id:{in:previous.map(item=>item.teamId)},
        workspaceId:(await tx.team.findUniqueOrThrow({where:{id:teamId},select:{workspaceId:true}})).workspaceId},select:{id:true}});
      const teams=new Set(sources.map(source=>source.id));
      const qualified=previous.filter(item=>teams.has(item.teamId)&&item.issueId===issueId);
      const occupied=qualified.length ? await tx.issue.findMany({where:{OR:qualified.map(({teamId,number})=>({teamId,number}))},select:{teamId:true,number:true}}) : [];
      const available=qualified.filter(item=>!occupied.some(row=>row.teamId===item.teamId && row.number===item.number));
      const restored=available.length ? await tx.issueNumberAlias.createMany({data:available,skipDuplicates:true}) : {count:0};
      lost("former issue identifier(s)",previous.length,restored.count);
    }
    if (snapshot.readers?.length) {
      const members = await tx.membership.findMany({
        where: {
          teamId,
          userId: { in: snapshot.readers.map((r) => r.userId) },
          user: { disabled: false },
        },
        select: { userId: true },
      });

      if (members.length)
        await tx.issueReader.createMany({
          data: members.map(({ userId }) => ({ issueId, userId })),
        });
    }
    if (snapshot.reminders?.length || snapshot.recurrence) {
      const { restoreSchedules } =
        await import("@/lib/services/issue-schedules");

      await restoreSchedules(
        tx,
        teamId,
        issueId,
        snapshot.reminders ?? [],
        snapshot.recurrence ?? null,
        now,
      );
    }
    await tx.issueLabel.createMany({ data: keptLabels });
    await tx.comment.createMany({ data: keptComments });
    await tx.commentReaction.createMany({ data: keptReactions });
    await tx.attachment.createMany({ data: keptAttachments });
    await tx.issueLink.createMany({ data: snapshot.links });
    await tx.issueRelation.createMany({ data: keptRelations });
    await tx.issueSubscription.createMany({ data: keptSubscriptions });
    await tx.issueRelease.createMany({ data: keptReleases });
    for (const request of snapshot.requests) {
      await tx.customerRequest.updateMany({
        where: {
          id: request.id,
          customerId: request.customerId,
          customer: { teamId },
          issueId: null,
          OR: [
            { detachedIssueId: issueId },
            ...("body" in request
              ? [{ detachedIssueId: null, revision: 0 }]
              : []),
          ],
        },
        data: { issueId, detachedIssueId: null, revision: { increment: 1 } },
      });
    }
    await tx.documentLink.createMany({ data: keptLinks });
    await tx.phaseRequirement.createMany({ data: keptRequirements });
    await tx.issueActivity.createMany({ data: snapshot.activities });
    if (snapshot.stateHistory?.length)
      await tx.issueStateHistory.createMany({ data: snapshot.stateHistory });
    // The sub-issues lost their parent when it was deleted. They get it back unless they
    // were given another one or moved to another team meanwhile: those are left as they are.
    const reattached = await tx.issue.updateMany({
      where: {
        id: { in: snapshot.children },
        teamId,
        parentId: null,
      },
      data: { parentId: issueId,revision:{increment:1} },
    });

    lost(
      "sub-issue(s) that were given another parent or left the team",
      snapshot.children.length,
      reattached.count,
    );
    // The tombstone told every cache the issue is gone, so it must not say so again.
    await tx.issueDeletion.delete({ where: { issueId } });
  });

  await emitDomainEvent(
    {
      teamId,
      type: "issue.restored",
      actorId: userId,
      resourceType: "issue",
      resourceId: issueId,
      // What the restore left out, so the person who restored it can be told.
      payload: { wasDeleted: true, conflicts },
    },
    { bestEffort: true },
  );

  return getIssueById(teamId, issueId);
}

/**
 * Drops what is needed to restore issues deleted past the recovery window. Their tombstones
 * stay, so a client that was away still learns the issue is gone. An archived issue is never
 * touched: an archive is kept until somebody deletes it.
 */
export async function purgeDeletedIssues(now = new Date()) {
  const cutoff = new Date(now.getTime() - DELETED_RETENTION_DAYS * DAY_MS);
  const purged = await prisma.issueDeletion.updateMany({
    where: {
      deletedAt: { lt: cutoff },
      purgedAt: null,
      snapshot: { not: Prisma.DbNull },
    },
    data: { snapshot: Prisma.DbNull, purgedAt: now },
  });

  return purged.count;
}

export type BulkResult = {
  ok: string[];
  failed: { id: string; error: string }[];
};

/**
 * Apply one action to many issues. Each issue goes through the same service path as a
 * single edit (revision bump, activity, webhooks, status rules), so a bulk edit can never
 * do what a single edit would refuse. One bad issue does not stop the rest.
 */
export async function bulkUpdateIssues(
  teamId: string,
  input: unknown,
  role: Role,
  userId: string,
): Promise<BulkResult> {
  const data = bulkIssuesSchema.parse(input);

  assertRole(role, "MEMBER");
  if (data.action === "update" && !data.patch) {
    throw new AuthError("patch is required for update", "BAD_REQUEST", 400);
  }
  const ids = [...new Set(data.ids)];
  const found = await prisma.issue.findMany({
    where: { id: { in: ids }, ...(await writeScope(teamId, userId, role)) },
    select: { id: true, creatorId: true },
  });
  const byId = new Map(found.map((row) => [row.id, row]));
  const result: BulkResult = { ok: [], failed: [] };

  const { addLabelIds = [], removeLabelIds = [], ...fields } = data.patch ?? {};

  if (addLabelIds.length || removeLabelIds.length) {
    const wanted = [...new Set([...addLabelIds, ...removeLabelIds])];
    const valid = await prisma.label.count({
      where: { teamId, id: { in: wanted } },
    });

    if (valid !== wanted.length) {
      throw new AuthError("Unknown label", "BAD_REQUEST", 400);
    }
  }

  async function run(id: string) {
    const issue = byId.get(id);

    if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);
    switch (data.action) {
      case "archive":
        await archiveIssue(teamId, id, role, userId);
        break;
      case "restore":
        await restoreIssue(teamId, id, role, userId);
        break;
      case "delete":
        if (!canDelete(role, issue, userId)) {
          throw new AuthError(
            "Only admins or the creator can delete issues",
            "FORBIDDEN",
            403,
          );
        }
        await deleteIssue(teamId, id, role, userId);
        break;
      default: {
        const labels =
          addLabelIds.length || removeLabelIds.length
            ? { addedLabelIds: addLabelIds, removedLabelIds: removeLabelIds }
            : undefined;
        if (Object.keys(fields).length || labels)
          await updateIssue(
            teamId,
            id,
            fields,
            role,
            userId,
            undefined,
            labels,
          );
      }
    }
  }

  // Small batches: fast enough, and never opens hundreds of connections at once.
  const BATCH = 8;

  for (let i = 0; i < ids.length; i += BATCH) {
    const slice = ids.slice(i, i + BATCH);
    const settled = await Promise.allSettled(slice.map((id) => run(id)));

    settled.forEach((outcome, index) => {
      const id = slice[index]!;

      if (outcome.status === "fulfilled") {
        result.ok.push(id);
      } else {
        const reason = outcome.reason;

        result.failed.push({
          id,
          error: reason instanceof Error ? reason.message : "Failed",
        });
      }
    });
  }

  return result;
}
