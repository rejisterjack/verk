import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const state = {
    phase: null as Record<string, unknown> | null,
    project: null as Record<string, unknown> | null,
    memberships: [] as Array<{ userId: string; teamId: string; role: string }>,
    issues: [] as Array<Record<string, unknown>>,
    milestones: [] as Array<Record<string, unknown>>,
    documents: [] as Array<Record<string, unknown>>,
    phases: [] as Array<Record<string, unknown>>,
    requirements: [] as Array<Record<string, unknown>>,
  };

  return {
    state,
    project: {
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.project &&
          state.project.id === where.id &&
          state.project.teamId === where.teamId
            ? state.project
            : null,
      ),
    },
    projectPhase: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.phase && state.phase.id === where.id ? state.phase : null,
      ),
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.phases.find(
            (p) =>
               p.id === where.id &&
               (where.teamId === undefined || p.teamId === where.teamId) &&
               (where.projectId === undefined ||
                p.projectId === where.projectId),
          ) ?? null,
      ),
      findMany: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.phases.filter((p) => p.projectId === where.projectId),
      ),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: "phase-new",
        ...data,
      })),
      update: vi.fn(
        async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => ({
          ...state.phase,
          ...data,
          id: where.id,
        }),
      ),
      delete: vi.fn(async () => undefined),
    },
    issue: {
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.issues.find(
            (i) =>
              i.id === where.id &&
              i.teamId === where.teamId &&
              i.projectId === where.projectId,
          ) ?? null,
      ),
      findMany: vi.fn(async () => []),
      count: vi.fn(async () => 0),
    },
    milestone: {
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.milestones.find(
            (m) => m.id === where.id && m.projectId === where.projectId,
          ) ?? null,
      ),
      findMany: vi.fn(async () => []),
    },
    document: {
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.documents.find(
            (d) => d.id === where.id && d.workspaceId === where.workspaceId,
          ) ?? null,
      ),
    },
    documentLink: { findMany: vi.fn(async () => []) },
    membership: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: {
            userId_teamId: { userId: string; teamId: string };
          };
        }) =>
          state.memberships.find(
            (m) =>
              m.userId === where.userId_teamId.userId &&
              m.teamId === where.userId_teamId.teamId,
          ) ?? null,
      ),
    },
    phaseRequirement: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: "req-new",
        ...data,
      })),
      findFirst: vi.fn(
        async ({ where }: { where: Record<string, unknown> }) =>
          state.requirements.find(
            (r) => r.id === where.id && r.phaseId === where.phaseId,
          ) ?? null,
      ),
      delete: vi.fn(async () => undefined),
      update: vi.fn(async ({ where }: { where: { id: string } }) => ({
        id: where.id,
      })),
    },
    phaseApproval: {
      upsert: vi.fn(async ({ create }: { create: Record<string, unknown> }) => ({
        id: "approval-1",
        ...create,
      })),
    },
    phaseBaseline: {
      findFirst: vi.fn(async () => null),
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({
        id: "baseline-1",
        createdAt: new Date(),
        ...data,
      })),
    },
    auditLog: { create: vi.fn(async () => undefined) },
  };
});

vi.mock("@/lib/db", () => ({ prisma: {
  ...db,
  $transaction: (run: (tx: typeof db) => unknown) => run(db),
} }));

import {
  addPhaseRequirement,
  createPhase,
  deletePhase,
  evaluatePhase,
  listPhases,
  phaseReport,
  recordGateApproval,
  removePhaseRequirement,
  satisfyRequirement,
  transitionPhase,
  updatePhase,
} from "@/lib/services/phases";

const TEAM = "team-1";
const OTHER_TEAM = "team-2";

