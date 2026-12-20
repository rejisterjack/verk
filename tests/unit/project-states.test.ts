import { beforeEach, describe, expect, it, vi } from "vitest";

import type { ProjectStateKind, Role } from "@/lib/generated/prisma/client";

const db = vi.hoisted(() => ({
  team: { findUnique: vi.fn() },
  projectState: {
    findMany: vi.fn(),
    findFirst: vi.fn(),
    findUnique: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
  },
  project: { count: vi.fn(), groupBy: vi.fn(), updateMany: vi.fn() },
  $transaction: vi.fn(),
  $queryRaw: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
// The service's role guard is the shared one; this keeps the unit test free of the session layer.
vi.mock("@/lib/rbac", async () => {
  const { assertRole: base } = await import("@/lib/roles");
  const { AuthError: Forbidden } = await import("@/lib/errors");

  return {
    assertRole(role: Role, min: Role) {
      try {
        base(role, min);
      } catch {
        throw new Forbidden("Insufficient permissions", "FORBIDDEN", 403);
      }
    },
  };
});

import {
  PROJECT_STATE_TYPES,
  STATE_CATEGORY,
  archiveProjectState,
  createProjectState,
  listProjectStates,
  reorderProjectStates,
  resolveProjectStatus,
  restoreProjectState,
  updateProjectState,
} from "@/lib/services/project-states";
import { AuthError } from "@/lib/errors";

type State = {
  id: string;
  name: string;
  type: ProjectStateKind;
  color: string;
  position: number;
  archivedAt: Date | null;
  sourceId: string | null;
  description: string | null;
  indefinite: boolean;
};

const state = (over: Partial<State> & Pick<State, "id" | "type">): State => ({
  name: over.id,
  color: "#94a3b8",
  position: 0,
  archivedAt: null,
  sourceId: null,
  description: null,
  indefinite: false,
  ...over,
});

const ADMIN = "ADMIN" as const;
const MEMBER = "MEMBER" as const;

/** The rejection a bad request gets, with its HTTP status. */
const rejection = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return error as AuthError;
  }
  throw new Error("expected the call to be refused");
};

beforeEach(() => {
  vi.resetAllMocks();
  db.team.findUnique.mockResolvedValue({ workspaceId: "ws1" });
  // The save paths run inside prisma.$transaction; the fake hands the same object to them.
  db.$transaction.mockImplementation(
    async (run: (tx: typeof db) => Promise<unknown>) => run(db),
  );
  db.$queryRaw.mockResolvedValue([]);
  db.projectState.findFirst.mockResolvedValue(null);
  db.projectState.findMany.mockResolvedValue([]);
  db.projectState.findUnique.mockResolvedValue(null);
  db.projectState.create.mockImplementation(async ({ data }) => ({
    id: "new",
    archivedAt: null,
    ...data,
  }));
  db.projectState.update.mockImplementation(async ({ data }) => ({
    id: "s1",
    ...data,
  }));
  db.projectState.updateMany.mockResolvedValue({ count: 0 });
  db.project.count.mockResolvedValue(0);
  db.project.updateMany.mockResolvedValue({ count: 0 });
});

describe("STATE_CATEGORY", () => {
  it("gives every status type one coarse category, and keeps a paused project in progress", () => {
    expect(STATE_CATEGORY).toEqual({
      backlog: "BACKLOG",
      planned: "PLANNED",
      started: "IN_PROGRESS",
      paused: "IN_PROGRESS",
      completed: "COMPLETED",
      canceled: "CANCELLED",
    });
    for (const type of PROJECT_STATE_TYPES)
      expect(STATE_CATEGORY[type]).toBeTruthy();
  });
});

describe("resolveProjectStatus", () => {
  it("derives the coarse category from the status, never from the client", async () => {
    db.projectState.findFirst.mockResolvedValue({ id: "s-review", type: "started" });

    expect(
      await resolveProjectStatus(db, "ws1", { statusId: "s-review" }, null),
    ).toEqual({ statusId: "s-review", status: "IN_PROGRESS" });
    expect(db.projectState.findFirst).toHaveBeenCalledWith({
      where: { id: "s-review", workspaceId: "ws1", archivedAt: null },
      select: { id: true, type: true },
    });
  });

  it("refuses a status from another workspace, or an archived one, rather than adopting it", async () => {
    const error = await rejection(() =>
      resolveProjectStatus(db, "ws1", { statusId: "elsewhere" }, null),
    );

    expect(error.status).toBe(400);
    expect(error.message).toContain("from this workspace");
  });

  it("refuses a status and a category that disagree", async () => {
    db.projectState.findFirst.mockResolvedValue({ id: "s-done", type: "completed" });
    const error = await rejection(() =>
      resolveProjectStatus(
        db,
        "ws1",
        { statusId: "s-done", status: "PLANNED" },
        null,
      ),
    );

    expect(error.status).toBe(400);
    expect(error.message).toContain("different lifecycle categories");
  });

  it("keeps a custom status when an older client only echoes the category it is already in", async () => {
    const current = { statusId: "s-review", status: "IN_PROGRESS" as const };

    db.projectState.findFirst.mockResolvedValue({ type: "started" });

    expect(
      await resolveProjectStatus(db, "ws1", { status: "IN_PROGRESS" }, current),
    ).toEqual({ statusId: "s-review", status: "IN_PROGRESS" });
    // It never looked for a different status to put the project in.
    expect(db.projectState.findMany).not.toHaveBeenCalled();
  });

  it("moves a project to the first status of the category a client asks for, a started one before a paused one", async () => {
    db.projectState.findFirst.mockResolvedValue({ type: "planned" });
    db.projectState.findMany.mockResolvedValue([
      { id: "s-hold", type: "paused" },
      { id: "s-progress", type: "started" },
    ]);

    expect(
      await resolveProjectStatus(
        db,
        "ws1",
        { status: "IN_PROGRESS" },
        { statusId: "s-planned", status: "PLANNED" },
      ),
    ).toEqual({ statusId: "s-progress", status: "IN_PROGRESS" });
  });

  it("leaves a project with only a coarse status when the workspace has none of that category", async () => {
    expect(
      await resolveProjectStatus(db, "ws1", { status: "PLANNED" }, null),
    ).toEqual({ statusId: null, status: "PLANNED" });
  });

  it("refuses a status id it has no workspace to verify it against", async () => {
    expect(
      (await rejection(() => resolveProjectStatus(db, null, { statusId: "any" }, null)))
        .status,
    ).toBe(400);
  });

  it("clears the custom status on an explicit null, and changes nothing when nothing is sent", async () => {
    const current = { statusId: "s-review", status: "IN_PROGRESS" as const };

    expect(await resolveProjectStatus(db, "ws1", { statusId: null }, current)).toEqual(
      { statusId: null, status: "IN_PROGRESS" },
    );
    expect(await resolveProjectStatus(db, "ws1", {}, current)).toEqual(current);
    expect(await resolveProjectStatus(db, "ws1", {}, null)).toEqual({
      statusId: null,
      status: "BACKLOG",
    });
  });
});

describe("listProjectStates", () => {
  it("lists the workspace's active statuses in flow order, and the archived ones only on request", async () => {
    await listProjectStates("t1");
    await listProjectStates("t1", { includeArchived: true });

    expect(db.projectState.findMany.mock.calls[0]![0].where).toEqual({
      workspaceId: "ws1",
      archivedAt: null,
    });
    expect(db.projectState.findMany.mock.calls[1]![0].where).toEqual({
      workspaceId: "ws1",
    });
  });
});

describe("createProjectState", () => {
  it("is for admins", async () => {
    expect(
      (await rejection(() => createProjectState("t1", { name: "In Review", type: "started" }, MEMBER)))
        .status,
    ).toBe(403);
    expect(db.projectState.findMany).not.toHaveBeenCalled();
  });

  it("refuses a name an active status already has, whatever the case", async () => {
    db.projectState.findMany.mockResolvedValue([{ name: "in review" }]);

    const error = await rejection(() =>
      createProjectState("t1", { name: "In Review", type: "started" }, ADMIN),
    );

    expect(error.status).toBe(400);
    expect(db.projectState.create).not.toHaveBeenCalled();
  });

  it("refuses a color that is not a hex string", async () => {
    const error = await rejection(() =>
      createProjectState("t1", { name: "In Review", type: "started", color: "red" }, ADMIN),
    );

    expect(error.status).toBe(400);
  });

  it("puts a new status at the end of its type group, in the type's own color, making room", async () => {
    db.projectState.findMany.mockResolvedValue([
      { position: 0, type: "backlog", name: "Backlog" },
    ]);

    await createProjectState("t1", { name: "Planned", type: "planned" }, ADMIN);

    expect(db.projectState.updateMany).toHaveBeenCalledWith({
      where: { workspaceId: "ws1", position: { gte: 1 } },
      data: { position: { increment: 1 } },
    });
    expect(db.projectState.create).toHaveBeenCalledWith({
      data: {
        workspaceId: "ws1",
        name: "Planned",
        type: "planned",
        color: "#64748b",
        description: null,
        indefinite: false,
        position: 1,
      },
    });
  });
});

describe("updateProjectState", () => {
  it("re-derives the category of every project in a retyped status, in the same transaction", async () => {
    db.projectState.findFirst
      .mockResolvedValueOnce(state({ id: "s1", type: "started", position: 2 }))
      .mockResolvedValueOnce(null);

    await updateProjectState("t1", "s1", { type: "completed" }, ADMIN);

    expect(db.project.updateMany).toHaveBeenCalledWith({
      where: { statusId: "s1" },
      data: { status: "COMPLETED", revision: { increment: 1 } },
    });
    expect(db.projectState.update).toHaveBeenCalledWith(
      expect.objectContaining({ data: expect.objectContaining({ type: "completed" }) }),
    );
  });

  it("leaves the projects alone when nothing is retyped", async () => {
    db.projectState.findFirst.mockResolvedValueOnce(
      state({ id: "s1", type: "started" }),
    );

    await updateProjectState("t1", "s1", { name: "In Review" }, ADMIN);

    expect(db.project.updateMany).not.toHaveBeenCalled();
  });

  it("does not find a status of another workspace", async () => {
    db.projectState.findFirst.mockResolvedValue(null);

    expect(
      (await rejection(() => updateProjectState("t1", "foreign", { name: "x" }, ADMIN))).status,
    ).toBe(404);
  });
});

describe("archiveProjectState", () => {
  it("archives a status nothing active uses, with no replacement", async () => {
    db.projectState.findFirst.mockResolvedValue(
      state({ id: "s1", type: "backlog" }),
    );

    expect(await archiveProjectState("t1", "s1", null, ADMIN)).toEqual({
      archived: true,
      moved: 0,
      moveTo: null,
    });
    expect(db.projectState.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { archivedAt: expect.any(Date) },
    });
    expect(db.project.updateMany).not.toHaveBeenCalled();
  });

  it("requires a replacement while active projects use it, and says how many", async () => {
    db.projectState.findFirst.mockResolvedValue(state({ id: "s1", type: "started" }));
    db.project.count.mockResolvedValue(3);

    const error = await rejection(() => archiveProjectState("t1", "s1", null, ADMIN));

    expect(error.status).toBe(409);
    expect(error.message).toContain("3 active project(s)");
    expect(db.projectState.update).not.toHaveBeenCalled();
  });

  it("moves the projects to the replacement, re-derives their category, and archives the status", async () => {
    db.projectState.findFirst
      .mockResolvedValueOnce(state({ id: "s1", type: "started" }))
      .mockResolvedValueOnce({ id: "s2", type: "paused" });
    db.project.count.mockResolvedValue(2);
    db.project.updateMany.mockResolvedValue({ count: 2 });

    expect(await archiveProjectState("t1", "s1", "s2", ADMIN)).toEqual({
      archived: true,
      moved: 2,
      moveTo: "s2",
    });
    expect(db.projectState.findFirst).toHaveBeenLastCalledWith({
      where: { id: { equals: "s2", not: "s1" }, workspaceId: "ws1", archivedAt: null },
      select: { id: true, type: true },
    });
    expect(db.project.updateMany).toHaveBeenCalledWith({
      where: { statusId: "s1", archivedAt: null },
      data: { statusId: "s2", status: "IN_PROGRESS", revision: { increment: 1 } },
    });
  });

  it("refuses a replacement from another workspace, or the status itself", async () => {
    db.project.count.mockResolvedValue(1);

    for (const moveTo of ["elsewhere", "s1"]) {
      db.projectState.findFirst
        .mockResolvedValueOnce(state({ id: "s1", type: "started" }))
        .mockResolvedValueOnce(null);
      expect(
        (await rejection(() => archiveProjectState("t1", "s1", moveTo, ADMIN))).status,
      ).toBe(409);
    }
    expect(db.project.updateMany).not.toHaveBeenCalled();
  });
});

