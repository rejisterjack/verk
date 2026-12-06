import { describe, expect, it } from "vitest";

import {
  evaluateDocumentAccess,
  evaluateSpaceAccess,
  type PolicyInput,
  type PolicyPrincipal,
} from "@/lib/knowledge/policy-core";

const NOW = new Date("2026-12-12T00:00:00Z");
const USER: PolicyPrincipal = { type: "user", userId: "u1" };
const SPACE = {
  id: "space-1",
  visibility: "RESTRICTED" as const,
  defaultCapability: "VIEW" as const,
};

function input(overrides: Partial<PolicyInput> = {}): PolicyInput {
  return {
    principal: USER,
    workspaceRole: "MEMBER",
    space: SPACE,
    spaceGrants: [],
    memberships: [],
    now: NOW,
    ...overrides,
  };
}

const grant = (
  capability: "VIEW" | "COMMENT" | "EDIT" | "MANAGE",
  subjectType: "USER" | "TEAM" | "SERVICE_ACCOUNT" = "USER",
  subjectId = "u1",
  expiresAt: Date | null = null,
) => ({ subjectType, subjectId, capability, expiresAt });

describe("evaluateSpaceAccess", () => {
  it("gives workspace owners and admins break-glass management", () => {
    for (const role of ["OWNER", "ADMIN"] as const) {
      const access = evaluateSpaceAccess(input({ workspaceRole: role }));

      expect(access).toMatchObject({ capability: "MANAGE", via: "workspaceAdmin" });
    }
  });

  it("inherits the space default for workspace members on workspace-visible spaces", () => {
    const access = evaluateSpaceAccess(
      input({
        space: { ...SPACE, visibility: "WORKSPACE", defaultCapability: "EDIT" },
      }),
    );

    expect(access).toMatchObject({ capability: "EDIT", via: "spaceVisibility" });
  });

  it("caps workspace guests at VIEW through visibility", () => {
    const access = evaluateSpaceAccess(
      input({
        workspaceRole: "GUEST",
        space: { ...SPACE, visibility: "WORKSPACE", defaultCapability: "EDIT" },
      }),
    );

    expect(access).toMatchObject({ capability: "VIEW", via: "spaceVisibility" });
  });

  it("denies restricted spaces without a grant", () => {
    expect(evaluateSpaceAccess(input())).toMatchObject({
      capability: null,
      via: "none",
    });
  });

  it("grants restricted spaces through user, team, and service-account grants", () => {
    expect(
      evaluateSpaceAccess(input({ spaceGrants: [grant("COMMENT")] })),
    ).toMatchObject({ capability: "COMMENT", via: "spaceGrant" });

    // Team members without workspace membership can access spaces granted to their team.
    const teamAccess = evaluateSpaceAccess(
      input({
        workspaceRole: null,
        spaceGrants: [grant("EDIT", "TEAM", "team-1")],
        memberships: [
          { teamId: "team-1", role: "MEMBER", guestProjectIds: [] },
        ],
      }),
    );

    expect(teamAccess).toMatchObject({ capability: "EDIT", via: "spaceGrant" });

    const sa: PolicyPrincipal = {
      type: "serviceAccount",
      serviceAccountId: "sa-1",
      scopes: ["knowledge:read"],
      allowedSpaceIds: [],
    };

    expect(
      evaluateSpaceAccess(
        input({
          principal: sa,
          workspaceRole: null,
          spaceGrants: [grant("EDIT", "SERVICE_ACCOUNT", "sa-1")],
        }),
      ),
    ).toMatchObject({ capability: "VIEW", via: "spaceGrant" });
  });

  it("ignores expired grants", () => {
    const access = evaluateSpaceAccess(
      input({
        spaceGrants: [
          grant("EDIT", "USER", "u1", new Date("2026-01-01T00:00:00Z")),
        ],
      }),
    );

    expect(access.capability).toBeNull();
  });

  it("keeps a team grant from leaking to non-members", () => {
    const access = evaluateSpaceAccess(
      input({ spaceGrants: [grant("EDIT", "TEAM", "team-9")] }),
    );

    expect(access.capability).toBeNull();
  });
});

const DOC = {
  id: "doc-1",
  spaceId: "space-1",
  inheritAccess: true,
  linkedProjectIds: [] as string[],
};

