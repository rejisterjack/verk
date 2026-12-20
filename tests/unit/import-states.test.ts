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
  { id: "duplicate", name: "Duplicate", type: "canceled", position: 5, color: "#000000" },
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
    expect(result).toMatchObject({
      created: [{ id: "new-in_review", name: "In Review" }],
      existing: 6,
      updated: 3,
      triage: true,
    });
    // The states the team already had keep their ids and take Linear's colour and place.
    expect(db.workflowStatus.update).toHaveBeenCalledTimes(3);
    expect(db.workflowStatus.update).toHaveBeenCalledWith({
      where: { id: "backlog" },
      data: { color: "#111111", position: 0.1 },
    });
    expect(db.workflowStatus.update).toHaveBeenCalledWith({
      where: { id: "done" },
      data: { color: "#22c55e", position: 0.4 },
    });
    // No run: nothing is mapped.
    expect(db.importMapping.upsert).not.toHaveBeenCalled();
  });

  it("maps every Linear state to the row it became when a run is given", async () => {
    pages.fetchLinearWorkflowStates.mockResolvedValue({ nodes: linear });

    await importLinearStates("t1", "lin_api_x", "ENG", "run-1");

    expect(db.importMapping.upsert).toHaveBeenCalledTimes(4);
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
    // The Triage state is a flag, not a state, so it has no mapping row.
    expect(
      db.importMapping.upsert.mock.calls.some(
        (call) => (call[0] as { create: { sourceId: string } }).create.sourceId === "l5",
      ),
    ).toBe(false);
  });

  it("keeps a state the team already has by name, and gives it Linear's colour and place", async () => {
    pages.fetchLinearWorkflowStates.mockResolvedValue({
      nodes: [{ id: "l2", name: "todo", type: "unstarted", position: 0.2, color: "blue" }],
    });

    const result = await importLinearStates("t1", "lin_api_x", "ENG", "run-1");

    expect(workflow.createWorkflowStatus).not.toHaveBeenCalled();
    expect(result).toMatchObject({ created: [], updated: 1 });
    expect(db.workflowStatus.update).toHaveBeenCalledWith({
      where: { id: "todo" },
      data: { color: "#3b82f6", position: 0.2 },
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

    // A team without one gets it, as a canceled state.
    workflow.getWorkflow.mockResolvedValue([]);
    db.workflowStatus.update.mockClear();
    await importLinearStates("t1", "lin_api_x", "ENG");

    expect(workflow.createWorkflowStatus).toHaveBeenCalledWith(
      "t1",
      { name: "Duplicate", type: "canceled", color: "#94a3b8", key: "duplicate" },
      "ADMIN",
    );
    expect(db.workflowStatus.update).not.toHaveBeenCalled();
  });
});
