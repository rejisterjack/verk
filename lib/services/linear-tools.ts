import {
  initiativeScope,
  initiativeUpdates,
  saveInitiativeUpdate,
} from "./initiative-updates";
import { listProjectStates } from "./project-states";
import type { Prisma } from "@/lib/generated/prisma/client";
import type { McpContext } from "@/lib/mcp/context";
import { requireWrite } from "@/lib/mcp/context";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { resolveTeamKey, teamKeyNames, issueKeyFor } from "@/lib/team-key";
import {
  estimateValue,
  priorityValue,
  priorityLabel,
  parsePriority,
} from "@/lib/priority";
import * as delivery from "./releases";
import { assertRole } from "@/lib/roles";
import { workspaceAccess } from "./workspace-access";
import { createIssue, updateIssue } from "./issues";
import { listRelations } from "./relations";
import { listViews } from "./views";
import {
  listTemplates,
  addProjectUpdate,
  changeProjectUpdate,
} from "./surface";
import {
  createProject,
  updateProject,
  createMilestone,
  updateMilestone,
} from "./projects";
import {
  listLabels,
  createLabel,
  updateLabel,
  setLabelRetired,
} from "./labels";
import {
  addComment,
  changeComment,
  deleteComment,
  listComments,
} from "./comments";
import { inboxScope, updateInbox } from "./notifications";
import { createAttachment, deleteAttachment } from "./attachments";
import { createHash } from "node:crypto";

type Page = { cursor?: string; limit?: number; query?: string };
type IssueFields = {
  team?: string;
  assignee?: string | null;
  project?: string | null;
  cycle?: string | null;
  parentId?: string | null;
  state?: string;
  priority?: number;
  milestone?: string | null;
};
type List = IssueFields &
  Page & {
    creator?: string;
    label?: string;
    includeArchived?: boolean;
    orderBy?: "createdAt" | "updatedAt";
  };
type Write = IssueFields & {
  id?: string;
  template?: string;
  title?: string;
  description?: string | null;
  dueDate?: string | null;
  startDate?: string | null;
  estimate?: number | null;
  labels?: string[];
  addLabels?: string[];
  removeLabels?: string[];
  expectedRevision?: number;
};

function bad(message: string): never {
  throw new AuthError(message, "BAD_REQUEST", 400);
}
function missing(resource: string): never {
  throw new AuthError(resource + " not found", "NOT_FOUND", 404);
}
const lower = (s: string) => s.trim().toLowerCase();
function one<
  T extends {
    id: string;
    name?: string | null;
    email?: string | null;
    key?: string | null;
  },
>(items: T[], ref: string, what: string): T {
  const exact = items.find((row) => row.id === ref);
  if (exact) return exact;
  const hits = items.filter((row) =>
    [row.name, row.email, row.key].some((v) => v && lower(v) === lower(ref)),
  );
  if (hits.length > 1) bad("Ambiguous " + what + ". Use its id.");
  return hits[0] ?? missing(what);
}
function page<T extends { id: string }>(key: string, items: T[], args: Page) {
  const start = args.cursor
    ? items.findIndex((r) => r.id === args.cursor) + 1
    : 0;
  if (args.cursor && !start) bad("Invalid cursor");
  const rows = items.slice(start, start + (args.limit ?? 50));
  const hasNextPage = start + rows.length < items.length;
  return {
    [key]: rows,
    hasNextPage,
    cursor: hasNextPage ? rows.at(-1)?.id : null,
  };
}
const match = (text: string, query?: string) =>
  !query || lower(text).includes(lower(query));
const person = { id: true, name: true, email: true, image: true } as const;
const include = {
  assignee: { select: person },
  creator: { select: person },
  workflowStatus: { select: { name: true } },
  labels: { select: { label: { select: { name: true } } } },
  project: { select: { name: true } },
  cycle: { select: { name: true } },
} as const;
type Row = Prisma.IssueGetPayload<{ include: typeof include }>;

