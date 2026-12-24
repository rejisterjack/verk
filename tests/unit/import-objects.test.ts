import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const mock: Record<string, unknown> = {
    sourceMapping: { findUnique: vi.fn(), findMany: vi.fn(), upsert: vi.fn(), create: vi.fn() },
    projectInitiative: { createMany: vi.fn() },
    // Every source record is remembered as inventory, in batches, before it is imported.
    // A created or updated status answers with the row, so it has an id to map.
  projectState: {
    findUnique: vi.fn(),
    findFirst: vi.fn(),
    create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "ps-new", ...data })),
    update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: "ps-new", ...data })),
  },
    label: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    cycle: { findMany: vi.fn(), create: vi.fn(), update: vi.fn() },
    team: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
    project: { findFirst: vi.fn(), create: vi.fn(), update: vi.fn() },
    initiative: { findFirst: vi.fn(), create: vi.fn() },
    milestone: { findFirst: vi.fn(), create: vi.fn() },
    document: { create: vi.fn() },
    importMapping: { upsert: vi.fn(), findFirst: vi.fn(), createMany: vi.fn() },
    membership: { findMany: vi.fn() },
    invite: { findFirst: vi.fn() },
  };
  mock.$transaction = vi.fn(async (fn: (tx: unknown) => unknown) => fn(mock));
  // The import locks the workspace with a raw query before it writes.
  mock.$queryRaw = vi.fn(async () => [{ id: "ws-1" }]);
  return mock as unknown as {
    $transaction: ReturnType<typeof vi.fn>;
    sourceMapping: { findUnique: ReturnType<typeof vi.fn>; findMany: ReturnType<typeof vi.fn>; upsert: ReturnType<typeof vi.fn> };
    projectInitiative: { createMany: ReturnType<typeof vi.fn> };
    projectState: { findUnique: ReturnType<typeof vi.fn>; findFirst: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    label: { findMany: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    cycle: { findMany: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    team: { findUnique: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn>; updateMany: ReturnType<typeof vi.fn> };
    project: { findFirst: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn>; update: ReturnType<typeof vi.fn> };
    initiative: { findFirst: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
    milestone: { findFirst: ReturnType<typeof vi.fn>; create: ReturnType<typeof vi.fn> };
    document: { create: ReturnType<typeof vi.fn> };
    importMapping: { upsert: ReturnType<typeof vi.fn>; findFirst: ReturnType<typeof vi.fn>; createMany: ReturnType<typeof vi.fn> };
    membership: { findMany: ReturnType<typeof vi.fn> };
    invite: { findFirst: ReturnType<typeof vi.fn> };
  };
});
const pages = vi.hoisted(() => ({
  fetchLinearLabels: vi.fn(),
  fetchLinearCycles: vi.fn(),
  fetchLinearProjects: vi.fn(),
  fetchLinearProjectStatuses: vi.fn(async () => []),
  fetchLinearTeamMembers: vi.fn(),
}));
const members = vi.hoisted(() => ({ createInvite: vi.fn() }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/import/linear-pages", () => pages);
vi.mock("@/lib/services/members", () => members);

import {
  importLinearCycles,
  importLinearLabels,
  importLinearMembers,
  importLinearProjects,
  mappedId,
} from "@/lib/services/import-objects";

beforeEach(() => {
  vi.clearAllMocks();
  db.team.findUnique.mockResolvedValue({ workspaceId: "ws-1" });
  db.sourceMapping.findMany.mockResolvedValue([]);
  db.sourceMapping.upsert.mockImplementation(async ({ create }) => ({
    id: "sm-1",
    targetId: create.targetId,
    sourceUpdatedAt: null,
  }));
  db.label.findMany.mockResolvedValue([]);
  db.cycle.findMany.mockResolvedValue([]);
  db.project.findFirst.mockResolvedValue(null);
  db.initiative.findFirst.mockResolvedValue(null);
  db.milestone.findFirst.mockResolvedValue(null);
  db.importMapping.findFirst.mockResolvedValue(null);
  db.label.create.mockImplementation(async ({ data }) => ({
    id: `l-${data.name}`,
    ...data,
  }));
  db.cycle.create.mockImplementation(async ({ data }) => ({
    id: `cy-${data.number}`,
    isActive: false,
    ...data,
  }));
  db.project.create.mockImplementation(async ({ data }) => ({
    id: "p-1",
    ...data,
  }));
  db.project.update.mockImplementation(async ({ data }) => ({
    id: "p-1",
    ...data,
  }));
  db.initiative.create.mockResolvedValue({ id: "i-1" });
  db.milestone.create.mockResolvedValue({ id: "m-1" });
  db.document.create.mockResolvedValue({ id: "d-1" });
  db.projectState.findUnique.mockResolvedValue(null);
  db.projectState.findFirst.mockResolvedValue(null);
  db.projectState.create.mockImplementation(async ({ data }) => ({
    id: `ps-${data.name}`,
    ...data,
  }));
});

describe("importLinearLabels", () => {
  it("creates the team's labels with Linear's colour and group, leaves a group out, and updates the ones already here", async () => {
    pages.fetchLinearLabels.mockResolvedValue([
      { id: "x1", name: "Bug", color: "#ff0000" },
      {
        id: "x2",
        name: "In Progress",
        color: "yellow",
        parent: { id: "g1", name: "Status" },
      },
      { id: "g1", name: "Status", color: "grey", isGroup: true },
      { id: "x3", name: "Feature", color: "mystery" },
    ]);
    db.label.findMany.mockResolvedValue([
      { id: "old", teamId: "t1", name: "bug", color: "#0f766e", group: null, isGroup: false, retiredAt: null },
    ]);
    db.label.update.mockImplementation(async ({ data }) => ({
      id: "old",
      teamId: "t1",
      isGroup: false,
      ...data,
    }));

    const result = await importLinearLabels("t1", "lin_api_x", "ENG", "run-1");

    expect(db.label.create).toHaveBeenCalledTimes(3);
    expect(db.label.create).toHaveBeenNthCalledWith(1, {
      data: {
        workspaceId: "ws-1",
        teamId: "t1",
        name: "In Progress",
        color: "#f59e0b",
        group: "Status",
        isGroup: false,
        retiredAt: null,
      },
    });
    expect(db.label.create).toHaveBeenNthCalledWith(2, {
      data: {
        workspaceId: "ws-1",
        teamId: "t1",
        name: "Status",
        color: "#94a3b8",
        group: null,
        isGroup: true,
        retiredAt: null,
      },
    });
    expect(db.label.create).toHaveBeenNthCalledWith(3, {
      data: {
        workspaceId: "ws-1",
        teamId: "t1",
        name: "Feature",
        color: "#0f766e",
        group: null,
        isGroup: false,
        retiredAt: null,
      },
    });
    // "bug" was here with another colour: it takes Linear's, not a second label.
    expect(db.label.update).toHaveBeenCalledWith({
      where: { id: "old" },
      data: { name: "Bug", color: "#ff0000", group: null, retiredAt: null },
    });
    expect(result).toEqual({ created: 3, updated: 1 });
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          runId: "run-1",
          sourceId: "x1",
          targetType: "label",
          targetId: "old",
        },
      }),
    );
  });
});

