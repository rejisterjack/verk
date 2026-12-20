import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  searchDocument: { count: vi.fn() },
  $queryRaw: vi.fn(),
  issue: { findMany: vi.fn(), count: vi.fn() },
  project: { findMany: vi.fn() },
  initiative: { findMany: vi.fn() },
  document: { findMany: vi.fn() },
  customer: { findMany: vi.fn() },
  cycle: { findMany: vi.fn() },
  membership: { findMany: vi.fn() },
  team: { findUnique: vi.fn() },
}));

const enqueueJob = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/jobs", () => ({ enqueueJob }));
vi.mock("@/lib/services/guest-scope", () => ({
  guestIssueScope: vi.fn(async () => null),
  readableIssueScope: vi.fn(async () => null),
  onTeam: vi.fn(async () => true),
}));
// The knowledge ACL is injected into the indexed query; the policy module pulls in
// next-auth (server-only), so stub the id resolver the search path uses.
vi.mock("@/lib/services/knowledge-policy", () => ({
  accessibleKnowledgeDocIds: vi.fn(async () => []),
}));

import { toTsQuery } from "@/lib/search";
import { searchTeam } from "@/lib/services/search";

const row = (overrides: Record<string, unknown>) => ({
  id: "doc-1",
  kind: "issue",
  resourceId: "i1",
  issueId: "i1",
  issueNumber: 1,
  projectId: null,
  title: "Login bug",
  body: "Fails on Safari",
  score: 0.5,
  ...overrides,
});

beforeEach(() => {
  vi.clearAllMocks();
  // A complete index: as many indexed issues as live ones. The service only
  // trusts the index when every live issue has a row (commit 0a75eb9).
  db.team.findUnique.mockResolvedValue({ key: "ACM", keyAliases: [] });
  db.searchDocument.count.mockResolvedValue(10);
  db.issue.count.mockResolvedValue(10);
  db.issue.findMany.mockResolvedValue([]);
  db.project.findMany.mockResolvedValue([]);
  db.initiative.findMany.mockResolvedValue([]);
  db.document.findMany.mockResolvedValue([]);
  db.customer.findMany.mockResolvedValue([]);
  db.cycle.findMany.mockResolvedValue([]);
  db.membership.findMany.mockResolvedValue([]);
  db.$queryRaw.mockResolvedValue([]);
  enqueueJob.mockResolvedValue({});
});

describe("toTsQuery", () => {
  it("ANDs words, keeps phrases in sequence, strips tsquery syntax", () => {
    expect(toTsQuery(["login", "bug"])).toBe("login & bug");
    expect(toTsQuery(["login bug"])).toBe("login <-> bug");
    // Injection attempts lose their operators; a term that is only syntax vanishes.
    expect(toTsQuery(["a)!b", "!"])).toBe("ab");
    expect(toTsQuery([])).toBe("");
  });
});

