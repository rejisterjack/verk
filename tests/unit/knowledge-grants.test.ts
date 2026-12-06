import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const state = {
    space: null as Record<string, unknown> | null,
    document: null as Record<string, unknown> | null,
    teams: [] as Array<{ id: string; workspaceId: string; name: string }>,
    accounts: [] as Array<{
      id: string;
      workspaceId: string;
      name: string;
      revokedAt: Date | null;
    }>,
    spaceGrants: [] as Array<Record<string, unknown>>,
    documentGrants: [] as Array<Record<string, unknown>>,
    audits: [] as Array<Record<string, unknown>>,
  };

  return {
    state,
    knowledgeSpace: { findUnique: vi.fn(async () => state.space) },
    document: { findUnique: vi.fn(async () => state.document) },
    workspaceMember: { findUnique: vi.fn(async () => ({ role: "MEMBER" })) },
    membership: { findFirst: vi.fn(async () => null) },
    team: {
      findFirst: vi.fn(async ({ where }) =>
        state.teams.find(
          (t) => t.id === where.id && t.workspaceId === where.workspaceId,
        ) ?? null,
      ),
      findMany: vi.fn(async () => []),
    },
    serviceAccount: {
      findFirst: vi.fn(async ({ where }) =>
        state.accounts.find(
          (a) => a.id === where.id && a.workspaceId === where.workspaceId,
        ) ?? null,
      ),
      findMany: vi.fn(async () => []),
    },
    user: { findMany: vi.fn(async () => []) },
    knowledgeSpaceGrant: {
      findMany: vi.fn(async () => state.spaceGrants),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }) => {
        const row = { id: `g-${state.spaceGrants.length + 1}`, createdAt: NOW, ...data };

        state.spaceGrants.push(row);

        return row;
      }),
      update: vi.fn(async ({ data }) => ({ id: "g-1", ...data })),
      findFirst: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
    },
    documentGrant: {
      findMany: vi.fn(async () => state.documentGrants),
      findUnique: vi.fn(async () => null),
      create: vi.fn(async ({ data }) => {
        const row = {
          id: `dg-${state.documentGrants.length + 1}`,
          createdAt: NOW,
          ...data,
        };

        state.documentGrants.push(row);

        return row;
      }),
      findFirst: vi.fn(async () => null),
      delete: vi.fn(async () => undefined),
    },
    auditLog: {
      create: vi.fn(async ({ data }) => {
        state.audits.push(data);

        return data;
      }),
    },
  };
});

