import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  importMapping: { upsert: vi.fn(), createMany: vi.fn() },
  workflowStatus: { update: vi.fn(), create: vi.fn(async ({ data }) => ({ id: `ws-${data.key}`, ...data })) },
}));
const pages = vi.hoisted(() => ({ fetchLinearWorkflowStates: vi.fn() }));
const workflow = vi.hoisted(() => ({
  getWorkflow: vi.fn(),
  createWorkflowStatus: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/import/linear-pages", () => pages);
vi.mock("@/lib/services/workflow", () => workflow);

import {
  importLinearStates,
  importedStateType,
  stateColor,
  stateTypeOf,
} from "@/lib/services/import-states";

/** The six states a new team starts with. */
const DEFAULTS = [
  { id: "backlog", name: "Backlog", type: "backlog", position: 0, color: "#000000" },
  { id: "todo", name: "Todo", type: "unstarted", position: 1, color: "#000000" },
  { id: "in_progress", name: "In Progress", type: "started", position: 2, color: "#000000" },
  { id: "done", name: "Done", type: "completed", position: 3, color: "#000000" },
  { id: "canceled", name: "Canceled", type: "canceled", position: 4, color: "#000000" },
  // Duplicate is a state type of its own, as the app's own defaults define it,
  // and the import finds a reserved row by its key.
  {
    id: "duplicate",
    key: "duplicate",
    name: "Duplicate",
    type: "duplicate",
    position: 5,
    color: "#000000",
  },
];

beforeEach(() => {
  vi.clearAllMocks();
  workflow.getWorkflow.mockResolvedValue(DEFAULTS);
  workflow.createWorkflowStatus.mockImplementation(
    async (_team: string, input: { name: string }) => ({
      id: `new-${input.name.toLowerCase().replace(/\s+/g, "_")}`,
    }),
  );
});

describe("state helpers", () => {
  it("keeps a hex colour, maps a named one, and falls back to the type's colour", () => {
    expect(stateColor("#123456", "started")).toBe("#123456");
    expect(stateColor("Purple", "started")).toBe("#8b5cf6");
    expect(stateColor("something-else", "completed")).toBe("#22c55e");
    expect(stateColor(null, "backlog")).toBe("#94a3b8");
  });

  it("maps Linear's state types and leaves Triage to the triage flag", () => {
    expect(stateTypeOf("unstarted")).toBe("unstarted");
    expect(stateTypeOf("Canceled")).toBe("canceled");
    expect(stateTypeOf("triage")).toBe("triage");
    expect(stateTypeOf(undefined)).toBeNull();
    // Duplicate and Triage are now first-class state types.
    expect(importedStateType("duplicate")).toBe("duplicate");
    expect(importedStateType("triage")).toBe("triage");
    expect(importedStateType("mystery")).toBeNull();
  });
});

describe("importLinearStates", () => {
  const linear = [
    { id: "l1", name: "Backlog", type: "backlog", position: 0.1, color: "#111111" },
    { id: "l2", name: "Todo", type: "unstarted", position: 0.2, color: "grey" },
    {
      id: "l3",
      name: "In Review",
      type: "started",
      position: 0.3,
      color: "purple",
    },
    { id: "l4", name: "Done", type: "completed", position: 0.4, color: "green" },
    { id: "l5", name: "Triage", type: "triage", position: 0.5, color: "grey" },
  ];

  it("creates only the states the team lacks, and notes Triage", async () => {
    pages.fetchLinearWorkflowStates.mockResolvedValue({ nodes: linear });

    const result = await importLinearStates("t1", "lin_api_x", "ENG");

    expect(workflow.createWorkflowStatus).toHaveBeenCalledTimes(1);
    expect(workflow.createWorkflowStatus).toHaveBeenCalledWith(
      "t1",
      { name: "In Review", type: "started", color: "#8b5cf6", key: "in_review" },
      "ADMIN",
    );
    // The team has no Triage state, so the source's is created as the reserved one.
    expect(result).toMatchObject({
      created: [
        { id: "new-in_review", name: "In Review" },
        { id: "ws-triage", name: "Triage" },
      ],
      existing: 6,
      updated: 3,
      triage: true,
    });
    // The states the team already had keep their ids and take Linear's colour
    // and name; their order is applied afterwards, in a separate update.
    expect(db.workflowStatus.update).toHaveBeenCalledWith({
      where: { id: "backlog", teamId: "t1" },
      data: { color: "#111111", name: "Backlog" },
    });
    expect(db.workflowStatus.update).toHaveBeenCalledWith({
      where: { id: "done", teamId: "t1" },
      data: { color: "#22c55e", name: "Done" },
    });
    // No run: nothing is mapped.
    expect(db.importMapping.upsert).not.toHaveBeenCalled();
  });

  it("maps every Linear state to the row it became when a run is given", async () => {
    pages.fetchLinearWorkflowStates.mockResolvedValue({ nodes: linear });

    await importLinearStates("t1", "lin_api_x", "ENG", "run-1");

    // Five states are mapped, Triage included: it is a state now, not only a flag.
    expect(db.importMapping.upsert).toHaveBeenCalledTimes(5);
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: {
          runId: "run-1",
          sourceId: "l3",
          targetType: "state",
          targetId: "new-in_review",
        },
      }),
    );
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ sourceId: "l5", targetId: "ws-triage" }),
      }),
    );
  });

  it("keeps a state the team already has by name, and gives it Linear's colour and place", async () => {
    pages.fetchLinearWorkflowStates.mockResolvedValue({
      nodes: [{ id: "l2", name: "todo", type: "unstarted", position: 0.2, color: "blue" }],
    });

    const result = await importLinearStates("t1", "lin_api_x", "ENG", "run-1");

    expect(workflow.createWorkflowStatus).not.toHaveBeenCalled();
    expect(result).toMatchObject({ created: [], updated: 1 });
    expect(db.workflowStatus.update).toHaveBeenCalledWith({
      where: { id: "todo", teamId: "t1" },
      data: { color: "#3b82f6", name: "todo" },
    });
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({ sourceId: "l2", targetId: "todo" }),
      }),
    );
  });

  it("brings Linear's Duplicate as a canceled column: reused by name, else created", async () => {
    pages.fetchLinearWorkflowStates.mockResolvedValue({
      nodes: [{ id: "l6", name: "Duplicate", type: "duplicate", position: 0.6, color: "grey" }],
    });

    // The team has the default Duplicate column: it is the one Linear's state became.
    const reused = await importLinearStates("t1", "lin_api_x", "ENG", "run-1");

    expect(workflow.createWorkflowStatus).not.toHaveBeenCalled();
    expect(reused).toMatchObject({ created: [], updated: 1 });
    expect(db.importMapping.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: { runId: "run-1", sourceId: "l6", targetType: "state", targetId: "duplicate" },
      }),
    );

    // A team without one gets it. A reserved state is created directly, with
    // its own type, not through the ordinary status creator.
    workflow.getWorkflow.mockResolvedValue([]);
    db.workflowStatus.update.mockClear();
    await importLinearStates("t1", "lin_api_x", "ENG");

    expect(workflow.createWorkflowStatus).not.toHaveBeenCalled();
    expect(db.workflowStatus.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          teamId: "t1",
          key: "duplicate",
          name: "Duplicate",
          type: "duplicate",
        }),
      }),
    );
    expect(db.workflowStatus.update).not.toHaveBeenCalled();
  });
});