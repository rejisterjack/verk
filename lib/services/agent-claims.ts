import type { IssueStatus } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { emitDomainEvent } from "@/lib/services/domain-events";
import {
  canAct,
  cleanNote,
  decideClaim,
  effectiveState,
  leaseEnd,
  MAX_CLAIMS_PER_AGENT,
} from "@/lib/agent-claims";
import { canSeeIssue } from "@/lib/services/guest-scope";
import { addComment } from "@/lib/services/comments";
import { updateIssue } from "@/lib/services/issues";

async function findIssue(teamId: string, userId: string, issueId: string) {
  const issue = await prisma.issue.findFirst({
    where: { id: issueId, teamId, archivedAt: null },
    select: {
      id: true,
      number: true,
      status: true,
      assigneeId: true,
      projectId: true,
    },
  });

  if (!issue || !(await canSeeIssue(teamId, userId, issue))) {
    throw new AuthError("Issue not found", "NOT_FOUND", 404);
  }

  return issue;
}

/**
 * Take a lease on an issue. The write is a compare-and-set on the row we just read, so two agents
 * racing for the same issue can't both win: the loser gets 409.
 *
 * The claim is atomic with its context: the snapshot is built and persisted FIRST (before any
 * write), the claim row links it in the same CAS write, and if the issue-assignment step fails
 * the claim is rolled back and the assignment restored — no successful claim is ever returned
 * without a usable context snapshot, and no snapshot is left orphaned by a lost race.
 */
export async function claimIssue(
  teamId: string,
  agentUserId: string,
  issueId: string,
  opts: { leaseMinutes?: number; role: "GUEST" | "MEMBER" | "ADMIN" | "OWNER" },
) {
  const issue = await findIssue(teamId, agentUserId, issueId);

  if (issue.status === "DONE" || issue.status === "CANCELLED") {
    throw new AuthError("That issue is already finished", "CONFLICT", 409);
  }
  const existing = await prisma.agentClaim.findUnique({ where: { issueId } });
  const activeForAgent = await prisma.agentClaim.count({
    where: { agentUserId, state: "active", leaseExpiresAt: { gt: new Date() } },
  });
  const decision = decideClaim(existing, agentUserId, activeForAgent);

  if (!decision.ok) {
    throw new AuthError(
      decision.reason === "held"
        ? "Another agent is working on this issue"
        : `An agent can work on up to ${MAX_CLAIMS_PER_AGENT} issues at once`,
      "CONFLICT",
      409,
    );
  }
  const leaseExpiresAt = leaseEnd(opts.leaseMinutes);

  // The claim records the exact context the agent starts from — issue, phase and the
  // document revisions it was handed — so heartbeats can detect drift. Building it first
  // means a context failure leaves the issue and the claim table untouched.
  const { buildIssueContextSnapshot } =
    await import("@/lib/services/agent-context");
  const pack = await buildIssueContextSnapshot(
    issueId,
    { type: "user", userId: agentUserId },
    { createdById: agentUserId, agentClaimIssueId: issueId },
  );

  try {
    if (!existing) {
      await prisma.agentClaim.create({
        data: {
          issueId,
          teamId,
          agentUserId,
          leaseExpiresAt,
          contextSnapshotId: pack.snapshotId,
        },
      });
    } else {
      // Only replace the row we read: if someone else changed it meanwhile, count is 0.
      const swapped = await prisma.agentClaim.updateMany({
        where: { issueId, updatedAt: existing.updatedAt },
        data: {
          agentUserId,
          state: "active",
          leaseExpiresAt,
          note: "",
          resultUrl: "",
          contextSnapshotId: pack.snapshotId,
          ...(decision.takeOver ? { claimedAt: new Date() } : {}),
        },
      });

      if (swapped.count !== 1) {
        throw new AuthError(
          "Another agent just took this issue",
          "CONFLICT",
          409,
        );
      }
    }
  } catch (error) {
    // Lost the race (or the write failed): the snapshot is orphaned — remove it.
    await prisma.contextSnapshot
      .deleteMany({
        where: { id: pack.snapshotId, agentClaimIssueId: issueId },
      })
      .catch(() => {});
    throw error;
  }

  // The agent becomes the assignee and the issue starts, like a person picking it up.
  try {
    await updateIssue(
      teamId,
      issueId,
      {
        assigneeId: agentUserId,
        ...(issue.status === "BACKLOG" || issue.status === "TODO"
          ? { status: "IN_PROGRESS" }
          : {}),
      },
      opts.role,
      agentUserId,
    );
  } catch (error) {
    // Compensation: the lease must never outlive its assignment. Undo the claim write
    // and put the issue back exactly as it was.
    logger.warn(
      "agent.claim.compensated",
      { issueId, teamId, agentUserId },
      error,
    );
    await compensateClaim(
      issueId,
      teamId,
      existing,
      issue.assigneeId,
      issue.status,
      agentUserId,
    );
    throw error;
  }

  return {
    issueId,
    number: issue.number,
    leaseExpiresAt,
    context: {
      snapshotId: pack.snapshotId,
      uri: `verk://context/${pack.snapshotId}`,
      hash: pack.contentHash,
      tokenEstimate: pack.tokenEstimate,
      tokenBudget: pack.tokenBudget,
      readinessWarnings:
        pack.tokenEstimate > pack.tokenBudget
          ? [
              "Required context exceeds the token budget; pack includes the full manifest",
            ]
          : [],
    },
  };
}