describe("searchTeam routing", () => {
  it("operator queries stay on the live tables, untouched by the index", async () => {
    await searchTeam("t1", "acme", "login assignee:me", { userId: "u1" });

    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.searchDocument.count).not.toHaveBeenCalled();
    expect(db.issue.findMany).toHaveBeenCalled();
  });

  it("issue-number jumps stay on the live tables", async () => {
    await searchTeam("t1", "acme", "ACM-12", { userId: "u1" });

    expect(db.$queryRaw).not.toHaveBeenCalled();
  });

  it("an empty index falls back to live search and queues the rebuild once", async () => {
    db.searchDocument.count.mockResolvedValue(0);

    await searchTeam("t1", "acme", "login", { userId: "u1" });

    expect(db.issue.findMany).toHaveBeenCalled();
    expect(enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: "search.reindex_team",
        dedupeKey: "search-reindex:t1",
      }),
    );
  });

  it("a partly built index is not trusted: search falls back to live tables and rebuilds", async () => {
    // 3 of 10 live issues are indexed. "At least one row" used to be enough, and
    // search then silently missed the other seven.
    db.searchDocument.count.mockResolvedValue(3);
    db.issue.count.mockResolvedValue(10);

    await searchTeam("t-partial", "acme", "login", { userId: "u1" });

    expect(db.$queryRaw).not.toHaveBeenCalled();
    expect(db.issue.findMany).toHaveBeenCalled();
    expect(enqueueJob).toHaveBeenCalledWith(
      expect.objectContaining({ dedupeKey: "search-reindex:t-partial" }),
    );
  });

  it("word searches run the indexed query with permission filters before ranking", async () => {
    await searchTeam("t1", "acme", "login", {
      userId: "u1",
      role: "MEMBER",
      limit: 5,
    });

    expect(db.$queryRaw).toHaveBeenCalledTimes(1);
    const sql = db.$queryRaw.mock.calls[0][0] as {
      strings: string[];
      values: unknown[];
    };
    const text = sql.strings.join("?");

    // Permission + guest filters sit in the WHERE clause of the inner scan, i.e.
    // strictly before the ORDER BY that ranks.
    const whereAt = text.indexOf('"isRestricted"');
    const rankAt = text.indexOf("ORDER BY");

    expect(whereAt).toBeGreaterThan(-1);
    expect(whereAt).toBeLessThan(rankAt);
    expect(text).toContain('d."title" %'); // trigram typo tolerance
    expect(sql.values).toContain("t1");
    expect(sql.values).toContain("login");
    expect(sql.values).toContain(false); // isAdmin
  });

  it("applies a scoped guest's project boundary inside the indexed query", async () => {
    await searchTeam("t1", "acme", "login", {
      userId: "guest-1",
      role: "GUEST",
      guestProjectIds: ["p1", "p2"],
    });

    const sql = db.$queryRaw.mock.calls[0][0] as {
      strings: string[];
      values: unknown[];
    };

    expect(sql.strings.join("?")).toContain('d."projectId" = ANY');
    expect(sql.values).toContainEqual(["p1", "p2"]);
  });

  it("maps rows to hits, presents comments as their issue, and pages by cursor", async () => {
    db.$queryRaw.mockResolvedValueOnce([
      row({ id: "a", kind: "issue", score: 0.9 }),
      row({ id: "b", kind: "comment", resourceId: "c1", score: 0.4 }),
      row({
        id: "c",
        kind: "person",
        resourceId: "u2",
        issueId: null,
        issueNumber: null,
        title: "Ada",
        body: "ada@example.com",
        score: 0.2,
      }),
      row({
        id: "d",
        kind: "release",
        resourceId: "r1",
        issueId: null,
        issueNumber: null,
        title: "v2.4",
        body: "",
        score: 0.1,
      }),
    ]);

    const page1 = await searchTeam("t1", "acme", "login", {
      userId: "u1",
      limit: 3,
    });

    // The comment row dedupes into the issue hit (the issue row scored higher, so it
    // wins); the 4th row only signals that another page exists.
    expect(page1.hits.map((hit) => hit.kind)).toEqual(["issue", "person"]);
    expect(page1.hits[0]).toMatchObject({
      id: "i1",
      number: 1,
      href: "/t/acme/issues/1",
    });
    expect(page1.hits[1]).toMatchObject({ kind: "person", id: "u2" });
    expect(page1.nextCursor).toBeTruthy();

    // Page 2 carries the cursor into the SQL keyset filter.
    db.$queryRaw.mockResolvedValueOnce([]);
    await searchTeam("t1", "acme", "login", {
      userId: "u1",
      limit: 3,
      cursor: page1.nextCursor,
    });
    const sql2 = db.$queryRaw.mock.calls[1][0] as { strings: string[] };

    expect(sql2.strings.join("?")).toContain('s."score" <');
  });

  it("a malformed cursor is ignored rather than failing the search", async () => {
    await searchTeam("t1", "acme", "login", {
      userId: "u1",
      cursor: "not-a-cursor",
    });

    const sql = db.$queryRaw.mock.calls[0][0] as { strings: string[] };

    expect(sql.strings.join("?")).not.toContain('s."score" <');
  });
});
