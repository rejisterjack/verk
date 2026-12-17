import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  team: { findUnique: vi.fn() },
}));
const issues = vi.hoisted(() => ({
  getIssueById: vi.fn(),
  getIssueByNumber: vi.fn(),
  listIssues: vi.fn(),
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
  id: "i7",
  number: 7,
  title: "Seven",
  status: "IN_PROGRESS",
  priority: "HIGH",
  estimate: "FIVE",
};

beforeEach(() => {
  vi.clearAllMocks();
  db.team.findUnique.mockResolvedValue({
    slug: "acme-engineering",
    key: "ENG",
    keyAliases: [{ key: "ACM" }],
  });
  issues.getIssueById.mockResolvedValue(row);
  issues.getIssueByNumber.mockResolvedValue(row);
  issues.listIssues.mockResolvedValue({ issues: [row], nextCursor: undefined });
});

describe("GraphQL issue identifiers", () => {
  it("accepts the identifier field in a query", () => {
    expect(
      parseAndCheck(`{ issue(id: "ENG-7") { identifier number } }`).errors,
    ).toBeUndefined();
  });

  it("finds an issue by its identifier and returns it", async () => {
    const result = (await rootValue.issue({ id: "ENG-7" }, ctx)) as Record<
      string,
      unknown
    >;

    expect(issues.getIssueByNumber).toHaveBeenCalledWith("t1", 7);
    expect(issues.getIssueById).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      identifier: "ENG-7",
      priorityValue: 2,
      stateType: "started",
    });
  });

  it("finds it by an old key, and reports the current one", async () => {
    const result = (await rootValue.issue({ id: "acm-7" }, ctx)) as Record<
      string,
      unknown
    >;

    expect(issues.getIssueByNumber).toHaveBeenCalledWith("t1", 7);
    expect(result.identifier).toBe("ENG-7");
  });

  it("finds nothing for another team's key", async () => {
    await expect(rootValue.issue({ id: "WEB-7" }, ctx)).resolves.toBeNull();
    expect(issues.getIssueByNumber).not.toHaveBeenCalled();
  });

  it("still takes a plain id and a number", async () => {
    await rootValue.issue({ id: "cmxq1zhx5000f07o8v5sqhike" }, ctx);
    expect(issues.getIssueById).toHaveBeenCalledWith(
      "t1",
      "cmxq1zhx5000f07o8v5sqhike",
    );

    await rootValue.issue({ number: 7 }, ctx);
    expect(issues.getIssueByNumber).toHaveBeenCalledWith("t1", 7);
  });

  it("gives every listed issue its identifier", async () => {
    const page = (await rootValue.issues({}, ctx)) as {
      issues: Record<string, unknown>[];
    };

    expect(page.issues[0]!.identifier).toBe("ENG-7");
  });
});
