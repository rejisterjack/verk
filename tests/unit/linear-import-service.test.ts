import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  membership: { findMany: vi.fn() },
  team: { findUnique: vi.fn() },
  label: { findFirst: vi.fn() },
  project: { findFirst: vi.fn() },
  cycle: { findFirst: vi.fn() },
}));
const issues = vi.hoisted(() => ({ createIssue: vi.fn() }));
const subIssues = vi.hoisted(() => ({ setParent: vi.fn() }));
const labels = vi.hoisted(() => ({ createLabel: vi.fn() }));
const projects = vi.hoisted(() => ({ createProject: vi.fn() }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/issues", () => issues);
vi.mock("@/lib/services/sub-issues", () => subIssues);
vi.mock("@/lib/services/labels", () => labels);
vi.mock("@/lib/services/projects", () => projects);

import { importLinearCsv } from "@/lib/services/import";

beforeEach(() => {
  vi.clearAllMocks();
  db.membership.findMany.mockResolvedValue([
    { user: { id: "u-ada", email: "Ada@Example.com" } },
  ]);
  db.team.findUnique.mockResolvedValue({ estimateScale: "fibonacci" });
  db.label.findFirst.mockResolvedValue(null);
  db.project.findFirst.mockResolvedValue(null);
  db.cycle.findFirst.mockImplementation(
    async ({ where }: { where: { name: { equals: string } } }) =>
      where.name.equals === "Cycle 3" ? { id: "cy3" } : null,
  );
  labels.createLabel.mockImplementation(async (_t: string, d: { name: string }) => ({
    id: `l-${d.name}`,
  }));
  projects.createProject.mockImplementation(async (_t: string, d: { name: string }) => ({
    id: `p-${d.name}`,
  }));
  let n = 0;

  issues.createIssue.mockImplementation(async () => ({ id: `i${(n += 1)}` }));
});

const csv = [
  "ID,Title,Description,Status,Priority,Estimate,Due Date,Assignee,Labels,Project,Parent issue,Cycle",
  // The child comes first and its description spans two lines.
  'ENG-2,Child,"line one',
  'line two, with a comma",Todo,High,5,2026-12-31,ada@example.com,"bug, ui",Web,ENG-1,Cycle 3',
  "ENG-1,Epic,,In Progress,Urgent,4,,,,,,Nope",
].join("\n");

describe("importLinearCsv", () => {
  it("creates each issue with its estimate, due date, cycle, labels and project", async () => {
    const result = await importLinearCsv("t1", "u1", csv);

    expect(result.created).toBe(2);
    const [child, epic] = issues.createIssue.mock.calls.map((call) => call[2]);

    expect(child).toMatchObject({
      title: "Child",
      description: "line one\nline two, with a comma",
      status: "TODO",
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

    // i1 is the child (first row), i2 the epic: the link is made after both exist.
    expect(subIssues.setParent).toHaveBeenCalledTimes(1);
    expect(subIssues.setParent).toHaveBeenCalledWith("t1", "i1", "i2", "MEMBER", "u1");
  });

  it("reports a parent that is not in the file and keeps the issue", async () => {
    const result = await importLinearCsv(
      "t1",
      "u1",
      "ID,Title,Parent issue\nENG-9,Orphan,ENG-404\n",
    );

    expect(result.created).toBe(1);
    expect(subIssues.setParent).not.toHaveBeenCalled();
    expect(result.errors[0]).toMatch(/parent ENG-404 is not in this file/);
  });

  it("reports a failed link without losing the created issues", async () => {
    subIssues.setParent.mockRejectedValueOnce(new Error("loop"));
    const result = await importLinearCsv("t1", "u1", csv);

    expect(result.created).toBe(2);
    expect(result.errors.some((e) => /could not link parent ENG-1 \(loop\)/.test(e))).toBe(true);
  });
});
