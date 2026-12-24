import { z } from "zod";
import type { Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { defaultForType, STATUS_TO_TYPE } from "@/lib/workflow";
import { isAllowedEstimate, normalizeScale } from "@/lib/estimate-points";
import { missingRequiredFields } from "@/lib/required-fields";
import { issueKeyFor } from "@/lib/team-key";
import { issueScope, onTeam } from "./effective-access";
import { recordStateTransition } from "./issue-state";
import { recordDomainEvent } from "./domain-events";
import { dispatchDomainEvent } from "./event-handlers";
import { getWorkflow } from "./workflow";
import { transferIssueSchedules } from "./issue-schedules";

type Db = Prisma.TransactionClient;
const requestSchema = z.object({ targetTeamId: z.string().min(1).max(160) });
const commitSchema = requestSchema.extend({
  revision: z.number().int().nonnegative(),
  acknowledgedPlan: z.string().max(16_000),
});

const unavailable = () => new AuthError("Issue or destination is unavailable", "NOT_FOUND", 404);

async function inspect(db: Db, sourceId: string, id: string, targetId: string, userId: string) {
  if (sourceId === targetId) throw new AuthError("Choose a different team", "BAD_REQUEST", 400);
  const grants = await db.membership.findMany({
    where: { userId, teamId: { in: [sourceId, targetId] }, user: { disabled: false }, role: { not: "GUEST" } },
    include: { team: true },
  });
  const source = grants.find(m => m.teamId === sourceId);
  const target = grants.find(m => m.teamId === targetId);
  if (!source || !target || source.team.workspaceId !== target.team.workspaceId) throw unavailable();
  const issue = await db.issue.findFirst({
    where: { id, teamId: sourceId, ...issueScope({
      teamId: sourceId, userId, role: source.role, guestProjectIds: [],
      isPrivate: source.team.isPrivate,
    }) },
    include: {
      labels: { include: { label: true }, orderBy: { labelId: "asc" } },
      readers: { select: { userId: true } },
      workflowStatus: { select: { key: true, type: true } },
      _count: { select: { children: true, requests: true, phaseRequirements: true, reminders: true } },
      recurrence: { select: { id: true, paused: true } },
    },
  });
  if (!issue) throw unavailable();
  const [states, members, project, releases, claim, duplicate] = await Promise.all([
    db.workflowStatus.findMany({ where: { teamId: targetId }, orderBy: [{ position: "asc" }, { id: "asc" }] }),
    db.membership.findMany({
      where: { teamId: targetId, user: { disabled: false } },
      select: { userId: true, role: true, guestProjectIds: true },
    }),
    issue.projectId ? db.project.findFirst({
      where: { id: issue.projectId, ...onTeam(targetId), archivedAt: null },
      select: { id: true },
    }) : null,
    db.issueRelease.count({ where: { issueId: id } }),
    db.agentClaim.findUnique({ where: { issueId: id } }),
    db.issueRelation.findFirst({where:{type:{in:["DUPLICATE","DUPLICATED_BY"]},OR:[{fromIssueId:id},{toIssueId:id}]},select:{id:true}}),
  ]);
  const state = states.find(s => s.key === issue.workflowStatus?.key && s.type === issue.workflowStatus?.type && (s.type!=="triage" || target.team.triageEnabled))
    ?? defaultForType(states, STATUS_TO_TYPE[issue.status]);
  const active = new Set(members.filter(m => m.role !== "GUEST").map(m => m.userId));
  const assigneeId = issue.assigneeId && active.has(issue.assigneeId) ? issue.assigneeId : null;
  const estimate = isAllowedEstimate(normalizeScale(target.team.estimateScale), issue.estimate) ? issue.estimate : "NONE";
  const readers = new Set(issue.readers.map(r => r.userId).filter(id => active.has(id)));
  const labelIds = issue.labels.filter(({ label }) =>
    label.teamId === null && !label.retiredAt && !label.isGroup).map(l => l.labelId);
  const changes = [
    issue.cycleId && "Remove the source cycle",
    (issue.parentId || issue._count.children) && "Detach the issue from its current parent and sub-issues",
    issue.projectId && !project && "Remove the project and milestone",
    issue.phaseId && "Remove the source project phase",
    issue.assigneeId && !assigneeId && "Unassign the issue",
    issue.estimate !== estimate && "Clear the estimate",
    issue.labels.length !== labelIds.length && "Remove source-team or retired labels",
    issue.readers.length !== readers.size && "Remove reader grants for people outside the destination team",
    issue.triageAt && state?.type !== "triage" && "Leave the source triage queue",
    issue._count.reminders > 0 && "Keep reminders only for people who can open the issue after it moves",
    issue.recurrence && !issue.recurrence.paused && "Pause recurring issue creation until its owner resumes it",
  ].filter((entry): entry is string => typeof entry === "string");
  const blockers = [
    issue.archivedAt && "Restore the issue before moving it",
    duplicate && "Remove duplicate relationships before moving this issue to another team",
    !state && "The destination has no matching workflow state",
    claim?.state === "active" && claim.leaseExpiresAt > new Date() && "Release the active agent claim",
    releases > 0 && "Remove release assignments before moving",
    issue._count.requests > 0 && "Unlink customer requests before moving",
    issue._count.phaseRequirements > 0 && "Remove this issue from phase requirements before moving",
    issue.visibility === "RESTRICTED" && target.role === "MEMBER" &&
      issue.creatorId !== userId && assigneeId !== userId && !readers.has(userId) &&
      "Your destination role could not open this restricted issue",
    ...missingRequiredFields(state?.requiredFields ?? [], {
      ...issue, assigneeId, estimate, cycleId: null, projectId: project?.id ?? null,
    }).map(field => "Required by the destination status: " + field),
  ].filter((entry): entry is string => typeof entry === "string");
  const visibleMemberIds = members.filter(m => {
    if (m.role === "GUEST" && m.guestProjectIds.length && (!project || !m.guestProjectIds.includes(project.id))) return false;
    return issue.visibility === "TEAM" || m.role === "OWNER" || m.role === "ADMIN" ||
      m.userId === issue.creatorId || m.userId === assigneeId || readers.has(m.userId);
  }).map(m => m.userId);
  const plan = {
    revision: issue.revision, teamName: target.team.name, targetState: state?.name ?? null,
    visibility: issue.visibility, changes, blockers,
    acknowledgedPlan: JSON.stringify([
      state?.id, assigneeId, estimate, project?.id, labelIds, [...readers].sort(),
      changes, issue._count.children, issue.visibility, visibleMemberIds.sort(),
    ]),
  };
  return { issue, source, target, state, plan, assigneeId, estimate, project, labelIds, visibleMemberIds, readers };
}

export async function previewIssueMove(sourceId: string, id: string, userId: string, input: unknown) {
  const { targetTeamId } = requestSchema.parse(input);
  // Only initialize a destination the user can write to in the same workspace.
  const workspace = await prisma.team.findUnique({ where: { id: sourceId }, select: { workspaceId: true } });
  if (!workspace || await prisma.membership.count({
    where: { teamId: { in: [sourceId, targetTeamId] }, team: { workspaceId: workspace.workspaceId },
      userId, user: { disabled: false }, role: { not: "GUEST" } },
  }) !== 2) throw unavailable();
  await getWorkflow(targetTeamId);
  return (await inspect(prisma, sourceId, id, targetTeamId, userId)).plan;
}

export async function moveIssue(sourceId: string, id: string, userId: string, input: unknown) {
  const { targetTeamId, revision, acknowledgedPlan } = commitSchema.parse(input);
  const result = await prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id IN (${sourceId},${targetTeamId}) ORDER BY id FOR UPDATE`;
    await tx.$queryRaw`SELECT id FROM "Issue" WHERE id=${id} AND "teamId"=${sourceId} FOR UPDATE`;
    const context = await inspect(tx, sourceId, id, targetTeamId, userId);
    const { issue, source, target, state, plan, project, assigneeId, estimate, labelIds, readers, visibleMemberIds } = context;
    if (issue.revision !== revision || plan.acknowledgedPlan !== acknowledgedPlan)
      throw new AuthError("The move preview changed. Preview the move again.", "CONFLICT", 409);
    if (!state || plan.blockers.length)
      throw new AuthError(plan.blockers.join(". "), "CONFLICT", 409);
    const now = new Date();
    const counter = await tx.team.update({
      where: { id: targetTeamId }, data: { issueCounter: { increment: 1 } }, select: { issueCounter: true },
    });
    const number = counter.issueCounter;
    const order = await tx.issue.aggregate({ where: { teamId: targetTeamId, status: issue.status }, _max: { order: true } });
    const updated = await tx.issue.update({
      where: { id }, data: {
        teamId: targetTeamId, number, order: (order._max.order ?? 0) + 1, revision: { increment: 1 },
        workflowStatusId: state.id, projectId: project?.id ?? null, milestoneId: project ? issue.milestoneId : null,
        assigneeId, estimate, cycleId: null, phaseId: null, parentId: null,
        triageAt: state.type === "triage" ? now : null, autoArchivedAt: null, autoClosedAt: null,
      },
    });
    await tx.issueNumberAlias.create({ data: { teamId: sourceId, number: issue.number, issueId: id, movedAt: now } });
    await recordStateTransition(tx, id, state, now);
    await tx.issue.updateMany({ where: { parentId: id }, data: { parentId: null, revision: { increment: 1 } } });
    await tx.issueLabel.deleteMany({ where: { issueId: id, labelId: { notIn: labelIds } } });
    await tx.issueReader.deleteMany({ where: { issueId: id, userId: { notIn: [...readers] } } });
    await tx.issueSubscription.deleteMany({ where: { issueId: id, userId: { notIn: visibleMemberIds } } });
    await tx.notification.deleteMany({ where: { issueId: id, userId: { notIn: visibleMemberIds } } });
    await tx.notification.updateMany({ where: { issueId: id }, data: { teamId: targetTeamId } });
    await tx.favorite.deleteMany({ where: { teamId: sourceId, targetId: id, kind: "issue", userId: { notIn: visibleMemberIds } } });
    await tx.favorite.updateMany({ where: { teamId: sourceId, targetId: id, kind: "issue" }, data: { teamId: targetTeamId, folder: null } });
    await tx.searchDocument.updateMany({ where: { teamId: sourceId, issueId: id }, data: {
      teamId: targetTeamId, issueNumber: number, projectId: project?.id ?? null, assigneeId,
    } });
    await tx.agentClaim.deleteMany({ where: { issueId: id } });
    await transferIssueSchedules(tx, id, targetTeamId, target.team.workspaceId, visibleMemberIds);
    const left = await recordDomainEvent({
      teamId: sourceId, actorId: userId, type: "issue.transferred_out", resourceType: "issue",
      resourceId: id, payload: { number: issue.number },
    }, tx);
    const entered = await recordDomainEvent({
      teamId: targetTeamId, actorId: userId, type: "issue.transferred_in", resourceType: "issue",
      resourceId: id, payload: { number, previousIdentifier: issueKeyFor(source.team, issue.number) },
    }, tx);
    return { left, entered, updated, slug: target.team.slug };
  }, { isolationLevel: "Serializable" });
  await dispatchDomainEvent({ event: result.left });
  await dispatchDomainEvent({ event: result.entered, snapshot: { issue: result.updated } });
  return { issueId: id, number: result.updated.number, teamSlug: result.slug };
}

export async function movedIssueDestination(sourceId: string, number: number, userId: string) {
  const alias = await prisma.issueNumberAlias.findUnique({
    where: { teamId_number: { teamId: sourceId, number } },
    select: { issue: { select: { id: true, teamId: true } } },
  });
  if (!alias) return null;
  const membership = await prisma.membership.findFirst({
    where: { teamId: alias.issue.teamId, userId, user: { disabled: false } },
    include: { team: { select: { slug: true, isPrivate: true } } },
  });
  if (!membership) return null;
  const issue = await prisma.issue.findFirst({
    where: { id: alias.issue.id, teamId: membership.teamId, ...issueScope({
      userId, role: membership.role, teamId: membership.teamId,
      guestProjectIds: membership.guestProjectIds, isPrivate: membership.team.isPrivate,
    }) },
    select: { number: true },
  });
  return issue && (membership.teamId !== sourceId || issue.number !== number)
    ? { teamSlug: membership.team.slug, number: issue.number }
    : null;
}
