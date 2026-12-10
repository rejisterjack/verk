import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const state = {
    memberships: [] as Array<{ userId: string; teamId: string; role: string }>,
    workspaceMembers: [] as Array<{
      userId: string;
      workspaceId: string;
      role: string;
    }>,
    serviceAccounts: [] as Array<Record<string, unknown>>,
    claims: [] as Array<Record<string, unknown>>,
    snapshot: null as Record<string, unknown> | null,
    createdSnapshots: [] as Array<Record<string, unknown>>,
    manifestUpdates: [] as Array<Record<string, unknown>>,
    links: [] as Array<{
      documentId: string;
      canonicalPin: boolean;
      document: Record<string, unknown>;
    }>,
    revisions: new Map<string, { body: string; contentHash: string }>(),
  };

  return {
    state,
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) => fn(db)),
    issue: {
      findFirst: vi.fn(async () => ({
        id: "issue-1",
        teamId: "team-1",
        projectId: null,
        visibility: "PUBLIC",
        creatorId: "creator-1",
        assigneeId: null,
      })),
      findUnique: vi.fn(async () => ({
        id: "issue-1",
        number: 7,
        title: "Ship it",
        description: "Do the thing",
        status: "TODO",
        priority: "HIGH",
        kind: "TASK",
        revision: 3,
        updatedAt: new Date("2026-01-01T00:00:00Z"),
        parentId: null,
        phaseId: null,
        projectId: null,
        team: { id: "team-1", workspaceId: "ws-1", slug: "acme" },
        phase: null,
        parent: null,
        children: [],
        relationsFrom: [],
      })),
    },
    membership: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: {
            userId_teamId: { userId: string; teamId: string };
          };
        }) =>
          state.memberships.find(
            (m) =>
              m.userId === where.userId_teamId.userId &&
              m.teamId === where.userId_teamId.teamId,
          ) ?? null,
      ),
    },
    workspaceMember: {
      findUnique: vi.fn(
        async ({
          where,
        }: {
          where: {
            workspaceId_userId: { workspaceId: string; userId: string };
          };
        }) =>
          state.workspaceMembers.find(
            (m) =>
              m.userId === where.workspaceId_userId.userId &&
              m.workspaceId === where.workspaceId_userId.workspaceId,
          ) ?? null,
      ),
    },
    documentLink: {
      findMany: vi.fn(async () => state.links),
    },
    documentRevision: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.revisions.get(where.id) ?? null,
      ),
    },
    contextSnapshot: {
      create: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `snap-${state.createdSnapshots.length + 1}`, ...data };

        state.createdSnapshots.push(row);

        return row;
      }),
      update: vi.fn(async ({ data }: { data: Record<string, unknown> }) => {
        state.manifestUpdates.push(data);

        return {};
      }),
      findUnique: vi.fn(async () => state.snapshot),
    },
    agentClaim: {
      findUnique: vi.fn(async () => state.claims[0] ?? null),
    },
    serviceAccount: {
      findUnique: vi.fn(async ({ where }: { where: { id: string } }) =>
        state.serviceAccounts.find((a) => a.id === where.id) ?? null,
      ),
    },
  };
});

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/knowledge-pages", () => ({
  searchKnowledgePages: vi.fn(async () => []),
}));
vi.mock("@/lib/services/knowledge-policy", () => ({
  resolveDocumentAccess: vi.fn(async () => ({ capability: "VIEW" })),
}));
vi.mock("@/lib/services/guest-scope", () => ({
  canSeeIssue: vi.fn(async () => true),
}));

import {
  buildIssueContextSnapshot,
  getSnapshot,
  previewContext,
} from "@/lib/services/agent-context";
import { sha256 } from "@/lib/utils";

const AGENT = { type: "user" as const, userId: "agent-1" };

beforeEach(() => {
  db.state.memberships = [
    { userId: "agent-1", teamId: "team-1", role: "MEMBER" },
    { userId: "admin-1", teamId: "team-1", role: "ADMIN" },
    { userId: "other-1", teamId: "team-1", role: "MEMBER" },
  ];
  db.state.workspaceMembers = [];
  db.state.serviceAccounts = [];
  db.state.claims = [];
  db.state.snapshot = null;
  db.state.createdSnapshots = [];
  db.state.manifestUpdates = [];
  db.state.links = [];
  db.state.revisions = new Map();
  vi.clearAllMocks();
});

function linkPage(document: Record<string, unknown>) {
  db.state.links.push({
    documentId: document.id as string,
    canonicalPin: false,
    document: {
      id: "page-1",
      title: "Spec",
      lifecycle: "APPROVED",
      updatedAt: new Date("2026-01-01T00:00:00Z"),
      approvedRevisionId: null,
      currentRevisionId: null,
      workspace: { slug: "acme" },
      ...document,
    },
  });
}


