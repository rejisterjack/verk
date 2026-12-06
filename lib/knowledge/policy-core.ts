import type {
  KnowledgeCapability,
  KnowledgeGrantSubject,
  KnowledgeVisibility,
  Role,
} from "@/lib/generated/prisma/client";

import {
  capabilityAtLeast,
  maxCapability,
  minCapability,
} from "@/lib/knowledge/capabilities";

/**
 * The pure heart of knowledge authorization. The database-facing service
 * (lib/services/knowledge-policy.ts) assembles a PolicyInput; this module decides.
 * Keeping it free of I/O makes the entire access matrix unit-testable.
 *
 * Rules, from the spec: workspace owners/admins manage everything; workspace-visible
 * spaces inherit access for workspace members (guests read only); restricted spaces use
 * grants for users, teams, or service accounts; pages inherit their space unless
 * inheritAccess=false (then only direct grants and admins apply); project-scoped guests
 * see only pages linked or granted to their allowed projects; team members without
 * workspace membership can access spaces granted to their team.
 */

export type PolicyPrincipal =
  | { type: "user"; userId: string }
  | {
      type: "serviceAccount";
      serviceAccountId: string;
      scopes: string[];
      allowedSpaceIds: string[];
    };

export type PolicySpace = {
  id: string;
  visibility: KnowledgeVisibility;
  defaultCapability: KnowledgeCapability;
};

export type PolicyDocument = {
  id: string;
  spaceId: string | null;
  inheritAccess: boolean;
  /** Projects the page is linked to, via DocumentLink or the legacy scalar column. */
  linkedProjectIds: string[];
};

export type PolicyGrant = {
  /** Database id, when the grant came from a stored row — used in access previews. */
  id?: string;
  subjectType: KnowledgeGrantSubject;
  subjectId: string;
  capability: KnowledgeCapability;
  expiresAt: Date | null;
};

export type PolicyMembership = {
  teamId: string;
  role: Role;
  guestProjectIds: string[];
};

export type PolicyInput = {
  principal: PolicyPrincipal;
  /** The user's workspace role, or null when not a workspace member. */
  workspaceRole: Role | null;
  space: PolicySpace | null;
  document?: PolicyDocument | null;
  /** Grants on the space being resolved (or the document's space). */
  spaceGrants: PolicyGrant[];
  /** Direct grants on the document being resolved. */
  documentGrants?: PolicyGrant[];
  /** The user's team memberships. Ignored for service accounts. */
  memberships?: PolicyMembership[];
  now: Date;
};

export type AccessRoute =
  | "workspaceAdmin"
  | "spaceVisibility"
  | "spaceGrant"
  | "documentGrant"
  | "scope"
  | "none";

export type ResolvedAccess = {
  capability: KnowledgeCapability | null;
  /** Which rule granted the capability — for audit and UI explanations. */
  via: AccessRoute;
  /** True when access exists only through project-scoped guest memberships. */
  guestScoped: boolean;
  /** When guestScoped, the projects whose pages the guest may see. */
  guestProjectIds: string[];
};

/** One access source in an explanation: which rule, which grant, still live? */
export type AccessSourceExplanation = {
  capability: KnowledgeCapability;
  via: AccessRoute;
  guestScoped: boolean;
  /** Present when the source is a stored grant row. */
  grantId?: string;
  subjectType?: KnowledgeGrantSubject;
  subjectId?: string;
  expiresAt?: Date | null;
  /** False for grant rows that exist but have expired. */
  live: boolean;
};

type Source = {
  capability: KnowledgeCapability;
  via: AccessRoute;
  guestScoped: boolean;
};

const NO_ACCESS: ResolvedAccess = {
  capability: null,
  via: "none",
  guestScoped: false,
  guestProjectIds: [],
};