const NOW = new Date("2026-06-01T00:00:00Z");
const policy = vi.hoisted(() => ({
  requireSpaceCapability: vi.fn(async () => ({ capability: "MANAGE" })),
  requireDocumentCapability: vi.fn(async () => ({ capability: "MANAGE" })),
}));
const events = vi.hoisted(() => ({ emitDomainEvent: vi.fn(async () => ({})) }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/knowledge-policy", () => policy);
vi.mock("@/lib/services/domain-events", () => events);

import {
  listSpaceGrants,
  removeSpaceGrant,
  searchGrantSubjects,
  upsertDocumentGrant,
  upsertSpaceGrant,
} from "@/lib/services/knowledge-grants";

const PRINCIPAL = { type: "user" as const, userId: "admin-1" };

beforeEach(() => {
  db.state.space = {
    id: "space-1",
    workspaceId: "ws-1",
    team: { id: "team-1" },
  };
  db.state.document = {
    id: "doc-1",
    workspaceId: "ws-1",
    teamId: "team-1",
  };
  db.state.teams = [
    { id: "team-1", workspaceId: "ws-1", name: "Acme" },
    { id: "team-foreign", workspaceId: "ws-2", name: "Other" },
  ];
  db.state.accounts = [
    { id: "sa-1", workspaceId: "ws-1", name: "Bot", revokedAt: null },
    {
      id: "sa-foreign",
      workspaceId: "ws-2",
      name: "Foreign bot",
      revokedAt: null,
    },
  ];
  db.state.spaceGrants = [];
  db.state.documentGrants = [];
  db.state.audits = [];
  vi.clearAllMocks();
  db.workspaceMember.findUnique.mockResolvedValue({ role: "MEMBER" });
  policy.requireSpaceCapability.mockResolvedValue({ capability: "MANAGE" });
  policy.requireDocumentCapability.mockResolvedValue({ capability: "MANAGE" });
});

describe("space grants", () => {
  it("creates a grant for a workspace member and audits it", async () => {
    const grant = await upsertSpaceGrant("admin-1", PRINCIPAL, "space-1", {
      subjectType: "USER",
      subjectId: "user-1",
      capability: "EDIT",
      expiresAt: new Date("2027-01-01T00:00:00Z"),
    });

    expect(grant).toMatchObject({
      subjectType: "USER",
      subjectId: "user-1",
      capability: "EDIT",
    });
    expect(events.emitDomainEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "knowledge.grant.created" }),
      { bestEffort: true },
    );
    expect(db.state.audits[0]).toMatchObject({
      action: "knowledge.grant.created",
      targetId: "space-1",
    });
  });

  it("accepts a user who is only a member of a workspace team", async () => {
    db.workspaceMember.findUnique.mockResolvedValueOnce(null);
    db.membership.findFirst.mockResolvedValueOnce({ id: "m-1" });

    const grant = await upsertSpaceGrant("admin-1", PRINCIPAL, "space-1", {
      subjectType: "USER",
      subjectId: "user-2",
      capability: "VIEW",
    });

    expect(grant.subjectId).toBe("user-2");
  });

  it("rejects users, teams, and service accounts from outside the workspace", async () => {
    db.workspaceMember.findUnique.mockResolvedValue(null);
    db.membership.findFirst.mockResolvedValue(null);

    await expect(
      upsertSpaceGrant("admin-1", PRINCIPAL, "space-1", {
        subjectType: "USER",
        subjectId: "outsider",
        capability: "VIEW",
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      upsertSpaceGrant("admin-1", PRINCIPAL, "space-1", {
        subjectType: "TEAM",
        subjectId: "team-foreign",
        capability: "VIEW",
      }),
    ).rejects.toMatchObject({ status: 404 });
    await expect(
      upsertSpaceGrant("admin-1", PRINCIPAL, "space-1", {
        subjectType: "SERVICE_ACCOUNT",
        subjectId: "sa-foreign",
        capability: "VIEW",
      }),
    ).rejects.toMatchObject({ status: 404 });
    expect(db.state.spaceGrants).toHaveLength(0);
  });

  it("rejects unknown capabilities and past expiries", async () => {
    await expect(
      upsertSpaceGrant("admin-1", PRINCIPAL, "space-1", {
        subjectType: "USER",
        subjectId: "user-1",
        capability: "DELETE" as never,
      }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      upsertSpaceGrant("admin-1", PRINCIPAL, "space-1", {
        subjectType: "USER",
        subjectId: "user-1",
        capability: "VIEW",
        expiresAt: new Date("2020-01-01T00:00:00Z"),
      }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("requires MANAGE (delegated to the policy service)", async () => {
    policy.requireSpaceCapability.mockRejectedValueOnce(
      Object.assign(new Error("Insufficient permissions"), { status: 403 }),
    );

    await expect(listSpaceGrants("space-1", PRINCIPAL)).rejects.toMatchObject({
      status: 403,
    });
  });
});

describe("document grants", () => {
  it("creates a direct page grant audited against the page's team", async () => {
    const grant = await upsertDocumentGrant("admin-1", PRINCIPAL, "doc-1", {
      subjectType: "SERVICE_ACCOUNT",
      subjectId: "sa-1",
      capability: "VIEW",
    });

    expect(grant).toMatchObject({ documentId: "doc-1" });
    expect(db.state.audits[0]).toMatchObject({
      action: "knowledge.grant.created",
      teamId: "team-1",
      targetId: "doc-1",
    });
  });
});

describe("removeSpaceGrant", () => {
  it("404s for grants on other spaces", async () => {
    db.knowledgeSpaceGrant.findFirst.mockResolvedValueOnce(null);

    await expect(
      removeSpaceGrant("admin-1", PRINCIPAL, "space-1", "grant-x"),
    ).rejects.toMatchObject({ status: 404 });
  });
});

describe("searchGrantSubjects", () => {
  it("requires workspace membership for users", async () => {
    db.workspaceMember.findUnique.mockResolvedValueOnce(null);

    await expect(
      searchGrantSubjects("ws-1", { type: "user", userId: "outsider" }, ""),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("only surfaces service accounts to workspace admins", async () => {
    db.workspaceMember.findUnique.mockResolvedValue({ role: "MEMBER" });
    const member = await searchGrantSubjects(
      "ws-1",
      { type: "user", userId: "user-1" },
      "",
    );

    expect(member.serviceAccounts).toEqual([]);

    db.workspaceMember.findUnique.mockResolvedValue({ role: "ADMIN" });
    db.serviceAccount.findMany.mockResolvedValueOnce([
      { id: "sa-1", name: "Bot" },
    ]);
    const admin = await searchGrantSubjects(
      "ws-1",
      { type: "user", userId: "admin-1" },
      "bot",
    );

    expect(admin.serviceAccounts).toEqual([
      {
        subjectType: "SERVICE_ACCOUNT",
        id: "sa-1",
        label: "Bot",
        detail: "Service account",
      },
    ]);
  });
});

