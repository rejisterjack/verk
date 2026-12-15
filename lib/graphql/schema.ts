import type { Role } from "@/lib/generated/prisma/client";

import {
  buildSchema,
  type DocumentNode,
  type GraphQLSchema,
  GraphQLError,
  Kind,
  type SelectionSetNode,
  parse,
  validate,
} from "graphql";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import {
  agentContextEnabled,
  knowledgeWorkspaceEnabled,
  phasesEnabled,
} from "@/lib/feature-flags";
import { assertRole } from "@/lib/roles";
import * as comments from "@/lib/services/comments";
import * as cycles from "@/lib/services/cycles";
import * as issues from "@/lib/services/issues";
import * as labels from "@/lib/services/labels";
import { canSeeIssue, guestIssueScope } from "@/lib/services/guest-scope";
import * as projects from "@/lib/services/projects";
import { getWorkflow } from "@/lib/services/workflow";

/**
 * GraphQL over the same services the REST API and MCP use, so every permission check, validation
 * and side effect (webhooks, automations, audit) behaves identically. One endpoint per team:
 * `POST /api/teams/{teamId}/graphql`.
 */
export const typeDefs = /* GraphQL */ `
  enum IssueStatus {
    BACKLOG
    TODO
    IN_PROGRESS
    DONE
    CANCELLED
  }
  enum Priority {
    NONE
    URGENT
    HIGH
    MEDIUM
    LOW
  }

  type User {
    id: ID!
    name: String
    email: String!
  }
  type Label {
    id: ID!
    name: String!
    color: String!
    group: String
  }
  type Cycle {
    id: ID!
    name: String!
    startDate: String!
    endDate: String!
    isActive: Boolean!
  }
  type Project {
    id: ID!
    name: String!
    summary: String!
    status: String!
    startDate: String
    targetDate: String
  }
  type WorkflowStatus {
    id: ID!
    name: String!
    type: String!
    color: String!
  }
  type Comment {
    id: ID!
    body: String!
    createdAt: String!
    author: User
  }
  type Issue {
    id: ID!
    number: Int!
    title: String!
    description: String!
    status: IssueStatus!
    priority: Priority!
    estimate: String!
    dueDate: String
    startDate: String
    revision: Int!
    createdAt: String!
    updatedAt: String!
    assignee: User
    creator: User
    cycle: Cycle
    project: Project
    labels: [Label!]!
    comments: [Comment!]!
  }
  type IssuePage {
    issues: [Issue!]!
    nextCursor: String
  }

  type Initiative {
    id: ID!
    name: String!
    targetDate: String
    health: String!
    parentId: ID
    projects: [Project!]!
  }
  type Pipeline {
    id: ID!
    name: String!
  }
  type PipelineStage {
    id: ID!
    name: String!
    position: Int!
  }
  type ReleaseIssue {
    id: ID!
    number: Int!
    title: String!
    status: String!
  }
  type Release {
    id: ID!
    name: String!
    targetDate: String
    pipeline: Pipeline
    stage: PipelineStage
    issues: [ReleaseIssue!]!
  }
  type SavedView {
    id: ID!
    name: String!
    layout: String!
    pinned: Boolean!
    """
    The stored filter tree as JSON text. Pass it as IssueFilterInput.filter.
    """
    filter: String!
  }
  type Document {
    id: ID!
    title: String!
    body: String!
    projectId: ID
    initiativeId: ID
    updatedAt: String!
  }
  type CustomerRequest {
    id: ID!
    body: String!
    issueId: ID
  }
  type Customer {
    id: ID!
    name: String!
    domain: String!
    tier: String!
    arr: Int!
    requests: [CustomerRequest!]!
  }
  type ProjectDependency {
    id: ID!
    projectId: ID!
    projectName: String!
    dependsOnId: ID!
    dependsOnName: String!
  }
  type DependencyConflict {
    projectId: ID!
    dependsOnId: ID!
    kind: String!
    message: String!
  }
  type DependencyReport {
    dependencies: [ProjectDependency!]!
    conflicts: [DependencyConflict!]!
    ready: [ID!]!
  }

  input IssueFilterInput {
    status: [IssueStatus!]
    priority: Priority
    assigneeId: ID
    cycleId: ID
    projectId: ID
    search: String
    """
    A filter tree as JSON (the same shape as the REST \`filter\` parameter).
    """
    filter: String
    cursor: String
    take: Int
  }
  input CreateIssueInput {
    title: String!
    description: String
    status: IssueStatus
    priority: Priority
    assigneeId: ID
    cycleId: ID
    projectId: ID
    labelIds: [ID!]
  }
  input UpdateIssueInput {
    title: String
    description: String
    status: IssueStatus
    priority: Priority
    assigneeId: ID
    cycleId: ID
    projectId: ID
    revision: Int
  }

  input CreateInitiativeInput {
    name: String!
    targetDate: String
    parentId: ID
  }
  input UpdateInitiativeInput {
    name: String
    targetDate: String
    health: String
  }
  input CreateReleaseInput {
    name: String!
    targetDate: String
    pipelineId: ID
    stageId: ID
  }

  type Query {
    issue(id: ID, number: Int): Issue
    issues(filter: IssueFilterInput): IssuePage!
    projects: [Project!]!
    cycles: [Cycle!]!
    labels: [Label!]!
    members: [User!]!
    workflowStatuses: [WorkflowStatus!]!
    initiatives: [Initiative!]!
    releases: [Release!]!
    views: [SavedView!]!
    documents: [Document!]!
    customers: [Customer!]!
    projectDependencies: DependencyReport!
    projectPhases(projectId: ID!): [Phase!]!
    contextSnapshot(id: ID!): ContextSnapshot
    changeProposals(status: String): [ChangeProposal!]!
    knowledgeSpaces: [KnowledgeSpace!]!
    knowledgePage(id: ID!): KnowledgePage
    pageTree(spaceId: ID!): [PageTreeNode!]!
    documentRevisions(pageId: ID!): [DocumentRevision!]!
    documentReviews(pageId: ID!): [DocumentReview!]!
    evaluatePhase(phaseId: ID!): String!
  }

  type Phase {
    id: ID!
    name: String!
    slug: String!
    goal: String!
    status: String!
    position: Int!
    revision: Int!
    startDate: String
    endDate: String
    requirementStats: PhaseRequirementStats!
    issueCount: Int!
  }

  type PhaseRequirementStats {
    total: Int!
    satisfied: Int!
  }

  type ContextSnapshot {
    id: ID!
    kind: String!
    targetId: ID!
    uri: String!
    contentHash: String!
    tokenBudget: Int!
    tokenEstimate: Int!
    markdown: String
    createdAt: String!
  }

  type ChangeProposal {
    id: ID!
    kind: String!
    status: String!
    reason: String
    reviewedAt: String
    appliedAt: String
    lastError: String
    createdAt: String!
  }

  type Mutation {
    createIssue(input: CreateIssueInput!): Issue!
    updateIssue(id: ID!, input: UpdateIssueInput!): Issue!
    addComment(issueId: ID!, body: String!): Comment!
    createInitiative(input: CreateInitiativeInput!): Initiative!
    updateInitiative(id: ID!, input: UpdateInitiativeInput!): Initiative!
    createRelease(input: CreateReleaseInput!): Release!
    setIssueRelease(issueId: ID!, releaseId: ID, stageId: ID): Boolean!
    setCustomerValue(customerId: ID!, tier: String, arr: Int): Customer!
    addProjectDependency(projectId: ID!, dependsOnId: ID!): Boolean!
    removeProjectDependency(projectId: ID!, dependsOnId: ID!): Boolean!
    createProject(name: String!): Project!
    createCycle(name: String!, startDate: String!, endDate: String!): Cycle!
    createLabel(name: String!, color: String!): Label!
    archiveIssue(id: ID!): Boolean!
    restoreIssue(id: ID!): Boolean!
    createPhase(projectId: ID!, input: CreatePhaseInput!): Phase!
    deletePhase(projectId: ID!, phaseId: ID!): Boolean!
    addPhaseRequirement(phaseId: ID!, input: PhaseRequirementInput!): Boolean!
    recordPhaseApproval(phaseId: ID!, kind: String!, note: String): Boolean!
    transitionPhase(
      phaseId: ID!
      to: String!
      reason: String
      override: Boolean
    ): Boolean!
    createKnowledgePage(input: CreateKnowledgePageInput!): KnowledgePage!
    updateKnowledgePage(
      id: ID!
      input: UpdateKnowledgePageInput!
    ): KnowledgePage!
    requestPageReview(pageId: ID!, reviewerIds: [String!]!): DocumentReview!
    decidePageReview(
      pageId: ID!
      reviewId: ID!
      decision: String!
      note: String
    ): DocumentReview!
  }

  input CreatePhaseInput {
    name: String!
    goal: String
    startDate: String
    endDate: String
  }

  input PhaseRequirementInput {
    type: String!
    issueId: ID
    milestoneId: ID
    documentId: ID
    dependsOnPhaseId: ID
    approverId: ID
    label: String
  }

  type KnowledgeSpace {
    id: ID!
    name: String!
    slug: String!
    description: String!
    visibility: String!
    defaultCapability: String!
    reviewIntervalDays: Int
  }

  type KnowledgePage {
    id: ID!
    title: String!
    slug: String
    body: String
    spaceId: ID
    parentId: ID
    lifecycle: String!
    revision: Int!
    inheritAccess: Boolean
    ownerId: ID
    currentRevisionId: ID
    approvedRevisionId: ID
    reviewDueAt: String
    updatedAt: String
  }

  type PageTreeNode {
    id: ID!
    title: String!
    slug: String
    position: Int
    lifecycle: String
    children: [PageTreeNode!]!
  }

  type DocumentRevision {
    id: ID!
    revisionNumber: Int!
    kind: String!
    changeSource: String!
    changeSummary: String
    contentHash: String
    authorId: ID!
    createdAt: String!
  }

  type DocumentReview {
    id: ID!
    status: String!
    revisionId: ID!
    requestedById: ID!
    reviewerIds: [String!]!
    note: String
    decidedAt: String
    createdAt: String!
  }

  input CreateKnowledgePageInput {
    spaceId: ID!
    title: String!
    body: String
    parentId: ID
  }

  input UpdateKnowledgePageInput {
    title: String
    body: String
    baseMarkdown: String
    revision: Int
  }
`;

