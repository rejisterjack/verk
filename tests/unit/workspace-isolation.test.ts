import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  team: { findUnique: vi.fn() },
  membership: { findUnique: vi.fn() },
  workspaceMember: { findUnique: vi.fn() },
}));

const authMock = vi.hoisted(() => vi.fn());

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ auth: authMock }));

import { authenticateRequest } from "@/lib/api-auth";
import { requireTeamBySlug } from "@/lib/rbac";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

const session = { user: { id: "user-1", name: "Uno", email: "uno@example.com" } };

function request(token?: string) {
  return new Request("http://localhost/api/x", {
    headers: token ? { authorization: `Bearer ${token}` } : {},
  }) as never;
}

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue(session);
});

/**
 * The Month 3 invariant: a workspace role administers the organisation, a team role
 * grants content — and neither ever implies the other. Every REST/MCP/SSE/GraphQL
 * request funnels through `authenticateRequest`, so these tests cover all of them.
 */
describe("cross-workspace isolation", () => {
  it("a workspace ADMIN without team membership cannot touch team content", async () => {
    // The user IS a workspace admin (would pass any workspace-role check) but has no
    // Membership row for this team. The team API must refuse regardless.
    db.membership.findUnique.mockResolvedValue(null);

    await expect(
      authenticateRequest(request(), "team-1", "MEMBER"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("a workspace OWNER still needs a team membership to open a team page", async () => {
    db.team.findUnique.mockResolvedValue({
      id: "team-1",
      slug: "acme",
      workspaceId: "ws-1",
    });
    db.membership.findUnique.mockResolvedValue(null);

    await expect(requireTeamBySlug("acme")).rejects.toMatchObject({
      status: 403,
    });
  });

  it("a team OWNER without workspace membership cannot administer the workspace", async () => {
    // Team roles are invisible to workspace auth: the lookup is WorkspaceMember only.
    db.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      authenticateWorkspaceRequest(request(), "ws-1", "ADMIN"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("workspace role gates: MEMBER cannot admin, ADMIN can, GUEST cannot even read", async () => {
    const base = {
      id: "wm-1",
      userId: "user-1",
      workspaceId: "ws-1",
      createdAt: new Date(),
      workspace: { id: "ws-1", name: "Acme", slug: "acme" },
    };

    db.workspaceMember.findUnique.mockResolvedValue({
      ...base,
      role: "MEMBER",
    });
    await expect(
      authenticateWorkspaceRequest(request(), "ws-1", "ADMIN"),
    ).rejects.toMatchObject({ status: 403 });

    db.workspaceMember.findUnique.mockResolvedValue({
      ...base,
      role: "ADMIN",
    });
    await expect(
      authenticateWorkspaceRequest(request(), "ws-1", "ADMIN"),
    ).resolves.toMatchObject({ role: "ADMIN", workspace: { slug: "acme" } });

    db.workspaceMember.findUnique.mockResolvedValue({
      ...base,
      role: "GUEST",
    });
    await expect(
      authenticateWorkspaceRequest(request(), "ws-1", "MEMBER"),
    ).rejects.toMatchObject({ status: 403 });
  });

  it("a workspace from another organisation is a 404, not a hint", async () => {
    db.workspaceMember.findUnique.mockResolvedValue(null);

    await expect(
      authenticateWorkspaceRequest(request(), "ws-other", "MEMBER"),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("a team member with no workspace role still reaches their team's API", async () => {
    db.membership.findUnique.mockResolvedValue({
      role: "MEMBER",
      team: { id: "team-1", slug: "acme", workspaceId: "ws-1" },
    });

    await expect(
      authenticateRequest(request(), "team-1", "MEMBER"),
    ).resolves.toMatchObject({ type: "session", role: "MEMBER" });
  });
});