describe("evaluateDocumentAccess", () => {
  it("inherits the space's access when inheritAccess is true", () => {
    const access = evaluateDocumentAccess(
      input({
        document: DOC,
        space: { ...SPACE, visibility: "WORKSPACE", defaultCapability: "EDIT" },
      }),
    );

    expect(access).toMatchObject({ capability: "EDIT" });
  });

  it("ignores the space entirely when inheritAccess is false", () => {
    const access = evaluateDocumentAccess(
      input({
        document: { ...DOC, inheritAccess: false },
        space: { ...SPACE, visibility: "WORKSPACE", defaultCapability: "EDIT" },
        spaceGrants: [grant("MANAGE")],
      }),
    );

    expect(access.capability).toBeNull();
  });

  it("still lets admins and direct grants through when inheritAccess is false", () => {
    expect(
      evaluateDocumentAccess(
        input({
          document: { ...DOC, inheritAccess: false },
          workspaceRole: "ADMIN",
        }),
      ),
    ).toMatchObject({ capability: "MANAGE", via: "workspaceAdmin" });

    expect(
      evaluateDocumentAccess(
        input({
          document: { ...DOC, inheritAccess: false },
          documentGrants: [grant("COMMENT", "USER", "u1")],
        }),
      ),
    ).toMatchObject({ capability: "COMMENT", via: "documentGrant" });
  });

  it("shows project-scoped guests only pages linked to their allowed projects", () => {
    const guest = input({
      workspaceRole: null,
      spaceGrants: [grant("EDIT", "TEAM", "team-1")],
      memberships: [
        { teamId: "team-1", role: "GUEST", guestProjectIds: ["p1"] },
      ],
    });

    // Linked to an allowed project: read access.
    expect(
      evaluateDocumentAccess({ ...guest, document: { ...DOC, linkedProjectIds: ["p1"] } }),
    ).toMatchObject({ capability: "VIEW", guestScoped: true });

    // Linked only to another project: nothing, not even existence.
    expect(
      evaluateDocumentAccess({ ...guest, document: { ...DOC, linkedProjectIds: ["p2"] } }),
    ).toMatchObject({ capability: null, guestScoped: true });

    // A direct page grant lifts the project requirement.
    expect(
      evaluateDocumentAccess({
        ...guest,
        document: { ...DOC, linkedProjectIds: ["p2"] },
        documentGrants: [grant("COMMENT", "USER", "u1")],
      }),
    ).toMatchObject({ capability: "COMMENT", guestScoped: false });
  });

  it("never lets a guest exceed VIEW through project scoping", () => {
    const access = evaluateDocumentAccess(
      input({
        workspaceRole: null,
        spaceGrants: [grant("MANAGE", "TEAM", "team-1")],
        memberships: [
          { teamId: "team-1", role: "GUEST", guestProjectIds: ["p1"] },
        ],
        document: { ...DOC, linkedProjectIds: ["p1"] },
      }),
    );

    expect(access.capability).toBe("VIEW");
  });

  it("applies the service-account scope ceiling", () => {
    const sa = (scopes: string[], allowedSpaceIds: string[] = []): PolicyPrincipal => ({
      type: "serviceAccount",
      serviceAccountId: "sa-1",
      scopes,
      allowedSpaceIds,
    });
    const base = {
      space: { ...SPACE, visibility: "WORKSPACE", defaultCapability: "MANAGE" },
      spaceGrants: [grant("MANAGE", "SERVICE_ACCOUNT", "sa-1")],
      document: DOC,
    };

    expect(
      evaluateDocumentAccess(input({ ...base, principal: sa(["knowledge:read"]) })),
    ).toMatchObject({ capability: "VIEW" });
    expect(
      evaluateDocumentAccess(input({ ...base, principal: sa(["knowledge:write"]) })),
    ).toMatchObject({ capability: "EDIT" });
    expect(
      evaluateDocumentAccess(input({ ...base, principal: sa(["knowledge:review"]) })),
    ).toMatchObject({ capability: "MANAGE" });
    expect(
      evaluateDocumentAccess(input({ ...base, principal: sa(["issues:write"]) })),
    ).toMatchObject({ capability: null, via: "scope" });
    expect(
      evaluateDocumentAccess(
        input({ ...base, principal: sa(["knowledge:read"], ["space-2"]) }),
      ),
    ).toMatchObject({ capability: null, via: "scope" });
    expect(
      evaluateDocumentAccess(
        input({ ...base, principal: sa(["knowledge:read"], ["space-1"]) }),
      ),
    ).toMatchObject({ capability: "VIEW" });
  });

  it("returns nothing for a missing document", () => {
    expect(evaluateDocumentAccess(input({ document: null }))).toMatchObject({
      capability: null,
      via: "none",
    });
  });
});