export type GqlContext = {
  teamId: string;
  userId: string;
  role: Role;
};

type Json = Record<string, unknown>;

const iso = (value: unknown) =>
  value instanceof Date ? value.toISOString() : (value ?? null);

/** The workspace behind this endpoint's team — every knowledge resolver is workspace-scoped. */
async function gqlWorkspaceId(ctx: GqlContext) {
  const { prisma } = await import("@/lib/db");
  const team = await prisma.team.findUnique({
    where: { id: ctx.teamId },
    select: { workspaceId: true },
  });

  if (!team?.workspaceId) throw new Error("Workspace not found");

  return team.workspaceId;
}

function shapeIssue(row: Json) {
  return {
    ...row,
    dueDate: iso(row.dueDate),
    startDate: iso(row.startDate),
    createdAt: iso(row.createdAt),
    updatedAt: iso(row.updatedAt),
    labels: ((row.labels as { label: Json }[] | undefined) ?? []).map(
      (entry) => entry.label,
    ),
  };
}

function shapeRelease(row: Json) {
  const issueRows = (row.issues as { issue: Json }[] | undefined) ?? [];

  return {
    ...row,
    targetDate: iso(row.targetDate),
    issues: issueRows.map((entry) => entry.issue),
  };
}

// The resolvers as written. `rootValue` below is this object with the resolvers of
// switched-off staged surfaces wrapped, so gating lives in exactly one place.
const resolvers = {
  async issue(args: { id?: string; number?: number }, ctx: GqlContext) {
    if (args.id == null && args.number == null) {
      throw new AuthError("Pass an id or a number", "BAD_REQUEST", 400);
    }
    const row =
      args.id != null
        ? await issues.getIssueById(ctx.teamId, args.id)
        : await issues.getIssueByNumber(ctx.teamId, args.number!);

    if (row && !(await canSeeIssue(ctx.teamId, ctx.userId, row))) return null;

    return row ? shapeIssue(row as unknown as Json) : null;
  },
  async issues(args: { filter?: Json }, ctx: GqlContext) {
    const result = await issues.listIssues(ctx.teamId, args.filter ?? {}, {
      userId: ctx.userId,
    });

    return {
      issues: result.issues.map((row) => shapeIssue(row as unknown as Json)),
      nextCursor: result.nextCursor ?? null,
    };
  },
  async projects(_args: unknown, ctx: GqlContext) {
    const scope = await guestIssueScope(ctx.teamId, ctx.userId);
    const allowed = scope ? (scope.projectId as { in: string[] }).in : null;
    const rows = (await projects.listProjects(ctx.teamId)).filter(
      (row) => !allowed || allowed.includes(row.id),
    );

    return rows.map((row) => ({
      ...row,
      startDate: iso(row.startDate),
      targetDate: iso(row.targetDate),
    }));
  },
  async cycles(_args: unknown, ctx: GqlContext) {
    const rows = await cycles.listCycles(ctx.teamId);

    return rows.map((row) => ({
      ...row,
      startDate: iso(row.startDate),
      endDate: iso(row.endDate),
    }));
  },
  labels: (_args: unknown, ctx: GqlContext) => labels.listLabels(ctx.teamId),
  async members(_args: unknown, ctx: GqlContext) {
    const rows = await prisma.membership.findMany({
      where: { teamId: ctx.teamId },
      select: { user: { select: { id: true, name: true, email: true } } },
    });

    return rows.map((row) => row.user);
  },
  workflowStatuses: (_args: unknown, ctx: GqlContext) =>
    getWorkflow(ctx.teamId),

  // The planning surface can expose projects, issues and customer detail that a project-scoped
  // guest must not see, so it needs MEMBER or above, same as the MCP tools.
  async initiatives(_args: unknown, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const rows = await projects.listInitiatives(ctx.teamId);

    return rows.map((row) => ({
      ...row,
      targetDate: iso(row.targetDate),
      projects: row.projects.map((project) => ({
        ...project,
        summary: "",
        startDate: null,
        targetDate: iso(project.targetDate),
      })),
    }));
  },
  async releases(_args: unknown, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { listReleases } = await import("@/lib/services/releases");

    return (await listReleases(ctx.teamId)).map((row) =>
      shapeRelease(row as unknown as Json),
    );
  },
  async views(_args: unknown, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { listViews } = await import("@/lib/services/views");
    const rows = await listViews(ctx.teamId);

    return rows
      .filter((row) => row.shared || row.ownerId === ctx.userId)
      .map((row) => ({
        id: row.id,
        name: row.name,
        layout: row.layout,
        pinned: row.pinned,
        filter: JSON.stringify(row.filterJson ?? {}),
      }));
  },
  async documents(_args: unknown, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { listTeamDocumentsForPrincipal } =
      await import("@/lib/services/knowledge-pages");

    return (
      await listTeamDocumentsForPrincipal(ctx.teamId, {
        type: "user",
        userId: ctx.userId,
      })
    ).map((row) => ({
      id: row.id,
      title: row.title,
      body: row.body,
      projectId: row.projectId,
      initiativeId: row.initiativeId,
      updatedAt: iso(row.updatedAt),
    }));
  },
  async knowledgeSpaces(_args: unknown, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const workspaceId = await gqlWorkspaceId(ctx);
    const { listKnowledgeSpaces } =
      await import("@/lib/services/knowledge-spaces");

    return listKnowledgeSpaces(workspaceId, {
      type: "user",
      userId: ctx.userId,
    });
  },
  async knowledgePage(args: { id: string }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { getKnowledgePage } = await import("@/lib/services/knowledge-pages");
    const detail = await getKnowledgePage(args.id, {
      type: "user",
      userId: ctx.userId,
    });

    return {
      id: detail.page.id,
      title: detail.page.title,
      slug: detail.page.slug,
      body: detail.page.body,
      spaceId: detail.page.spaceId,
      parentId: detail.page.parentId,
      lifecycle: detail.page.lifecycle,
      revision: detail.page.revision,
      inheritAccess: detail.page.inheritAccess,
      ownerId: detail.page.ownerId,
      currentRevisionId: detail.page.currentRevisionId,
      approvedRevisionId: detail.page.approvedRevisionId,
      reviewDueAt: iso(detail.page.reviewDueAt),
      updatedAt: iso(detail.page.updatedAt),
    };
  },
  async pageTree(args: { spaceId: string }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { listSpacePages } = await import("@/lib/services/knowledge-pages");
    const pages = await listSpacePages(args.spaceId, {
      type: "user",
      userId: ctx.userId,
    });

    type PageRow = Record<string, unknown> & {
      id: string;
      parentId: string | null;
      position: number;
    };
    type TreeNode = PageRow & { children: TreeNode[] };
    const nodes = new Map<string, TreeNode>(
      (pages as PageRow[]).map((page) => [
        page.id,
        { ...page, children: [] } as TreeNode,
      ]),
    );
    const roots: TreeNode[] = [];

    for (const node of nodes.values()) {
      const parent = node.parentId ? nodes.get(node.parentId) : undefined;

      (parent ? parent.children : roots).push(node);
    }
    const sortAll = (list: TreeNode[]) => {
      list.sort((a, b) => a.position - b.position);
      for (const node of list) sortAll(node.children);
    };

    sortAll(roots);

    return roots;
  },
  async documentRevisions(args: { pageId: string }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { prisma } = await import("@/lib/db");
    const { requireDocumentCapability } =
      await import("@/lib/services/knowledge-policy");

    await requireDocumentCapability(
      args.pageId,
      { type: "user", userId: ctx.userId },
      "VIEW",
    );
    const rows = await prisma.documentRevision.findMany({
      where: { documentId: args.pageId },
      orderBy: { revisionNumber: "desc" },
      take: 100,
    });

    return rows.map((row) => ({ ...row, createdAt: iso(row.createdAt) }));
  },
  async documentReviews(args: { pageId: string }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { prisma } = await import("@/lib/db");
    const { requireDocumentCapability } =
      await import("@/lib/services/knowledge-policy");

    await requireDocumentCapability(
      args.pageId,
      { type: "user", userId: ctx.userId },
      "VIEW",
    );
    const rows = await prisma.documentReview.findMany({
      where: { documentId: args.pageId },
      orderBy: { createdAt: "desc" },
      take: 50,
    });

    return rows.map((row) => ({
      ...row,
      decidedAt: iso(row.decidedAt),
      createdAt: iso(row.createdAt),
    }));
  },
  async evaluatePhase(args: { phaseId: string }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { evaluatePhase } = await import("@/lib/services/phases");

    // Same JSON-string convention as views.filter: nested evaluation payloads
    // ride through the flat schema without a bespoke type per requirement kind.
    return JSON.stringify(await evaluatePhase(args.phaseId, ctx.teamId));
  },

  async customers(_args: unknown, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { listCustomers } = await import("@/lib/services/surface");

    return listCustomers(ctx.teamId);
  },
  async projectDependencies(_args: unknown, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const service = await import("@/lib/services/project-dependencies");
    const [dependencies, report] = await Promise.all([
      service.listDependencies(ctx.teamId, ctx.userId),
      service.dependencyReport(ctx.teamId, ctx.userId),
    ]);

    return { dependencies, ...report };
  },
  async setCustomerValue(
    args: { customerId: string; tier?: string | null; arr?: number | null },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { updateCustomerValue, listCustomers } =
      await import("@/lib/services/surface");

    await updateCustomerValue(
      ctx.teamId,
      args.customerId,
      {
        ...(args.tier != null ? { tier: args.tier } : {}),
        ...(args.arr != null ? { arr: args.arr } : {}),
      },
      ctx.role,
    );

    return (await listCustomers(ctx.teamId)).find(
      (customer) => customer.id === args.customerId,
    );
  },
  async addProjectDependency(
    args: { projectId: string; dependsOnId: string },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const service = await import("@/lib/services/project-dependencies");

    await service.addDependency(
      ctx.teamId,
      args.projectId,
      args.dependsOnId,
      ctx.role,
    );

    return true;
  },
  async removeProjectDependency(
    args: { projectId: string; dependsOnId: string },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const service = await import("@/lib/services/project-dependencies");

    await service.removeDependency(
      ctx.teamId,
      args.projectId,
      args.dependsOnId,
      ctx.role,
    );

    return true;
  },

  async createInitiative(args: { input: Json }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const row = await projects.createInitiative(ctx.teamId, args.input);

    return { ...row, targetDate: iso(row.targetDate), projects: [] };
  },
  async updateInitiative(args: { id: string; input: Json }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const row = await projects.updateInitiative(
      ctx.teamId,
      args.id,
      args.input,
    );

    return { ...row, targetDate: iso(row.targetDate), projects: [] };
  },
  async createRelease(args: { input: Json }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { createRelease } = await import("@/lib/services/releases");
    const row = await createRelease(ctx.teamId, args.input);

    return shapeRelease({
      ...row,
      pipeline: null,
      stage: null,
      issues: [],
    } as unknown as Json);
  },
  async setIssueRelease(
    args: {
      issueId: string;
      releaseId?: string | null;
      stageId?: string | null;
    },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { setIssueRelease } = await import("@/lib/services/releases");

    await setIssueRelease(
      ctx.teamId,
      args.issueId,
      args.releaseId ?? null,
      args.stageId,
    );

    return true;
  },

  async createIssue(args: { input: Json }, ctx: GqlContext) {
    const created = await issues.createIssue(
      ctx.teamId,
      ctx.userId,
      args.input,
    );

    return shapeIssue(created as unknown as Json);
  },
  async updateIssue(args: { id: string; input: Json }, ctx: GqlContext) {
    const updated = await issues.updateIssue(
      ctx.teamId,
      args.id,
      args.input,
      ctx.role,
      ctx.userId,
    );

    return shapeIssue(updated as unknown as Json);
  },
  async addComment(args: { issueId: string; body: string }, ctx: GqlContext) {
    return comments.addComment(ctx.teamId, args.issueId, ctx.userId, {
      body: args.body,
    });
  },
  async createProject(args: { name: string }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { createProject } = await import("@/lib/services/projects");

    return createProject(ctx.teamId, { name: args.name });
  },
  async createCycle(
    args: { name: string; startDate: string; endDate: string },
    ctx: GqlContext,
  ) {
    const { createCycle } = await import("@/lib/services/cycles");

    return createCycle(
      ctx.teamId,
      { name: args.name, startDate: args.startDate, endDate: args.endDate },
      ctx.role,
    );
  },
  async createLabel(args: { name: string; color: string }, ctx: GqlContext) {
    assertRole(ctx.role, "MEMBER");
    const { createLabel } = await import("@/lib/services/labels");

    return createLabel(ctx.teamId, { name: args.name, color: args.color });
  },
  async archiveIssue(args: { id: string }, ctx: GqlContext) {
    await issues.archiveIssue(ctx.teamId, args.id, ctx.role, ctx.userId);

    return true;
  },
  async restoreIssue(args: { id: string }, ctx: GqlContext) {
    await issues.restoreIssue(ctx.teamId, args.id, ctx.role, ctx.userId);

    return true;
  },
  async projectPhases(args: { projectId: string }, ctx: GqlContext) {
    const { listPhases } = await import("@/lib/services/phases");
    const phases = await listPhases(args.projectId, ctx.teamId);

    return phases.map((phase) => ({
      ...phase,
      startDate: iso(phase.startDate),
      endDate: iso(phase.endDate),
      requirementStats: phase.requirementStats,
      issueCount: phase._count.issues,
    }));
  },
  async contextSnapshot(args: { id: string }, ctx: GqlContext) {
    const { getSnapshot } = await import("@/lib/services/agent-context");
    const snapshot = await getSnapshot(args.id, {
      type: "user",
      userId: ctx.userId,
    });

    return {
      id: snapshot.snapshotId,
      kind: snapshot.kind,
      targetId: snapshot.targetId,
      uri: `verk://context/${snapshot.snapshotId}`,
      contentHash: snapshot.contentHash,
      tokenBudget: snapshot.tokenBudget,
      tokenEstimate: snapshot.tokenEstimate,
      markdown: snapshot.markdown,
      createdAt: iso(snapshot.createdAt),
    };
  },
  async changeProposals(args: { status?: string }, ctx: GqlContext) {
    const { listChangeProposals } =
      await import("@/lib/services/change-proposals");

    return listChangeProposals(
      // GraphQL is team-scoped: resolve the team's workspace for the listing.
      (
        await prisma.team.findUnique({
          where: { id: ctx.teamId },
          select: { workspaceId: true },
        })
      )?.workspaceId ?? "",
      ctx.role,
      args.status as never,
    );
  },
  async createPhase(
    args: {
      projectId: string;
      input: {
        name: string;
        goal?: string;
        startDate?: string;
        endDate?: string;
      };
    },
    ctx: GqlContext,
  ) {
    const { createPhase } = await import("@/lib/services/phases");
    const phase = await createPhase(
      args.projectId,
      ctx.teamId,
      ctx.userId,
      ctx.role,
      {
        name: args.input.name,
        goal: args.input.goal,
        startDate: args.input.startDate ? new Date(args.input.startDate) : null,
        endDate: args.input.endDate ? new Date(args.input.endDate) : null,
      },
    );

    return {
      ...phase,
      startDate: iso(phase.startDate),
      endDate: iso(phase.endDate),
      requirementStats: { total: 0, satisfied: 0 },
      issueCount: 0,
    };
  },
  async deletePhase(
    args: { projectId: string; phaseId: string },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { deletePhase } = await import("@/lib/services/phases");

    await deletePhase(args.phaseId, ctx.teamId, ctx.role);

    return true;
  },
  async addPhaseRequirement(
    args: {
      phaseId: string;
      input: {
        type: string;
        issueId?: string;
        milestoneId?: string;
        documentId?: string;
        dependsOnPhaseId?: string;
        approverId?: string;
        label?: string;
      };
    },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { addPhaseRequirement } = await import("@/lib/services/phases");

    await addPhaseRequirement(args.phaseId, ctx.teamId, {
      type: args.input.type,
      issueId: args.input.issueId,
      milestoneId: args.input.milestoneId,
      documentId: args.input.documentId,
      dependsOnPhaseId: args.input.dependsOnPhaseId,
      approverId: args.input.approverId,
      label: args.input.label,
    } as never);

    return true;
  },
  async recordPhaseApproval(
    args: { phaseId: string; kind: string; note?: string },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { recordGateApproval } = await import("@/lib/services/phases");

    await recordGateApproval(
      args.phaseId,
      ctx.teamId,
      args.kind as "start" | "complete",
      ctx.userId,
      { userId: ctx.userId, role: ctx.role },
      args.note,
    );

    return true;
  },
  async transitionPhase(
    args: {
      phaseId: string;
      to: string;
      reason?: string;
      override?: boolean;
    },
    ctx: GqlContext,
  ) {
    const { transitionPhase } = await import("@/lib/services/phases");

    await transitionPhase(
      ctx.userId,
      args.phaseId,
      ctx.teamId,
      args.to as never,
      {
        role: ctx.role,
        reason: args.reason,
        override: args.override,
      },
    );

    return true;
  },
  async createKnowledgePage(
    args: {
      input: {
        spaceId: string;
        title: string;
        body?: string | null;
        parentId?: string | null;
      };
    },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { createKnowledgePage: create } =
      await import("@/lib/services/knowledge-pages");
    const page = await create(
      ctx.userId,
      { type: "user", userId: ctx.userId },
      {
        spaceId: args.input.spaceId,
        title: args.input.title,
        body: args.input.body ?? "",
        parentId: args.input.parentId ?? null,
      },
    );

    if (!page) throw new Error("Page not created");

    return {
      ...page,
      reviewDueAt: iso(page.reviewDueAt),
      updatedAt: iso(page.updatedAt),
    };
  },
  async updateKnowledgePage(
    args: {
      id: string;
      input: {
        title?: string | null;
        body?: string | null;
        baseMarkdown?: string | null;
        revision?: number | null;
      };
    },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { updateKnowledgePage: update } =
      await import("@/lib/services/knowledge-pages");
    const page = await update(
      ctx.userId,
      { type: "user", userId: ctx.userId },
      args.id,
      {
        ...(args.input.title != null ? { title: args.input.title } : {}),
        ...(args.input.body != null ? { body: args.input.body } : {}),
        ...(args.input.baseMarkdown != null
          ? { baseMarkdown: args.input.baseMarkdown }
          : {}),
        ...(args.input.revision != null
          ? { revision: args.input.revision }
          : {}),
      },
    );

    return {
      ...page,
      reviewDueAt: iso(page.reviewDueAt),
      updatedAt: iso(page.updatedAt),
    };
  },
  async requestPageReview(
    args: { pageId: string; reviewerIds: string[] },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const { requestPageReview: request } =
      await import("@/lib/services/knowledge-governance");
    const review = await request(
      ctx.userId,
      { type: "user", userId: ctx.userId },
      args.pageId,
      args.reviewerIds,
    );

    return {
      ...review,
      decidedAt: iso(review.decidedAt),
      createdAt: iso(review.createdAt),
    };
  },
  async decidePageReview(
    args: {
      pageId: string;
      reviewId: string;
      decision: string;
      note?: string | null;
    },
    ctx: GqlContext,
  ) {
    assertRole(ctx.role, "MEMBER");
    const governance = await import("@/lib/services/knowledge-governance");
    const review =
      args.decision === "APPROVED"
        ? await governance.approvePageReview(
            ctx.userId,
            { type: "user", userId: ctx.userId },
            args.pageId,
            args.reviewId,
            args.note ?? undefined,
          )
        : await governance.rejectPageReview(
            ctx.userId,
            { type: "user", userId: ctx.userId },
            args.pageId,
            args.reviewId,
            args.note ?? undefined,
          );

    return {
      ...review,
      decidedAt: iso(review.decidedAt),
      createdAt: iso(review.createdAt),
    };
  },
};