describe("importLinearCycles", () => {
  it("creates cycles as records, with number, dates and completion; the current one is active where none is", async () => {
    pages.fetchLinearCycles.mockResolvedValue([
      {
        id: "c1",
        name: "Cycle 1",
        number: 1,
        startsAt: "2025-01-06T00:00:00.000Z",
        endsAt: "2025-01-17T00:00:00.000Z",
        completedAt: "2025-01-17T00:00:00.000Z",
        isActive: false,
      },
      {
        id: "c2",
        name: "Cycle 2",
        number: 2,
        startsAt: "2025-01-20T00:00:00.000Z",
        endsAt: "2025-01-31T00:00:00.000Z",
        isActive: true,
      },
    ]);

    const result = await importLinearCycles("t1", "lin_api_x", "ENG", "run-1");

    expect(db.cycle.create).toHaveBeenCalledTimes(2);
    expect(db.cycle.create.mock.calls[0]![0].data).toMatchObject({
      teamId: "t1",
      name: "Cycle 1",
      number: 1,
      completedAt: new Date("2025-01-17T00:00:00.000Z"),
      isActive: false,
    });
    expect(db.cycle.create.mock.calls[1]![0].data).toMatchObject({
      number: 2,
      isActive: true,
      completedAt: null,
    });
    expect(result).toEqual({ created: 2 });
    expect(db.team.updateMany).toHaveBeenCalledWith({
      where: { id: "t1", cyclesEnabled: false },
      data: { cyclesEnabled: true },
    });
  });

  it("keeps a cycle the team already has by number, and does not make a second active one", async () => {
    pages.fetchLinearCycles.mockResolvedValue([
      {
        id: "c7",
        name: "Sprint 7",
        number: 7,
        startsAt: "2025-03-03T00:00:00.000Z",
        endsAt: "2025-03-14T00:00:00.000Z",
        isActive: true,
      },
    ]);
    db.cycle.findMany.mockResolvedValue([
      {
        id: "cy6",
        name: "Sprint 6",
        number: 6,
        isActive: true,
        completedAt: new Date("2025-02-28T00:00:00.000Z"),
      },
      {
        id: "cy7",
        name: "sprint 7",
        number: null,
        isActive: false,
        completedAt: null,
      },
    ]);
    db.cycle.update.mockImplementation(async ({ data }) => ({
      id: "cy7",
      isActive: false,
      ...data,
    }));

    const result = await importLinearCycles("t1", "lin_api_x", "ENG", "run-1");

    expect(db.cycle.create).not.toHaveBeenCalled();
    expect(db.cycle.update).toHaveBeenCalledWith({
      where: { id: "cy7" },
      data: { number: 7, completedAt: null, archivedAt:null },
    });
    expect(result).toEqual({ created: 0 });
  });
});

