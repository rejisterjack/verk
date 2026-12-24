import { createProject, updateProject } from "./projects";
import { linearCustomers } from "./linear-customers";
import { linearPortfolio } from "./linear-portfolio";
import { workProgress } from "./portfolio-progress";
import type {
  Prisma,
  Issue,
  IssueRelation,
  Label,
  Comment,
  Cycle,
  Project,
  Milestone,
  ProjectUpdate,
  ProjectDependency,
  SavedView,
  IssueTemplate,
  Attachment,
  Role,
} from "@/lib/generated/prisma/client";
import type { WorkspaceAccess } from "./workspace-access";

import { templateInclude, templateFields } from "./issue-template-labels";
import { GraphQLError } from "graphql";
import { compileFilter, viewToFilter } from "@/lib/issue-filter";
import { linearFilterData } from "@/lib/graphql/linear/view-filter";

import {
  linearNotifications,
  notificationInstant,
} from "./linear-notifications";
import { canSeeIssue } from "./guest-scope";
import { workspaceRoleOf } from "./effective-access";
import { linearDelivery } from "./linear-delivery";
import { linearWebhooks } from "./linear-webhooks";
import { addProjectUpdate, changeProjectUpdate } from "./surface";
import {
  createIssue,
  updateIssue,
  archiveIssue,
  restoreIssue,
  deleteIssue,
} from "./issues";
import { createLabel, updateLabel, setLabelRetired } from "./labels";
import { addRelation, removeRelation } from "./relations";
import { addComment, changeComment, deleteComment } from "./comments";

import { prisma } from "@/lib/db";
import { issueKeyFor, teamKeyNames, resolveTeamKey } from "@/lib/team-key";
import {
  stateType,
  priorityValue,
  priorityLabel,
  estimateValue,
} from "@/lib/priority";
import {
  connection,
  pageOrder,
  type PageArgs,
} from "@/lib/graphql/linear/connection";
import {
  issueFilter,
  userFilter,
  named,
  teamFilter,
  stateFilter,
} from "@/lib/graphql/linear/filters";

type Node = Record<string, unknown>;
type Page<F> = PageArgs & {
  filter?: NonNullable<
    Parameters<Extract<F, (...args: never[]) => unknown>>[0]
  >;
};
type Issues = Page<typeof issueFilter> & {
  orderBy?: "createdAt" | "updatedAt" | null;
  term?: string;
  includeComments?: boolean;
};
type Write = {
  teamId?: string;
  stateId?: string;
  parentId?: string;
  cycleId?: string;
  projectId?: string;
  labelIds?: string[];
  addedLabelIds?: string[];
  removedLabelIds?: string[];
  assigneeId?: string;
  description?: string;
  dueDate?: string;
};
const userSelect = {
  id: true,
  name: true,
  email: true,
  image: true,
  disabled: true,
  createdAt: true,
  updatedAt: true,
} as const;
const orderBy = [{ createdAt: "desc" }, { id: "desc" }] as const;
const fail = (message = "Resource not found", code = "NOT_FOUND"): never => {
  throw new GraphQLError(message, { extensions: { code } });
};
const date = (d: Date | null) => d?.toISOString().slice(0, 10) ?? null;

function dates<T extends object>(row: T): Node {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => [
      key,
      value instanceof Date ? value.toISOString() : value,
    ]),
  );
}

