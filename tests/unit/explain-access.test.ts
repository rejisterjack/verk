import { describe, expect, it } from "vitest";

import {
  evaluateDocumentAccess,
  explainSources,
  type PolicyInput,
} from "@/lib/knowledge/policy-core";

const NOW = new Date("2026-06-01T00:00:00Z");

function input(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    principal: { type: "user", userId: "user-1" },
    workspaceRole: "MEMBER",
    space: {
      id: "space-1",
      visibility: "RESTRICTED",
      defaultCapability: "VIEW",
    },
    spaceGrants: [],
    memberships: [],
    now: NOW,
    ...overrides,
  };
}

describe("explainSources", () => {
  it("reports the workspace-admin break-glass route", () => {
    const sources = explainSources(
      input({ workspaceRole: "ADMIN", space: null }),
    );

    expect(sources).toEqual([
      { capability: "MANAGE", via: "workspaceAdmin", guestScoped: false, live: true },
    ]);
  });

  it("names the exact grant that supplied access, with its expiry", () => {
    const sources = explainSources(
      input({
        spaceGrants: [
          {
            id: "grant-1",
            subjectType: "USER",
            subjectId: "user-1",
            capability: "EDIT",
            expiresAt: new Date("2026-07-01T00:00:00Z"),
          },
          {
            id: "grant-2",
            subjectType: "USER",
            subjectId: "someone-else",
            capability: "MANAGE",
            expiresAt: null,
          },
        ],
      }),
    );

    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({
      via: "spaceGrant",
      grantId: "grant-1",
      capability: "EDIT",
      live: true,
    });
  });

  it("reports expired grants with live:false instead of hiding them", () => {
    const sources = explainSources(
      input({
        spaceGrants: [
          {
            id: "grant-old",
            subjectType: "USER",
            subjectId: "user-1",
            capability: "EDIT",
            expiresAt: new Date("2026-01-01T00:00:00Z"),
          },
        ],
      }),
    );

    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ grantId: "grant-old", live: false });
    // The evaluator itself ignores it — explanation and decision stay consistent.
    expect(evaluateDocumentAccess(input({
      document: {
        id: "doc-1",
        spaceId: "space-1",
        inheritAccess: true,
        linkedProjectIds: [],
      },
      spaceGrants: [
        {
          id: "grant-old",
          subjectType: "USER",
          subjectId: "user-1",
          capability: "EDIT",
          expiresAt: new Date("2026-01-01T00:00:00Z"),
        },
      ],
    })).capability).toBeNull();
  });

  it("excludes space-level sources when the page stops inheriting", () => {
    const sources = explainSources(
      input({
        spaceGrants: [
          {
            id: "grant-space",
            subjectType: "USER",
            subjectId: "user-1",
            capability: "EDIT",
            expiresAt: null,
          },
        ],
        document: {
          id: "doc-1",
          spaceId: "space-1",
          inheritAccess: false,
          linkedProjectIds: [],
        },
        documentGrants: [
          {
            id: "grant-doc",
            subjectType: "USER",
            subjectId: "user-1",
            capability: "VIEW",
            expiresAt: null,
          },
        ],
      }),
    );

    expect(sources.map((s) => s.via)).toEqual(["documentGrant"]);
    expect(sources[0]).toMatchObject({ grantId: "grant-doc" });
  });

  it("reports team grants with the guest-scope flag", () => {
    const sources = explainSources(
      input({
        spaceGrants: [
          {
            id: "grant-team",
            subjectType: "TEAM",
            subjectId: "team-1",
            capability: "VIEW",
            expiresAt: null,
          },
        ],
        memberships: [
          { teamId: "team-1", role: "GUEST", guestProjectIds: ["project-1"] },
        ],
      }),
    );

    expect(sources[0]).toMatchObject({ guestScoped: true, live: true });
  });
});
