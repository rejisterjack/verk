import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  workspace: { findUnique: vi.fn() },
  team: { findFirst: vi.fn() },
  teamKeyAlias: { findFirst: vi.fn() },
  membership: { findUnique: vi.fn(), findFirst: vi.fn() },
  project: { findFirst: vi.fn() },
  cycle: { findFirst: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import {
  cyclePath,
  inboxPath,
  issuePath,
  myIssuesPath,
  parseIdentifier,
  projectPath,
  TEAM_VIEW_NAMES,
  teamViewPath,
  trailingId,
} from "@/lib/linear-urls";
import {
  firstTeamForUser,
  resolveCycleForUser,
  resolveProjectForUser,
  resolveTeamForUser,
} from "@/lib/services/linear-urls";

describe("Linear identifiers", () => {
  it("splits KEY-N and upper-cases the key", () => {
    expect(parseIdentifier("ENG-123")).toEqual({ key: "ENG", number: 123 });
    expect(parseIdentifier("eng-7")).toEqual({ key: "ENG", number: 7 });
    expect(parseIdentifier("ACM2-1")).toEqual({ key: "ACM2", number: 1 });
    expect(parseIdentifier("ENG%2D5")).toEqual({ key: "ENG", number: 5 });
  });

  it("rejects anything else", () => {
    for (const bad of ["ENG", "ENG-", "ENG-0", "-5", "1ENG-5", "ENG-1x", "ABCDEFGH-1", ""]) {
      expect(parseIdentifier(bad)).toBeNull();
    }
  });
});

describe("team view paths", () => {
  it("maps Linear's views onto Verk's pages", () => {
    expect(teamViewPath("acme", "board")).toBe("/t/acme/issues?layout=board");
    expect(teamViewPath("acme", "backlog")).toBe("/t/acme/issues?tab=backlog");
    expect(teamViewPath("acme", "triage")).toBe("/t/acme/triage");
    expect(teamViewPath("acme", "cycles")).toBe("/t/acme/cycles");
    expect(teamViewPath("acme", "projects")).toBe("/t/acme/projects");
    expect(teamViewPath("acme", "ALL")).toBe("/t/acme/issues");
  });

  it("opens the issues for an unknown or missing view", () => {
    expect(teamViewPath("acme", undefined)).toBe("/t/acme/issues");
    expect(teamViewPath("acme", "nope")).toBe("/t/acme/issues");
    expect(TEAM_VIEW_NAMES).toContain("active");
  });

  it("builds the issue path", () => {
    expect(issuePath("acme", 12)).toBe("/t/acme/issues/12");
  });
});

describe("resolveTeamForUser", () => {
  const team = { id: "t1", slug: "acme-engineering", workspaceId: "w1", key: "ENG" };

  function reset() {
    vi.clearAllMocks();
    db.workspace.findUnique.mockResolvedValue({ id: "w1" });
    db.team.findFirst.mockResolvedValue(team);
    db.teamKeyAlias.findFirst.mockResolvedValue(null);
    db.membership.findUnique.mockResolvedValue({ role: "MEMBER", team });
  }

  it("returns the team for a member", async () => {
    reset();
    await expect(resolveTeamForUser("acme", "eng", "u1")).resolves.toEqual({
      id: "t1",
      slug: "acme-engineering",
    });
  });

  it("finds a team by a key it used to have", async () => {
    reset();
    db.team.findFirst.mockResolvedValue(null);
    db.teamKeyAlias.findFirst.mockResolvedValue({ team });
    await expect(resolveTeamForUser("acme", "ACM", "u1")).resolves.toMatchObject({
      slug: "acme-engineering",
    });
  });

  it("answers null for an unknown workspace, an unknown key and a non-member alike", async () => {
    reset();
    db.workspace.findUnique.mockResolvedValue(null);
    await expect(resolveTeamForUser("nope", "ENG", "u1")).resolves.toBeNull();

    reset();
    db.team.findFirst.mockResolvedValue(null);
    await expect(resolveTeamForUser("acme", "WEB", "u1")).resolves.toBeNull();

    reset();
    db.membership.findUnique.mockResolvedValue(null);
    await expect(resolveTeamForUser("acme", "ENG", "u2")).resolves.toBeNull();
  });
});

describe("workspace-level, project and cycle links", () => {
  const id = "cmxq1z8vw000807o8q266briy";

  it("takes an id from the whole segment or its last dash part", () => {
    expect(trailingId(id)).toBe(id);
    expect(trailingId(`web-redesign-${id}`)).toBe(id);
    expect(trailingId("web-redesign")).toBeNull();
    expect(trailingId("x")).toBeNull();
  });

  it("builds the canonical paths", () => {
    expect(projectPath("acme", id)).toBe(`/t/acme/projects/${id}`);
    expect(cyclePath("acme", id)).toBe(`/t/acme/cycles/${id}`);
    expect(inboxPath("acme")).toBe("/t/acme/inbox");
    for (const tab of [undefined, "assigned", "created", "subscribed", "activity"]) {
      expect(myIssuesPath("acme", tab)).toBe(`/t/acme/my-issues/${tab??"assigned"}`);
    }
  });

  it("opens the first team of the workspace the user belongs to", async () => {
    vi.clearAllMocks();
    db.membership.findFirst.mockResolvedValue({ team: { id: "t1", slug: "acme-eng" } });
    await expect(firstTeamForUser("acme", "u1")).resolves.toEqual({
      id: "t1",
      slug: "acme-eng",
    });
    db.membership.findFirst.mockResolvedValue(null);
    await expect(firstTeamForUser("acme", "u1")).resolves.toBeNull();
  });

  it("resolves a project and a cycle only for a member of its team", async () => {
    vi.clearAllMocks();
    const team = { id: "t1", slug: "acme-eng" };

    db.project.findFirst.mockResolvedValue({ team, contributors: [] });
    db.cycle.findFirst.mockResolvedValue({ team });
    db.membership.findUnique.mockResolvedValue({ role: "MEMBER", team });
    await expect(resolveProjectForUser("acme", id, "u1")).resolves.toEqual({
      teamSlug: "acme-eng",
    });
    await expect(resolveCycleForUser("acme", id, "u1")).resolves.toEqual({
      teamSlug: "acme-eng",
    });

    db.membership.findUnique.mockResolvedValue(null);
    await expect(resolveProjectForUser("acme", id, "u2")).resolves.toBeNull();
    await expect(resolveCycleForUser("acme", id, "u2")).resolves.toBeNull();

    db.project.findFirst.mockResolvedValue(null);
    db.cycle.findFirst.mockResolvedValue(null);
    await expect(resolveProjectForUser("acme", id, "u1")).resolves.toBeNull();
    await expect(resolveCycleForUser("acme", id, "u1")).resolves.toBeNull();
  });
});