type StagedSurface = "knowledgeWorkspace" | "phases" | "agentContext";

const SURFACE_ENABLED: Record<StagedSurface, () => boolean> = {
  knowledgeWorkspace: knowledgeWorkspaceEnabled,
  phases: phasesEnabled,
  agentContext: agentContextEnabled,
};

/** Resolvers that belong to a staged surface (ADR 0011). Query and Mutation share one namespace here. */
const STAGED_RESOLVERS: Record<StagedSurface, readonly string[]> = {
  knowledgeWorkspace: [
    "knowledgeSpaces",
    "knowledgePage",
    "pageTree",
    "documentRevisions",
    "documentReviews",
    "createKnowledgePage",
    "updateKnowledgePage",
    "requestPageReview",
    "decidePageReview",
  ],
  phases: [
    "projectPhases",
    "evaluatePhase",
    "createPhase",
    "deletePhase",
    "addPhaseRequirement",
    "recordPhaseApproval",
    "transitionPhase",
  ],
  agentContext: ["contextSnapshot", "changeProposals"],
};

/**
 * While a staged surface is switched off, its fields answer "not found" — the
 * same answer the pages, the REST routes and the MCP tools give — instead of
 * failing somewhere deeper with a message about a table the surface does not have.
 */
function gateStagedSurfaces<T extends Record<string, unknown>>(source: T): T {
  const gated = { ...source } as Record<string, unknown>;

  for (const surface of [
    "knowledgeWorkspace",
    "phases",
    "agentContext",
  ] as const) {
    for (const field of STAGED_RESOLVERS[surface]) {
      const resolver = gated[field];

      if (typeof resolver !== "function") continue;
      gated[field] = (args: unknown, ctx: GqlContext) => {
        if (!SURFACE_ENABLED[surface]()) {
          throw new GraphQLError("Not found", {
            extensions: { code: "NOT_FOUND" },
          });
        }

        return (resolver as (args: unknown, ctx: GqlContext) => unknown)(
          args,
          ctx,
        );
      };
    }
  }

  return gated as T;
}

