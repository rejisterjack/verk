import { beforeEach, describe, expect, it, vi } from "vitest";

import { AuthError } from "@/lib/errors";
import { runIdempotent } from "@/lib/mcp/idempotency";

const rows = vi.hoisted(() => ({
  data: [] as Array<Record<string, unknown>>,
  findUnique: vi.fn(),
  create: vi.fn(),
  update: vi.fn(),
  deleteMany: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
  prisma: { toolIdempotencyKey: rows },
}));

const input = {
  scope: "t1",
  tool: "update_issue",
  key: "k1",
  args: { id: "i1", title: "New" },
  keep: (result: { isError?: boolean }) => result.isError !== true,
};

beforeEach(() => {
  rows.data = [];
  vi.spyOn(Math, "random").mockReturnValue(1);
  rows.findUnique.mockImplementation(async ({ where }) => {
    const { teamId, tool, key } = where.teamId_tool_key;

    return (
      rows.data.find(
        (row) => row.teamId === teamId && row.tool === tool && row.key === key,
      ) ?? null
    );
  });
  rows.create.mockImplementation(async ({ data }) => {
    if (rows.data.some((row) => row.key === data.key)) {
      throw Object.assign(new Error("unique"), { code: "P2002" });
    }
    const row = {
      id: `r${rows.data.length + 1}`,
      status: "pending",
      createdAt: new Date(),
      ...data,
    };

    rows.data.push(row);
    return row;
  });
  rows.update.mockImplementation(async ({ where, data }) => {
    Object.assign(rows.data.find((row) => row.id === where.id) ?? {}, data);
  });
  rows.deleteMany.mockImplementation(async ({ where }) => {
    const before = rows.data.length;

    rows.data = rows.data.filter((row) =>
      where.id ? row.id !== where.id : true,
    );
    return { count: before - rows.data.length };
  });
});

describe("idempotent tool calls", () => {
  it("runs once per key and replays the first result", async () => {
    const run = vi.fn(async () => ({ ok: true, n: 1 }));

    const first = await runIdempotent({ ...input, run });
    const again = await runIdempotent({ ...input, run });

    expect(first).toEqual({ value: { ok: true, n: 1 }, replayed: false });
    expect(again).toEqual({ value: { ok: true, n: 1 }, replayed: true });
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("refuses the same key for a different request", async () => {
    await runIdempotent({ ...input, run: async () => ({ ok: true }) });

    await expect(
      runIdempotent({
        ...input,
        args: { id: "i1", title: "Something else" },
        run: async () => ({ ok: true }),
      }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_KEY_REUSED" });
  });

  it("is key order that never matters, only the arguments", async () => {
    await runIdempotent({ ...input, run: async () => ({ ok: true }) });

    const same = await runIdempotent({
      ...input,
      args: { title: "New", id: "i1" },
      run: async () => ({ ok: false }),
    });

    expect(same.replayed).toBe(true);
  });

  it("tells a caller who repeats while the first is still running", async () => {
    let release = () => {};

    const started = new Promise<void>((resolve) => {
      release = resolve;
    });
    const first = runIdempotent({
      ...input,
      run: async () => {
        release();
        return new Promise<{ ok: boolean }>((resolve) =>
          setTimeout(() => resolve({ ok: true }), 5),
        );
      },
    });

    await started;
    await expect(
      runIdempotent({ ...input, run: async () => ({ ok: true }) }),
    ).rejects.toMatchObject({ code: "IDEMPOTENCY_IN_PROGRESS" });
    await first;
  });

  it("takes over a key left pending by a call that died", async () => {
    rows.data.push({
      id: "old",
      teamId: "t1",
      tool: "update_issue",
      key: "k1",
      status: "pending",
      createdAt: new Date(Date.now() - 10 * 60 * 1000),
    });

    const outcome = await runIdempotent({
      ...input,
      run: async () => ({ ok: true }),
    });

    expect(outcome.replayed).toBe(false);
    expect(rows.data.map((row) => row.id)).toEqual(["r1"]);
  });

  it("does not remember a failure, so the same key can try again", async () => {
    await runIdempotent({
      ...input,
      run: async () => ({ isError: true }),
    });

    expect(rows.data).toHaveLength(0);

    const retry = await runIdempotent({
      ...input,
      run: async () => ({ ok: true }),
    });

    expect(retry.replayed).toBe(false);
  });

  it("releases the key when the call throws", async () => {
    await expect(
      runIdempotent({
        ...input,
        run: async () => {
          throw new AuthError("Issue not found", "NOT_FOUND", 404);
        },
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(rows.data).toHaveLength(0);
  });

  it("replays an expired key no longer, but runs again", async () => {
    rows.data.push({
      id: "old",
      teamId: "t1",
      tool: "update_issue",
      key: "k1",
      status: "done",
      argsHash: (await import("@/lib/mcp/canonical")).fingerprint(input.args),
      createdAt: new Date(Date.now() - 48 * 60 * 60 * 1000),
      expiresAt: new Date(Date.now() - 60 * 1000),
      result: { ok: "old" },
    });

    const outcome = await runIdempotent({
      ...input,
      run: async () => ({ ok: "new" }),
    });

    expect(outcome).toEqual({ value: { ok: "new" }, replayed: false });
  });
});