export function linearApi(ctx: WorkspaceAccess) {
  const { userId, teamIds, workspace } = ctx;
  const accounts = linearCustomers(ctx, person, getIssue, project);
  const delivery = linearDelivery(ctx, team, person, issues);
  const portfolio = linearPortfolio(ctx, team, person, projectNode, organization);
  const origin = (process.env.AUTH_URL ?? "").replace(/\/$/, "");
  const userScope = { memberships: { some: { teamId: { in: teamIds } } } };

  // The workspace seat of each user in a page, loaded once for the page: `admin`, `owner` and
  // `guest` are the seat's role, which no team membership implies.
  const seats = new Map<string, Promise<Role | null>>();
  const seat = (id: string) => {
    if (!seats.has(id)) seats.set(id, workspaceRoleOf(workspace.id, id));

    return seats.get(id)!;
  };
  const seatsOf = async (ids: string[]) => {
    const rows = await prisma.workspaceMember.findMany({
      where: { workspaceId: workspace.id, userId: { in: ids } },
      select: { userId: true, role: true },
    });
    const held = new Map(rows.map((row) => [row.userId, row.role]));

    for (const id of ids) seats.set(id, Promise.resolve(held.get(id) ?? null));
  };
  function userNode(u: Prisma.UserGetPayload<{ select: typeof userSelect }>) {
    const displayName = u.name || u.email;

    return {
      ...dates(u),
      name: displayName,
      displayName,
      avatarUrl: u.image,
      initials: displayName
        .split(/\s+/)
        .map((part) => part[0]?.toUpperCase() ?? "")
        .join("")
        .slice(0, 2),
      active: !u.disabled,
      isMe: u.id === userId,
      isAssignable: !u.disabled,
      isMentionable: !u.disabled,
      admin: async () => {
        const role = await seat(u.id);

        return role === "ADMIN" || role === "OWNER";
      },
      owner: async () => (await seat(u.id)) === "OWNER",
      guest: async () => (await seat(u.id)) === "GUEST",
      organization,
      createdIssueCount: () =>
        prisma.issue.count({
          where: { AND: [ctx.issues, { creatorId: u.id, archivedAt: null }] },
        }),
      assignedIssues: (a: Issues) => issues(a, { assigneeId: u.id }),
      createdIssues: (a: Issues) => issues(a, { creatorId: u.id }),
      teams: (a: Page<typeof teamFilter>) =>
        connection(
          "Team",
          a,
          (page) =>
            prisma.team.findMany({
              ...page,
              where: {
                id: { in: teamIds },
                AND: [
                  teamFilter(a.filter),
                  { memberships: { some: { userId: u.id } } },
                ],
              },
              orderBy: pageOrder(a),
              select: { id: true },
            }),
          (row) => team(row.id),
        ),
    };
  }
  const people = new Map<string, Promise<Node | null>>();

  function person(id: string | null) {
    if (!id) return null;
    if (!people.has(id))
      people.set(
        id,
        prisma.user
          .findFirst({ where: { id, ...userScope }, select: userSelect })
          .then((u) => (u ? userNode(u) : null)),
      );

    return people.get(id);
  }
  function users(
    args: Page<typeof userFilter>,
    extra: Prisma.UserWhereInput = {},
  ) {
    return connection(
      "User",
      args,
      (page) =>
        prisma.user
          .findMany({
            ...page,
            where: {
              AND: [
                userScope,
                extra,
                userFilter(args.filter, userId),
                ...(args.includeDisabled ? [] : [{ disabled: false }]),
              ],
            },
            orderBy: pageOrder(args),
            select: userSelect,
          })
          .then(async (rows) => {
            await seatsOf(rows.map((row) => row.id));

            return rows;
          }),
      userNode,
    );
  }
  function team(id: string): Node {
    const row = ctx.teams.get(id)?.team ?? fail();
    const children = [...ctx.teams.values()].flatMap((entry) =>
      entry.team.parentId === id ? [entry.team.id] : [],
    );

    return {
      ...dates(row),
      key: resolveTeamKey(row),
      displayName: row.name,
      description: null,
      private: row.isPrivate,
      timezone: (row as { timezone?: string | null }).timezone ?? "UTC",
      organization,
      // A parent the caller cannot see is unknown to them, as Linear treats it.
      parent: () =>
        row.parentId && ctx.teams.has(row.parentId) ? team(row.parentId) : null,
      issueCount: ({ includeArchived }: { includeArchived?: boolean }) =>
        prisma.issue.count({
          where: {
            teamId: id,
            archivedAt: includeArchived ? undefined : null,
            AND: [ctx.issues],
          },
        }),
      templates: (a: PageArgs) =>
        connection(
          "Template",
          a,
          (page) =>
            prisma.issueTemplate.findMany({
              include: templateInclude,
              ...page,
              where: { teamId: id },
              orderBy: pageOrder(a),
            }),
          templateNode,
        ),
      defaultIssueState: async () => {
        const state = await prisma.workflowStatus.findFirst({
          where: { teamId: id, isDefault: true },
        });
        return state ? workflowNode(state) : null;
      },
      members: (a: Page<typeof userFilter>) =>
        users(a, { memberships: { some: { teamId: id } } }),
      issues: (a: Issues & { includeSubTeams?: boolean }) =>
        issues(a, {
          teamId: a.includeSubTeams ? { in: [id, ...children] } : id,
        }),
      states: (a: Page<typeof stateFilter>) => states(a, id),
      cycles: (a: Page<NamedFilter>) => cycles(a, id),
      labels: (a: Page<NamedFilter>) => labels(a, { teamId: id }),
    };
  }
  function teams(args: Page<typeof teamFilter>) {
    return connection(
      "Team",
      args,
      (page) =>
        prisma.team.findMany({
          ...page,
          where: { id: { in: teamIds }, AND: [teamFilter(args.filter)] },
          orderBy: pageOrder(args),
          select: { id: true },
        }),
      (row) => team(row.id),
    );
  }
  function organization() {
    return {
      ...dates(workspace),
      urlKey: workspace.slug,
      projectStatuses: async () => (await prisma.projectState.findMany({
        where: { workspaceId: workspace.id, archivedAt: null },
        orderBy: [{ type: "asc" }, { position: "asc" }, { id: "asc" }],
      })).map(dates),
      gitBranchFormat: null,
      logoUrl: null,
      teams,
      users: (a: Page<typeof userFilter>) => users(a),
    };
  }
  type NamedFilter = (
    f?: NonNullable<Parameters<typeof named>[0]> & {
      team?: Parameters<typeof teamFilter>[0];
    },
  ) => unknown;
  function workflowNode(s: Prisma.WorkflowStatusGetPayload<object>) {
    return {
      ...s,
      type: s.type,
      team: () => team(s.teamId),
    };
  }
  function states(a: Page<typeof stateFilter>, teamId?: string) {
    return connection(
      "WorkflowState",
      a,
      (page) =>
        prisma.workflowStatus.findMany({
          ...page,
          where: {
            teamId: teamId ?? { in: teamIds },
            AND: [stateFilter(a.filter)],
          },
          orderBy: [{ position: "asc" }, { id: "asc" }],
        }),
      workflowNode,
    );
  }
  function labelNode(l: Label): Node {
    return {
      ...dates(l),
      archivedAt: l.retiredAt?.toISOString() ?? null,
      team: () => (l.teamId ? team(l.teamId) : null),
      parent: async () => {
        if (!l.group) return null;
        const group = await prisma.label.findFirst({
          where: { teamId: l.teamId, isGroup: true, name: l.group },
        });
        return group ? labelNode(group) : null;
      },
      children: (a: Page<NamedFilter>) =>
        labels(
          a,
          l.isGroup ? { teamId: l.teamId, group: l.name } : { id: { in: [] } },
        ),
    };
  }
  type LabelInput = {
    teamId?: string;
    name?: string;
    color?: string;
    parentId?: string | null;
    isGroup?: boolean;
  };
  async function labelById(id: string) {
    return (
      (await prisma.label.findFirst({
        where: { id, teamId: { in: teamIds } },
      })) ?? fail()
    );
  }
  async function saveLabel(input: LabelInput, id?: string, retire?: boolean) {
    const existing = id ? await labelById(id) : null;
    const teamId =
      existing?.teamId ??
      input.teamId ??
      fail("Specify a team", "BAD_USER_INPUT");
    const role = writable(teamId);
    if (existing && role !== "OWNER" && role !== "ADMIN")
      fail("Only an admin may manage existing labels", "FORBIDDEN");
    const group = input.parentId ? await labelById(input.parentId) : null;
    if (group && (!group.isGroup || group.teamId !== teamId || group.retiredAt))
      fail("Choose an active group in this team", "BAD_USER_INPUT");
    const data = {
      ...input,
      group: input.parentId === undefined ? undefined : (group?.name ?? null),
    };
    const row = existing
      ? retire === undefined
        ? await updateLabel(teamId, existing.id, data)
        : await setLabelRetired(teamId, existing.id, retire, userId, role)
      : await createLabel(teamId, data);
    return {
      success: true,
      issueLabel: labelNode(row),
      lastSyncId: row.updatedAt.getTime(),
    };
  }
  function labels(a: Page<NamedFilter>, extra: Prisma.LabelWhereInput = {}) {
    return connection(
      "IssueLabel",
      a,
      (page) =>
        prisma.label.findMany({
          ...page,
          where: {
            teamId: { in: teamIds },
            AND: [extra, named(a.filter)],
            retiredAt: a.includeArchived || extra.issues ? undefined : null,
            team: a.filter?.team ? teamFilter(a.filter.team) : undefined,
          },
          orderBy: pageOrder(a),
        }),
      labelNode,
    );
  }
  type ProjectArgs = PageArgs & {
    filter?: NonNullable<Parameters<typeof named>[0]> & {
      project?: Parameters<typeof named>[0];
    };
  };
  function milestoneNode(m: Milestone): Node {
    return {
      ...dates(m),
      targetDate: date(m.targetDate),
      project: () => project(m.projectId),
      issues: (a: Issues) => issues(a, { milestoneId: m.id }),
      progress: async () => (await workProgress(ctx.issues, {milestoneId: m.id})).percent,
    };
  }
  async function milestone(id: string | null) {
    if (!id) return null;
    const row = await prisma.milestone.findFirst({
      where: { id, project: ctx.projects },
    });
    return row ? milestoneNode(row) : null;
  }
  function milestones(a: ProjectArgs, projectId?: string) {
    return connection(
      "ProjectMilestone",
      a,
      (page) =>
        prisma.milestone.findMany({
          ...page,
          where: {
            projectId,
            ...named(a.filter),
            project: { AND: [ctx.projects, named(a.filter?.project)] },
          },
          // Milestones sit in their own order unless the client asks for Linear's.
          orderBy: a.orderBy
            ? pageOrder(a)
            : [{ sortOrder: "asc" }, { id: "asc" }],
        }),
      milestoneNode,
    );
  }
  function updateNode(row: ProjectUpdate): Node {
    const health = {
      ON_TRACK: "onTrack",
      AT_RISK: "atRisk",
      OFF_TRACK: "offTrack",
    }[row.health];
    return {
      ...dates(row),
      health,
      user: () => person(row.authorId),
      project: () => project(row.projectId),
    };
  }
  function updates(a: ProjectArgs, projectId?: string) {
    return connection(
      "ProjectUpdate",
      a,
      (page) =>
        prisma.projectUpdate.findMany({
          ...page,
          where: {
            projectId,
            archivedAt: a.includeArchived ? undefined : null,
            id: named(a.filter).id,
            project: { AND: [ctx.projects, named(a.filter?.project)] },
          },
          orderBy: pageOrder(a),
        }),
      updateNode,
    );
  }
  type UpdateInput = {
    body?: string;
    health?: "onTrack" | "atRisk" | "offTrack";
    archived?: boolean;
  };
  const updateData = (input: UpdateInput) => ({
    ...input,
    health: input.health
      ? { onTrack: "ON_TRACK", atRisk: "AT_RISK", offTrack: "OFF_TRACK" }[
          input.health
        ]
      : undefined,
  });
  function updateResult(row: ProjectUpdate) {
    const node = updateNode(row);
    return {
      success: true,
      lastSyncId: row.updatedAt.getTime(),
      entityId: row.id,
      entity: node,
      projectUpdate: node,
    };
  }
  async function editUpdate(id: string, input: UpdateInput) {
    const target =
      (await prisma.projectUpdate.findFirst({
        where: { id, project: ctx.projects },
        include: { project: { select: { teamId: true } } },
      })) ?? fail();
    const teamId = target.project.teamId;
    return updateResult(
      await changeProjectUpdate(
        teamId,
        target.projectId,
        id,
        userId,
        writable(teamId),
        updateData(input),
      ),
    );
  }
  const dependencyScope = {
    project: ctx.projects,
    dependsOn: ctx.projects,
    teamId: { in: teamIds },
  };
  function dependencyNode(row: ProjectDependency): Node {
    return {
      ...dates(row),
      updatedAt: row.createdAt.toISOString(),
      type: "blocks",
      project: () => project(row.dependsOnId),
      relatedProject: () => project(row.projectId),
    };
  }
  function dependencies(a: PageArgs, dependsOnId?: string, projectId?: string) {
    return connection(
      "ProjectRelation",
      a,
      (page) =>
        prisma.projectDependency.findMany({
          ...page,
          where: { ...dependencyScope, projectId, dependsOnId },
          orderBy: pageOrder(a),
        }),
      dependencyNode,
    );
  }
  const viewScope: Prisma.SavedViewWhereInput = {
    teamId: { in: teamIds },
    OR: [{ shared: true }, { ownerId: userId }],
  };
  function viewNode(v: SavedView): Node {
    const data = (v.filterJson ?? {}) as Record<string, unknown>;
    const filter = viewToFilter(data);
    const checked = () => {
      if (!filter && Object.keys(data).length)
        fail("Unsupported saved view filter", "BAD_USER_INPUT");
      return filter;
    };
    const group = (key: unknown) => (key === "status" ? "state" : key);
    return {
      ...dates(v),
      team: () => team(v.teamId),
      owner: () => person(v.ownerId),
      modelName: "Issue",
      filterData: () => linearFilterData(checked()),
      viewPreferencesValues: {
        layout: v.layout.toLowerCase(),
        issueGrouping: group(data.listGroup),
        issueSubGrouping: group(data.listSub),
      },
      issues: (a: Issues) => {
        const valid = checked();
        return issues(a, {
          teamId: v.teamId,
          AND: valid ? [compileFilter(valid, { userId })] : [],
        });
      },
    };
  }
  function templateNode(
    row: IssueTemplate & { templateLabels: { labelId: string }[] },
  ): Node {
    return {
      ...dates(row),
      team: () => team(row.teamId),
      content: row.description,
      type: "issue",
      hasFormFields: false,
      templateData: {
        title: row.title,
        description: row.description,
        teamId: row.teamId,
        priority: priorityValue(row.priority),
        estimate: estimateValue(row.estimate),
        labelIds: templateFields(row).labelIds,
      },
    };
  }
  function projectNode(p: Project): Node {
    let scope: ReturnType<typeof workProgress> | undefined;
    const stats = () => (scope ??= workProgress(ctx.issues, {projectId:p.id}));
    let recent: ReturnType<typeof updates> | undefined;
    const latest = async () =>
      (await (recent ??= updates({ first: 1 }, p.id))).nodes[0] ?? null;
    return {
      ...dates(p),
      description: p.summary,
      progress: async () => (await stats()).progress,
      scope: async () => (await stats()).points,
      lead: () => person(p.leadId),
      teams: (a: Page<typeof teamFilter>) =>
        connection(
          "Team",
          a,
          (page) =>
            prisma.team.findMany({
              ...page,
              where: {
                id: { in: teamIds },
                AND: [teamFilter(a.filter)],
                OR: [
                  { id: p.teamId },
                  { projectContributions: { some: { projectId: p.id } } },
                ],
              },
              select: { id: true },
              orderBy: pageOrder(a),
            }),
          (row) => team(row.id),
        ),
      initiativeToProjects: (a: PageArgs) => portfolio.links(a, p.id),
      startDate: date(p.startDate),
      targetDate: date(p.targetDate),
      issues: (a: Issues) => issues(a, { projectId: p.id }),
      needs: (a: PageArgs) => accounts.needs(a, { projectId: p.id }),
      initiatives: (a: PageArgs) => portfolio.byProject(p, a),
      projectMilestones: (a: ProjectArgs) => milestones(a, p.id),
      projectUpdates: (a: ProjectArgs) => updates(a, p.id),
      lastUpdate: latest,
      health: async () => (await latest())?.health,
      status: async () => {
        if (p.statusId) {
          const state = await prisma.projectState.findFirst({
            where: { id: p.statusId, workspaceId: workspace.id },
          });
          if (state) return dates(state);
        }
        const type =
          p.status === "BACKLOG"
            ? "backlog"
            : p.status === "PLANNED"
              ? "planned"
              : p.status === "IN_PROGRESS"
                ? "started"
                : p.status === "COMPLETED"
                  ? "completed"
                  : "canceled";

        return {
          createdAt: p.createdAt.toISOString(),
          updatedAt: p.updatedAt.toISOString(),
          id: `${p.teamId}:${type}`,
          name: p.status,
          type,
          color: "#64748b",
          description: null,
          position: 0,
          indefinite: false,
        };
      },
      relations: (a: PageArgs) => dependencies(a, p.id),
      inverseRelations: (a: PageArgs) => dependencies(a, undefined, p.id),
    };
  }

  async function project(id: string | null) {
    if (!id) return null;
    const p = await prisma.project.findFirst({
      where: { id, AND: [ctx.projects] },
    });

    return p ? projectNode(p) : null;
  }
  function projects(a: Page<typeof named>) {
    return connection(
      "Project",
      a,
      (page) =>
        prisma.project.findMany({
          ...page,
          where: {
            AND: [ctx.projects, named(a.filter)],
            archivedAt: a.includeArchived ? undefined : null,
          },
          orderBy: pageOrder(a),
        }),
      projectNode,
    );
  }
  const cycleNode = (c: Cycle) => ({
    ...dates(c),
    number:
      c.number ??
      (() =>
        prisma.cycle.count({
          where: {
            teamId: c.teamId,
            OR: [
              { startDate: { lt: c.startDate } },
              { startDate: c.startDate, id: { lte: c.id } },
            ],
          },
        })),
    startsAt: c.startDate.toISOString(),
    endsAt: c.endDate.toISOString(),
    team: () => team(c.teamId),
  });

  async function cycle(id: string | null) {
    if (!id) return null;
    const c = await prisma.cycle.findFirst({
      where: { id, teamId: { in: teamIds } },
    });

    return c ? cycleNode(c) : null;
  }
  function cycles(a: Page<NamedFilter>, teamId?: string) {
    return connection(
      "Cycle",
      a,
      (page) =>
        prisma.cycle.findMany({
          ...page,
          where: {
            teamId: teamId ?? { in: teamIds },
            ...named(a.filter),
            team: a.filter?.team ? teamFilter(a.filter.team) : undefined,
            archivedAt: a.includeArchived ? undefined : null,
          },
          orderBy: pageOrder(a),
        }),
      cycleNode,
    );
  }
  function commentNode(c: Comment): Node {
    return {
      ...dates(c),
      resolvingUser: () => person(c.resolvingUserId),
      resolvingComment: async () => {
        if (!c.resolvingCommentId) return null;
        const row = await prisma.comment.findFirst({
          where: { id: c.resolvingCommentId, issueId: c.issueId },
        });
        return row ? commentNode(row) : null;
      },
      user: () => (c.sourceAuthorName ? null : person(c.authorId)),
      issue: () => getIssue(c.issueId),
      parent: async () => {
        if (!c.parentId) return null;
        const parent = await prisma.comment.findFirst({
          where: { id: c.parentId, issueId: c.issueId },
        });

        return parent ? commentNode(parent) : null;
      },
      reactions: async () => {
        const live = await prisma.commentReaction.findMany({
          where: { commentId: c.id },
          orderBy: { id: "asc" },
        });
        const historic = Array.isArray(c.sourceReactions)
          ? c.sourceReactions.flatMap((item) => {
              if (
                !item ||
                typeof item !== "object" ||
                Array.isArray(item) ||
                typeof item.id !== "string" ||
                typeof item.emoji !== "string"
              )
                return [];
              return [
                {
                  id: item.id,
                  emoji: item.emoji,
                  sourceAuthorName: item.name,
                  user: null,
                },
              ];
            })
          : [];
        return [
          ...live.map((r) => ({ ...r, user: () => person(r.userId) })),
          ...historic,
        ];
      },
    };
  }
  async function resolveComment(id: string) {
    return (
      (await prisma.comment.findFirst({
        where: { id, issue: ctx.issues },
        include: { issue: { select: { teamId: true } } },
      })) ?? fail()
    );
  }
  async function modifyComment(id: string, change: unknown) {
    const c = await resolveComment(id);
    const edited = await changeComment(
      c.issue.teamId,
      id,
      userId,
      writable(c.issue.teamId),
      change,
      c.issueId,
    );
    return {
      success: true,
      lastSyncId: edited.updatedAt.getTime(),
      comment: commentNode(edited),
    };
  }
  function comments(a: PageArgs, issueId?: string) {
    return connection(
      "Comment",
      a,
      (page) =>
        prisma.comment.findMany({
          ...page,
          where: {
            issueId,
            issue: {
              ...ctx.issues,
              archivedAt: issueId || a.includeArchived ? undefined : null,
            },
          },
          orderBy: pageOrder(a),
        }),
      commentNode,
    );
  }
  function attachments(a: PageArgs, issueId?: string) {
    return connection(
      "Attachment",
      a,
      (page) =>
        prisma.attachment.findMany({
          ...page,
          where: {
            issueId,
            inline: false,
            issue: {
              ...ctx.issues,
              archivedAt: issueId || a.includeArchived ? undefined : null,
            },
          },
          orderBy: [...orderBy],
        }),
      (r: Attachment) => ({
        ...dates(r),
        title: r.name,
        url: r.url.startsWith("/") ? origin + r.url : r.url,
        issue: () => getIssue(r.issueId),
      }),
    );
  }
  const include = { workflowStatus: true } as const;

  function issueNode(
    i: Issue & {
      workflowStatus: Prisma.WorkflowStatusGetPayload<object> | null;
    },
  ): Node {
    const entry = ctx.teams.get(i.teamId) ?? fail();
    const identifier = issueKeyFor(entry.team, i.number);
    const state =
      i.workflowStatus?.teamId === i.teamId ? i.workflowStatus : null;

    return {
      ...dates(i),
      identifier,
      url: origin + "/" + workspace.slug + "/issue/" + identifier,
      priority: priorityValue(i.priority),
      priorityLabel: priorityLabel(i.priority),
      estimate: estimateValue(i.estimate),
      dueDate: date(i.dueDate),
      team: () => team(i.teamId),
      state: async () => {
        const resolved =
          state ??
          (await prisma.workflowStatus.findFirst({
            where: {
              teamId: i.teamId,
              key: { not: "duplicate" },
              type: stateType(
                i.status,
              ) as Prisma.WorkflowStatusGetPayload<object>["type"],
            },
            orderBy: { position: "asc" },
          }));

        return resolved
          ? workflowNode(resolved)
          : fail("Issue has no matching workflow state", "INVALID_STATE");
      },
      creator: () => (i.externalCreator ? null : person(i.creatorId)),
      assignee: () => person(i.assigneeId),
      cycle: () => cycle(i.cycleId),
      project: () => project(i.projectId),
      projectMilestone: () => milestone(i.milestoneId),
      needs: (a: PageArgs) => accounts.needs(a, { issueId: i.id }),
      releases: (a: PageArgs) => delivery.byIssue(i.id, a),
      relations: (a: PageArgs) => relations(a, i.id),
      inverseRelations: (a: PageArgs) => relations(a, undefined, i.id),
      parent: () => (i.parentId ? getIssue(i.parentId) : null),
      stateHistory: (a: PageArgs) =>
        connection(
          "IssueStateSpan",
          a,
          (page) =>
            prisma.issueStateHistory.findMany({
              ...page,
              where: { issueId: i.id, issue: ctx.issues },
              orderBy: [{ startedAt: "asc" }, { id: "asc" }],
            }),
          (span) => ({
            id: span.id,
            stateId: span.stateId ?? "legacy:" + span.type,
            startedAt: span.startedAt.toISOString(),
            endedAt: span.endedAt?.toISOString() ?? null,
            state: async () => {
              if (!span.stateId) return null;
              const status = await prisma.workflowStatus.findFirst({
                where: { id: span.stateId, teamId: i.teamId },
              });

              if (status) return workflowNode(status);
              return {
                id: span.stateId,
                name: span.name,
                type: span.type,
                color: "",
                position: 0,
                team: () => team(i.teamId),
              };
            },
          }),
        ),
      children: (a: Issues) => issues(a, { parentId: i.id }),
      labels: (a: Page<NamedFilter>) =>
        labels(a, { teamId: i.teamId, issues: { some: { issueId: i.id } } }),
      subscribers: (a: Page<typeof userFilter>) =>
        users(a, { issueSubscriptions: { some: { issueId: i.id } } }),
      comments: (a: PageArgs) => comments(a, i.id),
      attachments: (a: PageArgs) => attachments(a, i.id),
    };
  }
  function findIssue(id: string) {
    const match = /^(.+)-(\d+)$/.exec(id);
    const candidates = match
      ? [...ctx.teams.values()].filter(({ team: t }) =>
          teamKeyNames(t).some(
            (k) => k.toUpperCase() === match[1]!.toUpperCase(),
          ),
        )
      : [];
    const number = Number(match?.[2]);
    const key =
      match && candidates.length === 1 && number <= 2147483647
        ? {
            OR: [
              { teamId: candidates[0]!.team.id, number },
              { previousNumbers: { some: { teamId: candidates[0]!.team.id, number } } },
            ],
          }
        : { id };

    return prisma.issue.findFirst({
      where: { ...key, AND: [ctx.issues] },
      include,
    });
  }
  async function getIssue(id: string): Promise<Node | null> {
    const row = await findIssue(id);

    return row ? issueNode(row) : null;
  }
  async function issues(a: Issues, extra: Prisma.IssueWhereInput = {}) {
    const filter: Prisma.IssueWhereInput = {
      archivedAt: a.includeArchived ? undefined : null,
      AND: [ctx.issues, extra, issueFilter(a.filter, userId)],
    };

    if (a.term) {
      const contains = { contains: a.term, mode: "insensitive" as const };

      filter.OR = [{ title: contains }, { description: contains }];
      if (a.includeComments)
        filter.OR.push({ comments: { some: { body: contains } } });
    }

    const pageResult = await connection(
      a.term != null ? "IssueSearchResult" : "Issue",
      a,
      (page) =>
        prisma.issue.findMany({
          ...page,
          where: filter,
          include,
          orderBy: [{ [a.orderBy ?? "createdAt"]: "desc" }, { id: "desc" }],
        }),
      issueNode,
    );

    return {
      ...pageResult,
      totalCount: () => prisma.issue.count({ where: filter }),
    };
  }
  // Inverse blocking and duplicate rows are materialized internally. Linear exposes one edge.
  const relationScope: Prisma.IssueRelationWhereInput = {
    fromIssue: ctx.issues,
    toIssue: ctx.issues,
    type: { in: ["RELATED", "DUPLICATE", "BLOCKS"] },
  };
  function relationNode(row: IssueRelation): Node {
    return {
      ...dates(row),
      updatedAt: row.createdAt.toISOString(),
      issue: () => getIssue(row.fromIssueId),
      relatedIssue: () => getIssue(row.toIssueId),
      type: row.type.toLowerCase(),
    };
  }
  function relations(a: PageArgs, fromIssueId?: string, toIssueId?: string) {
    return connection(
      "IssueRelation",
      a,
      (page) =>
        prisma.issueRelation.findMany({
          ...page,
          where: { ...relationScope, fromIssueId, toIssueId },
          orderBy: pageOrder(a),
        }),
      relationNode,
    );
  }
  async function relation(id: string) {
    return (
      (await prisma.issueRelation.findFirst({
        where: { ...relationScope, id },
        include: {
          fromIssue: { select: { teamId: true } },
          toIssue: { select: { teamId: true } },
        },
      })) ?? fail()
    );
  }
  async function archive(id: string, mode: "archive" | "restore" | "trash") {
    const row = (await findIssue(id)) ?? fail();
    const role = writable(row.teamId);
    if (mode === "trash") {
      // The recoverable Verk snapshot owns a single issue. Refuse a partial tree deletion.
      if (
        await prisma.issue.count({
          where: { parentId: row.id, teamId: row.teamId },
        })
      )
        fail("Move or delete the sub-issues first", "BAD_USER_INPUT");
      await deleteIssue(row.teamId, row.id, role, userId, {
        revision: row.revision,
      });
      return { success: true, entity: null, lastSyncId: row.revision + 1 };
    }
    const saved = await (mode === "restore" ? restoreIssue : archiveIssue)(
      row.teamId,
      row.id,
      role,
      userId,
    );
    return {
      success: true,
      entity: await getIssue(row.id),
      lastSyncId: saved?.revision ?? row.revision,
    };
  }
  function writable(id: string) {
    const entry = ctx.teams.get(id);

    if (ctx.readOnly || !entry || entry.role === "GUEST")
      return fail("Write access required", "FORBIDDEN");

    return entry.role;
  }
  type ProjectInput = {
    statusId?: string | null;
    name?: string;
    teamIds?: string[];
    description?: string | null;
    leadId?: string | null;
    startDate?: string | null;
    targetDate?: string | null;
    initiativeIds?: string[];
  };
  async function savePlan(
    { description, ...input }: ProjectInput,
    id?: string,
  ) {
    const owner =
      id !== undefined
        ? (
            await prisma.project.findFirst({
              where: { id, AND: [ctx.projects] },
              select: { teamId: true },
            })
          )?.teamId
        : input.teamIds?.[0];
    if (!owner || input.teamIds?.some((teamId) => !ctx.teams.has(teamId)))
      return fail("Select accessible teams", "BAD_USER_INPUT");
    const role = writable(owner);
    const data = { ...input, summary: description === null ? "" : description };
    const result =
      id !== undefined
        ? await updateProject(owner, id, data, role)
        : await createProject(owner, data, role);
    return {
      project: projectNode(result),
      success: true,
      lastSyncId: result.updatedAt.getTime(),
    };
  }
  async function inputFor(teamId: string, input: Write) {
    const { stateId, teamId: requested, ...data } = input;
    const { parentId, assigneeId, projectId, cycleId, labelIds } = data;

    if (
      (requested && requested !== teamId) ||
      (parentId &&
        !(await prisma.issue.findFirst({
          where: { id: parentId, teamId, AND: [ctx.issues] },
          select: { id: true },
        }))) ||
      (stateId &&
        !(await prisma.workflowStatus.count({
          where: { id: stateId, teamId },
        }))) ||
      (assigneeId &&
        !(await prisma.membership.count({
          where: { userId: assigneeId, teamId },
        }))) ||
      (projectId &&
        !(await prisma.project.count({
          where: {
            id: projectId,
            OR: [{ teamId }, { contributors: { some: { teamId } } }],
            archivedAt: null,
          },
        }))) ||
      (cycleId &&
        !(await prisma.cycle.count({
          where: { id: cycleId, teamId, archivedAt: null },
        }))) ||
      (labelIds &&
        (await prisma.label.count({
          where: { id: { in: labelIds }, teamId },
        })) !== labelIds.length)
    )
      fail("Invalid issue reference", "BAD_USER_INPUT");
    if (data.description === null) data.description = "";

    return { ...data, workflowStatusId: stateId };
  }

  type Subscription = { id: string; userId?: string; userEmail?: string };
  async function subscribe(args: Subscription, enabled: boolean) {
    const target = (await findIssue(args.id)) ?? fail();

    writable(target.teamId);
    if (args.userId != null && args.userEmail != null)
      fail("Choose either userId or userEmail", "BAD_USER_INPUT");
    let recipient = userId;

    if (args.userId != null || args.userEmail != null) {
      const member = await prisma.membership.findFirst({
        where: {
          teamId: target.teamId,
          user: {
            id: args.userId ?? undefined,
            email:
              args.userEmail != null
                ? { equals: args.userEmail, mode: "insensitive" }
                : undefined,
            disabled: false,
          },
        },
        select: { userId: true },
      });

      if (!member || !(await canSeeIssue(target.teamId, member.userId, target)))
        return fail();
      recipient = member.userId;
    }
    const { ensureSubscribed, unsubscribe } = await import("./notifications");

    if (enabled) await ensureSubscribed(target.id, recipient);
    else await unsubscribe(target.id, recipient);

    return {
      success: true,
      lastSyncId: target.revision,
      issue: issueNode(target),
    };
  }

  return {
    ...linearNotifications(ctx, team, person, getIssue),
    issueSubscribe: (args: Subscription) => subscribe(args, true),
    issueUnsubscribe: (args: Subscription) => subscribe(args, false),
    issueReminder: async ({
      id,
      reminderAt,
    }: {
      id: string;
      reminderAt: string;
    }) => {
      const issue = (await findIssue(id)) ?? fail();
      const role = writable(issue.teamId);
      const { changeSchedule } = await import("./issue-schedules");

      await changeSchedule(
        issue.teamId,
        userId,
        issue.id,
        { action: "remind", at: notificationInstant(reminderAt, true) },
        new Date(),
        role,
        undefined,
        true,
      );

      return { success: true, lastSyncId: issue.revision, issue: null };
    },
    ...linearWebhooks(ctx, team, person),
    ...delivery.root,
    ...portfolio.root,
    ...accounts.root,
    projectUpdateCreate: async ({
      input,
    }: {
      input: UpdateInput & { projectId: string };
    }) => {
      const target =
        (await prisma.project.findFirst({
          where: { id: input.projectId, AND: [ctx.projects], archivedAt: null },
          select: { teamId: true },
        })) ?? fail();
      writable(target.teamId);
      return updateResult(
        await addProjectUpdate(
          target.teamId,
          input.projectId,
          userId,
          updateData(input),
        ),
      );
    },
    projectUpdateUpdate: ({ id, input }: { id: string; input: UpdateInput }) =>
      editUpdate(id, input),
    projectUpdateArchive: ({ id }: { id: string }) =>
      editUpdate(id, { archived: true }),
    projectUpdateUnarchive: ({ id }: { id: string }) =>
      editUpdate(id, { archived: false }),
    projectUpdateDelete: ({ id }: { id: string }) =>
      editUpdate(id, { archived: true }),
    projectMilestone: async ({ id }: { id: string }) =>
      (await milestone(id)) ?? fail(),
    projectMilestones: (a: ProjectArgs) => milestones(a),
    projectCreate: ({ input }: { input: ProjectInput }) => savePlan(input),
    projectUpdate: async ({
      id,
      input,
    }: {
      id: string;
      input?: ProjectInput;
    }) =>
      input
        ? savePlan(input, id)
        : updateNode(
            (await prisma.projectUpdate.findFirst({
              where: { id, project: ctx.projects },
            })) ?? fail(),
          ),
    projectUpdates: (a: ProjectArgs) => updates(a),
    projectRelation: async ({ id }: { id: string }) =>
      dependencyNode(
        (await prisma.projectDependency.findFirst({
          where: { id, ...dependencyScope },
        })) ?? fail(),
      ),
    projectRelations: (a: PageArgs) => dependencies(a),
    templates: async () =>
      (
        await prisma.issueTemplate.findMany({
          include: templateInclude,
          where: { teamId: { in: teamIds } },
          orderBy: [...orderBy],
        })
      ).map(templateNode),
    template: async ({ id }: { id: string }) =>
      templateNode(
        (await prisma.issueTemplate.findFirst({
          include: templateInclude,
          where: { id, teamId: { in: teamIds } },
        })) ?? fail(),
      ),
    customView: async ({ id }: { id: string }) =>
      viewNode(
        (await prisma.savedView.findFirst({ where: { id, ...viewScope } })) ??
          fail(),
      ),
    customViews: (a: Page<NamedFilter>) =>
      connection(
        "CustomView",
        a,
        (page) =>
          prisma.savedView.findMany({
            ...page,
            where: {
              ...viewScope,
              ...named(a.filter),
              team: teamFilter(a.filter?.team),
            },
            orderBy: pageOrder(a),
          }),
        viewNode,
      ),
    viewer: () => person(userId),
    organization,
    user: ({ id }: { id: string }) => person(id),
    team: ({ id }: { id: string }) => team(id),
    teams,
    users: (a: Page<typeof userFilter>) => users(a),
    workflowStates: (a: Page<typeof stateFilter>) => states(a),
    issueLabel: async ({ id }: { id: string }) =>
      labelNode(await labelById(id)),
    issueLabelCreate: ({ input }: { input: LabelInput }) => saveLabel(input),
    issueLabelUpdate: ({ input, id }: { input: LabelInput; id: string }) =>
      saveLabel(input, id),
    issueLabelRetire: ({ id }: { id: string }) => saveLabel({}, id, true),
    issueLabelRestore: ({ id }: { id: string }) => saveLabel({}, id, false),
    issueLabels: (a: Page<NamedFilter>) => labels(a),
    projectStatus: async ({ id }: { id: string }) => {
      const row = await prisma.projectState.findFirst({ where: { id, workspaceId: workspace.id } });
      return row ? dates(row) : fail("Project status not found", "NOT_FOUND");
    },
    projectStatuses: (a: PageArgs) => connection("ProjectStatus", a,
      page => prisma.projectState.findMany({
        ...page, where: { workspaceId: workspace.id, archivedAt: a.includeArchived ? undefined : null },
        orderBy: pageOrder(a),
      }), dates),
    projects,
    project: ({ id }: { id: string }) => project(id),
    cycles: (a: Page<NamedFilter>) => cycles(a),
    cycle: ({ id }: { id: string }) => cycle(id),
    issue: ({ id }: { id: string }) => getIssue(id),
    issues: (a: Issues) => issues(a),
    searchIssues: (a: Issues) => issues(a),
    comments: (a: PageArgs) => comments(a),
    attachments: (a: PageArgs) => attachments(a),
    issueCreate: async ({
      input,
    }: {
      input: Write & { teamId: string; templateId?: string };
    }) => {
      writable(input.teamId);
      const { templateId, ...requested } = input;
      const base = templateId
        ? templateFields(
            (await prisma.issueTemplate.findFirst({
              where: { id: templateId, teamId: input.teamId },
              include: templateInclude,
            })) ?? fail(),
          )
        : null;
      const patch = await inputFor(input.teamId, requested);
      const created = await createIssue(
        input.teamId,
        userId,
        base
          ? {
              title: base.title,
              description: base.description,
              priority: base.priority,
              estimate: base.estimate,
              ...patch,
              labelIds: [
                ...new Set([...base.labelIds, ...(patch.labelIds ?? [])]),
              ],
            }
          : patch,
      );

      return {
        success: true,
        lastSyncId: created.revision,
        issue: await getIssue(created.id),
      };
    },
    issueArchive: ({ id, trash }: { id: string; trash?: boolean }) =>
      archive(id, trash ? "trash" : "archive"),
    issueUnarchive: ({ id }: { id: string }) => archive(id, "restore"),
    issueDelete: ({
      id,
      permanentlyDelete,
    }: {
      id: string;
      permanentlyDelete?: boolean;
    }) => {
      if (permanentlyDelete)
        fail(
          "Permanent deletion is unavailable through this endpoint",
          "BAD_USER_INPUT",
        );
      return archive(id, "trash");
    },
    issueRelation: async ({ id }: { id: string }) =>
      relationNode(await relation(id)),
    issueRelations: (a: PageArgs) => relations(a),
    issueRelationCreate: async ({
      input,
    }: {
      input: {
        issueId: string;
        relatedIssueId: string;
        type: "blocks" | "related" | "duplicate" | "similar";
      };
    }) => {
      if (input.type === "similar")
        fail("Similarity is calculated and cannot be stored", "BAD_USER_INPUT");
      const from = (await findIssue(input.issueId)) ?? fail();
      const to = (await findIssue(input.relatedIssueId)) ?? fail();
      const role = writable(from.teamId);
      if (from.teamId !== to.teamId)
        fail("Link issues in the same team", "BAD_USER_INPUT");
      const saved = await addRelation(
        from.teamId,
        from.id,
        { toIssueId: to.id, type: input.type.toUpperCase() },
        userId,
        undefined,
        { role },
      );
      const row = await relation(saved.id);
      return {
        success: true,
        issueRelation: relationNode(row),
        lastSyncId: row.createdAt.getTime(),
      };
    },
    issueRelationDelete: async ({ id }: { id: string }) => {
      const row = await relation(id);
      const role = writable(row.fromIssue.teamId);
      if (row.fromIssue.teamId !== row.toIssue.teamId)
        fail("Cross-team links require workspace access", "BAD_USER_INPUT");
      await removeRelation(
        row.fromIssue.teamId,
        id,
        { userId, role },
        row.fromIssueId,
      );
      return { success: true, entityId: id, lastSyncId: Date.now() };
    },
    issueUpdate: async ({ id, input }: { id: string; input: Write }) => {
      const target = (await findIssue(id)) ?? fail();
      const role = writable(target.teamId);
      const { labelIds, addedLabelIds, removedLabelIds, ...patch } =
        await inputFor(target.teamId, input);
      const labels =
        labelIds != null || addedLabelIds != null || removedLabelIds != null
          ? {
              labelIds: labelIds ?? undefined,
              addedLabelIds: addedLabelIds ?? undefined,
              removedLabelIds: removedLabelIds ?? undefined,
            }
          : undefined;
      const saved = await updateIssue(
        target.teamId,
        target.id,
        { ...patch, revision: target.revision },
        role,
        userId,
        undefined,
        labels,
      );

      return {
        success: true,
        lastSyncId: saved?.revision ?? target.revision,
        issue: await getIssue(target.id),
      };
    },
    comment: async ({ id }: { id: string }) =>
      commentNode(await resolveComment(id)),
    commentUpdate: ({ id, input }: { id: string; input: { body?: string } }) =>
      modifyComment(id, { ...input, action: "edit" }),
    commentResolve: ({
      id,
      resolvingCommentId,
    }: {
      id: string;
      resolvingCommentId?: string;
    }) => modifyComment(id, { action: "resolve", resolvingCommentId }),
    commentUnresolve: ({ id }: { id: string }) =>
      modifyComment(id, { action: "reopen" }),
    commentDelete: async ({ id }: { id: string }) => {
      const c = await resolveComment(id);
      await deleteComment(
        c.issue.teamId,
        id,
        userId,
        writable(c.issue.teamId),
        c.issueId,
      );
      return { success: true, entityId: id, lastSyncId: Date.now() };
    },
    commentCreate: async ({
      input,
    }: {
      input: { issueId: string; body: string; parentId?: string };
    }) => {
      if (!input.issueId || !input.body)
        fail("Provide an issue ID and comment body", "BAD_USER_INPUT");
      const target = (await findIssue(input.issueId)) ?? fail();

      writable(target.teamId);
      const c = await addComment(target.teamId, target.id, userId, {
        body: input.body,
        parentId: input.parentId ?? undefined,
      });

      return {
        success: true,
        lastSyncId: c.createdAt.getTime(),
        comment: commentNode(c),
      };
    },
  };
}
