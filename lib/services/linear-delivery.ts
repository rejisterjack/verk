import type {
  Prisma,
  Release,
  Pipeline,
  PipelineStage,
  ReleaseNote,
  DeliveryMode,
  DeliveryStage,
} from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { connection, type PageArgs } from "@/lib/graphql/linear/connection";
import { named, textFilter, idFilter } from "@/lib/graphql/linear/filters";
import type { WorkspaceAccess } from "./workspace-access";
import { createRelease, updateRelease, saveReleaseNote } from "./releases";

type Named = NonNullable<Parameters<typeof named>[0]>;
type Comparator<T> = { eq?: T; neq?: T };
type LaneFilter = Named & {
  type?: Comparator<DeliveryMode>;
  isProduction?: Comparator<boolean>;
};
type StageFilter = Named & { type?: Comparator<DeliveryStage> };
type Filter = Named & {
  pipeline?: LaneFilter;
  stage?: StageFilter;
  version?: Named["name"];
  hasReleaseNotes?: Comparator<boolean>;
};
type NoteFilter = {
  id?: Named["id"];
  title?: Named["name"];
  pipeline?: LaneFilter;
  release?: Filter;
};
type Args<T> = PageArgs & { filter?: T };
type Node = Record<string, unknown>;
type Ref = { id: string };
type Input = { input: Record<string, unknown> };
function missing(): never {
  throw new AuthError("Release resource not found", "NOT_FOUND", 404);
}
function stamp<T extends object>(row: T): Node {
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => [
      k,
      v instanceof Date ? v.toISOString() : v,
    ]),
  );
}
function compare<T extends string | boolean>(value?: Comparator<T>) {
  return value
    ? { equals: value.eq ?? undefined, not: value.neq ?? undefined }
    : undefined;
}
const laneMatch = (f?: LaneFilter): Prisma.PipelineWhereInput => ({
  ...named(f),
  type: compare(f?.type),
  production: compare(f?.isProduction),
});
const stageMatch = (f?: StageFilter): Prisma.PipelineStageWhereInput => ({
  ...named(f),
  type: compare(f?.type),
});
function releaseMatch(f?: Filter): Prisma.ReleaseWhereInput {
  const clause = (required: boolean) =>
    required
      ? { some: { note: { archivedAt: null } } }
      : { none: { note: { archivedAt: null } } };
  return {
    ...named(f),
    version: textFilter(f?.version),
    pipeline: f?.pipeline ? laneMatch(f.pipeline) : undefined,
    stage: f?.stage ? stageMatch(f.stage) : undefined,
    AND: [
      ...(f?.hasReleaseNotes?.eq != null
        ? [{ notes: clause(f.hasReleaseNotes.eq) }]
        : []),
      ...(f?.hasReleaseNotes?.neq != null
        ? [{ notes: clause(!f.hasReleaseNotes.neq) }]
        : []),
    ],
  };
}
export function linearDelivery(
  ctx: WorkspaceAccess,
  team: (id: string) => unknown,
  person: (id: string | null) => unknown,
  issues: (args: PageArgs, extra: Prisma.IssueWhereInput) => unknown,
) {
  const teamIds = ctx.teamIds.filter(
    (id) => ctx.teams.get(id)?.role !== "GUEST",
  );
  const scope = { teamId: { in: teamIds } };
  const visible: Prisma.ReleaseWhereInput = {
    ...scope,
    pipeline: scope,
    stage: scope,
  };
  const orderBy = [{ createdAt: "desc" as const }, { id: "desc" as const }];
  const url = (id: string) =>
    (process.env.AUTH_URL ?? "").replace(/\/$/, "") +
    "/t/" +
    ctx.teams.get(id)?.team.slug +
    "/releases";
  const actor = (id: string) => {
    const entry = ctx.teams.get(id);
    if (!entry || entry.role === "GUEST" || ctx.readOnly)
      throw new AuthError("Write access required", "FORBIDDEN", 403);
    return { role: entry.role, userId: ctx.userId };
  };
  const lane = async (id: string | null) =>
    (await prisma.pipeline.findFirst({ where: { ...scope, id: id ?? "" } })) ??
    missing();
  const release = async (id: string) =>
    (await prisma.release.findFirst({ where: { ...visible, id } })) ??
    missing();
  const note = async (id: string) =>
    (await prisma.releaseNote.findFirst({ where: { id, pipeline: scope } })) ??
    missing();
  function pipelineNode(p: Pipeline): Node {
    return {
      ...stamp(p),
      slugId: p.id,
      url: url(p.teamId),
      isProduction: p.production,
      rolloverIssuesOnCompletion: p.rollover,
      autoGenerateReleaseNotesOnCompletion: p.autoNotes,
      teams: (a: PageArgs) =>
        connection(
          "Team",
          a,
          (page) =>
            prisma.team.findMany({
              ...page,
              where: { id: p.teamId },
              select: { id: true },
            }),
          (row) => team(row.id),
        ),
      stages: (a: Args<StageFilter>) => stages(a, p.id),
      releases: (a: Args<Filter>) => releases(a, { pipelineId: p.id }),
      latestReleaseNote: async () => {
        const row = await prisma.releaseNote.findFirst({
          where: { pipelineId: p.id, archivedAt: null },
          orderBy,
        });
        return row ? noteNode(row) : null;
      },
      approximateReleaseCount: () =>
        prisma.release.count({
          where: { ...visible, pipelineId: p.id, archivedAt: null },
        }),
    };
  }
  function stageNode(s: PipelineStage): Node {
    return {
      ...stamp(s),
      pipeline: async () => pipelineNode(await lane(s.pipelineId)),
      releases: (a: Args<Filter>) => releases(a, { stageId: s.id }),
    };
  }
  function stages(a: Args<StageFilter>, pipelineId?: string) {
    return connection(
      "ReleaseStage",
      a,
      (page) =>
        prisma.pipelineStage.findMany({
          ...page,
          where: {
            ...scope,
            pipeline: scope,
            pipelineId,
            ...stageMatch(a.filter),
          },
          orderBy: [{ position: "asc" }, { id: "asc" }],
        }),
      stageNode,
    );
  }
  function releaseNode(r: Release): Node {
    const linked = { releases: { some: { releaseId: r.id } } };
    return {
      ...stamp(r),
      slugId: r.id,
      url: url(r.teamId) + "/" + r.id,
      startDate: r.startDate?.toISOString().slice(0, 10),
      targetDate: r.targetDate?.toISOString().slice(0, 10),
      creator: () => person(r.creatorId),
      owner: () => person(r.ownerId),
      pipeline: async () => pipelineNode(await lane(r.pipelineId)),
      stage: async () =>
        stageNode(
          (await prisma.pipelineStage.findFirst({
            where: {
              id: r.stageId ?? "",
              teamId: r.teamId,
              pipelineId: r.pipelineId,
            },
          })) ?? missing(),
        ),
      issues: (a: PageArgs) => issues(a, linked),
      issueCount: () =>
        prisma.issue.count({
          where: { AND: [ctx.issues, linked], archivedAt: null },
        }),
      releaseNotes: async () =>
        (
          await prisma.releaseNote.findMany({
            where: {
              pipelineId: r.pipelineId ?? "",
              archivedAt: null,
              ...linked,
            },
            orderBy,
          })
        ).map(noteNode),
      history: (a: PageArgs) =>
        connection(
          "ReleaseHistory",
          a,
          (page) =>
            prisma.releaseHistory.findMany({
              ...page,
              where: { releaseId: r.id },
              orderBy,
            }),
          (h) => ({
            ...stamp(h),
            release: () => releaseNode(r),
            updatedAt: h.createdAt.toISOString(),
          }),
        ),
    };
  }
  function releases(a: Args<Filter>, extra: Prisma.ReleaseWhereInput = {}) {
    return connection(
      "Release",
      a,
      (page) =>
        prisma.release.findMany({
          ...page,
          where: {
            AND: [visible, extra, releaseMatch(a.filter)],
            archivedAt: a.includeArchived ? undefined : null,
          },
          orderBy,
        }),
      releaseNode,
    );
  }
  function noteNode(n: ReleaseNote): Node {
    let items: Promise<Release[]> | undefined;
    const rows = () =>
      (items ??= prisma.releaseNoteEntry
        .findMany({
          where: { noteId: n.id, release: visible },
          orderBy: { position: "asc" },
          include: { release: true },
        })
        .then((v) => v.map((r) => r.release)));
    return {
      ...stamp(n),
      slugId: n.id,
      url: async () => {
        const first = (await rows())[0];
        return first
          ? url(first.teamId) + "/" + first.id + "#" + n.id
          : url((await lane(n.pipelineId)).teamId);
      },
      pipeline: async () => pipelineNode(await lane(n.pipelineId)),
      releaseCount: async () => (await rows()).length,
      releases: async () => (await rows()).map(releaseNode),
      firstRelease: async () => {
        const r = (await rows())[0];
        return r ? releaseNode(r) : null;
      },
      lastRelease: async () => {
        const r = (await rows()).at(-1);
        return r ? releaseNode(r) : null;
      },
    };
  }
  function payload(row: Release) {
    const node = releaseNode(row);
    return {
      entity: node,
      release: node,
      success: true,
      lastSyncId: row.updatedAt.getTime(),
    };
  }
  async function edit(id: string, patch: unknown) {
    const before = await release(id);
    return payload(
      await updateRelease(before.teamId, id, patch, actor(before.teamId)),
    );
  }
  async function writeNote(input: Record<string, unknown>, id?: string) {
    const { pipelineId, ...data } = input;
    const pipeline = await lane(
      id ? (await note(id)).pipelineId : String(pipelineId),
    );
    const row = await saveReleaseNote(
      pipeline.teamId,
      pipeline.id,
      id ?? null,
      data,
      actor(pipeline.teamId),
    );
    return {
      success: true,
      releaseNote: noteNode(row),
      lastSyncId: row.updatedAt.getTime(),
    };
  }
  return {
    byIssue: (id: string, a: Args<Filter>) =>
      releases(a, { issues: { some: { issueId: id } } }),
    root: {
      release: async ({ id }: Ref) => releaseNode(await release(id)),
      releases: (a: Args<Filter>) => releases(a),
      releaseStage: async ({ id }: Ref) =>
        stageNode(
          (await prisma.pipelineStage.findFirst({
            where: { id, ...scope, pipeline: scope },
          })) ?? missing(),
        ),
      releaseStages: (a: Args<StageFilter>) => stages(a),
      releasePipeline: async ({ id }: Ref) => pipelineNode(await lane(id)),
      releasePipelines: (a: Args<LaneFilter>) =>
        connection(
          "ReleasePipeline",
          a,
          (page) =>
            prisma.pipeline.findMany({
              ...page,
              where: { ...scope, ...laneMatch(a.filter) },
              orderBy,
            }),
          pipelineNode,
        ),
      releaseNote: async ({ id }: Ref) => noteNode(await note(id)),
      releaseNotes: (a: Args<NoteFilter>) =>
        connection(
          "ReleaseNote",
          a,
          (page) =>
            prisma.releaseNote.findMany({
              ...page,
              where: {
                id: idFilter(a.filter?.id),
                title: textFilter(a.filter?.title),
                archivedAt: a.includeArchived ? undefined : null,
                pipeline: { AND: [scope, laneMatch(a.filter?.pipeline)] },
                releases: a.filter?.release
                  ? {
                      some: {
                        release: {
                          AND: [visible, releaseMatch(a.filter.release)],
                        },
                      },
                    }
                  : undefined,
              },
              orderBy,
            }),
          noteNode,
        ),
      releaseCreate: async ({ input }: Input) => {
        const p = await lane(String(input.pipelineId));
        return payload(await createRelease(p.teamId, input, actor(p.teamId)));
      },
      releaseUpdate: ({ id, input }: Ref & Input) => edit(id, input),
      releaseArchive: ({ id }: Ref) => edit(id, { archived: true }),
      releaseUnarchive: ({ id }: Ref) => edit(id, { archived: false }),
      releaseComplete: async ({ input }: Input) => {
        const { pipelineId, version, ...data } = input;
        const p = await lane(String(pipelineId));
        const row =
          (await prisma.release.findFirst({
            where: {
              pipelineId: p.id,
              teamId: p.teamId,
              archivedAt: null,
              canceledAt: null,
              ...(typeof version === "string"
                ? { version }
                : { stage: { type: "started" } }),
            },
            orderBy,
          })) ?? missing();
        const stage =
          (await prisma.pipelineStage.findFirst({
            where: { pipelineId: p.id, type: "completed" },
            orderBy: { position: "asc" },
          })) ?? missing();
        return edit(row.id, {
          ...data,
          revision: row.revision,
          stageId: stage.id,
        });
      },
      releaseNoteCreate: ({ input }: Input) => writeNote(input),
      releaseNoteUpdate: ({ input, id }: Ref & Input) => writeNote(input, id),
    },
  };
}
