import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  membership: { findMany: vi.fn() },
  team: { findUnique: vi.fn() },
  issue: { findUnique: vi.fn(), findFirstOrThrow: vi.fn(), update: vi.fn() },
  label: { findFirst: vi.fn(), create: vi.fn() },
  project: { findFirst: vi.fn(), create: vi.fn() },
  milestone: { findFirst: vi.fn(), create: vi.fn() },
  cycle: { findFirst: vi.fn() },
  comment: { create: vi.fn() },
  issueLink: { create: vi.fn() },
}));
const workflow = vi.hoisted(() => ({ getWorkflow: vi.fn() }));
const jobs = vi.hoisted(() => ({ enqueueJob: vi.fn() }));
const subIssues = vi.hoisted(() => ({ assertValidParent: vi.fn() }));
const importWrite = vi.hoisted(() => ({
  createImportedIssue: vi.fn(),
  createUnnumberedImport: vi.fn(),
}));
const relations = vi.hoisted(() => ({ addRelation: vi.fn() }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/workflow", () => workflow);
vi.mock("@/lib/services/jobs", () => jobs);
vi.mock("@/lib/services/sub-issues", () => subIssues);
vi.mock("@/lib/services/import-write", () => importWrite);
vi.mock("@/lib/services/relations", () => relations);

import { importLinearCsv } from "@/lib/services/import";

beforeEach(() => {
  vi.resetAllMocks();
  db.membership.findMany.mockResolvedValue([
    { user: { id: "u-ada", email: "Ada@Example.com" } },
  ]);
  db.team.findUnique.mockResolvedValue({
    workspaceId: "ws1",
    estimateScale: "fibonacci",
    key: "ENG",
    slug: "engineering",
    keyAliases: [{ key: "OLD" }],
  });
  workflow.getWorkflow.mockResolvedValue([
    { id: "st-todo", name: "Todo", type: "unstarted", position: 0 },
    { id: "st-doing", name: "In Progress", type: "started", position: 1 },
  ]);
  db.cycle.findFirst.mockImplementation(
    async ({ where }: { where: { OR: { name?: { equals: string } }[] } }) =>
      where.OR[0]?.name?.equals === "Cycle 3" ? { id: "cy3" } : null,
  );
  db.label.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({
    id: `l-${data.name}`,
  }));
  db.project.create.mockImplementation(async ({ data }: { data: { name: string } }) => ({
    id: `p-${data.name}`,
  }));
  db.issue.findFirstOrThrow.mockResolvedValue({ updatedAt: new Date(0), revision: 0 });
  importWrite.createImportedIssue.mockImplementation(
    async (_t: string, input: { number: number }) => ({ id: `i${input.number}` }),
  );
  importWrite.createUnnumberedImport.mockResolvedValue({ id: "unnumbered" });
});

const csv = [
  "ID,Title,Description,Status,Priority,Estimate,Due Date,Assignee,Labels,Project,Parent issue,Cycle",
  // The child comes first and its description spans two lines.
  'ENG-2,Child,"line one',
  'line two, with a comma",Todo,High,5,2026-12-31,ada@example.com,"bug, ui",Web,ENG-1,Cycle 3',
  "ENG-1,Epic,,In Progress,Urgent,4,,,,,,Nope",
].join("\n");

const written = () =>
  importWrite.createImportedIssue.mock.calls.map((call) => call[1]);

describe("importLinearCsv", () => {
  it("creates each issue with its estimate, due date, cycle, labels and project", async () => {
    const result = await importLinearCsv("t1", "u1", csv);

    expect(result.created).toBe(2);
    const [child, epic] = written();

    expect(child).toMatchObject({
      title: "Child",
      description: "line one\nline two, with a comma",
      status: "TODO",
      workflowStatusId: "st-todo",
      priority: "HIGH",
      estimate: "FIVE",
      assigneeId: "u-ada",
      labelIds: ["l-bug", "l-ui"],
      projectId: "p-Web",
      cycleId: "cy3",
    });
    expect(child.dueDate).toEqual(new Date("2026-12-31"));
    // 4 is not on the Fibonacci scale: dropped and reported, the issue is still created.
    expect(epic.estimate).toBeUndefined();
    expect(epic.cycleId).toBeUndefined();
    expect(result.errors).toEqual(
      expect.arrayContaining([
        expect.stringContaining('estimate "FOUR" is not on this team\'s scale'),
        expect.stringContaining('cycle "Nope" not found'),
      ]),
    );
  });

  it("links a child to a parent that comes later in the file", async () => {
    await importLinearCsv("t1", "u1", csv);

    expect(subIssues.assertValidParent).toHaveBeenCalledWith("t1", "i2", "i1");
    expect(db.issue.update).toHaveBeenCalledTimes(1);
    // The source's update time is kept when the link is written.
    expect(db.issue.update).toHaveBeenCalledWith({
      where: { id: "i2", teamId: "t1", revision: 0 },
      data: { parentId: "i1", updatedAt: new Date(0) },
    });
  });

  it("reports a parent that is not in the file and keeps the issue", async () => {
    const result = await importLinearCsv(
      "t1",
      "u1",
      "ID,Title,Parent issue\nENG-9,Orphan,ENG-404\n",
    );

    expect(result.created).toBe(1);
    expect(db.issue.update).not.toHaveBeenCalled();
    expect(result.errors[0]).toMatch(/parent ENG-404 is not in this file/);
  });

  it("reports a failed link without losing the created issues", async () => {
    subIssues.assertValidParent.mockRejectedValueOnce(new Error("loop"));
    const result = await importLinearCsv("t1", "u1", csv);

    expect(result.created).toBe(2);
    expect(result.errors.some((e) => /could not link parent ENG-1 \(loop\)/.test(e))).toBe(true);
  });

  it("creates a row without an identifier under the team's next number", async () => {
    const result = await importLinearCsv("t1", "u1", "ID,Title\n,No identifier\n");

    expect(result).toMatchObject({ created: 1, preserved: 0 });
    expect(importWrite.createImportedIssue).not.toHaveBeenCalled();
    expect(importWrite.createUnnumberedImport).toHaveBeenCalledTimes(1);
  });
});

describe("what the source recorded", () => {
  it("keeps the number, creator and dates of an identifier that carries the team's key", async () => {
    const result = await importLinearCsv("t1", "u1", csv, {
      "ENG-2": {
        comments: [],
        relations: [],
        issue: { createdAt: "2024-01-02T03:04:05.000Z", creatorEmail: "ada@example.com" },
      },
    });

    expect(result).toMatchObject({ created: 2, preserved: 2 });
    const [child, epic] = written();

    expect(child).toMatchObject({
      number: 2,
      creatorId: "u-ada",
      createdAt: new Date("2024-01-02T03:04:05.000Z"),
    });
    expect(epic).toMatchObject({ number: 1, creatorId: "u1" });
  });

  // Skipping differs from ADR 0022, which says these rows get a new number.
  it("skips a row whose number the team already uses, and says so", async () => {
    db.issue.findUnique.mockResolvedValue({ id: "x" });

    const result = await importLinearCsv("t1", "u1", "ID,Title\nENG-7,Taken\n");

    expect(result).toMatchObject({ created: 0, preserved: 0 });
    expect(importWrite.createImportedIssue).not.toHaveBeenCalled();
    expect(result.errors[0]).toMatch(/ENG-7: number already in use/);
  });

  it("skips a row whose identifier belongs to another team, and says so", async () => {
    const result = await importLinearCsv("t1", "u1", "ID,Title\nDES-3,Theirs\n");

    expect(result.created).toBe(0);
    expect(importWrite.createImportedIssue).not.toHaveBeenCalled();
    expect(importWrite.createUnnumberedImport).not.toHaveBeenCalled();
    expect(result.errors[0]).toMatch(/DES-3: identifier does not match this team/);
  });

  it("maps Linear's blockedBy onto BLOCKED_BY and skips its 'similar' suggestions", async () => {
    const result = await importLinearCsv("t1", "u1", csv, {
      "ENG-2": {
        comments: [],
        relations: [
          { type: "blockedBy", relatedIdentifier: "ENG-1" },
          { type: "similar", relatedIdentifier: "ENG-1" },
        ],
      },
    });

    expect(relations.addRelation).toHaveBeenCalledTimes(1);
    expect(relations.addRelation).toHaveBeenCalledWith(
      "t1",
      "i2",
      { toIssueId: "i1", type: "BLOCKED_BY" },
      "u1",
      undefined,
      { replay: true },
    );
    expect(result).toMatchObject({ relations: 1, similar: 1 });
    // "similar" is counted, not reported as a loss.
    expect(result.errors.some((e) => /no equivalent/.test(e))).toBe(false);
  });
});