describe("importLinearProjects", () => {
  const ctx = {
    requestedById: "u1",
    workspaceId: "ws1",
    members: new Map([["ada@example.com", "u-ada"]]),
  };

  it("creates a project as Linear has it, with its initiative, milestone and document", async () => {
    pages.fetchLinearProjects.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "lp1",
          name: "Web",
          description: "The site",
          icon: "🌍",
          color: "indigo",
          startDate: "2025-01-01T00:00:00.000Z",
          targetDate: "2025-03-31T00:00:00.000Z",
          createdAt: "2024-12-01T00:00:00.000Z",
          status: { name: "In Progress", type: "started" },
          lead: { email: "ada@example.com" },
          initiatives: {
            nodes: [
              {
                id: "li1",
                name: "Launch",
                targetDate: "2025-06-30T00:00:00.000Z",
              },
            ],
          },
          projectMilestones: {
            nodes: [
              {
                id: "lm1",
                name: "Beta",
                targetDate: "2025-02-15T00:00:00.000Z",
              },
            ],
          },
          documents: {
            nodes: [
              {
                id: "ld1",
                title: "Spec",
                content: "# Spec",
                createdAt: "2024-12-02T00:00:00.000Z",
                updatedAt: "2024-12-03T00:00:00.000Z",
              },
            ],
          },
        },
      ],
    });

    const result = await importLinearProjects(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      ctx,
    );

    expect(db.initiative.create).toHaveBeenCalledWith({
      data: {
        teamId: "t1",
        workspaceId: "ws1",
        name: "Launch",
        targetDate: new Date("2025-06-30T00:00:00.000Z"),
      },
    });
    expect(db.project.create.mock.calls[0]![0].data).toMatchObject({
      teamId: "t1",
      name: "Web",
      summary: "The site",
      status: "IN_PROGRESS",
      leadId: "u-ada",
      startDate: new Date("2025-01-01T00:00:00.000Z"),
      targetDate: new Date("2025-03-31T00:00:00.000Z"),
      icon: "🌍",
      color: "#6366f1",
      initiativeId: "i-1",
    });
    expect(db.milestone.create).toHaveBeenCalledWith({
      data: {
        projectId: "p-1",
        name: "Beta",
        targetDate: new Date("2025-02-15T00:00:00.000Z"),
      },
      select: { id: true },
    });
    expect(db.document.create).toHaveBeenCalledWith({
      data: {
        id:expect.stringMatching(/^c[a-f0-9]{24}$/),grants:{create:{subjectType:"TEAM",subjectId:"t1",workspaceId:"ws1",capability:"VIEW",grantedById:"u1"}},
        teamId: "t1",
        workspaceId: "ws1",
        title: "Spec",
        body: "# Spec",
        updatedById: "u1",
        projectId: "p-1",
        createdAt: new Date("2024-12-02T00:00:00.000Z"),
        updatedAt: new Date("2024-12-03T00:00:00.000Z"),
      },
      select: { id: true },
    });
    expect(result).toEqual({
      created: 1,
      updated: 0,
      milestones: 1,
      documents: 1,
      initiatives: 1,
      // The document held no picture Linear stores.
      inlineMedia: 0,
    });
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          runId: "run-1",
          sourceId: "lp1",
          targetType: "project",
          targetId: "p-1",
        },
      }),
    );
  });

  it("updates a project that is already here instead of creating a second one", async () => {
    pages.fetchLinearProjects.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        { id: "lp1", name: "Web", status: { name: "Done", type: "completed" } },
      ],
    });
    db.project.findFirst.mockResolvedValue({ id: "p-1", name: "web" });

    const result = await importLinearProjects(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      ctx,
    );

    expect(db.project.create).not.toHaveBeenCalled();
    expect(db.project.update).toHaveBeenCalledWith({
      where: { id: "p-1" },
      data: expect.objectContaining({ name: "Web", status: "COMPLETED" }),
    });
    expect(result).toMatchObject({ created: 0, updated: 1 });
  });

  it("maps each Linear project status by its id and points the project at it", async () => {
    pages.fetchLinearProjects.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "lp1",
          name: "Web",
          status: {
            id: "st-1",
            name: "In Review",
            type: "started",
            position: 2,
            description: "Being reviewed",
            color: "#f59e0b",
          },
        },
        {
          id: "lp2",
          name: "Api",
          status: { id: "st-2", name: "On hold", type: "paused" },
        },
      ],
    });
    // The statuses come from their own page, not only from the projects.
    pages.fetchLinearProjectStatuses.mockResolvedValue([
      {
        id: "st-1",
        name: "In Review",
        type: "started",
        position: 2,
        description: "Being reviewed",
        color: "#f59e0b",
      },
      { id: "st-2", name: "On hold", type: "paused" },
    ]);

    await importLinearProjects("t1", "lin_api_x", "ENG", "run-1", ctx);

    expect(db.projectState.create).toHaveBeenNthCalledWith(1, {
      data: {
        workspaceId: "ws1",
        sourceId: "st-1",
        name: "In Review",
        type: "started",
        position: 2,
        description: "Being reviewed",
        color: "#f59e0b",
        indefinite: false,
        archivedAt: null,
      },
    });
    // A status the source gave no color gets its type's own.
    expect(db.projectState.create).toHaveBeenNthCalledWith(2, {
      data: expect.objectContaining({
        sourceId: "st-2",
        name: "On hold",
        type: "paused",
        color: "#a78bfa",
      }),
    });
    expect(db.project.create.mock.calls[0]![0].data).toMatchObject({
      name: "Web",
      statusId: "ps-In Review",
      status: "IN_PROGRESS",
    });
    // A paused project is still in progress; it used to fall back to backlog.
    expect(db.project.create.mock.calls[1]![0].data).toMatchObject({
      name: "Api",
      statusId: "ps-On hold",
      status: "IN_PROGRESS",
    });
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          runId: "run-1",
          sourceId: "st-1",
          targetType: "project-state",
          targetId: "ps-In Review",
        },
      }),
    );
  });

  it("finds a status an earlier run imported by its id, and makes no second one", async () => {
    pages.fetchLinearProjects.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "lp1",
          name: "Web",
          status: { id: "st-1", name: "In Review", type: "started" },
        },
      ],
    });
    pages.fetchLinearProjectStatuses.mockResolvedValue([
      { id: "st-1", name: "In Review", type: "started" },
    ]);
    // The earlier run linked the status to its source id.
    db.projectState.findUnique.mockResolvedValue({
      id: "ps-1",
      sourceId: "st-1",
      name: "In Review",
      type: "started",
      position: 0,
      description: null,
      color: "#f59e0b",
      indefinite: false,
      archivedAt: null,
    });

    await importLinearProjects("t1", "lin_api_x", "ENG", "run-1", ctx);

    expect(db.projectState.findUnique).toHaveBeenCalledWith({
      where: { workspaceId_sourceId: { workspaceId: "ws1", sourceId: "st-1" } },
    });
    expect(db.projectState.create).not.toHaveBeenCalled();
    expect(db.projectState.update).not.toHaveBeenCalled();
    expect(db.project.create.mock.calls[0]![0].data).toMatchObject({
      statusId: "ps-1",
    });
  });

  it("keeps only the coarse status when the source status carries no id", async () => {
    // The status page holds nothing, so there is no status to look up.
    pages.fetchLinearProjectStatuses.mockResolvedValue([]);
    pages.fetchLinearProjects.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        { id: "lp1", name: "Web", status: { name: "In Progress", type: "started" } },
      ],
    });

    await importLinearProjects("t1", "lin_api_x", "ENG", "run-1", ctx);

    expect(db.projectState.findUnique).not.toHaveBeenCalled();
    expect(db.project.create.mock.calls[0]![0].data).toMatchObject({
      status: "IN_PROGRESS",
    });
    // No custom status to point at, so the field is written as empty.
    expect(db.project.create.mock.calls[0]![0].data).toMatchObject({
      statusId: null,
    });
  });

  it("drops a start date that slipped past the target instead of refusing the project", async () => {
    pages.fetchLinearProjects.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "lp1",
          name: "Late",
          startDate: "2025-04-01T00:00:00.000Z",
          targetDate: "2025-03-01T00:00:00.000Z",
        },
      ],
    });

    await importLinearProjects("t1", "lin_api_x", "ENG", "run-1", ctx);

    expect(db.project.create.mock.calls[0]![0].data).toMatchObject({
      startDate: null,
      targetDate: new Date("2025-03-01T00:00:00.000Z"),
      status: "BACKLOG",
    });
  });

  it("keeps every initiative a project sits under, and points the project at the first", async () => {
    pages.fetchLinearProjects.mockResolvedValue({
      pageInfo: { hasNextPage: false },
      nodes: [
        {
          id: "lp1",
          name: "Web",
          initiatives: {
            nodes: [
              {
                id: "li1",
                name: "Launch",
                targetDate: "2025-06-30T00:00:00.000Z",
              },
              { id: "li2", name: "Growth" },
            ],
          },
        },
      ],
    });
    db.initiative.create.mockImplementation(async ({ data }) => ({
      id: `i-${data.name}`,
    }));

    const result = await importLinearProjects(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      ctx,
    );

    expect(
      db.initiative.create.mock.calls.map((call) => call[0].data.name),
    ).toEqual(["Launch", "Growth"]);
    expect(db.project.create.mock.calls[0]![0].data).toMatchObject({
      initiativeId: "i-Launch",
    });
    expect(result).toMatchObject({ created: 1, initiatives: 2 });
  });
});