/**
 * Best-effort rollback of a claim whose follow-up failed. A freshly created claim row is
 * deleted; a takeover restores the previous row's fields. The issue's assignment/status is
 * restored only while it still points at this agent, so a concurrent legitimate change is
 * never clobbered. Direct writes on purpose — compensation must not emit domain events.
 */
async function compensateClaim(
  issueId: string,
  teamId: string,
  previous: {
    agentUserId: string;
    state: string;
    leaseExpiresAt: Date;
    note: string;
    resultUrl: string;
    contextSnapshotId: string | null;
    claimedAt: Date;
  } | null,
  priorAssigneeId: string | null,
  priorStatus: IssueStatus,
  agentUserId: string,
) {
  try {
    if (!previous) {
      await prisma.agentClaim.deleteMany({ where: { issueId } });
    } else {
      await prisma.agentClaim.updateMany({
        where: { issueId },
        data: {
          agentUserId: previous.agentUserId,
          state: previous.state,
          leaseExpiresAt: previous.leaseExpiresAt,
          note: previous.note,
          resultUrl: previous.resultUrl,
          contextSnapshotId: previous.contextSnapshotId,
          claimedAt: previous.claimedAt,
        },
      });
    }
    // Restore the assignment only while the issue still points at this agent: if the
    // write never landed (or someone else moved it legitimately) there is nothing to undo.
    await prisma.issue.updateMany({
      where: { id: issueId, assigneeId: agentUserId },
      data: { assigneeId: priorAssigneeId, status: priorStatus },
    });
  } catch (error) {
    logger.error("agent.claim.compensation_failed", { issueId }, error);
  }
  // Auditable compensation: the lease rollback is a fact other systems care about.
  void emitDomainEvent(
    {
      teamId,
      type: "agent.claim.compensated",
      actorId: agentUserId,
      resourceType: "issue",
      resourceId: issueId,
      payload: { reason: "assignment_failed" },
    },
    { bestEffort: true },
  ).catch(() => undefined);
}

type StructuredResult = {
  summary: string;
  changedFiles: string[];
  tests: string[];
  evidence: string[];
  risks: string[];
  docUpdates: string[];
  reviewRequired: boolean;
};

/** Validates and clips the structured result an agent reports back. */
export function cleanStructuredResult(value: unknown): StructuredResult | null {
  if (!value || typeof value !== "object") return null;
  const input = value as Record<string, unknown>;
  const list = (field: unknown, max: number) =>
    Array.isArray(field)
      ? field
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.slice(0, 500))
          .slice(0, max)
      : [];

  return {
    summary:
      typeof input.summary === "string" ? input.summary.slice(0, 2000) : "",
    changedFiles: list(input.changedFiles, 50),
    tests: list(input.tests, 50),
    evidence: list(input.evidence, 50),
    risks: list(input.risks, 50),
    docUpdates: list(input.docUpdates, 50),
    reviewRequired: input.reviewRequired === true,
  };
}

async function ownClaim(issueId: string, agentUserId: string) {
  const claim = await prisma.agentClaim.findUnique({ where: { issueId } });

  if (!canAct(claim, agentUserId)) {
    throw new AuthError(
      "You do not hold a live claim on this issue",
      "CONFLICT",
      409,
    );
  }

  return claim!;
}

/** Keep the lease alive (and optionally leave a progress note). */
export async function heartbeat(
  teamId: string,
  agentUserId: string,
  issueId: string,
  input: { leaseMinutes?: number; note?: unknown },
) {
  await findIssue(teamId, agentUserId, issueId);
  const claim = await ownClaim(issueId, agentUserId);
  const note = cleanNote(input.note);
  const leaseExpiresAt = leaseEnd(input.leaseMinutes);

  await prisma.agentClaim.update({
    where: { issueId },
    data: { leaseExpiresAt, ...(note ? { note } : {}) },
  });

  // Heartbeats answer "did my context change?" — agents refresh only moved sources.
  let context: {
    snapshotId: string;
    contextChanged: boolean;
    changed: unknown[];
    deltaUri: string | null;
  } | null = null;

  if (claim.contextSnapshotId) {
    const { contextDelta } = await import("@/lib/services/agent-context");

    // The heartbeat already proved the caller holds this claim, so the delta is
    // authorized as the claim holder (the snapshot's creator).
    context = await contextDelta(claim.contextSnapshotId, {
      type: "user",
      userId: agentUserId,
    }).catch(() => null);
  }

  return { leaseExpiresAt, context };
}