describe("buildIssueContextSnapshot immutability", () => {
  it("persists the exact rendered Markdown and stamps the real snapshot id into the stored manifest", async () => {
    const pack = await buildIssueContextSnapshot("issue-1", AGENT, {
      createdById: "agent-1",
    });

    // One transaction, and the manifest update carries the created row's id.
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.contextSnapshot.create).toHaveBeenCalledTimes(1);
    expect(db.contextSnapshot.update).toHaveBeenCalledTimes(1);
    expect(db.state.manifestUpdates[0]).toMatchObject({
      manifest: { snapshotId: "snap-1" },
    });

    // The stored row carries the exact pack.
    const created = db.state.createdSnapshots[0];

    expect(created.markdown).toBe(pack.markdown);
    expect(created.contentHash).toBe(await sha256(pack.markdown));
    expect(pack.manifest.snapshotId).toBe("snap-1");

    // Ordered item content and source URLs are persisted with the pack.
    const items = (
      created.items as { create: Array<Record<string, unknown>> }
    ).create;

    expect(items[0]).toMatchObject({
      rank: 1,
      sourceType: "issue",
      sourceId: "issue-1",
      content: expect.stringContaining("# Issue #7: Ship it"),
      sourceUrl: "/t/acme/issues/7",
    });
    // The ordered fragments reassemble the snapshot Markdown.
    expect(items.map((i) => i.content).join("\n\n---\n\n") + "\n").toBe(
      pack.markdown,
    );
  });

  it("pins pages to the approved revision by default", async () => {
    db.state.revisions.set("rev-approved", {
      body: "approved body",
      contentHash: "hash-a",
    });
    linkPage({ approvedRevisionId: "rev-approved" });

    const pack = await buildIssueContextSnapshot("issue-1", AGENT);
    const pageItem = pack.manifest.items.find((i) => i.sourceType === "page");

    expect(pageItem).toMatchObject({
      revisionId: "rev-approved",
      contentHash: "hash-a",
    });
    expect(pack.markdown).toContain("approved body");
    expect(pack.markdown).toContain("approved revision");
  });

  it("includes draft content only when the request explicitly permits drafts", async () => {
    db.state.revisions.set("rev-draft", {
      body: "draft body",
      contentHash: "hash-d",
    });
    linkPage({ currentRevisionId: "rev-draft" });

    const strict = await buildIssueContextSnapshot("issue-1", AGENT);

    expect(strict.markdown).toContain("(draft — no approved content)");
    expect(strict.markdown).not.toContain("draft body");

    const permissive = await buildIssueContextSnapshot("issue-1", AGENT, {
      allowDrafts: true,
    });

    expect(permissive.markdown).toContain("draft body");
    expect(permissive.markdown).toContain(
      "draft revision (drafts permitted by request)",
    );
    expect(
      permissive.manifest.items.find((i) => i.sourceType === "page"),
    ).toMatchObject({ revisionId: "rev-draft" });
  });
});

function storedSnapshot(overrides: Record<string, unknown> = {}) {
  db.state.snapshot = {
    id: "snap-1",
    kind: "issue",
    targetId: "issue-1",
    teamId: "team-1",
    workspaceId: "ws-1",
    createdAt: new Date(),
    tokenBudget: 32_000,
    tokenEstimate: 120,
    contentHash: "hash",
    manifest: { snapshotId: "snap-1" },
    markdown: "# the exact pack\n",
    createdById: "agent-1",
    serviceAccountId: null,
    agentClaimIssueId: null,
    team: { workspaceId: "ws-1" },
    items: [
      {
        rank: 1,
        sourceType: "issue",
        sourceId: "issue-1",
        revisionId: "r3",
        contentHash: null,
        reason: "required",
        elided: false,
        tokenEstimate: 120,
        content: "# the exact pack\n",
        sourceUrl: "/t/acme/issues/7",
      },
    ],
    ...overrides,
  };
}

describe("previewContext", () => {
  it("renders the same pack as a build without persisting anything", async () => {
    const pack = await previewContext({ kind: "issue", id: "issue-1" }, AGENT);

    expect(pack.tokenEstimate).toBeGreaterThan(0);
    expect(pack.manifest.items.length).toBeGreaterThan(0);
    // Read-only: the preview never opens a transaction or writes a snapshot.
    expect(db.$transaction).not.toHaveBeenCalled();
    expect(db.contextSnapshot.create).not.toHaveBeenCalled();
  });

  it("matches the persisted build's markdown and hash for identical sources", async () => {
    const preview = await previewContext(
      { kind: "issue", id: "issue-1" },
      AGENT,
    );
    const built = await buildIssueContextSnapshot("issue-1", AGENT, {
      createdById: "agent-1",
    });

    expect(preview.markdown).toBe(built.markdown);
    expect(preview.contentHash).toBe(built.contentHash);
    expect(preview.tokenEstimate).toBe(built.tokenEstimate);
  });
});