/** One connection is always limited to its team, even when the credential owner belongs to others. */
export async function linearTools(ctx: McpContext, requestedTeam?: string) {
  const { teamId, userId } = ctx;
  function requireRead(area: "issues" | "plans") {
    const account = ctx.serviceAccount;
    if (
      account &&
      !account.scopes.some((s) => s === area + ":read" || s === area + ":write")
    )
      throw new AuthError("Missing " + area + " scope", "FORBIDDEN", 403);
  }
  if (
    ctx.serviceAccount &&
    !ctx.serviceAccount.scopes.some((s) =>
      ["plans:read", "plans:write", "issues:read", "issues:write"].includes(s),
    )
  )
    throw new AuthError(
      "An issue or planning scope is required",
      "FORBIDDEN",
      403,
    );
  const workspaceId =
    ctx.workspaceId ??
    (
      await prisma.team.findUnique({
        where: { id: teamId },
        select: { workspaceId: true },
      })
    )?.workspaceId ??
    missing("Team");
  const access = await workspaceAccess({
    teamId,
    workspaceId,
    userId,
    roleCap: ctx.role,
    readOnly: ctx.role === "GUEST",
  });
  // A technical credential cannot inherit private issues granted to its creator.
  if (ctx.serviceAccount)
    access.issues = { AND: [access.issues, { visibility: "TEAM" }] };
  const { team, role } = access.teams.get(teamId) ?? missing("Team");
  if (
    requestedTeam &&
    ![team.id, team.name, ...teamKeyNames(team)].some(
      (name) => lower(name) === lower(requestedTeam),
    )
  )
    missing("Team");
  const teamInfo = {
    id: teamId,
    name: team.name,
    key: resolveTeamKey(team),
    slug: team.slug,
  };
  const portfolioId = async (ref: string) =>
    one(
      await prisma.initiative.findMany({
        where: await initiativeScope(teamId, { userId, role }),
        select: { id: true, name: true },
      }),
      ref,
      "Initiative",
    ).id;
  const personal = () => {
    if (ctx.serviceAccount)
      throw new AuthError(
        "A personal credential is required",
        "FORBIDDEN",
        403,
      );
  };
  const write = () =>
    requireWrite({ ...ctx, role }, "MEMBER", ["issues:write"]);
  const members = () =>
    prisma.user.findMany({
      where: { memberships: { some: { teamId } }, disabled: false },
      select: person,
      orderBy: { id: "asc" },
    });
  const projects = () =>
    prisma.project.findMany({
      where: {
        OR: [
          { AND: [access.projects], teamId },
          ...(role === "GUEST" ? [] : [{ contributors: { some: { teamId } } }]),
        ],
        archivedAt: null,
      },
      select: {
        id: true,
        name: true,
        summary: true,
        initiativeId: true,
        initiativeLinks: { select: { initiativeId: true } },
        revision: true,
        statusId: true,
        customStatus: { select: { id: true, name: true, type: true, color: true } },
        status: true,
        startDate: true,
        targetDate: true,
        leadId: true,
      },
      orderBy: [{ name: "asc" }, { id: "asc" }],
    });
  const cycles = () =>
    prisma.cycle.findMany({
      where: { teamId, archivedAt: null },
      orderBy: [{ startDate: "desc" }, { id: "asc" }],
    });
  const states = async () =>
    (
      await prisma.workflowStatus.findMany({
        where: { teamId },
        orderBy: [{ position: "asc" }, { id: "asc" }],
      })
    ).map((row) => ({
      id: row.id,
      name: row.name,
      key: row.key,
      type: row.type,
      color: row.color,
      position: row.position,
    }));
  const member = async (ref: string) => {
    if (ref === "me") personal();
    return one(await members(), ref === "me" ? userId : ref, "User");
  };
  const project = async (ref: string) => one(await projects(), ref, "Project");
  const milestones = async (ref: string) =>
    prisma.milestone.findMany({
      where: { projectId: (await project(ref)).id },
      orderBy: [{ sortOrder: "asc" }, { id: "asc" }],
    });
  const cycle = async (ref: string) => {
    const rows = await cycles();
    const numbered = rows.filter(
      (row) => row.number != null && String(row.number) === ref,
    );
    if (numbered.length === 1) return numbered[0]!;
    return one(rows, ref, "Cycle");
  };
  const issueKey = (ref: string): Prisma.IssueWhereInput => {
    for (const prefix of teamKeyNames(team)) {
      if (!lower(ref).startsWith(lower(prefix) + "-")) continue;
      const suffix = ref.slice(prefix.length + 1);
      if (/^\d{1,9}$/.test(suffix)) return { number: Number(suffix) };
    }
    return { id: ref };
  };
  const issue = async (ref: string) => {
    requireRead("issues");
    return (
      (await prisma.issue.findFirst({
        where: { AND: [access.issues, issueKey(ref)] },
        include,
      })) ?? missing("Issue")
    );
  };
  const format = (r: Row) => ({
    id: r.id,
    identifier: issueKeyFor(team, r.number),
    title: r.title,
    description: r.description,
    url:
      (process.env.AUTH_URL ?? "").replace(/\/$/, "") +
      "/" +
      access.workspace.slug +
      "/issue/" +
      issueKeyFor(team, r.number),
    team: team.name,
    teamId,
    status: r.workflowStatus?.name ?? r.status,
    stateId: r.workflowStatusId,
    priority: {
      value: priorityValue(r.priority),
      name: priorityLabel(r.priority),
    },
    estimate: estimateValue(r.estimate),
    assignee: r.assignee?.name ?? r.assignee?.email,
    assigneeId: r.assigneeId,
    createdBy: r.creator.name ?? r.creator.email,
    createdById: r.creatorId,
    project: r.project?.name,
    projectId: r.projectId,
    cycle: r.cycle?.name,
    cycleId: r.cycleId,
    milestoneId: r.milestoneId,
    labels: r.labels.map((l) => l.label.name),
    startDate: r.startDate?.toISOString().slice(0, 10),
    dueDate: r.dueDate?.toISOString().slice(0, 10),
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    archivedAt: r.archivedAt,
    revision: r.revision,
  });
  async function fields(a: IssueFields, currentProject?: string | null) {
    const clear = (ref: string | null) => ref === null || ref === "null";
    const data: {
      assigneeId?: string | null;
      cycleId?: string | null;
      workflowStatusId?: string;
      projectId?: string | null;
      parentId?: string | null;
      milestoneId?: string | null;
    } = {};
    if (a.assignee !== undefined)
      data.assigneeId = clear(a.assignee)
        ? null
        : (await member(a.assignee!)).id;
    if (a.project !== undefined)
      data.projectId = clear(a.project) ? null : (await project(a.project!)).id;
    if (a.state)
      data.workflowStatusId = one(await states(), a.state, "Status").id;
    if (a.cycle !== undefined)
      data.cycleId = clear(a.cycle) ? null : (await cycle(a.cycle!)).id;
    if (a.parentId !== undefined)
      data.parentId = clear(a.parentId) ? null : (await issue(a.parentId!)).id;
    if (a.milestone !== undefined) {
      if (clear(a.milestone)) data.milestoneId = null;
      else {
        const pid =
          data.projectId === undefined ? currentProject : data.projectId;
        if (!pid) bad("A milestone needs a project");
        data.milestoneId = one(
          await milestones(pid),
          a.milestone!,
          "Milestone",
        ).id;
      }
    }
    return data;
  }
  async function list(a: List) {
    requireRead("issues");
    const where: Prisma.IssueWhereInput = {
      AND: [access.issues],
      ...(await fields(a)),
      archivedAt: a.includeArchived ? undefined : null,
    };
    if (a.creator) where.creatorId = (await member(a.creator)).id;
    if (a.priority !== undefined)
      where.priority = parsePriority(a.priority) ?? bad("Unknown priority");
    if (a.label)
      where.labels = {
        some: {
          labelId: one(
            await listLabels(teamId, { includeRetired: true }),
            a.label,
            "Label",
          ).id,
        },
      };
    if (a.query) {
      const contains = { contains: a.query, mode: "insensitive" as const };
      where.OR = [
        issueKey(a.query),
        { title: contains },
        { description: contains },
      ];
    }
    if (
      a.cursor &&
      !(await prisma.issue.count({ where: { ...where, id: a.cursor } }))
    )
      bad("Invalid cursor");
    const limit = a.limit ?? 50;
    const rows = await prisma.issue.findMany({
      where,
      include,
      orderBy: [
        a.orderBy === "createdAt"
          ? { createdAt: "desc" }
          : { updatedAt: "desc" },
        { id: "desc" },
      ],
      take: limit + 1,
      ...(a.cursor ? { cursor: { id: a.cursor }, skip: 1 } : {}),
    });
    return page("issues", rows.map(format), { limit });
  }
  async function get(ref: string, relations = false) {
    const row = await issue(ref);
    const attachments = await prisma.attachment.findMany({
      where: { issueId: row.id, inline: false, issue: access.issues },
      select: {
        id: true,
        name: true,
        url: true,
        size: true,
        contentType: true,
      },
    });
    const parent = row.parentId
      ? await prisma.issue.findFirst({
          where: { id: row.parentId, AND: [access.issues] },
          select: { id: true },
        })
      : null;
    return {
      ...format(row),
      parentId: parent?.id ?? null,
      attachments: attachments.map((a) => ({ ...a, title: a.name })),
      ...(relations
        ? {
            relations: await listRelations(teamId, row.id, {
              role,
              userId,
              teamOnly: !!ctx.serviceAccount,
            }),
          }
        : {}),
    };
  }

  async function save(a: Write) {
    write();
    if (!a.id && !a.team) bad("Provide a team when creating an issue");
    if (a.id && a.template)
      bad("Templates can only be applied during creation");
    if (a.labels && (a.addLabels || a.removeLabels))
      bad("Choose replacement labels or incremental changes");
    const previous = a.id ? await issue(a.id) : null;
    if (!previous && (a.removeLabels || a.expectedRevision !== undefined))
      bad("Removals and revisions require an existing issue");
    const preset = a.template
      ? one(await listTemplates(teamId), a.template, "Template")
      : null;
    const all =
      a.labels || a.addLabels || a.removeLabels
        ? await listLabels(teamId, { includeRetired: true })
        : [];
    const ids = (refs?: string[]) =>
      refs
        ? [...new Set(refs.map((ref) => one(all, ref, "Label").id))]
        : undefined;
    const labels = {
      labelIds: ids(a.labels),
      addedLabelIds: ids(a.addLabels),
      removedLabelIds: ids(a.removeLabels),
    };
    const refs = await fields(a, previous?.projectId);
    if (
      previous &&
      refs.projectId !== undefined &&
      refs.projectId !== previous.projectId &&
      refs.milestoneId === undefined
    )
      refs.milestoneId = null;
    const data = {
      ...refs,
      title: a.title ?? preset?.title,
      description:
        a.description === null ? "" : (a.description ?? preset?.description),
      priority: a.priority ?? preset?.priority,
      estimate: a.estimate === null ? 0 : (a.estimate ?? preset?.estimate),
      startDate: a.startDate,
      dueDate: a.dueDate,
    };
    // A field omitted by the caller must not become an explicit undefined in the change set.
    const supplied = Object.fromEntries(
      Object.entries(data).filter(([, v]) => v !== undefined),
    );
    if (previous) {
      const labelEdit = !!(a.labels || a.addLabels || a.removeLabels);
      if (!Object.keys(supplied).length && !labelEdit)
        bad("Provide at least one change");
      await updateIssue(
        teamId,
        previous.id,
        { ...supplied, revision: a.expectedRevision ?? previous.revision },
        role,
        userId,
        undefined,
        labelEdit ? labels : undefined,
      );
      return get(previous.id);
    }
    if (!data.title) bad("A title or template is required");
    const initial = labels.labelIds ?? labels.addedLabelIds;
    const labelIds =
      initial || preset?.labelIds.length
        ? [...new Set([...(initial ?? []), ...(preset?.labelIds ?? [])])]
        : undefined;
    const created = await createIssue(teamId, userId, {
      ...supplied,
      labelIds,
    });
    return get(created.id);
  }

  async function catalog(
    kind: string,
    a: Page & { project?: string; type?: string; includeArchived?: boolean },
    ref?: string,
  ) {
    if (["project", "milestone", "cycle", "projectStatus"].includes(kind)) requireRead("plans");
    else if (!["team", "user"].includes(kind)) requireRead("issues");
    const select = <
      T extends { id: string; name?: string | null; email?: string | null },
    >(
      items: T[],
      key: string,
    ) => {
      if (ref) return one(items, ref, kind);
      return page(
        key,
        items.filter((i) => match([i.name, i.email].join(" "), a.query)),
        a,
      );
    };
    switch (kind) {
      case "team":
        return select([teamInfo], "teams");
      case "user":
        return ref ? member(ref) : select(await members(), "users");
      case "projectStatus":
        return select(await listProjectStates(teamId), "statuses");
      case "project":
        return select(await projects(), "projects");
      case "cycle":
        return select(
          (await cycles()).filter(
            (c) =>
              !a.type ||
              (a.type === "current"
                ? c.isActive
                : a.type === "previous"
                  ? c.endDate < new Date()
                  : c.startDate > new Date()),
          ),
          "cycles",
        );
      case "status":
        return select(await states(), "statuses");
      case "label":
        return select(
          await listLabels(teamId, {
            groups: true,
            includeRetired: a.includeArchived,
          }),
          "labels",
        );
      case "template":
        return select(await listTemplates(teamId), "templates");
      case "view":
        return select(
          (await listViews(teamId, ctx.serviceAccount ? null : userId)).map(
            ({ id, name, ownerId, shared, layout, createdAt, updatedAt }) => ({
              id,
              name,
              ownerId,
              shared,
              layout,
              createdAt,
              updatedAt,
              teamId,
              modelName: "Issue",
            }),
          ),
          "views",
        );
      case "milestone":
        return select(
          await milestones(a.project ?? bad("Provide a project")),
          "milestones",
        );
      default:
        return bad("Unknown resource");
    }
  }
  async function comment(id: string) {
    return (
      (await prisma.comment.findFirst({
        where: { id, issue: access.issues },
        select: { id: true, issueId: true },
      })) ?? missing("Comment")
    );
  }
  async function saveComment(a: {
    id?: string;
    issueId?: string;
    parentId?: string;
    body: string;
  }) {
    write();
    if (a.id) {
      if (a.parentId) bad("Cannot change the parent of a comment");
      personal();
      const target = await comment(a.id);
      if (a.issueId && (await issue(a.issueId)).id !== target.issueId)
        missing("Comment");
      const row = await changeComment(
        teamId,
        target.id,
        userId,
        role,
        { action: "edit", body: a.body },
        target.issueId,
      );
      return {
        id: row.id,
        body: row.body,
        issueId: row.issueId,
        editedAt: row.editedAt,
      };
    }
    const id = a.issueId
      ? (await issue(a.issueId)).id
      : a.parentId
        ? (await comment(a.parentId)).issueId
        : bad("Provide an issue or a parent comment");
    return addComment(
      teamId,
      id,
      userId,
      { body: a.body, parentId: a.parentId },
      role,
    );
  }
  async function attachment(id: string) {
    requireRead("issues");
    return (
      (await prisma.attachment.findFirst({
        where: { id, inline: false, issue: access.issues },
      })) ?? missing("Attachment")
    );
  }
  return {
    saveLabel: async (a: {
      id?: string;
      name?: string;
      color?: string;
      parent?: string | null;
      isGroup?: boolean;
    }) => {
      write();
      if (a.id) requireWrite({ ...ctx, role }, "ADMIN", ["issues:write"]);
      const rows = await listLabels(teamId, { groups: true });
      const group =
        a.parent === undefined
          ? undefined
          : a.parent === null
            ? null
            : one(
                rows.filter((r) => r.isGroup),
                a.parent,
                "Group",
              ).name;
      const data = { name: a.name, color: a.color, isGroup: a.isGroup, group };
      return a.id
        ? updateLabel(teamId, one(rows, a.id, "Label").id, data)
        : createLabel(teamId, data);
    },
    retireLabel: async (ref: string, retired: boolean) => {
      requireWrite({ ...ctx, role }, "ADMIN", ["issues:write"]);
      const label = one(
        await listLabels(teamId, { groups: true, includeRetired: true }),
        ref,
        "Label",
      );
      return setLabelRetired(teamId, label.id, retired, userId, role);
    },
    delivery: async (
      kind: "pipeline" | "release" | "note",
      a: Page & {
        id?: string;
        pipeline?: string;
        stage?: string;
        version?: string;
        release?: string;
        includeArchived?: boolean;
      },
    ) => {
      requireRead("plans");
      assertRole(role, "MEMBER");
      const pipelines = await delivery.listPipelines(teamId);
      if (kind === "pipeline")
        return page(
          "pipelines",
          pipelines.filter((p) => match(p.name, a.query)),
          a,
        );
      const pipelineId = a.pipeline
        ? one(pipelines, a.pipeline, "Pipeline").id
        : undefined;
      const visible = await delivery.listReleases(
        teamId,
        { ...ctx, role },
        a.includeArchived || !!a.id,
      );
      if (kind === "release") {
        if (a.id)
          return delivery.releaseDetail(
            teamId,
            one(visible, a.id, "Release").id,
            { ...ctx, role },
          );
        return page(
          "releases",
          visible.filter(
            (r) =>
              (!pipelineId || r.pipelineId === pipelineId) &&
              (!a.version || a.version === r.version) &&
              (!a.stage ||
                a.stage === r.stageId ||
                lower(a.stage) === lower(r.stage?.name ?? "")) &&
              match([r.name, r.version, r.description].join(" "), a.query),
          ),
          a,
        );
      }
      const releaseId = a.release
        ? one(visible, a.release, "Release").id
        : undefined;
      const notes = await prisma.releaseNote.findMany({
        where: {
          pipelineId,
          pipeline: { teamId },
          archivedAt: a.includeArchived || a.id ? undefined : null,
          releases: releaseId ? { some: { releaseId } } : undefined,
        },
        include: {
          releases: {
            orderBy: { position: "asc" },
            select: { releaseId: true },
          },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return a.id
        ? (notes.find((n) => n.id === a.id) ?? missing("Release note"))
        : page(
            "releaseNotes",
            notes.filter((n) => match(n.title, a.query)),
            a,
          );
    },
    saveRelease: async (a: {
      id?: string;
      pipeline?: string;
      stage?: string;
      owner?: string | null;
      name?: string;
      [key: string]: unknown;
    }) => {
      requireWrite({ ...ctx, role }, "MEMBER", ["plans:write"]);
      const { id, pipeline, stage, owner, ...data } = a;
      const rows = await delivery.listPipelines(teamId);
      const previous = id
        ? one(
            await delivery.listReleases(teamId, { ...ctx, role }, true),
            id,
            "Release",
          )
        : null;
      const lane = one(
        rows,
        pipeline ?? previous?.pipelineId ?? bad("Supply the pipeline"),
        "Pipeline",
      );
      const stageId = stage ? one(lane.stages, stage, "Stage").id : undefined;
      const ownerId =
        owner === undefined
          ? undefined
          : owner
            ? (await member(owner)).id
            : null;
      const input = { ...data, pipelineId: lane.id, ownerId, stageId };
      return previous
        ? delivery.updateRelease(teamId, previous.id, input, { ...ctx, role })
        : delivery.createRelease(teamId, input, { ...ctx, role });
    },
    saveReleaseNote: async (a: {
      id?: string;
      pipeline?: string;
      releases?: string[];
      rangeFromRelease?: string;
      rangeToRelease?: string;
      [key: string]: unknown;
    }) => {
      requireWrite({ ...ctx, role }, "MEMBER", ["plans:write"]);
      const {
        id,
        pipeline,
        releases,
        rangeFromRelease,
        rangeToRelease,
        ...data
      } = a;
      const previous = id
        ? ((await prisma.releaseNote.findFirst({
            where: { id, pipeline: { teamId } },
          })) ?? missing("Release note"))
        : null;
      const lane = one(
        await delivery.listPipelines(teamId),
        pipeline ?? previous?.pipelineId ?? bad("Supply the pipeline"),
        "Pipeline",
      );
      const rows = await prisma.release.findMany({
        where: { pipelineId: lane.id, teamId },
        select: { id: true, name: true },
      });
      const resolve = (ref: string) => one(rows, ref, "Release").id;
      return delivery.saveReleaseNote(
        teamId,
        lane.id,
        id ?? null,
        {
          ...data,
          releaseIds: releases?.map(resolve),
          rangeFromReleaseId: rangeFromRelease
            ? resolve(rangeFromRelease)
            : undefined,
          rangeToReleaseId: rangeToRelease
            ? resolve(rangeToRelease)
            : undefined,
        },
        { ...ctx, role },
      );
    },
    saveProject: async (a: {
      initiatives?: string[];
      initiative?: string | null;
      revision?: number;
      id?: string;
      name?: string;
      summary?: string;
      lead?: string | null;
      startDate?: string | null;
      targetDate?: string | null;
      state?: string;
    }) => {
      requireWrite({ ...ctx, role }, "MEMBER", ["plans:write"]);
      const coarse = a.state?.toUpperCase().replaceAll(" ", "_");
      const status = a.state && !["BACKLOG", "PLANNED", "IN_PROGRESS", "COMPLETED", "CANCELLED"].includes(coarse!)
        ? { statusId: one(await listProjectStates(teamId), a.state, "Project status").id }
        : { status: coarse };
      const data = {
        initiativeId: a.initiative
          ? await portfolioId(a.initiative)
          : a.initiative,
        initiativeIds: a.initiatives
          ? await Promise.all(a.initiatives.map(portfolioId))
          : undefined,
        revision: a.revision,
        name: a.name,
        summary: a.summary,
        leadId:
          a.lead === undefined
            ? undefined
            : a.lead
              ? (await member(a.lead)).id
              : null,
        startDate: a.startDate,
        targetDate: a.targetDate,
        ...status,
      };
      return a.id
        ? updateProject(teamId, (await project(a.id)).id, data, role)
        : createProject(teamId, data, role);
    },
    saveMilestone: async (a: {
      id?: string;
      project: string;
      name?: string;
      targetDate?: string | null;
    }) => {
      requireWrite({ ...ctx, role }, "MEMBER", ["plans:write"]);
      const row = await project(a.project);
      return a.id
        ? updateMilestone(
            teamId,
            row.id,
            one(await milestones(row.id), a.id, "Milestone").id,
            a,
          )
        : createMilestone(teamId, row.id, a);
    },
    statusUpdates: async (
      a: Page & {
        type?: "initiative" | "project";
        initiative?: string;
        project?: string;
        id?: string;
        includeArchived?: boolean;
      },
    ) => {
      requireRead("plans");
      if (a.initiative || a.type === "initiative") {
        if (a.project || a.type === "project")
          bad("Choose a project or an initiative");
        const rows = await initiativeUpdates(
          teamId,
          { role, userId },
          {
            id: a.id,
            initiativeId: a.initiative
              ? await portfolioId(a.initiative)
              : undefined,
            includeArchived: a.includeArchived,
          },
        );
        return a.id
          ? (rows[0] ?? missing("Initiative update"))
          : page("updates", rows, a);
      }
      const projectId = a.project ? (await project(a.project)).id : undefined;
      requireRead("plans");
      const rows = await prisma.projectUpdate.findMany({
        where: {
          id: a.id,
          projectId,
          project: access.projects,
          archivedAt: a.includeArchived ? undefined : null,
        },
        include: { author: { select: person } },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      });
      return a.id
        ? (rows[0] ?? missing("Project update"))
        : page("updates", rows, a);
    },
    saveUpdate: async (a: {
      type?: "initiative" | "project";
      initiative?: string;
      id?: string;
      project?: string;
      body?: string;
      health?: "onTrack" | "atRisk" | "offTrack";
      archived?: boolean;
    }) => {
      requireWrite({ ...ctx, role }, "MEMBER", ["plans:write"]);
      const projectId = a.project ? (await project(a.project)).id : undefined;
      const data = {
        body: a.body,
        health: a.health
          ? { onTrack: "ON_TRACK", atRisk: "AT_RISK", offTrack: "OFF_TRACK" }[
              a.health
            ]
          : undefined,
        archived: a.archived,
      };
      if (a.initiative || a.type === "initiative") {
        personal();
        if (a.project || a.type === "project")
          bad("Choose a project or an initiative");
        return saveInitiativeUpdate(
          teamId,
          { role, userId },
          {
            ...data,
            id: a.id,
            initiativeId: a.initiative
              ? await portfolioId(a.initiative)
              : undefined,
          },
        );
      }
      if (!a.id) {
        if (!projectId || a.archived !== undefined)
          bad("Choose a project to publish an update");
        return addProjectUpdate(teamId, projectId, userId, data);
      }
      personal();
      const target =
        (await prisma.projectUpdate.findFirst({
          where: { id: a.id, projectId, project: access.projects },
        })) ?? missing("Project update");
      return changeProjectUpdate(
        teamId,
        target.projectId,
        target.id,
        userId,
        role,
        data,
      );
    },
    identity: async () => ({
      team: teamInfo,
      workspace: access.workspace,
      role,
      user: ctx.serviceAccount
        ? { id: ctx.serviceAccount.id }
        : await member("me"),
    }),
    workspace: () => access.workspace,
    catalog,
    list,
    get,
    save,
    saveComment,
    attachment,
    comments: async (ref: string, a: Page) =>
      page(
        "comments",
        await listComments(teamId, (await issue(ref)).id, userId, role),
        a,
      ),
    deleteComment: async (id: string) => {
      personal();
      write();
      const row = await comment(id);
      await deleteComment(teamId, id, userId, role, row.issueId);
      return { success: true, id };
    },
    upload: async (a: {
      issueId: string;
      filename: string;
      contentType: string;
      size?: number;
      sha256: string;
      base64Content: string;
    }) => {
      write();
      const row = await issue(a.issueId);
      const bytes = Buffer.from(a.base64Content, "base64");
      if (
        bytes.toString("base64") !== a.base64Content ||
        (a.size !== undefined && bytes.length !== a.size) ||
        createHash("sha256").update(bytes).digest("hex") !== lower(a.sha256)
      )
        bad("Attachment content, size or SHA-256 mismatch");
      return createAttachment(
        teamId,
        row.id,
        userId,
        new File([new Uint8Array(bytes)], a.filename, { type: a.contentType }),
        role,
      );
    },
    deleteAttachment: async (id: string) => {
      personal();
      write();
      await attachment(id);
      await deleteAttachment(teamId, id, userId, role);
      return { success: true, id };
    },
    notifications: async (
      a: Page & { unreadOnly?: boolean; snoozed?: boolean },
    ) => {
      personal();
      const where = {
        ...inboxScope(access, a.snoozed),
        readAt: a.unreadOnly ? null : undefined,
      };
      if (
        a.cursor &&
        !(await prisma.notification.count({
          where: { ...where, id: a.cursor },
        }))
      )
        bad("Invalid cursor");
      const limit = a.limit ?? 50;
      const rows = await prisma.notification.findMany({
        where,
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit + 1,
        ...(a.cursor ? { cursor: { id: a.cursor }, skip: 1 } : {}),
        include: { issue: { select: { id: true, number: true, title: true } } },
      });
      return page("notifications", rows, { limit });
    },
    mark: async (
      id: string,
      action: "read" | "unread" | "snooze" | "unsnooze",
      until?: string,
    ) => {
      personal();
      write();
      if (action === "snooze" && (!until || Date.parse(until) <= Date.now()))
        bad("Provide a future snooze time");
      const result = await updateInbox(
        userId,
        workspaceId,
        [id],
        action === "unsnooze" ? "wake" : action,
        until ? new Date(until) : undefined,
        { teamId, roleCap: role },
      );
      if (!result.count) missing("Notification");
      return { id, success: true };
    },
  };
}
