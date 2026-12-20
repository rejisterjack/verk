import { prisma } from "@/lib/db";

/**
 * What names a record where it came from: the system, the workspace it was imported into, the
 * kind of record and its id there. Nothing about a run: a crosswalk outlives every run, so a
 * later import finds what an earlier one made without that run still being kept.
 */
export type CrosswalkKey = {
  workspaceId: string;
  source: string;
  resourceType: string;
  sourceId: string;
};

/** The key for a source record, or null when the run has no workspace or the source names it by nothing. */
export function crosswalkKey(
  run: { workspaceId: string | null; source: string },
  resourceType: string,
  sourceId: string | null | undefined,
): CrosswalkKey | null {
  const scope = scopeOf(run, resourceType);

  return scope && sourceId ? { ...scope, sourceId } : null;
}

/** The part of a key that every record of one kind from one source in one workspace shares. */
function scopeOf(
  run: { workspaceId: string | null; source: string },
  resourceType: string,
) {
  return run.workspaceId
    ? { workspaceId: run.workspaceId, source: run.source, resourceType }
    : null;
}

const where = (key: CrosswalkKey) => ({
  workspaceId: key.workspaceId,
  source: key.source,
  resourceType: key.resourceType,
  sourceId: key.sourceId,
});

/**
 * Whether what a mapping points at still exists. A kind not listed here is taken at its word.
 */
