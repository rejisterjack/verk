import type {
  Role,
  Prisma,
  DeliveryStage,
  Release,
  DomainEvent,
  ReleaseNote,
} from "@/lib/generated/prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/roles";
import { logger } from "@/lib/logger";
import { findMentions } from "@/lib/github-events";
import { issueKeyFor } from "@/lib/team-key";
import { discussionScope } from "./guest-scope";
import { dispatchDomainEvent } from "./event-handlers";
import { recordDomainEvent } from "./domain-events";

type Tx = Prisma.TransactionClient;
export type ReleaseActor = {
  userId: string;
  role: Role;
  serviceAccount?: unknown;
};
const bad = (message: string): never => {
  throw new AuthError(message, "BAD_REQUEST", 400);
};
const missing = (what: string): never => {
  throw new AuthError(what + " not found", "NOT_FOUND", 404);
};
const stale = (): never => {
  throw new AuthError(
    "The release changed. Refresh and try again.",
    "CONFLICT",
    409,
  );
};
const id = z.string().trim().min(1).max(150);
const revision = z.number().int().nonnegative().optional();
const date = z.coerce.date().nullish();
const dataSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
    version: z.string().trim().max(120).nullish(),
    description: z.string().max(30000).optional(),
    pipelineId: id.optional(),
    stageId: id.optional(),
    ownerId: id.nullish(),
    commitSha: z
      .string()
      .regex(/^[a-f0-9]{7,64}$/i)
      .transform((v) => v.toLowerCase())
      .nullish(),
    startDate: date,
    targetDate: date,
    archived: z.boolean().optional(),
    revision,
  })
  .strict();
const pipelineSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    type: z.enum(["continuous", "scheduled"]).optional(),
    environment: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .transform((s) => s.toLowerCase())
      .nullish(),
    defaultOwnerId: id.nullish(),
    intervalDays: z.number().int().min(1).max(365).nullish(),
    nextReleaseAt: date,
    autoNotes: z.boolean().optional(),
    production: z.boolean().optional(),
    rollover: z.boolean().optional(),
  })
  .strict();
const noteSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    content: z.string().max(100000).optional(),
    releaseIds: z.array(id).min(1).max(100).optional(),
    rangeFromReleaseId: id.optional(),
    rangeToReleaseId: id.optional(),
    patch: z
      .array(
        z
          .object({
            find: z.string().min(1).max(100000),
            replace: z.string().max(100000),
          })
          .strict(),
      )
      .min(1)
      .max(100)
      .optional(),
    archived: z.boolean().optional(),
    revision,
  })
  .strict();
