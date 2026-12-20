import type {
  Estimate,
  IssueStatus,
  Priority,
} from "@/lib/generated/prisma/client";

import { lifecycleStamps } from "@/lib/cycle-stats";
import { prisma } from "@/lib/db";
import { AuthError, ConflictError } from "@/lib/errors";

/**
 * Everything an import knows about one issue, exactly as the source recorded it. Unlike
 * `createIssue` (`lib/services/issues.ts`) this writes what it is given — the number, who
 * created it and when — and nothing else happens: no triage rule, estimate check,
 * notification, domain event or automation. An import replays history; it must not announce
 * every row as new work (ADR 0022).
 */
export type ImportedIssueInput = {
  /** The issue's number in the source, kept so an old `KEY-123` link opens the same issue. */
  number: number;
  source?: {
    workspaceId: string;
    source: string;
    identifier: string;
    uuid?: string;
  };
  history?: {
    sourceId: string;
    stateId?: string | null;
    name: string;
    type: string;
    startedAt: Date;
    endedAt: Date | null;
  }[];
  subscriberIds?: string[];
  inlineFiles?: (import("@/lib/import/inline-media").ImportedMedia & {
    createdById: string;
    inline: boolean;
  })[];
  title: string;
  description?: string | null;
  status: IssueStatus;
  priority?: Priority;
  estimate?: Estimate;
  dueDate?: Date | null;
  startDate?: Date | null;
  assigneeId?: string | null;
  cycleId?: string | null;
  projectId?: string | null;
  milestoneId?: string | null;
  /** The team's state that matches the source's; the caller pairs it with `status`. */
  workflowStatusId?: string | null;
  parentId?: string | null;
  labelIds?: string[];
  /** A user of this workspace: the source's creator when they are a member, else the importer. */
  creatorId: string;
  /** Who created it in the source, when they are not a user here; null otherwise. */
  externalCreator?: string | null;
  /** The identity that name belongs to, when the import recorded one. */
  externalCreatorId?: string | null;
  createdAt?: Date | null;
  updatedAt?: Date | null;
  startedAt?: Date | null;
  completedAt?: Date | null;
  canceledAt?: Date | null;
  /** When the issue was archived where it came from; an archived issue arrives archived. */
  archivedAt?: Date | null;
  /** `null` keeps a backlog issue out of triage; left out, it follows `createIssue`'s rule. */
  triageAt?: Date | null;
  /**
   * An admin decided the source's version stands over a local edit. Without it, an issue somebody
   * edited here is never touched by an import.
   */
  overwriteLocallyEdited?: boolean;
};

/**
 * Creates one issue for an import, with the source's number, creator and dates. Throws a
 * `ConflictError` (409) when the team already uses that number, and writes nothing then. The
 * team's counter moves past the imported number, so the next new issue cannot collide with it.
 */
export async function createImportedIssue(
  teamId: string,
  input: ImportedIssueInput,
) {
  return writeImportedIssue(teamId, input, input.number);
}

export function createUnnumberedImport(
  teamId: string,
  input: Omit<ImportedIssueInput, "number">,
) {
  return writeImportedIssue(teamId, input, null);
}

