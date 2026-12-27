import { afterEach, expect, it, vi } from "vitest";
import { workspaceLink } from "./workspaceLinks";

const teams = [
  { id: "a", key: "ENG", slug: "first", workspaceId: "one" },
  { id: "b", key: "ENG", slug: "second", workspaceId: "two" },
  { id: "c", key: "DOC", slug: "writers", workspaceId: "two" },
];
const me = { teams, workspaces: [{ id: "one", slug: "alpha" }, { id: "two", slug: "beta" }] };
const base = { workspaceSlug: "beta", search: "?mode=detail", hash: "#comment" };
const signal = new AbortController().signal;

afterEach(() => vi.unstubAllGlobals());

it("resolves duplicate issue keys within the specified workspace and preserves the destination", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => Response.json(me)));
  expect(await workspaceLink({ ...base, target: "issue", identifier: "eng-3" }, signal))
    .toBe("/t/second/issues?mode=detail&issue=ENG-3#comment");
  expect(await workspaceLink({ ...base, target: "issues", teamKey: "ENG", tail: "board" }, signal))
    .toBe("/t/second/board?mode=detail#comment");
  expect(await workspaceLink({ ...base, target: "issues", teamKey: "first" }, signal)).toBeNull();
  expect(await workspaceLink({ ...base, target: "issues", workspaceSlug: "unknown" }, signal)).toBeNull();
});

it("resolves nested documents only inside the authorized workspace and rejects ambiguous matches", async () => {
  const request = vi.fn(async (path: string) => {
    if (path === "/api/auth/me") return Response.json(me);
    if (path === "/api/teams/b/documents") return new Response(null, { status: 403 });
    return Response.json({ documents: [{ id: "id" }] });
  });
  vi.stubGlobal("fetch", request);
  const doc = { ...base, target: "docs", tail: "id/title" };
  expect(await workspaceLink(doc, signal)).toBe("/t/writers/docs?mode=detail&document=id#comment");
  expect(request.mock.calls.map(([path]) => path)).toEqual([
    "/api/auth/me", "/api/teams/b/documents", "/api/teams/c/documents",
  ]);
  request.mockImplementation(async path => Response.json(path === "/api/auth/me" ? me : { documents: [{ id: "id" }] }));
  expect(await workspaceLink(doc, signal)).toBeNull();
});