describe("getSnapshot authorization", () => {
  it("serves the stored bytes to the creator", async () => {
    storedSnapshot();

    const snapshot = await getSnapshot("snap-1", AGENT);

    expect(snapshot.markdown).toBe("# the exact pack\n");
    expect(snapshot.items[0]).toMatchObject({
      content: "# the exact pack\n",
      sourceUrl: "/t/acme/issues/7",
    });
  });

  it("404s for an unknown snapshot", async () => {
    await expect(getSnapshot("nope", AGENT)).rejects.toMatchObject({
      status: 404,
    });
  });

  it("404s for a user outside the team", async () => {
    storedSnapshot();

    await expect(
      getSnapshot("snap-1", { type: "user", userId: "outsider" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("404s for a teammate with no ownership of the snapshot", async () => {
    storedSnapshot();

    await expect(
      getSnapshot("snap-1", { type: "user", userId: "other-1" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("allows team admins as break-glass readers", async () => {
    storedSnapshot();

    const snapshot = await getSnapshot("snap-1", {
      type: "user",
      userId: "admin-1",
    });

    expect(snapshot.snapshotId).toBe("snap-1");
  });

  it("allows the agent holding the linked claim", async () => {
    storedSnapshot({
      createdById: "someone-else",
      agentClaimIssueId: "issue-9",
    });
    db.state.claims.push({ agentUserId: "other-1" });

    const snapshot = await getSnapshot("snap-1", {
      type: "user",
      userId: "other-1",
    });

    expect(snapshot.snapshotId).toBe("snap-1");
  });

  it("allows workspace admins", async () => {
    storedSnapshot({ createdById: "agent-1" });
    db.state.workspaceMembers.push({
      userId: "other-1",
      workspaceId: "ws-1",
      role: "ADMIN",
    });

    const snapshot = await getSnapshot("snap-1", {
      type: "user",
      userId: "other-1",
    });

    expect(snapshot.snapshotId).toBe("snap-1");
  });

  it("allows the creating service account", async () => {
    storedSnapshot({ serviceAccountId: "sa-1" });
    db.state.serviceAccounts.push({
      id: "sa-1",
      workspaceId: "ws-1",
      scopes: ["issues:read"],
      allowedTeamIds: [],
      expiresAt: null,
      revokedAt: null,
    });

    const snapshot = await getSnapshot("snap-1", {
      type: "serviceAccount",
      serviceAccountId: "sa-1",
      scopes: ["issues:read"],
      allowedSpaceIds: [],
    });

    expect(snapshot.snapshotId).toBe("snap-1");
  });

  it("allows a team-allowlisted service account with issues:read in the same workspace", async () => {
    storedSnapshot({ serviceAccountId: "sa-other" });
    db.state.serviceAccounts.push({
      id: "sa-1",
      workspaceId: "ws-1",
      scopes: ["issues:read"],
      allowedTeamIds: ["team-1"],
      expiresAt: null,
      revokedAt: null,
    });

    const snapshot = await getSnapshot("snap-1", {
      type: "serviceAccount",
      serviceAccountId: "sa-1",
      scopes: ["issues:read"],
      allowedSpaceIds: [],
    });

    expect(snapshot.snapshotId).toBe("snap-1");
  });

  it("404s a service account missing the scope", async () => {
    storedSnapshot({ serviceAccountId: "sa-other" });
    db.state.serviceAccounts.push({
      id: "sa-1",
      workspaceId: "ws-1",
      scopes: ["knowledge:read"],
      allowedTeamIds: ["team-1"],
      expiresAt: null,
      revokedAt: null,
    });

    await expect(
      getSnapshot("snap-1", {
        type: "serviceAccount",
        serviceAccountId: "sa-1",
        scopes: ["knowledge:read"],
        allowedSpaceIds: [],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("404s a revoked service account even when it created the snapshot", async () => {
    storedSnapshot({ serviceAccountId: "sa-1" });
    db.state.serviceAccounts.push({
      id: "sa-1",
      workspaceId: "ws-1",
      scopes: ["issues:read"],
      allowedTeamIds: [],
      expiresAt: null,
      revokedAt: new Date(),
    });

    await expect(
      getSnapshot("snap-1", {
        type: "serviceAccount",
        serviceAccountId: "sa-1",
        scopes: ["issues:read"],
        allowedSpaceIds: [],
      }),
    ).rejects.toMatchObject({ status: 404 });
  });
});

