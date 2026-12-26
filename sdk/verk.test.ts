import { describe, expect, it } from "bun:test";
import { VerkApiError, VerkClient, VerkTimeoutError } from "./verk";

function issue() {
  return {
    id: "issue-1", teamId: "team-1", number: 42, identifier: "ENG-42",
    title: "SDK contract", description: "", status: "TODO", workflowStatusId: null,
    priority: "NONE", priorityValue: 0, priorityLabel: "No priority", estimate: "NONE",
    dueDate: null, startDate: null, visibility: "TEAM", order: 1, revision: 2,
    assigneeId: null, creatorId: "user-1", cycleId: null, projectId: null,
    parentId: null, triageAt: null, archivedAt: null, startedAt: null,
    completedAt: null, canceledAt: null, createdAt: "2026-01-01T00:00:00Z",
    updatedAt: "2026-01-01T00:00:00Z", labels: [],
  };
}

describe("VerkClient", () => {
  it("uses limit/offset and preserves list envelope", async () => {
    const fetcher = async (url: string | URL | Request) => {
      expect(String(url)).toBe("https://verk.test/api/teams/team%2Fid/issues?limit=25&offset=50&search=sdk");
      return Response.json({ issues: [issue()] });
    };
    const result = await new VerkClient("https://verk.test", "token", fetcher as typeof fetch)
      .listIssues("team/id", { limit: 25, offset: 50, search: "sdk" });
    expect(result.issues[0]?.identifier).toBe("ENG-42");
  });

  it("unwraps issue responses and sends If-Match", async () => {
    const fetcher = async (_url: string | URL | Request, init?: RequestInit) => {
      expect(new Headers(init?.headers).get("If-Match")).toBe('"2"');
      return Response.json({ issue: issue() });
    };
    const result = await new VerkClient("https://verk.test", "token", fetcher as typeof fetch)
      .updateIssue("team", "issue-1", { title: "Updated" }, 2);
    expect(result.id).toBe("issue-1");
  });

  it("retains current revision on conflicts", async () => {
    const fetcher = async () => Response.json(
      { error: "stale", code: "CONFLICT", currentRevision: 7 },
      { status: 409 },
    );
    await expect(new VerkClient("https://verk.test", "token", fetcher as typeof fetch)
      .getIssue("team", "issue-1")).rejects.toMatchObject({
        status: 409,
        code: "CONFLICT",
        currentRevision: 7,
      } satisfies Partial<VerkApiError>);
  });

  it("uses the canonical phase transition route", async () => {
    const fetcher = async (url: string | URL | Request) => {
      expect(String(url)).toBe("https://verk.test/api/teams/team/phases/phase-1/transition");
      return Response.json({ phase: { id: "phase-1" } });
    };
    await new VerkClient("https://verk.test", "token", fetcher as typeof fetch)
      .transitionPhase("team", "ignored-project", "phase-1", { to: "ACTIVE" });
  });

  it("cancels a request with the caller's AbortSignal", async () => {
    const controller = new AbortController();
    const reason = new Error("caller cancelled");
    const fetcher = async (_url: string | URL | Request, init?: RequestInit) =>
      await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        expect(signal).toBeInstanceOf(AbortSignal);
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    const request = new VerkClient("https://verk.test", "token", fetcher as typeof fetch)
      .getIssue("team", "issue-1", { signal: controller.signal });

    controller.abort(reason);

    await expect(request).rejects.toBe(reason);
  });

  it("aborts with VerkTimeoutError when the explicit timeout elapses", async () => {
    const fetcher = async (_url: string | URL | Request, init?: RequestInit) =>
      await new Promise<Response>((_resolve, reject) => {
        const signal = init?.signal;
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
      });

    await expect(
      new VerkClient("https://verk.test", "token", fetcher as typeof fetch)
        .getIssue("team", "issue-1", { timeoutMs: 5 }),
    ).rejects.toMatchObject({
      name: "VerkTimeoutError",
      timeoutMs: 5,
    } satisfies Partial<VerkTimeoutError>);
  });

  it("rejects invalid timeout policy values before fetching", async () => {
    let called = false;
    const fetcher = async () => {
      called = true;
      return Response.json({ issue: issue() });
    };

    await expect(
      new VerkClient("https://verk.test", "token", fetcher as typeof fetch)
        .getIssue("team", "issue-1", { timeoutMs: -1 }),
    ).rejects.toBeInstanceOf(RangeError);
    expect(called).toBe(false);
  });
});
