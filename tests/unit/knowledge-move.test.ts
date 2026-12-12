import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => {
  const state = {
    page: null as Record<string, unknown> | null,
    byId: new Map<string, Record<string, unknown>>(),
    txWrites: [] as Array<Record<string, unknown>>,
  };

  return {
    state,
    document: {
      findUnique: vi.fn(async ({ where }) => state.byId.get(where.id) ?? null),
      findFirst: vi.fn(
        async ({ where }) =>
          [...state.byId.values()].find(
            (d) =>
              d.id === where.id &&
              d.spaceId === where.spaceId &&
              d.archivedAt == null,
          ) ?? null,
      ),
      findMany: vi.fn(async () => []),
      update: vi.fn(async ({ data }) => {
        state.txWrites.push(data);

        return { id: "page-1", ...data };
      }),
    },
    $transaction: vi.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
      fn({
        document: {
          updateMany: vi.fn(async ({ data }) => {
            state.txWrites.push(data);

            return { count: 1 };
          }),
          update: vi.fn(async ({ data }) => {
            state.txWrites.push(data);

            return { id: "page-1", ...data };
          }),
        },
      }),
    ),
  };
});

const policy = vi.hoisted(() => ({
  requireDocumentCapability: vi.fn(async () => ({ capability: "EDIT" })),
  resolveDocumentAccess: vi.fn(async () => ({ capability: null })),
}));
const surface = vi.hoisted(() => ({ saveDocument: vi.fn(async () => ({})) }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/services/knowledge-policy", () => policy);
vi.mock("@/lib/services/surface", () => surface);

import {
  moveKnowledgePage,
  updateKnowledgePage,
} from "@/lib/services/knowledge-pages";

const PRINCIPAL = { type: "user" as const, userId: "user-1" };

function seed(id: string, row: Record<string, unknown>) {
  db.state.byId.set(id, {
    id,
    spaceId: "space-1",
    parentId: null,
    archivedAt: null,
    ...row,
  });
  db.state.page = db.state.byId.get(id)!;
}

beforeEach(() => {
  db.state.byId.clear();
  db.state.txWrites.length = 0;
  vi.clearAllMocks();
  policy.requireDocumentCapability.mockResolvedValue({ capability: "EDIT" });
});

describe("moveKnowledgePage", () => {
  it("rejects a page becoming its own parent", async () => {
    seed("page-1", { parentId: null });

    await expect(
      moveKnowledgePage("user-1", PRINCIPAL, "page-1", { parentId: "page-1" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects a cycle: a page cannot move under its own descendant", async () => {
    seed("page-1", { parentId: null });
    seed("child", { parentId: "page-1" });

    await expect(
      moveKnowledgePage("user-1", PRINCIPAL, "page-1", { parentId: "child" }),
    ).rejects.toMatchObject({ status: 400 });
  });

  it("rejects parents outside the page's space", async () => {
    seed("page-1", {});
    seed("foreign", { spaceId: "space-2" });

    await expect(
      moveKnowledgePage("user-1", PRINCIPAL, "page-1", { parentId: "foreign" }),
    ).rejects.toMatchObject({ status: 404 });
  });

  it("moves under a valid parent and appends at the end", async () => {
    seed("page-1", { parentId: null });
    seed("parent", { parentId: null });

    const moved = await moveKnowledgePage("user-1", PRINCIPAL, "page-1", {
      parentId: "parent",
    });

    expect(moved).toMatchObject({ id: "page-1", parentId: "parent" });
    // Siblings shifted, then the page written — both inside one transaction.
    expect(db.$transaction).toHaveBeenCalledTimes(1);
    expect(db.state.txWrites[1]).toMatchObject({
      parentId: "parent",
      position: 0,
    });
  });

  it("requires EDIT (delegated to the policy service)", async () => {
    seed("page-1", {});
    policy.requireDocumentCapability.mockRejectedValueOnce(
      Object.assign(new Error("nope"), { status: 403 }),
    );

    await expect(
      moveKnowledgePage("user-1", PRINCIPAL, "page-1", { position: 0 }),
    ).rejects.toMatchObject({ status: 403 });
  });
});

describe("updateKnowledgePage metadata + force", () => {
  it("treats inheritAccess as a metadata edit: no revision bump, no merge", async () => {
    seed("page-1", { teamId: "team-1", title: "T", body: "B", revision: 3 });

    await updateKnowledgePage("user-1", PRINCIPAL, "page-1", {
      inheritAccess: false,
    });

    expect(surface.saveDocument).not.toHaveBeenCalled();
    expect(db.$transaction).not.toHaveBeenCalled();
  });

  it("force writes skip the revision precondition and the merge base", async () => {
    seed("page-1", { teamId: "team-1", title: "T", body: "B", revision: 3 });

    await updateKnowledgePage("user-1", PRINCIPAL, "page-1", {
      body: "# resolved",
      baseMarkdown: "stale-base",
      revision: 1,
      force: true,
    });

    expect(surface.saveDocument).toHaveBeenCalledWith(
      "team-1",
      "user-1",
      { title: "T", body: "# resolved\n" },
      "page-1",
      // Knowledge bodies are stored in canonical Markdown form.
      { canonicalizeBody: true },
    );
  });

  it("without force, a stale revision answers 412", async () => {
    seed("page-1", { teamId: "team-1", title: "T", body: "B", revision: 3 });

    await expect(
      updateKnowledgePage("user-1", PRINCIPAL, "page-1", {
        body: "x",
        revision: 1,
      }),
    ).rejects.toMatchObject({ status: 412 });
  });
});