/**
 * Finish: `completed` marks the issue done (or leaves it for review, see `markDone`), `failed`
 * leaves it open with the reason as a comment. Either way a comment records what the agent said.
 */
export async function reportResult(
  teamId: string,
  agentUserId: string,
  issueId: string,
  input: {
    outcome: unknown;
    note?: unknown;
    resultUrl?: unknown;
    markDone?: boolean;
    role: "GUEST" | "MEMBER" | "ADMIN" | "OWNER";
    /** Structured result: summary, changedFiles, tests, evidence, risks, docUpdates, reviewRequired. */
    result?: unknown;
  },
) {
  await findIssue(teamId, agentUserId, issueId);
  await ownClaim(issueId, agentUserId);
  if (input.outcome !== "completed" && input.outcome !== "failed") {
    throw new AuthError(
      'outcome must be "completed" or "failed"',
      "BAD_REQUEST",
      400,
    );
  }
  const note = cleanNote(input.note);
  const resultUrl =
    typeof input.resultUrl === "string" && /^https?:\/\//i.test(input.resultUrl)
      ? input.resultUrl.slice(0, 500)
      : "";
  const structured = cleanStructuredResult(input.result);

  await prisma.agentClaim.update({
    where: { issueId },
    data: {
      state: input.outcome,
      note,
      resultUrl,
      ...(structured ? { result: structured } : {}),
    },
  });
  const lines = [
    input.outcome === "completed"
      ? "Agent finished this issue."
      : "Agent could not finish this issue.",
    note,
    resultUrl ? `Result: ${resultUrl}` : "",
    structured?.summary ? `Summary: ${structured.summary}` : "",
    structured?.reviewRequired ? "⚠ Human review required." : "",
  ].filter(Boolean);

  await addComment(teamId, issueId, agentUserId, { body: lines.join("\n\n") });
  if (input.outcome === "completed" && input.markDone) {
    await updateIssue(
      teamId,
      issueId,
      { status: "DONE" },
      input.role,
      agentUserId,
    );
  }
  if (input.outcome === "failed") {
    // Hand it back: nobody holds it, so another agent or a person can pick it up.
    await updateIssue(
      teamId,
      issueId,
      { assigneeId: null, status: "TODO" },
      input.role,
      agentUserId,
    );
  }

  return { ok: true as const };
}

/** Let go without finishing. */
export async function releaseClaim(
  teamId: string,
  agentUserId: string,
  issueId: string,
  role: "GUEST" | "MEMBER" | "ADMIN" | "OWNER",
) {
  await findIssue(teamId, agentUserId, issueId);
  await ownClaim(issueId, agentUserId);
  await prisma.agentClaim.update({
    where: { issueId },
    data: { state: "released" },
  });
  await updateIssue(
    teamId,
    issueId,
    { assigneeId: null, status: "TODO" },
    role,
    agentUserId,
  );

  return { ok: true as const };
}

/** Claims in a team with their live state, for the Agents page. */
export async function listClaims(teamId: string) {
  const rows = await prisma.agentClaim.findMany({
    where: { teamId },
    orderBy: { updatedAt: "desc" },
    take: 100,
    include: {
      issue: { select: { number: true, title: true, status: true } },
      agent: { select: { id: true, name: true, email: true } },
    },
  });

  return rows.map((row) => ({
    issueId: row.issueId,
    number: row.issue.number,
    title: row.issue.title,
    issueStatus: row.issue.status,
    agent: row.agent.name ?? row.agent.email,
    state: effectiveState(row),
    leaseExpiresAt: row.leaseExpiresAt,
    note: row.note,
    resultUrl: row.resultUrl,
    contextSnapshotId: row.contextSnapshotId,
    claimedAt: row.claimedAt,
  }));
}

/** An admin frees an issue whose agent is stuck. */
export async function forceRelease(teamId: string, issueId: string) {
  const claim = await prisma.agentClaim.findFirst({
    where: { issueId, teamId },
  });

  if (!claim) throw new AuthError("No claim on that issue", "NOT_FOUND", 404);
  await prisma.agentClaim.update({
    where: { issueId },
    data: { state: "released" },
  });
}
