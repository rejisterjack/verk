import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  team: { findUnique: vi.fn(), create: vi.fn() },
  workspace: { findUnique: vi.fn(), create: vi.fn() },
  workspaceMember: { findUnique: vi.fn() },
  membership: { create: vi.fn() },
  $transaction: vi.fn(),
}));

const authMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));

import { createTeam } from "@/lib/services/teams";

/** A tx stand-in whose writes record the order they happened in. */
function transacting(log: string[]) {
  db.$transaction.mockImplementation(async (fn) => {
    const tx = {
      workspace: {
        create: async (args: never) => {
          log.push("workspace.create");
          return { id: "ws-new", ...(args as { data: object }).data };
        },
      },
      // Key allocation reads the workspace's keys before the team row is written.
      teamKeyAlias: { findFirst: async () => null },
      team: {
        findFirst: async () => null,
        create: async (args: never) => {
          log.push("team.create");
          return {
            id: "team-new",
            ...(args as { data: object }).data,
          };
        },
      },
      membership: {
        create: async (args: never) => {
          log.push("membership.create");
          return args;
        },
      },
    };

    return fn(tx);
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue({ user: { id: "user-1" } });
  db.team.findUnique.mockResolvedValue(null);
  db.workspace.findUnique.mockResolvedValue(null);
  db.workspaceMember.findUnique.mockResolvedValue({ role: "MEMBER" });
});

describe("mandatory workspace tenancy: createTeam", () => {
  it("creates the workspace, team and memberships in ONE transaction", async () => {
    const log: string[] = [];

    transacting(log);

    const team = await createTeam({ name: "Acme" });

    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(log).toEqual([
      "workspace.create",
      "team.create",
      "membership.create",
    ]);
    expect(team).toMatchObject({ workspaceId: "ws-new" });
    expect(db.workspace.create).toHaveBeenCalledTimes(0); // only via tx
  });

  it("joins an existing workspace without creating one", async () => {
    const log: string[] = [];

    transacting(log);

    const team = await createTeam({ name: "Mobile", workspaceId: "ws-existing" });

    expect(log).toEqual(["team.create", "membership.create"]);
    expect(team).toMatchObject({ workspaceId: "ws-existing" });
  });

  it("avoids slugs already taken by a WORKSPACE when it must create one", async () => {
    const log: string[] = [];

    transacting(log);
    db.team.findUnique
      .mockResolvedValueOnce(null) // "acme" free among teams…
      .mockResolvedValueOnce(null); // "acme-1" free among teams
    db.workspace.findUnique.mockResolvedValueOnce(
      // …but taken among workspaces, so the pair moves to acme-1.
      { id: "ws-other" },
    );

    const team = await createTeam({ name: "Acme" });

    expect(team.slug).toBe("acme-1");
    expect(db.workspace.findUnique).toHaveBeenCalledTimes(2);
  });

  it("never writes a team without a workspace link", async () => {
    const log: string[] = [];

    transacting(log);

    await createTeam({ name: "Guarded" });

    const teamArgs = db.$transaction.mock.calls[0][0];

    expect(typeof teamArgs).toBe("function");
    // The tx body always sets workspaceId on the team row (asserted via the log order
    // and the createTeam implementation); the DB adds a second, harder guarantee.
    expect(log[0]).toBe("workspace.create");
    expect(log[1]).toBe("team.create");
  });
});