describe("importLinearMembers", () => {
  const opts = {
    invite: false,
    invitedById: "u1",
    origin: "http://localhost:23817",
  };

  beforeEach(() => {
    pages.fetchLinearTeamMembers.mockResolvedValue([
      { id: "u1", name: "Ada", email: "ada@example.com", active: true },
      { id: "u2", name: "Bo", email: "bo@example.com", active: true },
      { id: "u3", name: "Gone", email: "gone@example.com", active: false },
    ]);
    db.membership.findMany.mockResolvedValue([
      { userId: "u-ada", user: { email: "ada@example.com" } },
    ]);
    db.invite.findFirst.mockResolvedValue(null);
    members.createInvite.mockResolvedValue({ id: "inv-1" });
  });

  it("maps the members the team already has and counts the rest, inviting nobody unasked", async () => {
    const result = await importLinearMembers(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      opts,
    );

    expect(result).toEqual({ mapped: 1, missing: 1, invited: 0 });
    expect(members.createInvite).not.toHaveBeenCalled();
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          runId: "run-1",
          sourceId: "u1",
          targetType: "user",
          targetId: "u-ada",
        },
      }),
    );
  });

  it("invites the missing members when asked, skipping someone already invited", async () => {
    const result = await importLinearMembers(
      "t1",
      "lin_api_x",
      "ENG",
      "run-1",
      {
        ...opts,
        invite: true,
      },
    );

    expect(result).toEqual({ mapped: 1, missing: 1, invited: 1 });
    expect(members.createInvite).toHaveBeenCalledWith(
      "t1",
      "u1",
      { email: "bo@example.com", role: "MEMBER" },
      "ADMIN",
      "http://localhost:23817",
    );

    vi.clearAllMocks();
    pages.fetchLinearTeamMembers.mockResolvedValue([
      { id: "u2", name: "Bo", email: "bo@example.com", active: true },
    ]);
    db.membership.findMany.mockResolvedValue([]);
    db.invite.findFirst.mockResolvedValue({ id: "pending" });
    const again = await importLinearMembers("t1", "lin_api_x", "ENG", "run-1", {
      ...opts,
      invite: true,
    });

    expect(members.createInvite).not.toHaveBeenCalled();
    expect(again).toEqual({ mapped: 0, missing: 1, invited: 0 });
  });
});

describe("mappedId", () => {
  it("asks for the record of this run or of an earlier run of the same team", async () => {
    db.importMapping.findFirst.mockResolvedValue({ targetId: "p-9" });

    await expect(
      mappedId({
        teamId: "t1",
        runId: "run-1",
        sourceId: "lp1",
        targetType: "project",
      }),
    ).resolves.toBe("p-9");
    expect(db.importMapping.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          sourceId: "lp1",
          targetType: "project",
          OR: [{ runId: "run-1" }, { run: { teamId: "t1" } }],
        },
      }),
    );
    await expect(
      mappedId({
        teamId: "t1",
        runId: "run-1",
        sourceId: undefined,
        targetType: "project",
      }),
    ).resolves.toBeNull();
  });
});