function grantAppliesToPrincipal(
  grant: PolicyGrant,
  input: PolicyInput,
): { applies: boolean; guestScoped: boolean } {
  const { principal } = input;

  if (principal.type === "serviceAccount") {
    return {
      applies:
        grant.subjectType === "SERVICE_ACCOUNT" &&
        grant.subjectId === principal.serviceAccountId,
      guestScoped: false,
    };
  }
  if (grant.subjectType === "USER" && grant.subjectId === principal.userId) {
    return { applies: true, guestScoped: false };
  }
  if (grant.subjectType === "TEAM") {
    const membership = input.memberships?.find(
      (m) => m.teamId === grant.subjectId,
    );

    if (!membership) return { applies: false, guestScoped: false };

    return {
      applies: true,
      // A guest receives the grant, but only for pages of its allowed projects.
      guestScoped:
        membership.role === "GUEST" && membership.guestProjectIds.length > 0,
    };
  }

  return { applies: false, guestScoped: false };
}

const grantLive = (grant: PolicyGrant, now: Date) =>
  !grant.expiresAt || grant.expiresAt > now;

function adminSource(input: PolicyInput): Source | null {
  if (
    input.principal.type === "user" &&
    (input.workspaceRole === "OWNER" || input.workspaceRole === "ADMIN")
  ) {
    return { capability: "MANAGE", via: "workspaceAdmin", guestScoped: false };
  }

  return null;
}

/** What the principal gets on the space itself, before any page-level rules. */
function spaceSources(input: PolicyInput): Source[] {
  const sources: Source[] = [];
  const admin = adminSource(input);

  if (admin) sources.push(admin);

  const { space } = input;

  if (!space) return sources;

  if (
    space.visibility === "WORKSPACE" &&
    input.principal.type === "user" &&
    input.workspaceRole
  ) {
    // A workspace guest only ever gets read access through visibility.
    sources.push({
      capability:
        input.workspaceRole === "GUEST" ? "VIEW" : space.defaultCapability,
      via: "spaceVisibility",
      guestScoped: false,
    });
  }
  for (const grant of input.spaceGrants) {
    if (!grantLive(grant, input.now)) continue;

    const { applies, guestScoped } = grantAppliesToPrincipal(grant, input);

    if (applies) {
      sources.push({
        capability: grant.capability,
        via: "spaceGrant",
        guestScoped,
      });
    }
  }

  return sources;
}

/**
 * Service accounts act inside a scope ceiling (knowledge:read → VIEW, knowledge:write →
 * EDIT, knowledge:review → MANAGE) and, when set, an allowed-space boundary.
 * Returns the ceiling, null when no ceiling applies, or false when access is denied.
 */
function scopeCeiling(input: PolicyInput): KnowledgeCapability | null | false {
  const { principal } = input;

  if (principal.type !== "serviceAccount") return null;

  if (
    principal.allowedSpaceIds.length > 0 &&
    (!input.space || !principal.allowedSpaceIds.includes(input.space.id))
  ) {
    return false;
  }
  let ceiling: KnowledgeCapability | null = null;

  if (principal.scopes.includes("knowledge:read")) ceiling = "VIEW";
  if (principal.scopes.includes("knowledge:write")) {
    ceiling = maxCapability(ceiling, "EDIT");
  }
  if (principal.scopes.includes("knowledge:review")) {
    ceiling = maxCapability(ceiling, "MANAGE");
  }

  // A service account with no knowledge scope gets no knowledge access at all.
  return ceiling ?? false;
}

function resolveFromSources(
  sources: Source[],
  input: PolicyInput,
): ResolvedAccess {
  const ceiling = scopeCeiling(input);

  if (ceiling === false) return { ...NO_ACCESS, via: "scope" };

  let best: Source | null = null;

  for (const source of sources) {
    if (!best || capabilityAtLeast(source.capability, best.capability)) {
      best = source;
    }
  }
  if (!best) return NO_ACCESS;

  const capability =
    ceiling === null
      ? best.capability
      : minCapability(best.capability, ceiling);

  if (!capability) return { ...NO_ACCESS, via: "scope" };

  // Access counts as guest-scoped only when every viable source is guest-scoped.
  const guestScoped = !sources.some((source) => !source.guestScoped);
  const guestProjectIds =
    guestScoped && input.principal.type === "user"
      ? [
          ...new Set(
            (input.memberships ?? [])
              .filter((m) => m.role === "GUEST")
              .flatMap((m) => m.guestProjectIds),
          ),
        ]
      : [];

  return { capability, via: best.via, guestScoped, guestProjectIds };
}

