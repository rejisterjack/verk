import { describe, expect, it, vi } from "vitest";

import { openApiDocument } from "@/lib/openapi";
import { VerkApiError, VerkClient } from "@/sdk/verk";

describe("OpenAPI contract", () => {
  it("publishes unique operation ids for the core supported surface", () => {
    const operationIds: string[] = [];

    for (const path of Object.values(openApiDocument.paths)) {
      for (const value of Object.values(path)) {
        if (
          value &&
          typeof value === "object" &&
          "operationId" in value &&
          typeof value.operationId === "string"
        ) {
          operationIds.push(value.operationId);
        }
      }
    }

    expect(operationIds).toContain("createIssue");
    expect(operationIds).toContain("createChangeProposal");
    expect(new Set(operationIds).size).toBe(operationIds.length);
  });
});

describe("Verk TypeScript SDK", () => {
  it("sends bearer auth and optimistic revisions", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: "issue1",
          teamId: "team1",
          number: 1,
          title: "Updated",
          description: "",
          status: "TODO",
          priority: "NONE",
          revision: 4,
          createdAt: "2026-01-01T00:00:00Z",
          updatedAt: "2026-01-01T00:00:00Z",
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    const client = new VerkClient(
      "https://verk.example/",
      "verk_secret",
      fetcher,
    );

    await client.updateIssue("team1", "issue1", { title: "Updated" }, 3);
    expect(fetcher).toHaveBeenCalledWith(
      "https://verk.example/api/teams/team1/issues/issue1",
      expect.objectContaining({
        method: "PATCH",
        headers: expect.objectContaining({
          Authorization: "Bearer verk_secret",
          "If-Match": '"3"',
        }),
      }),
    );
  });

  it("returns structured API errors", async () => {
    const fetcher = vi.fn().mockResolvedValue(
      new Response(JSON.stringify({ error: "Conflict", code: "CONFLICT" }), {
        status: 409,
        headers: { "Content-Type": "application/json" },
      }),
    );
    const client = new VerkClient("https://verk.example", "verk_key", fetcher);

    await expect(client.getIssue("team", "issue")).rejects.toEqual(
      expect.objectContaining<Partial<VerkApiError>>({
        message: "Conflict",
        status: 409,
        code: "CONFLICT",
      }),
    );
  });
});
