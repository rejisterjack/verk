import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const state = { docs: [] as Array<Record<string, unknown>> };

  return {
    state,
    document: {
      findMany: vi.fn(async ({ where }: { where: Record<string, unknown> }) =>
        state.docs.filter((doc) => {
          if (where.workspaceId && doc.workspaceId !== where.workspaceId)
            return false;
          if (where.spaceId && doc.spaceId !== where.spaceId) return false;
          if (where.lifecycle && doc.lifecycle !== where.lifecycle) return false;
          if (where.ownerId && doc.ownerId !== where.ownerId) return false;
          if (where.OR && where.query) {
            const q = String(where.query).toLowerCase();

            return (
              String(doc.title).toLowerCase().includes(q) ||
              String(doc.body).toLowerCase().includes(q)
            );
          }
          if (where.OR) return true;

          return true;
        }),
      ),
    },
  };
});

const policy = vi.hoisted(() => ({
  resolveDocumentAccess: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/knowledge-policy", () => policy);

import { searchKnowledgePages } from "@/lib/services/knowledge-pages";

const PRINCIPAL = { type: "user" as const, userId: "user-1" };

function doc(
  id: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id,
    workspaceId: "ws-1",
    spaceId: "space-1",
    lifecycle: "DRAFT",
    ownerId: "user-1",
    title: `Page ${id}`,
    body: "shared keyword content",
    updatedAt: new Date("2026-06-01T00:00:00Z"),
    space: { id: "space-1", name: "Space" },
    ...overrides,
  };
}

beforeEach(() => {
  db.state.docs.length = 0;
  vi.clearAllMocks();
});

describe("searchKnowledgePages ACL ordering", () => {
  it("applies the ACL before ranking and limiting — unauthorized rows never displace results", async () => {
    // Five pages match; only two are accessible. With limit 2, both accessible pages
    // must appear — a post-limit filter would have shown zero or one.
    db.state.docs = [
      doc("secret-1", { title: "Shared keyword AAAA" }),
      doc("secret-2", { title: "Shared keyword BBBB" }),
      doc("secret-3", { title: "Shared keyword CCCC" }),
      doc("open-1"),
      doc("open-2"),
    ];
    policy.resolveDocumentAccess.mockImplementation(async (id: string) => ({
      capability: id.startsWith("open") ? "VIEW" : null,
    }));

    const results = await searchKnowledgePages("ws-1", PRINCIPAL, {
      query: "shared keyword",
      limit: 2,
    });

    expect(results.map((r) => r.id).sort()).toEqual(["open-1", "open-2"]);
  });

  it("honors metadata filters before the ACL resolution", async () => {
    db.state.docs = [
      doc("a", { lifecycle: "APPROVED" }),
      doc("b", { lifecycle: "DRAFT" }),
    ];
    policy.resolveDocumentAccess.mockResolvedValue({ capability: "VIEW" });

    const approved = await searchKnowledgePages("ws-1", PRINCIPAL, {
      lifecycle: "APPROVED",
    });

    expect(approved.map((r) => r.id)).toEqual(["a"]);
  });

  it("builds snippets around the match", async () => {
    db.state.docs = [
      doc("a", { body: "x".repeat(200) + " needle here " + "y".repeat(200) }),
    ];
    policy.resolveDocumentAccess.mockResolvedValue({ capability: "VIEW" });

    const results = await searchKnowledgePages("ws-1", PRINCIPAL, {
      query: "needle",
    });

    expect(String(results[0]!.snippet)).toContain("needle");
    expect(String(results[0]!.snippet).length).toBeLessThan(220);
  });
});