async function targetExists(resourceType: string, targetId: string) {
  switch (resourceType) {
    case "template":
      return Boolean(
        await prisma.issueTemplate.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "view":
      return Boolean(
        await prisma.savedView.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "initiative":
      return Boolean(
        await prisma.initiative.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "milestone":
      return Boolean(
        await prisma.milestone.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "document":
      return Boolean(
        await prisma.document.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "attachment":
      return Boolean(
        await prisma.issueLink.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "file":
      return Boolean(
        await prisma.attachment.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "label":
      return Boolean(
        await prisma.label.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "state":
      return Boolean(
        await prisma.workflowStatus.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "user":
      return Boolean(
        await prisma.user.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "issueUuid":
    case "issue":
      return Boolean(
        await prisma.issue.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "project":
      return Boolean(
        await prisma.project.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "cycle":
      return Boolean(
        await prisma.cycle.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    case "comment":
      return Boolean(
        await prisma.comment.findUnique({
          where: { id: targetId },
          select: { id: true },
        }),
      );
    default:
      return true;
  }
}

/**
 * What a source record became, in any run of its workspace; null when nothing imported it, or
 * when what it imported has since been deleted (that mapping is dropped, never returned).
 */
export async function crosswalkTarget(
  key: CrosswalkKey | null,
): Promise<string | null> {
  if (!key) return null;

  const row = await prisma.sourceMapping.findUnique({
    where: { workspaceId_source_resourceType_sourceId: where(key) },
    select: { id: true, targetId: true },
  });

  if (!row) return null;

  if (await targetExists(key.resourceType, row.targetId)) return row.targetId;

  // The destination is gone. The mapping goes with it, and the former destination stays
  // on record, so a link that no longer resolves can still be explained.
  await prisma.$transaction(async (tx) => {
    const gone = await tx.sourceMapping.deleteMany({
      where: { id: row.id, targetId: row.targetId },
    });

    if (gone.count)
      await tx.sourceMappingAlias.create({
        data: { ...key, formerTargetId: row.targetId },
      });
  });

  return null;
}

/**
 * Where a source record used to point, newest first. A re-pointed or a dropped destination
 * leaves one row each; the current destination is `crosswalkTarget`.
 */
export async function crosswalkAliases(key: CrosswalkKey | null, take = 20) {
  if (!key) return [];

  return prisma.sourceMappingAlias.findMany({
    where: where(key),
    orderBy: { supersededAt: "desc" },
    take: Math.min(100, Math.max(1, take)),
    select: { formerTargetId: true, supersededAt: true },
  });
}

/**
 * Keeps what a source record became. What was recorded first stands while its destination
 * exists; once that destination is gone the record is re-pointed and the alias is kept.
 */
export async function rememberCrosswalk(
  key: CrosswalkKey | null,
  targetId: string,
  /** When the source record last changed, as the import read it. */
  sourceUpdatedAt?: Date | null,
): Promise<void> {
  if (!key) return;

  const row = await prisma.sourceMapping.upsert({
    where: { workspaceId_source_resourceType_sourceId: where(key) },
    create: { ...key, targetId, sourceUpdatedAt: sourceUpdatedAt ?? null },
    update: {},
    select: { id: true, targetId: true, sourceUpdatedAt: true },
  });
  if (row.targetId !== targetId) {
    if (await targetExists(key.resourceType, row.targetId))
      throw new Error("Source record is already linked to another destination");
    await prisma.$transaction([
      prisma.sourceMappingAlias.create({
        data: { ...key, formerTargetId: row.targetId },
      }),
      prisma.sourceMapping.update({
        where: { id: row.id },
        data: { targetId, sourceUpdatedAt: sourceUpdatedAt ?? null },
      }),
    ]);
    return;
  }
  if (
    sourceUpdatedAt &&
    (!row.sourceUpdatedAt || row.sourceUpdatedAt < sourceUpdatedAt)
  ) {
    await prisma.sourceMapping.updateMany({
      where: {
        id: row.id,
        targetId,
        OR: [
          { sourceUpdatedAt: null },
          { sourceUpdatedAt: { lt: sourceUpdatedAt } },
        ],
      },
      data: { sourceUpdatedAt },
    });
  }
}

/**
 * The crosswalk's entries for one kind of record, as the import last saw them: what each became
 * and when the source last changed it. With `sourceIds`, only those; without, every one. An
 * entry whose target was deleted is dropped on the way, as `crosswalkTarget` drops one.
 */
export async function crosswalkEntries(
  run: { workspaceId: string | null; source: string },
  resourceType: string,
  sourceIds?: string[],
): Promise<Map<string, { targetId: string; sourceUpdatedAt: Date | null }>> {
  const found = new Map<
    string,
    { targetId: string; sourceUpdatedAt: Date | null }
  >();
  const scope = scopeOf(run, resourceType);

  if (!scope || sourceIds?.length === 0) return found;

  const rows = await prisma.sourceMapping.findMany({
    where: {
      ...scope,
      ...(sourceIds?.length ? { sourceId: { in: sourceIds } } : {}),
    },
    select: { id: true, sourceId: true, targetId: true, sourceUpdatedAt: true },
  });

  for (const row of rows) {
    if (await targetExists(resourceType, row.targetId)) {
      found.set(row.sourceId, {
        targetId: row.targetId,
        sourceUpdatedAt: row.sourceUpdatedAt,
      });
    } else {
      await prisma.sourceMapping.deleteMany({
        where: { id: row.id, targetId: row.targetId },
      });
    }
  }

  return found;
}

/** The source ids of every entry of one kind whose id begins with `prefix`, unread otherwise. */
export async function crosswalkSourceIds(
  run: { workspaceId: string | null; source: string },
  resourceType: string,
  prefix: string,
): Promise<string[]> {
  const scope = scopeOf(run, resourceType);

  if (!scope) return [];

  const rows = await prisma.sourceMapping.findMany({
    where: { ...scope, sourceId: { startsWith: prefix } },
    select: { sourceId: true },
  });

  return rows.map((row) => row.sourceId);
}

/**
 * What several source records of one kind became, as source id → target id. A mapping whose
 * target was deleted is dropped on the way, as `crosswalkTarget` drops one.
 */
export async function crosswalkTargets(
  run: { workspaceId: string | null; source: string },
  resourceType: string,
  sourceIds: string[],
): Promise<Map<string, string>> {
  const found = new Map<string, string>();
  const scope = scopeOf(run, resourceType);

  if (!scope || !sourceIds.length) return found;

  const rows = await prisma.sourceMapping.findMany({
    where: { ...scope, sourceId: { in: sourceIds } },
    select: { id: true, sourceId: true, targetId: true },
  });

  for (const row of rows) {
    if (await targetExists(resourceType, row.targetId)) {
      found.set(row.sourceId, row.targetId);
    } else {
      await prisma.sourceMapping.deleteMany({
        where: { id: row.id, targetId: row.targetId },
      });
    }
  }

  return found;
}

/** Keeps what several source records became, each once. */
export async function rememberCrosswalkMany(
  run: { workspaceId: string | null; source: string },
  resourceType: string,
  pairs: { sourceId: string; targetId: string }[],
): Promise<void> {
  const scope = scopeOf(run, resourceType);

  if (!scope || !pairs.length) return;

  await prisma.sourceMapping.createMany({
    data: pairs.map((pair) => ({
      ...scope,
      sourceId: pair.sourceId,
      targetId: pair.targetId,
    })),
    skipDuplicates: true,
  });
}