const pipelineStages = {
  stages: { orderBy: [{ position: "asc" as const }, { id: "asc" as const }] },
};
type Lane = Prisma.PipelineGetPayload<{ include: typeof pipelineStages }>;
type Change = {
  event: DomainEvent;
  snapshot: Release;
  generated?: { event: DomainEvent; snapshot: ReleaseNote };
};
async function dispatchRelease(change: Change) {
  await dispatchDomainEvent(change);
  if (change.generated) await dispatchDomainEvent(change.generated);
}
const stageKinds: DeliveryStage[] = ["planned", "started", "completed"];
const firstStages = ["Planned", "Started", "Released"].map(
  (name, position) => ({ name, position, type: stageKinds[position]! }),
);
export async function ensurePipelines(teamId: string) {
  const rows = await listPipelines(teamId);
  if (rows.length && rows.every((p) => p.stages.length)) return rows;
  await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const existing = await tx.pipeline.findMany({
      where: { teamId },
      include: pipelineStages,
    });
    if (!existing.length)
      existing.push(
        await tx.pipeline.create({
          data: { teamId, name: "Default" },
          include: pipelineStages,
        }),
      );
    for (const lane of existing)
      if (!lane.stages.length)
        await tx.pipelineStage.createMany({
          data: firstStages.map((stage) => ({
            ...stage,
            teamId,
            pipelineId: lane.id,
          })),
          skipDuplicates: true,
        });
  });
  return listPipelines(teamId);
}
export function listPipelines(teamId: string) {
  return prisma.pipeline.findMany({
    where: { teamId },
    include: pipelineStages,
    orderBy: [{ position: "asc" }, { createdAt: "asc" }, { id: "asc" }],
  });
}
export async function createPipeline(teamId: string, name: string) {
  const label = z.string().trim().min(1).max(120).parse(name);
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM "Team" WHERE id=${teamId} FOR UPDATE`;
    const last = await tx.pipeline.aggregate({
      where: { teamId },
      _max: { position: true },
    });
    return tx.pipeline.create({
      data: {
        name: label,
        teamId,
        position: (last._max.position ?? -1) + 1,
        stages: { create: firstStages.map((stage) => ({ ...stage, teamId })) },
      },
    });
  });
}
async function lockedPipeline(tx: Tx, teamId: string, pipelineId: string) {
  await tx.$queryRaw`SELECT id FROM "Pipeline" WHERE id=${pipelineId} AND "teamId"=${teamId} FOR UPDATE`;
  return (
    (await tx.pipeline.findFirst({
      where: { id: pipelineId, teamId },
      include: pipelineStages,
    })) ?? missing("Pipeline")
  );
}
async function checkOwner(tx: Tx, teamId: string, userId?: string | null) {
  if (
    userId &&
    !(await tx.membership.findFirst({
      where: { teamId, userId,role:{not:"GUEST"}, user: { disabled: false } },
      select: { id: true },
    }))
  )
    bad("Select an active team member");
}
export async function configurePipeline(
  teamId: string,
  pipelineId: string,
  input: unknown,
  actor: ReleaseActor,
) {
  assertRole(actor.role, "ADMIN");
  const patch = pipelineSchema.parse(input);
  const result = await prisma.$transaction(async (tx) => {
    const lane = await lockedPipeline(tx, teamId, pipelineId);
    await checkOwner(tx, teamId, patch.defaultOwnerId);
    const type = patch.type ?? lane.type;
    const nextReleaseAt =
      type === "continuous"
        ? null
        : patch.nextReleaseAt === undefined
          ? lane.nextReleaseAt
          : patch.nextReleaseAt;
    const intervalDays =
      type === "continuous"
        ? null
        : patch.intervalDays === undefined
          ? lane.intervalDays
          : patch.intervalDays;
    if (!!nextReleaseAt !== !!intervalDays)
      bad(
        "Provide both the first release date and the interval, or clear both",
      );
    if (
      patch.environment &&
      (await tx.pipeline.count({
        where: {
          teamId,
          environment: patch.environment,
          id: { not: pipelineId },
        },
      }))
    )
      bad("This environment is already mapped to another pipeline");
    const row = await tx.pipeline.update({
      where: { id: pipelineId },
      data: { ...patch, intervalDays, nextReleaseAt },
    });
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        type: "pipeline.updated",
        resourceType: "pipeline",
        resourceId: row.id,
        payload: patch,
      },
      tx,
    );
    return { event, snapshot: row };
  });
  await dispatchDomainEvent(result);
  return result.snapshot;
}
export async function issueAccess(teamId: string, actor: ReleaseActor) {
  const scope = await discussionScope(teamId, actor.userId, actor.role);
  return actor.serviceAccount
    ? { ...scope, visibility: "TEAM" as const }
    : scope;
}
const author = { select: { id: true, name: true, email: true } } as const;
export async function listReleases(
  teamId: string,
  actor: ReleaseActor,
  includeArchived = false,
) {
  const scope = await issueAccess(teamId, actor);
  return prisma.release.findMany({
    where: {
      teamId,
      archivedAt: includeArchived ? undefined : null,
      ...(actor.role === "GUEST" ? { issues: { some: { issue: scope } } } : {}),
    },
    include: {
      pipeline: { select: { id: true, name: true, type: true } },
      stage: true,
      owner: author,
      issues: {
        where: { issue: scope },
        include: {
          issue: {
            select: { id: true, number: true, title: true, status: true },
          },
          stage: true,
        },
      },
    },
    orderBy: [{ targetDate: "asc" }, { createdAt: "desc" }, { id: "asc" }],
  });
}
export async function releaseDetail(
  teamId: string,
  releaseId: string,
  actor: ReleaseActor,
) {
  assertRole(actor.role, "MEMBER");
  const scope = await issueAccess(teamId, actor);
  return (
    (await prisma.release.findFirst({
      where: { id: releaseId, teamId },
      include: {
        owner: author,
        creator: author,
        stage: true,
        pipeline: { include: pipelineStages },
        deliveries:{orderBy:[{occurredAt:"desc"},{id:"desc"}],take:100},
        issues: {
          where: { issue: scope },
          include: {
            issue: {
              select: { id: true, title: true, status: true, number: true },
            },
            stage: true,
          },
        },
        notes: {
          include: {
            note: {
              include: { author, releases: { select: { releaseId: true } } },
            },
          },
        },
        history: {
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          include: { actor: author },
          take: 100,
        },
      },
    })) ?? missing("Release")
  );
}
function stamps(type: DeliveryStage, prior: Release | null, now: Date) {
  return {
    startedAt:
      type === "planned"
        ? null
        : type === "canceled"
          ? (prior?.startedAt ?? null)
          : (prior?.startedAt ?? now),
    completedAt: type === "completed" ? (prior?.completedAt ?? now) : null,
    canceledAt: type === "canceled" ? (prior?.canceledAt ?? now) : null,
  };
}
async function history(
  tx: Tx,
  releaseId: string,
  action: string,
  entries: unknown,
  actorId?: string,
  deliveryId?: string,
) {
  await tx.releaseHistory.create({
    data: {
      releaseId,
      action,
      actorId,
      deliveryId,
      entries: JSON.parse(JSON.stringify(entries)),
    },
  });
}
async function finish(tx: Tx, lane: Lane, row: Release, actorId?: string) {
  let generated: Change["generated"];
  if (
    lane.autoNotes &&
    !(await tx.releaseNoteEntry.count({
      where: { releaseId: row.id, note: { archivedAt: null } },
    }))
  ) {
    const team = await tx.team.findUniqueOrThrow({
      where: { id: lane.teamId },
      select: { key: true, slug: true },
    });
    // A team-wide note must never contain restricted issue titles.
    const items = await tx.issue.findMany({
      where: {
        teamId: lane.teamId,
        visibility: "TEAM",
        archivedAt:null,
        status: "DONE",
        releases: { some: { releaseId: row.id } },
      },
      select: { number: true, title: true },
      orderBy: { number: "asc" },
    });
    const content = items
      .map((i) => "- " + issueKeyFor(team, i.number) + " " + i.title)
      .join("\n");
    if (content) {
      const note = await tx.releaseNote.create({
        data: {
          authorId: actorId,
          pipelineId: lane.id,
          title: row.name,
          content,
          releases: { create: { releaseId: row.id, position: 0 } },
        },
      });
      await history(tx, row.id, "note.generated", { noteId: note.id }, actorId);
      generated = {
        event: await recordDomainEvent(
          {
            teamId: lane.teamId,
            type: "releaseNote.created",
            resourceType: "releaseNote",
            resourceId: note.id,
            actorId,
            payload: { pipelineId: lane.id, releaseId: row.id },
          },
          tx,
        ),
        snapshot: note,
      };
    }
  }
  if (lane.rollover) await rollRelease(tx,lane,row,actorId);
  return generated;
}

async function rollRelease(tx:Tx,lane:Lane,row:Release,actorId?:string) {
    const remaining = await tx.issueRelease.findMany({
      where: {
        releaseId: row.id,
        issue: { teamId:lane.teamId,archivedAt: null, status: { notIn: ["DONE", "CANCELLED"] } },
      },
      select: { issueId: true },
    });
    const next = await tx.release.findFirst({
      where: {
        pipelineId: lane.id,
        archivedAt: null,
        completedAt: null,
        canceledAt: null,
        id:{not:row.id},
        ...(row.targetDate
          ? { OR:[{targetDate:{gt:row.targetDate}},{targetDate:null,createdAt:{gt:row.createdAt}}] }
          : { createdAt: { gt: row.createdAt } }),
      },
      orderBy: [{ targetDate: "asc" }, { createdAt: "asc" }],
    });
    const pending=remaining.length>0 && !next;
    if(pending!==row.rolloverPending) {
      await tx.release.update({where:{id:row.id},data:{rolloverPending:pending}});
      row.rolloverPending=pending;
      if(pending) await history(tx,row.id,"rollover.waiting",{count:remaining.length},actorId);
    }
    if (next && remaining.length) {
        await tx.issueRelease.createMany({
          data: remaining.map((i) => ({
            ...i,
            releaseId: next.id,
            stageId: next.stageId,
          })),
          skipDuplicates: true,
        });
        await tx.issueRelease.deleteMany({
          where: {
            releaseId: row.id,
            issueId: { in: remaining.map((i) => i.issueId) },
          },
        });
        await history(
          tx,
          row.id,
          "rollover.sent",
          { to: next.id, count: remaining.length },
          actorId,
        );
        await history(
          tx,
          next.id,
          "rollover.received",
          { from: row.id, count: remaining.length },
          actorId,
        );
    }
}

type Patch = Partial<z.infer<typeof dataSchema>>;
async function persist(
  tx: Tx,
  lane: Lane,
  previous: Release | null,
  patch: Patch,
  who?: string,
  deliveryKey?: string,
  occurredAt = new Date(),
): Promise<Change> {
  if (patch.revision !== undefined && previous?.revision !== patch.revision)
    stale();
  if(patch.commitSha && previous?.commitSha!==patch.commitSha) {
    if(previous?.deliveryKey?.startsWith("commit:")) bad("A deployment's commit cannot be reassigned");
    if(await tx.release.count({where:{pipelineId:lane.id,commitSha:patch.commitSha,id:previous?{not:previous.id}:undefined}}))
      bad("This commit already identifies a release in this pipeline");
  }
  if(previous?.deliveryKey?.startsWith("commit:") && patch.commitSha===null)
    bad("A deployment's commit cannot be removed");
  const stageId =
    patch.stageId ??
    previous?.stageId ??
    lane.stages.find(
      (s) => s.type === (lane.type === "continuous" ? "completed" : "started"),
    )?.id;
  const stage =
    (stageId ? lane.stages.find((s) => s.id === stageId) : lane.stages[0]) ??
    bad("Select a stage in this pipeline");
  const startDate =
    patch.startDate === undefined ? previous?.startDate : patch.startDate;
  const targetDate =
    patch.targetDate === undefined ? previous?.targetDate : patch.targetDate;
  if (startDate && targetDate && startDate > targetDate)
    bad("The release cannot start after its target date");
  const ownerId =
    patch.ownerId === undefined
      ? previous
        ? previous.ownerId
        : lane.defaultOwnerId
      : patch.ownerId;
  if (!previous || ownerId !== previous.ownerId)
    await checkOwner(tx, lane.teamId, ownerId);
  const data = {
    name: patch.name ?? previous?.name ?? bad("A release name is required"),
    description: patch.description,
    version: patch.version,
    commitSha: patch.commitSha,
    startDate,
    targetDate,
    ownerId,
    stageId: stage.id,
    ...(stage.type!=="completed"?{rolloverPending:false}:{}),
    archivedAt:
      patch.archived === undefined
        ? undefined
        : patch.archived
          ? (previous?.archivedAt ?? new Date())
          : null,
    ...(!previous || patch.stageId
      ? stamps(stage.type, previous, occurredAt)
      : {}),
  };
  const row = previous
    ? await tx.release.update({
        where: { id: previous.id },
        data: { ...data, pipelineId: lane.id, revision: { increment: 1 } },
      })
    : await tx.release.create({
        data: {
          ...data,
          teamId: lane.teamId,
          pipelineId: lane.id,
          creatorId: who,
          deliveryKey,
        },
      });
  const changed = Object.keys(data).filter((k) => {
    const key = k as keyof Release;
    return (
      row[key] !== undefined &&
      String(previous?.[key] ?? "") !== String(row[key] ?? "")
    );
  });
  const entries = Object.fromEntries(
    changed.map((k) => [
      k,
      k === "description"
        ? { edited: true }
        : {
            from: previous?.[k as keyof Release] ?? null,
            to: row[k as keyof Release],
          },
    ]),
  );
  await history(
    tx,
    row.id,
    !previous
      ? "created"
      : patch.archived === true
        ? "archived"
        : patch.archived === false
          ? "restored"
          : "updated",
    entries,
    who,
  );
  if (previous && stage.id !== previous.stageId)
    await tx.issueRelease.updateMany({
      where: { releaseId: row.id, stageId: previous.stageId },
      data: { stageId: stage.id },
    });
  const generated =
    row.completedAt && !previous?.completedAt
      ? await finish(tx, lane, row, who)
      : undefined;
  if(lane.rollover && !row.completedAt && !row.canceledAt && !row.archivedAt){
    const waiting=await tx.release.findMany({
      where:{pipelineId:lane.id,rolloverPending:true,completedAt:{not:null},archivedAt:null},
      orderBy:[{completedAt:"asc"},{id:"asc"}],
    });
    for(const source of waiting) await rollRelease(tx,lane,source,who);
  }
  const event = await recordDomainEvent(
    {
      teamId: row.teamId,
      type: previous ? "release.updated" : "release.created",
      actorId: who,
      resourceType: "release",
      resourceId: row.id,
      payload: {
        name: row.name,
        pipelineId: lane.id,
        stageId: row.stageId,
        revision: row.revision,
        changes: entries,
      },
    },
    tx,
  );
  return { event, snapshot: row, generated };
}
export async function createRelease(
  teamId: string,
  input: unknown,
  actor: ReleaseActor,
) {
  assertRole(actor.role, "MEMBER");
  const patch = dataSchema.parse(input);
  const pipelineId =
    patch.pipelineId ??
    (await ensurePipelines(teamId))[0]?.id ??
    missing("Pipeline");
  const result = await prisma.$transaction(async (tx) =>
    persist(
      tx,
      await lockedPipeline(tx, teamId, pipelineId),
      null,
      patch,
      actor.userId,
    ),
  );
  await dispatchRelease(result);
  return result.snapshot;
}
export async function updateRelease(
  teamId: string,
  releaseId: string,
  input: unknown,
  actor: ReleaseActor,
) {
  assertRole(actor.role, "MEMBER");
  const patch = dataSchema.partial().parse(input);
  const result = await prisma.$transaction(async (tx) => {
    const previous =
      (await tx.release.findFirst({ where: { id: releaseId, teamId } })) ??
      missing("Release");
    const laneId =
      previous.pipelineId ?? patch.pipelineId ?? bad("Select a pipeline");
    if (patch.pipelineId && patch.pipelineId !== laneId)
      bad("A release cannot change pipelines");
    const lane = await lockedPipeline(tx, teamId, laneId);
    const current =
      (await tx.release.findFirst({ where: { id: releaseId, teamId } })) ??
      missing("Release");
    if (current.archivedAt && patch.archived !== false)
      bad("Restore the release before changing it");
    return persist(tx, lane, current, patch, actor.userId);
  });
  await dispatchRelease(result);
  return result.snapshot;
}
export async function deleteRelease(
  teamId: string,
  releaseId: string,
  actor: ReleaseActor,
) {
  assertRole(actor.role, "MEMBER");
  const deleted = await prisma.$transaction(async (tx) => {
    const row =
      (await tx.release.findFirst({ where: { id: releaseId, teamId } })) ??
      missing("Release");
    if (row.pipelineId) await lockedPipeline(tx, teamId, row.pipelineId);
    const linked = await tx.releaseNoteEntry.findMany({
      where: { releaseId },
      select: { noteId: true },
    });
    await tx.release.delete({ where: { id: releaseId } });
    await tx.releaseNote.updateMany({
      where: {
        id: { in: linked.map((l) => l.noteId) },
        releases: { none: {} },
      },
      data: { archivedAt: new Date() },
    });
    return {
      event: await recordDomainEvent(
        {
          teamId,
          actorId: actor.userId,
          resourceType: "release",
          resourceId: releaseId,
          type: "release.deleted",
          payload: { name: row.name },
        },
        tx,
      ),
      snapshot: row,
    };
  });
  await dispatchDomainEvent(deleted);
}
export async function listIssueRelease(
  teamId: string,
  issueId: string,
  actor: ReleaseActor,
) {
  return prisma.issueRelease.findFirst({
    where: {
      issueId,
      issue: await issueAccess(teamId, actor),
      release: { teamId, archivedAt: null },
    },
    select: { releaseId: true, stageId: true },
    orderBy: { release: { createdAt: "desc" } },
  });
}
export async function setIssueRelease(
  teamId: string,
  issueId: string,
  releaseId: string | null,
  stageId: string | null | undefined,
  actor: ReleaseActor,
) {
  assertRole(actor.role, "MEMBER");
  const scope = await issueAccess(teamId, actor);
  const result = await prisma.$transaction(async (tx) => {
    const target = releaseId
      ? ((await tx.release.findFirst({
          where: { teamId, id: releaseId, archivedAt: null },
        })) ?? missing("Release"))
      : null;
    const lane = target?.pipelineId
      ? await lockedPipeline(tx, teamId, target.pipelineId)
      : null;
    await tx.$queryRaw`SELECT id FROM "Issue" WHERE id=${issueId} AND "teamId"=${teamId} FOR UPDATE`;
    if (!(await tx.issue.count({ where: { id: issueId, ...scope } })))
      missing("Issue");
    const current = await tx.issueRelease.findMany({
      where: { issueId, release: { teamId, archivedAt: null } },
    });
    const selected = target
      ? {
          releaseId: target.id,
          stageId: stageId ?? target.stageId ?? lane?.stages[0]?.id ?? null,
        }
      : null;
    if (
      selected?.stageId &&
      !lane?.stages.some((s) => s.id === selected.stageId)
    )
      bad("Select a stage in this pipeline");
    if (
      (!selected && !current.length) ||
      (current.length === 1 &&
        current[0]?.releaseId === selected?.releaseId &&
        current[0]?.stageId === selected?.stageId)
    )
      return { selected };
    await tx.issueRelease.deleteMany({
      where: { issueId, release: { teamId, archivedAt: null } },
    });
    if (selected)
      await tx.issueRelease.create({ data: { issueId, ...selected } });
    for (const item of current)
      if (item.releaseId !== releaseId)
        await history(tx, item.releaseId, "issue.removed", {}, actor.userId);
    if (selected)
      await history(
        tx,
        selected.releaseId,
        current.some((c) => c.releaseId === releaseId)
          ? "issue.stage_changed"
          : "issue.added",
        { stageId: selected.stageId },
        actor.userId,
      );
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        type: "issue.release_changed",
        resourceType: "issue",
        resourceId: issueId,
        payload: { issueId, releaseId, stageId: selected?.stageId ?? null },
      },
      tx,
    );
    return { selected, event };
  });
  if (result.event) await dispatchDomainEvent({ event: result.event });
  return result.selected;
}
export async function saveReleaseNote(
  teamId: string,
  pipelineId: string,
  noteId: string | null,
  input: unknown,
  actor: ReleaseActor,
) {
  assertRole(actor.role, "MEMBER");
  const patch = noteSchema.parse(input);
  const result = await prisma.$transaction(async (tx) => {
    const lane = await lockedPipeline(tx, teamId, pipelineId);
    const previous = noteId
      ? ((await tx.releaseNote.findFirst({
          where: { id: noteId, pipelineId },
          include: { releases: { orderBy: { position: "asc" } } },
        })) ?? missing("Release note"))
      : null;
    if (
      previous &&
      patch.revision !== undefined &&
      patch.revision !== previous.revision
    )
      stale();
    const from = patch.rangeFromReleaseId,
      to = patch.rangeToReleaseId;
    let selection = patch.releaseIds;
    if (from || to) {
      if (!from || !to || selection)
        bad("Choose either a list of releases or both range endpoints");
      const rows = await tx.$queryRaw<{ id: string }[]>`
        WITH dates AS (
          SELECT id, coalesce("completedAt","createdAt") AS at_time FROM "Release"
          WHERE "teamId"=${teamId} AND "pipelineId"=${pipelineId} AND "archivedAt" IS NULL
        )
        SELECT d.id FROM dates d CROSS JOIN dates a CROSS JOIN dates b
        WHERE a.id=${from} AND b.id=${to} AND (
          ((a.at_time,a.id)<=(d.at_time,d.id) AND (d.at_time,d.id)<=(b.at_time,b.id)) OR
          ((b.at_time,b.id)<=(d.at_time,d.id) AND (d.at_time,d.id)<=(a.at_time,a.id)))
        ORDER BY d.at_time,d.id LIMIT 101`;
      if (rows.length > 100) bad("A release note can cover up to 100 releases");
      selection = rows.map((row) => row.id);
    }
    const ids = [
      ...new Set(selection ?? previous?.releases.map((r) => r.releaseId) ?? []),
    ];
    if (lane.type === "scheduled" && ids.length !== 1)
      bad("Scheduled notes cover one release");
    if (
      !ids.length ||
      (await tx.release.count({
        where: { teamId, pipelineId, id: { in: ids } },
      })) !== ids.length
    )
      bad("Select releases from this pipeline");
    const title = patch.title ?? previous?.title ?? "Release notes";
    let content = patch.content ?? previous?.content ?? "";
    if (patch.patch) {
      if (!previous || patch.content !== undefined)
        bad(
          "Use a patch only when editing an existing note without a replacement body",
        );
      for (const { find, replace } of patch.patch) {
        const start = content.indexOf(find);
        if (start < 0 || content.indexOf(find, start + 1) !== -1)
          bad("Each patch must match exactly once");
        content =
          content.slice(0, start) +
          replace +
          content.slice(start + find.length);
        if (content.length > 100000)
          bad("Release note exceeds the content limit");
      }
    }
    if (!content.trim()) bad("Write a release note before saving");
    const data = {
      title,
      content,
      archivedAt:
        patch.archived === undefined
          ? undefined
          : patch.archived
            ? new Date()
            : null,
    };
    const note = previous
      ? await tx.releaseNote.update({
          where: { id: previous.id },
          data: { ...data, revision: { increment: 1 } },
        })
      : await tx.releaseNote.create({
          data: { ...data, pipelineId, authorId: actor.userId },
        });
    if (!previous || selection) {
      await tx.releaseNoteEntry.deleteMany({ where: { noteId: note.id } });
      await tx.releaseNoteEntry.createMany({
        data: ids.map((releaseId, position) => ({
          releaseId,
          noteId: note.id,
          position,
        })),
      });
    }
    for (const id of new Set([
      ...ids,
      ...(previous?.releases.map((r) => r.releaseId) ?? []),
    ]))
      await history(
        tx,
        id,
        previous ? "note.updated" : "note.created",
        {
          noteId: note.id,
          revision: note.revision,
          archived: !!note.archivedAt,
        },
        actor.userId,
      );
    const event = await recordDomainEvent(
      {
        teamId,
        actorId: actor.userId,
        resourceType: "releaseNote",
        resourceId: note.id,
        type: previous ? "releaseNote.updated" : "releaseNote.created",
        payload: { pipelineId, releaseIds: ids, revision: note.revision },
      },
      tx,
    );
    return { event, snapshot: note };
  });
  await dispatchDomainEvent(result);
  return result.snapshot;
}

/** Each due slot and its next deadline commit together. Backfills are bounded per run. */
export async function scheduleReleases(now = new Date()) {
  const due = await prisma.pipeline.findMany({
    where: {
      type: "scheduled",
      nextReleaseAt: { lte: now },
      intervalDays: { gt: 0 },
    },
    orderBy: { nextReleaseAt: "asc" },
    take: 100,
    select: { id: true, teamId: true },
  });
  let created = 0;
  for (const p of due) {
    try {
      const changes = await prisma.$transaction(async (tx) => {
        const lane = await lockedPipeline(tx, p.teamId, p.id);
        if (
          lane.type !== "scheduled" ||
          !lane.intervalDays ||
          !lane.nextReleaseAt ||
          lane.nextReleaseAt > now
        )
          return [];
        const result: Change[] = [];
        let date = lane.nextReleaseAt;
        for (let count = 0; count < 8 && date <= now; count++) {
          const key = "schedule:" + date.toISOString();
          const next = new Date(date.getTime() + lane.intervalDays * 86400000);
          if (
            !(await tx.release.count({
              where: { pipelineId: lane.id, deliveryKey: key },
            }))
          ) {
            result.push(
              await persist(
                tx,
                lane,
                null,
                {
                  name:
                    lane.name.slice(0, 100) +
                    " · " +
                    date.toISOString().slice(0, 10),
                  startDate: date,
                  targetDate: next,
                },
                undefined,
                key,
              ),
            );
          }
          date = next;
        }
        await tx.pipeline.update({
          where: { id: lane.id },
          data: { nextReleaseAt: date },
        });
        return result;
      });
      for (const change of changes) await dispatchRelease(change);
      created += changes.length;
    } catch (error) {
      logger.error("release.schedule.failed", { pipelineId: p.id }, error);
    }
  }
  return created;
}

type Deployment = {
  provider: "github" | "gitlab";
  repo: string;
  environment: string;
  sha: string;
  eventId: string;
  status: string;
  text?: string;
  occurredAt?: string;
};
export async function receiveDeployment(input: Deployment) {
  const environment = input.environment?.trim().toLowerCase();
  if (
    !environment ||
    !input.repo ||
    !input.eventId ||
    !input.sha ||
    !id.safeParse(input.eventId).success ||
    !/^[a-f0-9]{7,64}$/i.test(input.sha)
  )
    return 0;
  const sha = input.sha.toLowerCase();
  const teams = await prisma.team.findMany({
    where:
      input.provider === "github"
        ? { githubRepo: input.repo }
        : { gitlabProject: input.repo },
    select: {
      id: true,
      key: true,
      slug: true,
      keyAliases: { select: { key: true } },
      pipelines: { where: { environment }, select: { id: true } },
    },
  });
  let matched = 0;
  for (const team of teams) {
    const pipelineId = team.pipelines[0]?.id;
    if (!pipelineId) continue;
    const deliveryId = input.provider + ":" + pipelineId + ":" + input.eventId;
    const change = await prisma.$transaction(async (tx) => {
      const lane = await lockedPipeline(tx, team.id, pipelineId);
      if (
        lane.environment !== environment ||
        (await tx.releaseHistory.count({
          where: { deliveryId, release: { pipelineId } },
        }))
      )
        return null;
      const key = "commit:" + sha;
      const candidates = await tx.release.findMany({
        where: {
          pipelineId,
          teamId: team.id,
          OR: [{ commitSha: sha }, { deliveryKey: key }],
        },
        take: 2,
      });
      if (candidates.length > 1) return null;
      const previous = candidates[0] ?? null;
      if (
        previous?.archivedAt ||
        previous?.canceledAt ||
        (!previous && lane.type !== "continuous")
      )
        return null;
      const successful = input.status === "success";
      if (
        !previous &&
        !successful &&
        !["in_progress", "running", "created", "pending", "queued"].includes(
          input.status,
        )
      )
        return null;
      const stage = lane.stages.find(
        (s) => s.type === (successful ? "completed" : "started"),
      );
      if (!stage) bad("Set up the started and completed pipeline stages");
      const when =
        input.occurredAt && Number.isFinite(Date.parse(input.occurredAt))
          ? new Date(input.occurredAt)
          : new Date();
      const numbers = [
        ...new Set(findMentions(input.text ?? "", team).map((m) => m.number)),
      ];
      const issues = numbers.length
        ? await tx.issue.findMany({
            where: {
              teamId: team.id,
              number: { in: numbers },
              archivedAt: null,
            },
            select: { id: true },
          })
        : [];
      const nextStage = previous?.completedAt ? previous.stageId : stage!.id;
      if (previous && issues.length)
        await tx.issueRelease.createMany({
          data: issues.map((i) => ({
            issueId: i.id,
            releaseId: previous.id,
            stageId: nextStage,
          })),
          skipDuplicates: true,
        });
      const change = await persist(
        tx,
        lane,
        previous,
        {
          commitSha: sha,
          name:
            previous?.name ?? lane.name.slice(0, 95) + " · " + sha.slice(0, 12),
          stageId: nextStage ?? undefined,
        },
        undefined,
        key,
        when,
      );
      if (!previous && issues.length) {
        await tx.issueRelease.createMany({
          data: issues.map((i) => ({
            issueId: i.id,
            releaseId: change.snapshot.id,
            stageId: nextStage,
          })),
          skipDuplicates: true,
        });
        if (change.snapshot.completedAt)
          change.generated =
            (await finish(tx, lane, change.snapshot)) ?? change.generated;
      }
      await history(
        tx,
        change.snapshot.id,
        "deployment." + input.status,
        { provider: input.provider, environment, sha, occurredAt: when },
        undefined,
        deliveryId,
      );
      return change;
    });
    if (change) {
      await dispatchRelease(change);
      matched++;
    }
  }
  return matched;
}

/** Move `id` one slot inside `ids`. Returns the new order (unchanged at the edges). */
export function reorderIds(
  ids: string[],
  id: string,
  direction: "up" | "down",
): string[] {
  const index = ids.indexOf(id);

  if (index === -1) return ids;
  const swap = direction === "up" ? index - 1 : index + 1;

  if (swap < 0 || swap >= ids.length) return ids;
  const next = [...ids];

  [next[index], next[swap]] = [next[swap]!, next[index]!];

  return next;
}

export async function listStages(teamId: string, pipelineId: string) {
  return prisma.pipelineStage.findMany({
    where: { teamId, pipelineId },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
}

async function findPipeline(teamId: string, pipelineId: string) {
  const pipeline = await prisma.pipeline.findFirst({
    where: { id: pipelineId, teamId },
  });

  if (!pipeline) throw new AuthError("Pipeline not found", "NOT_FOUND", 404);

  return pipeline;
}

export async function addPipelineStage(
  teamId: string,
  pipelineId: string,
  name: string,
) {
  const label = name.trim();

  if (!label) throw new AuthError("Stage name is required", "BAD_REQUEST", 400);
  await findPipeline(teamId, pipelineId);
  const duplicate = await prisma.pipelineStage.findFirst({
    where: { pipelineId, name: label },
  });

  if (duplicate) {
    throw new AuthError(
      "A stage with that name already exists",
      "CONFLICT",
      409,
    );
  }
  const last = await prisma.pipelineStage.aggregate({
    where: { pipelineId },
    _max: { position: true },
  });

  return prisma.pipelineStage.create({
    data: {
      teamId,
      pipelineId,
      name: label,
      position: (last._max.position ?? -1) + 1,
    },
  });
}

async function findStage(teamId: string, stageId: string) {
  const stage = await prisma.pipelineStage.findFirst({
    where: { id: stageId, teamId },
  });

  if (!stage) throw new AuthError("Stage not found", "NOT_FOUND", 404);

  return stage;
}

export async function renamePipelineStage(
  teamId: string,
  stageId: string,
  name: string,
  kind?: string,
) {
  const label = name.trim();

  if (!label) throw new AuthError("Stage name is required", "BAD_REQUEST", 400);
  const stage = await findStage(teamId, stageId);
  const duplicate = await prisma.pipelineStage.findFirst({
    where: { pipelineId: stage.pipelineId, name: label, NOT: { id: stageId } },
  });

  if (duplicate) {
    throw new AuthError(
      "A stage with that name already exists",
      "CONFLICT",
      409,
    );
  }

  return prisma.pipelineStage.update({
    where: { id: stageId },
    data: {
      name: label,
      type: z
        .enum(["planned", "started", "completed", "canceled"])
        .optional()
        .parse(kind),
    },
  });
}

/** Deleting a stage moves its issues and releases to the first remaining stage. */
export async function deletePipelineStage(teamId: string, stageId: string) {
  const stage = await findStage(teamId, stageId);
  const siblings = await prisma.pipelineStage.findMany({
    where: { pipelineId: stage.pipelineId },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });

  if (siblings.length <= 1) {
    throw new AuthError(
      "A pipeline needs at least one stage",
      "BAD_REQUEST",
      400,
    );
  }
  const fallback = siblings.find((item) => item.id !== stageId)!;

  await prisma.$transaction([
    prisma.issueRelease.updateMany({
      where: { stageId },
      data: { stageId: fallback.id },
    }),
    prisma.release.updateMany({
      where: { stageId },
      data: { stageId: fallback.id },
    }),
    prisma.pipelineStage.delete({ where: { id: stageId } }),
    ...siblings
      .filter((item) => item.id !== stageId)
      .map((item, position) =>
        prisma.pipelineStage.update({
          where: { id: item.id },
          data: { position },
        }),
      ),
  ]);

  return { movedTo: fallback.id };
}

export async function movePipelineStage(
  teamId: string,
  stageId: string,
  direction: "up" | "down",
) {
  const stage = await findStage(teamId, stageId);
  const siblings = await prisma.pipelineStage.findMany({
    where: { pipelineId: stage.pipelineId },
    orderBy: [{ position: "asc" }, { name: "asc" }],
  });
  const order = reorderIds(
    siblings.map((item) => item.id),
    stageId,
    direction,
  );

  await prisma.$transaction(
    order.map((id, position) =>
      prisma.pipelineStage.update({ where: { id }, data: { position } }),
    ),
  );
}