export const rootValue = gateStagedSurfaces(resolvers);

let cached: GraphQLSchema | null = null;

export function getSchema(): GraphQLSchema {
  cached ??= buildSchema(typeDefs);

  return cached;
}

// ---- limits ---------------------------------------------------------------------------------

export const MAX_QUERY_CHARS = 20_000;
export const MAX_DEPTH = 8;
export const MAX_FIELDS = 400;

/** Deepest nesting and total field count of a query, to refuse abusive ones before running. */
export function measure(document: DocumentNode): {
  depth: number;
  fields: number;
} {
  let fields = 0;

  function walk(set: SelectionSetNode | undefined, depth: number): number {
    if (!set) return depth;
    let deepest = depth;

    for (const selection of set.selections) {
      if (selection.kind === Kind.FIELD) {
        fields += 1;
        deepest = Math.max(deepest, walk(selection.selectionSet, depth + 1));
      } else if (selection.kind === Kind.INLINE_FRAGMENT) {
        deepest = Math.max(deepest, walk(selection.selectionSet, depth));
      }
    }

    return deepest;
  }
  let depth = 0;

  for (const definition of document.definitions) {
    if (definition.kind === Kind.OPERATION_DEFINITION) {
      depth = Math.max(depth, walk(definition.selectionSet, 0));
    } else if (definition.kind === Kind.FRAGMENT_DEFINITION) {
      depth = Math.max(depth, walk(definition.selectionSet, 0));
    }
  }

  return { depth, fields };
}

export function parseAndCheck(query: string): {
  document?: DocumentNode;
  errors?: string[];
} {
  if (query.length > MAX_QUERY_CHARS) {
    return { errors: [`Query is larger than ${MAX_QUERY_CHARS} characters`] };
  }
  let document: DocumentNode;

  try {
    document = parse(query);
  } catch (error) {
    return { errors: [error instanceof Error ? error.message : "Parse error"] };
  }
  const invalid = validate(getSchema(), document);

  if (invalid.length) return { errors: invalid.map((e) => e.message) };
  const { depth, fields } = measure(document);

  if (depth > MAX_DEPTH) {
    return { errors: [`Query is nested deeper than ${MAX_DEPTH} levels`] };
  }
  if (fields > MAX_FIELDS) {
    return { errors: [`Query selects more than ${MAX_FIELDS} fields`] };
  }

  return { document };
}