function seedPhase(overrides: Record<string, unknown> = {}) {
  db.state.project = {
    id: "project-1",
    teamId: TEAM,
    leadId: "lead-1",
    team: { workspaceId: "ws-1" },
  };
  db.state.phase = {
    id: "phase-1",
    projectId: "project-1",
    teamId: TEAM,
    name: "Discovery",
    status: "PLANNED",
    goal: "",
    ownerId: null,
    revision: 1,
    startDate: null,
    project: db.state.project,
    requirements: [],
    approvals: [],
    _count: { issues: 0 },
    ...overrides,
  };
  db.state.phases = [db.state.phase!];
}

beforeEach(() => {
  db.state.phase = null;
  db.state.project = null;
  db.state.memberships = [
    { userId: "lead-1", teamId: TEAM, role: "MEMBER" },
    { userId: "member-1", teamId: TEAM, role: "MEMBER" },
    { userId: "admin-1", teamId: TEAM, role: "ADMIN" },
  ];
  db.state.issues = [];
  db.state.milestones = [];
  db.state.documents = [];
  db.state.phases = [];
  db.state.requirements = [];
  vi.clearAllMocks();
});


describe("phase team binding (service level)", () => {
  it("listPhases 404s for a project outside the team", async () => {
    seedPhase();

    await expect(listPhases("project-1", OTHER_TEAM)).rejects.toMatchObject({
      status: 404,
    });
    expect(db.projectPhase.findMany).not.toHaveBeenCalled();
  });

  it("listPhases returns ordered phases for the owning team", async () => {
    seedPhase();

    const phases = await listPhases("project-1", TEAM);

    expect(phases).toHaveLength(1);
    expect(phases[0]).toMatchObject({ id: "phase-1" });
  });

  it("createPhase 404s for a project outside the team", async () => {
    seedPhase();

    await expect(
      createPhase("project-1", OTHER_TEAM, "user-1", "MEMBER", { name: "X" }),
    ).rejects.toMatchObject({ status: 404 });
    expect(db.projectPhase.create).not.toHaveBeenCalled();
  });

  it("every phase-scoped operation 404s when the phase belongs to another team", async () => {
    seedPhase();

    await expect(
      updatePhase("phase-1", OTHER_TEAM, { goal: "x" }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(deletePhase("phase-1", OTHER_TEAM)).rejects.toMatchObject({
      status: 404,
    });
    await expect(evaluatePhase("phase-1", OTHER_TEAM)).rejects.toMatchObject({
      status: 404,
    });
    await expect(phaseReport("phase-1", OTHER_TEAM)).rejects.toMatchObject({
      status: 404,
    });
    await expect(
      transitionPhase("lead-1", "phase-1", OTHER_TEAM, "ACTIVE"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      addPhaseRequirement("phase-1", OTHER_TEAM, {
        type: "EVIDENCE",
        label: "x",
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      removePhaseRequirement("phase-1", OTHER_TEAM, "req-1"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      satisfyRequirement("member-1", "phase-1", OTHER_TEAM, "req-1"),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      recordGateApproval("phase-1", OTHER_TEAM, "complete", "member-1", {
        userId: "member-1",
        role: "MEMBER",
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(db.projectPhase.update).not.toHaveBeenCalled();
    expect(db.phaseRequirement.create).not.toHaveBeenCalled();
  });
});

describe("requirement targets must belong to the phase's project", () => {
  beforeEach(() => seedPhase());

  it("rejects an issue from another project", async () => {
    db.state.issues.push({
      id: "issue-foreign",
      teamId: TEAM,
      projectId: "project-2",
      kind: "TASK",
    });

    await expect(
      addPhaseRequirement("phase-1", TEAM, {
        type: "ISSUE",
        issueId: "issue-foreign",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("rejects an issue from another team even with a matching project id", async () => {
    db.state.issues.push({
      id: "issue-x",
      teamId: OTHER_TEAM,
      projectId: "project-1",
      kind: "TASK",
    });

    await expect(
      addPhaseRequirement("phase-1", TEAM, { type: "ISSUE", issueId: "issue-x" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("accepts an issue from the same project and team", async () => {
    db.state.issues.push({
      id: "issue-ok",
      teamId: TEAM,
      projectId: "project-1",
      kind: "TASK",
    });

    const created = await addPhaseRequirement("phase-1", TEAM, {
      type: "ISSUE",
      issueId: "issue-ok",
    });

    expect(created).toMatchObject({ type: "ISSUE", issueId: "issue-ok" });
  });

  it("FEATURE requirements still demand a feature issue", async () => {
    db.state.issues.push({
      id: "issue-task",
      teamId: TEAM,
      projectId: "project-1",
      kind: "TASK",
    });

    await expect(
      addPhaseRequirement("phase-1", TEAM, {
        type: "FEATURE",
        issueId: "issue-task",
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a milestone from another project", async () => {
    db.state.milestones.push({ id: "m-1", projectId: "project-2" });

    await expect(
      addPhaseRequirement("phase-1", TEAM, {
        type: "MILESTONE",
        milestoneId: "m-1",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("rejects a document from another workspace", async () => {
    db.state.documents.push({
      id: "doc-foreign",
      workspaceId: "ws-2",
      approvedRevisionId: "rev-1",
      lifecycle: "APPROVED",
    });

    await expect(
      addPhaseRequirement("phase-1", TEAM, {
        type: "DOCUMENT",
        documentId: "doc-foreign",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("rejects a cross-project dependency and a self-dependency", async () => {
    db.state.phases.push({
      id: "phase-foreign",
      projectId: "project-2",
      teamId: TEAM,
    });

    await expect(
      addPhaseRequirement("phase-1", TEAM, {
        type: "DEPENDENCY",
        dependsOnPhaseId: "phase-foreign",
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      addPhaseRequirement("phase-1", TEAM, {
        type: "DEPENDENCY",
        dependsOnPhaseId: "phase-1",
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects an approver who is not a team member", async () => {
    await expect(
      addPhaseRequirement("phase-1", TEAM, {
        type: "APPROVAL",
        approverId: "outsider",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("gate approval integrity", () => {
  beforeEach(() => seedPhase());

  it("lets a member record their own approval", async () => {
    const approval = await recordGateApproval(
      "phase-1",
      TEAM,
      "complete",
      "member-1",
      { userId: "member-1", role: "MEMBER" },
    );

    expect(approval).toMatchObject({ approverId: "member-1" });
  });

  it("forbids a member recording an approval for someone else", async () => {
    await expect(
      recordGateApproval("phase-1", TEAM, "complete", "lead-1", {
        userId: "member-1",
        role: "MEMBER",
      }),
    ).rejects.toMatchObject({ status: 403 });
    expect(db.phaseApproval.upsert).not.toHaveBeenCalled();
  });

  it("allows an admin to record an approval for a team member", async () => {
    const approval = await recordGateApproval(
      "phase-1",
      TEAM,
      "complete",
      "lead-1",
      { userId: "admin-1", role: "ADMIN" },
    );

    expect(approval).toMatchObject({ approverId: "lead-1" });
  });

  it("rejects an admin recording an approval for a non-member", async () => {
    await expect(
      recordGateApproval("phase-1", TEAM, "complete", "outsider", {
        userId: "admin-1",
        role: "ADMIN",
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("transitions stay gated", () => {
  beforeEach(() => seedPhase());

  it("lets the project lead activate a planned phase and captures a baseline", async () => {
    const result = await transitionPhase(
      "lead-1",
      "phase-1",
      TEAM,
      "ACTIVE",
      { role: "MEMBER" },
    );

    expect(result.phase.status).not.toBe("PLANNED");
    expect(db.phaseBaseline.create).toHaveBeenCalledTimes(1);
  });

  it("forbids a non-lead member from transitioning", async () => {
    await expect(
      transitionPhase("member-1", "phase-1", TEAM, "ACTIVE", { role: "MEMBER" }),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("lets an admin transition without being the lead", async () => {
    await transitionPhase("admin-1", "phase-1", TEAM, "ACTIVE", { role: "ADMIN" });

    expect(db.projectPhase.update).toHaveBeenCalled();
  });
});