/** Access to a space (directory listing, space settings, grants management). */
export function evaluateSpaceAccess(input: PolicyInput): ResolvedAccess {
  return resolveFromSources(spaceSources(input), input);
}

/**
 * Access to a page. Pages inherit their space unless inheritAccess is false, in which
 * case only direct grants and administrators apply. Guest-scoped sources are evaluated
 * separately: they apply only to pages linked to one of the guest's allowed projects and
 * never exceed VIEW, so mixing a team-guest grant with a direct page grant can never
 * leak the guest's broader capability outside their projects.
 */
export function evaluateDocumentAccess(input: PolicyInput): ResolvedAccess {
  const document = input.document ?? null;

  if (!document) return NO_ACCESS;

  const sources: Source[] = document.inheritAccess
    ? spaceSources(input)
    : [adminSource(input)].filter((s): s is Source => s !== null);

  for (const grant of input.documentGrants ?? []) {
    if (!grantLive(grant, input.now)) continue;

    const { applies, guestScoped } = grantAppliesToPrincipal(grant, input);

    if (applies) {
      sources.push({
        capability: grant.capability,
        via: "documentGrant",
        guestScoped,
      });
    }
  }

  // Pass one: everything that is not project-scoped. If it grants anything, it wins.
  const unrestricted = resolveFromSources(
    sources.filter((source) => !source.guestScoped),
    input,
  );

  if (unrestricted.capability) return unrestricted;

  // Pass two: guest-scoped sources, only for pages of the guest's allowed projects.
  const guestSources = sources.filter((source) => source.guestScoped);

  if (guestSources.length === 0) return unrestricted;

  const guestProjectIds =
    input.principal.type === "user"
      ? [
          ...new Set(
            (input.memberships ?? [])
              .filter((m) => m.role === "GUEST")
              .flatMap((m) => m.guestProjectIds),
          ),
        ]
      : [];
  const scoped = resolveFromSources(guestSources, input);
  const inScope = guestProjectIds.some((projectId) =>
    document.linkedProjectIds.includes(projectId),
  );

  if (!scoped.capability) return unrestricted;

  if (!inScope) {
    return {
      ...NO_ACCESS,
      guestScoped: true,
      guestProjectIds,
    };
  }

  return {
    capability: "VIEW",
    via: scoped.via,
    guestScoped: true,
    guestProjectIds,
  };
}

/**
 * Every rule that applies to this principal on this input — the "why" behind an access
 * decision. Mirrors the evaluation rules but never collapses sources: expired grants are
 * reported with live:false so the preview can show "expired" instead of a silent gap.
 */
export function explainSources(input: PolicyInput): AccessSourceExplanation[] {
  const out: AccessSourceExplanation[] = [];
  const document = input.document ?? null;
  const admin = adminSource(input);

  // Space-level sources only apply to pages that inherit their space's access.
  const includeSpaceSources = !document || document.inheritAccess;

  if (admin) {
    out.push({ ...admin, live: true });
  }
  if (includeSpaceSources && input.space) {
    if (
      input.space.visibility === "WORKSPACE" &&
      input.principal.type === "user" &&
      input.workspaceRole
    ) {
      out.push({
        capability:
          input.workspaceRole === "GUEST"
            ? "VIEW"
            : input.space.defaultCapability,
        via: "spaceVisibility",
        guestScoped: false,
        live: true,
      });
    }
    for (const grant of input.spaceGrants) {
      const { applies, guestScoped } = grantAppliesToPrincipal(grant, input);

      if (!applies) continue;
      out.push({
        capability: grant.capability,
        via: "spaceGrant",
        guestScoped,
        grantId: grant.id,
        subjectType: grant.subjectType,
        subjectId: grant.subjectId,
        expiresAt: grant.expiresAt,
        live: grantLive(grant, input.now),
      });
    }
  }
  if (document) {
    for (const grant of input.documentGrants ?? []) {
      const { applies, guestScoped } = grantAppliesToPrincipal(grant, input);

      if (!applies) continue;
      out.push({
        capability: grant.capability,
        via: "documentGrant",
        guestScoped,
        grantId: grant.id,
        subjectType: grant.subjectType,
        subjectId: grant.subjectId,
        expiresAt: grant.expiresAt,
        live: grantLive(grant, input.now),
      });
    }
  }

  return out;
}
