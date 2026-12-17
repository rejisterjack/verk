import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  team: { findUnique: vi.fn() },
}));
const issues = vi.hoisted(() => ({
  createIssue: vi.fn(),
  updateIssue: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));
vi.mock("@/lib/services/issues", () => issues);
vi.mock("@/lib/services/guest-scope", () => ({
  canSeeIssue: vi.fn(async () => true),
  guestIssueScope: vi.fn(async () => null),
}));

import { parseAndCheck, rootValue, type GqlContext } from "@/lib/graphql/schema";

const ctx: GqlContext = { teamId: "t1", userId: "u1", role: "MEMBER" };
const row = {
  id: "i1",
  number: 1,
  title: "One",
  status: "TODO",
  priority: "HIGH",
  estimate: "FIVE",
};

beforeEach(() => {
  vi.clearAllMocks();
  db.team.findUnique.mockResolvedValue({
    slug: "acme",
    key: "ENG",
    keyAliases: [],
  });
  issues.createIssue.mockResolvedValue(row);
  issues.updateIssue.mockResolvedValue(row);
});

describe("GraphQL write inputs take Linear's integers", () => {
  it("accepts priorityValue and estimateValue in the schema", () => {
    expect(
      parseAndCheck(
        `mutation { createIssue(input: { title: "x", priorityValue: 2, estimateValue: 3 }) { id } }`,
      ).errors,
    ).toBeUndefined();
    expect(
      parseAndCheck(
        `mutation { updateIssue(id: "i1", input: { priorityValue: 0, estimateValue: null }) { id } }`,
      ).errors,
    ).toBeUndefined();
  });

  it("folds them into the stored fields on create", async () => {
    await rootValue.createIssue(
      { input: { title: "x", priorityValue: 2, estimateValue: 3 } },
      ctx,
    );

    expect(issues.createIssue).toHaveBeenCalledWith("t1", "u1", {
      title: "x",
      priority: "HIGH",
      estimate: "THREE",
    });
  });

  it("maps 0 to no priority and a null estimate to none on update", async () => {
    await rootValue.updateIssue(
      { id: "i1", input: { priorityValue: 0, estimateValue: null } },
      ctx,
    );

    expect(issues.updateIssue).toHaveBeenCalledWith(
      "t1",
      "i1",
      { priority: "NONE", estimate: "NONE" },
      "MEMBER",
      "u1",
    );
  });

  it("leaves an input without the integers untouched", async () => {
    await rootValue.updateIssue(
      { id: "i1", input: { title: "y", priority: "LOW" } },
      ctx,
    );

    expect(issues.updateIssue.mock.calls[0]?.[2]).toEqual({
      title: "y",
      priority: "LOW",
    });
  });

  it("rejects an out-of-range priority, an off-scale estimate and both priority spellings", async () => {
    await expect(
      rootValue.createIssue(
        { input: { title: "x", priorityValue: 9 } },
        ctx,
      ),
    ).rejects.toThrow("0 to 4");
    await expect(
      rootValue.createIssue(
        { input: { title: "x", estimateValue: 7 } },
        ctx,
      ),
    ).rejects.toThrow("team's scale");
    await expect(
      rootValue.createIssue(
        { input: { title: "x", priority: "LOW", priorityValue: 1 } },
        ctx,
      ),
    ).rejects.toThrow("not both");
    expect(issues.createIssue).not.toHaveBeenCalled();
  });
});