async function writeImportedIssue(
  teamId: string,
  input: Omit<ImportedIssueInput, "number">,
  requested: number | null,
) {
  if (
    requested !== null &&
    (!Number.isSafeInteger(requested) ||
      requested <= 0 ||
      requested > 2147483647)
  ) {
    throw new AuthError(
      "An imported issue needs a positive number",
      "BAD_REQUEST",
      400,
    );
  }
  const status = input.status;
  const createdAt = input.createdAt ?? new Date();
  // The dates the source recorded win. A finished issue with no recorded dates is stamped at
  // its creation time, which is what `createIssue` does for an issue created already finished.
  const stamps =
    input.startedAt || input.completedAt || input.canceledAt
      ? {
          startedAt: input.startedAt ?? null,
          completedAt: input.completedAt ?? null,
          canceledAt: input.canceledAt ?? null,
        }
      : {
          startedAt: null,
          completedAt: null,
          canceledAt: null,
          ...lifecycleStamps(
            "BACKLOG",
            status,
            { startedAt: null, completedAt: null, canceledAt: null },
            createdAt,
          ),
        };
  const triageAt =
    input.triageAt !== undefined
      ? input.triageAt
      : status === "BACKLOG"
        ? createdAt
        : null;

  return prisma.$transaction(
    async (tx) => {
      const number =
        requested ??
        (
          await tx.team.update({
            where: { id: teamId },
            data: { issueCounter: { increment: 1 } },
            select: { issueCounter: true },
          })
        ).issueCounter;
      const taken = await tx.issue.findUnique({
        where: { teamId_number: { teamId, number } },
        select: { id: true, title: true },
      });

      if (taken) {
        throw new ConflictError(
          `Issue number ${number} is already used by "${taken.title}"`,
          taken,
        );
      }
      const maxOrder = await tx.issue.aggregate({
        where: { teamId, status },
        _max: { order: true },
      });
      const created = await tx.issue.create({
        data: {
          teamId,
          number,
          ...(input.inlineFiles?.length
            ? { attachments: { create: input.inlineFiles } }
            : {}),
          title: input.title,
          description: input.description ?? "",
          status,
          priority: input.priority ?? "NONE",
          estimate: input.estimate ?? "NONE",
          dueDate: input.dueDate ?? null,
          startDate: input.startDate ?? null,
          assigneeId: input.assigneeId ?? null,
          cycleId: input.cycleId ?? null,
          projectId: input.projectId ?? null,
          milestoneId: input.milestoneId ?? null,
          workflowStatusId: input.workflowStatusId ?? null,
          parentId: input.parentId ?? null,
          creatorId: input.creatorId,
          externalCreator: input.externalCreator ?? null,
          externalCreatorId: input.externalCreatorId ?? null,
          createdAt,
          ...(input.updatedAt ? { updatedAt: input.updatedAt } : {}),
          ...stamps,
          triageAt,
          archivedAt: input.archivedAt ?? null,
          order: (maxOrder._max.order ?? 0) + 1,
          revision: 0,
          labels: input.labelIds?.length
            ? { create: input.labelIds.map((labelId) => ({ labelId })) }
            : undefined,
        },
        include: { labels: { include: { label: true } } },
      });

      if (input.history?.length)
        await tx.issueStateHistory.createMany({
          data: input.history.map((span) => ({ ...span, issueId: created.id })),
          skipDuplicates: true,
        });
      if (input.subscriberIds?.length)
        await tx.issueSubscription.createMany({
          data: input.subscriberIds.map((userId) => ({
            issueId: created.id,
            userId,
          })),
          skipDuplicates: true,
        });

      // Record identity in the same transaction. A worker may die before child processing.
      if (input.source) {
        const { workspaceId, source, identifier, uuid } = input.source;

        for (const [resourceType, sourceId] of [
          ["issue", identifier],
          ["issueUuid", uuid],
        ]) {
          if (!sourceId || !resourceType) continue;
          await tx.sourceMapping.create({
            data: {
              workspaceId,
              source,
              resourceType,
              sourceId,
              targetId: created.id,
              sourceUpdatedAt: input.updatedAt,
            },
          });
        }
      } else if (!input.externalCreator) {
        await tx.issueSubscription.create({
          data: { issueId: created.id, userId: input.creatorId },
        });
      }
      // New issues keep counting after the highest imported number.
      if (requested !== null)
        await tx.$executeRaw`UPDATE "Team" SET "issueCounter" = GREATEST("issueCounter", ${number}) WHERE "id" = ${teamId}`;

      return created;
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}

/**
 * Brings an imported issue up to date with its source, for the delta of a migration (2.14).
 * The issue keeps its number and who made it, and the source's dates win as they did at
 * creation. Nothing fires: this is a migration reading its source again, not an edit.
 */
export async function updateImportedIssue(
  issueId: string,
  input: Omit<
    Parameters<typeof createImportedIssue>[1],
    "number" | "creatorId"
  >,
) {
  const status = input.status;

  return prisma.$transaction(
    async (tx) => {
      const issue = await tx.issue.findUnique({
        where: { id: issueId },
        select: { createdAt: true },
      });

      if (!issue) throw new AuthError("Issue not found", "NOT_FOUND", 404);

      const createdAt = issue.createdAt;
      const stamps =
        input.startedAt || input.completedAt || input.canceledAt
          ? {
              startedAt: input.startedAt ?? null,
              completedAt: input.completedAt ?? null,
              canceledAt: input.canceledAt ?? null,
            }
          : {
              startedAt: null,
              completedAt: null,
              canceledAt: null,
              ...lifecycleStamps(
                "BACKLOG",
                status,
                { startedAt: null, completedAt: null, canceledAt: null },
                createdAt,
              ),
            };
      const triageAt =
        input.triageAt !== undefined
          ? input.triageAt
          : status === "BACKLOG"
            ? createdAt
            : null;

      if (input.history?.length)
        await tx.$executeRaw`SET LOCAL verk.replaying_history = 'on'`;
      // The labels are what the source has now, not what it had and what it has now together.
      await tx.issueLabel.deleteMany({ where: { issueId } });
      await tx.issue.update({
        where: {
          id: issueId,
          // Only an untouched issue is refreshed, unless an admin chose the source's version.
          ...(input.overwriteLocallyEdited ? {} : { revision: 0 }),
        },
        data: {
          // Overwritten by decision, the row equals the source again, so it is untouched again.
          ...(input.overwriteLocallyEdited ? { revision: 0 } : {}),
          ...(input.inlineFiles?.length
            ? { attachments: { create: input.inlineFiles } }
            : {}),
          title: input.title,
          description: input.description ?? "",
          status,
          priority: input.priority ?? "NONE",
          estimate: input.estimate ?? "NONE",
          dueDate: input.dueDate ?? null,
          assigneeId: input.assigneeId ?? null,
          cycleId: input.cycleId ?? null,
          projectId: input.projectId ?? null,
          milestoneId: input.milestoneId ?? null,
          workflowStatusId: input.workflowStatusId ?? null,
          updatedAt: input.updatedAt ?? new Date(),
          ...stamps,
          triageAt,
          archivedAt: input.archivedAt ?? null,
          ...(input.labelIds?.length
            ? {
                labels: {
                  create: input.labelIds.map((labelId) => ({ labelId })),
                },
              }
            : {}),
        },
      });
      if (input.history?.length) {
        const prior = new Map(
          (await tx.issueStateHistory.findMany({ where: { issueId } })).map(
            (span) => [span.sourceId, span],
          ),
        );
        for (const { sourceId, ...data } of input.history) {
          const current = prior.get(sourceId);
          if (!current)
            await tx.issueStateHistory.create({
              data: { ...data, issueId, sourceId },
            });
          else if (
            current.name !== data.name ||
            current.type !== data.type ||
            current.stateId !== data.stateId ||
            +current.startedAt !== +data.startedAt ||
            current.endedAt?.getTime() !== data.endedAt?.getTime()
          )
            await tx.issueStateHistory.update({
              where: { id: current.id },
              data,
            });
        }
      }
      if (input.subscriberIds?.length)
        await tx.issueSubscription.createMany({
          data: input.subscriberIds.map((userId) => ({ issueId, userId })),
          skipDuplicates: true,
        });
    },
    { maxWait: 10_000, timeout: 20_000 },
  );
}