describe("restoreProjectState", () => {
  it("brings an archived status back at the end of its group", async () => {
    db.projectState.findFirst
      .mockResolvedValueOnce(state({ id: "s1", type: "backlog", archivedAt: new Date() }))
      .mockResolvedValueOnce(null);

    await restoreProjectState("t1", "s1", ADMIN);

    expect(db.projectState.update).toHaveBeenCalledWith({
      where: { id: "s1" },
      data: { archivedAt: null, position: 0 },
    });
  });

  it("refuses while an active status uses the same name", async () => {
    db.projectState.findFirst
      .mockResolvedValueOnce(state({ id: "s1", type: "backlog", archivedAt: new Date() }))
      .mockResolvedValueOnce({ id: "s9" });

    expect(
      (await rejection(() => restoreProjectState("t1", "s1", ADMIN))).status,
    ).toBe(409);
    expect(db.projectState.update).not.toHaveBeenCalled();
  });
});

describe("reorderProjectStates", () => {
  const rows = [
    { id: "b", type: "backlog" },
    { id: "p", type: "planned" },
    { id: "s", type: "started" },
  ];

  beforeEach(() => {
    db.projectState.findMany.mockResolvedValue(rows);
    db.$transaction.mockResolvedValue([]);
  });

  it("writes the given order as positions", async () => {
    await reorderProjectStates("t1", ["b", "p", "s"], ADMIN);

    expect(db.projectState.update).toHaveBeenCalledTimes(3);
    expect(db.projectState.update.mock.calls.map((call) => call[0].data.position)).toEqual([0, 1, 2]);
  });

  it("refuses an order that leaves a status out, repeats one, or names an unknown one", async () => {
    for (const order of [["b", "p"], ["b", "b", "s"], ["b", "p", "zzz"]])
      expect(
        (await rejection(() => reorderProjectStates("t1", order, ADMIN))).status,
      ).toBe(400);
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("keeps the types grouped in flow order", async () => {
    const error = await rejection(() =>
      reorderProjectStates("t1", ["p", "b", "s"], ADMIN),
    );

    expect(error.message).toContain("grouped by type");
  });
});
