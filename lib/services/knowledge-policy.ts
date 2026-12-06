import type { KnowledgeCapability, Role } from "@/lib/generated/prisma/client";
import type { NextRequest } from "next/server";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { auth } from "@/lib/auth";
import { capabilityAtLeast } from "@/lib/knowledge/capabilities";
import { logger } from "@/lib/logger";
import { authenticateServiceAccount } from "@/lib/services/service-accounts";
import {
  evaluateDocumentAccess,
  evaluateSpaceAccess,
  explainSources,
  type AccessSourceExplanation,
  type PolicyGrant,
  type PolicyInput,
  type PolicyMembership,
  type PolicyPrincipal,
  type ResolvedAccess,
} from "@/lib/knowledge/policy-core";

export type { PolicyPrincipal, ResolvedAccess };

/** An access decision plus every rule that contributed to it. */
export type AccessExplanation = {
  access: ResolvedAccess;
  sources: AccessSourceExplanation[];
};

/**
 * The one authorization service for knowledge. UI, REST, GraphQL, MCP, search, exports,
 * attachments, background jobs and real-time tokens must all resolve access through here —
 * never with hand-rolled membership checks. Database assembly only; the rules live in
 * lib/knowledge/policy-core.ts.
 */

function toPolicyGrant(grant: {
  id: string;
  subjectType: PolicyGrant["subjectType"];
  subjectId: string;
  capability: KnowledgeCapability;
  expiresAt: Date | null;
}): PolicyGrant {
  return {
    id: grant.id,
    subjectType: grant.subjectType,
    subjectId: grant.subjectId,
    capability: grant.capability,
    expiresAt: grant.expiresAt,
  };
}

async function loadUserContext(
  userId: string,
  workspaceId: string | null,
): Promise<{
  workspaceRole: Role | null;
  memberships: PolicyMembership[];
}> {
  const [workspaceMember, memberships] = await Promise.all([
    workspaceId
      ? prisma.workspaceMember.findUnique({
          where: { workspaceId_userId: { workspaceId, userId } },
          select: { role: true },
        })
      : Promise.resolve(null),
    prisma.membership.findMany({
      where: { userId },
      select: { teamId: true, role: true, guestProjectIds: true },
    }),
  ]);

  return {
    workspaceRole: workspaceMember?.role ?? null,
    memberships: memberships.map((m) => ({
      teamId: m.teamId,
      role: m.role,
      guestProjectIds: m.guestProjectIds,
    })),
  };
}

/** Assemble the policy input for one space. */
export async function loadSpacePolicyInput(
  spaceId: string,
  principal: PolicyPrincipal,
): Promise<PolicyInput> {
  const space = await prisma.knowledgeSpace.findUnique({
    where: { id: spaceId },
    select: {
      id: true,
      workspaceId: true,
      visibility: true,
      defaultCapability: true,
      grants: true,
    },
  });

  const userContext =
    principal.type === "user"
      ? await loadUserContext(principal.userId, space?.workspaceId ?? null)
      : { workspaceRole: null, memberships: [] };

  return {
    principal,
    workspaceRole: userContext.workspaceRole,
    space: space
      ? {
          id: space.id,
          visibility: space.visibility,
          defaultCapability: space.defaultCapability,
        }
      : null,
    spaceGrants: (space?.grants ?? []).map(toPolicyGrant),
    memberships: userContext.memberships,
    now: new Date(),
  };
}

/** Assemble the policy input for one page, including its space and project links. */
export async function loadDocumentPolicyInput(
  documentId: string,
  principal: PolicyPrincipal,
): Promise<PolicyInput> {
  const document = await prisma.document.findUnique({
    where: { id: documentId },
    select: {
      id: true,
      spaceId: true,
      inheritAccess: true,
      workspaceId: true,
      projectId: true,
      grants: true,
      links: {
        where: { projectId: { not: null } },
        select: { projectId: true },
      },
    },
  });

  const space = document?.spaceId
    ? await prisma.knowledgeSpace.findUnique({
        where: { id: document.spaceId },
        select: {
          id: true,
          workspaceId: true,
          visibility: true,
          defaultCapability: true,
          grants: true,
        },
      })
    : null;

  const userContext =
    principal.type === "user"
      ? await loadUserContext(principal.userId, document?.workspaceId ?? null)
      : { workspaceRole: null, memberships: [] };

  return {
    principal,
    workspaceRole: userContext.workspaceRole,
    space: space
      ? {
          id: space.id,
          visibility: space.visibility,
          defaultCapability: space.defaultCapability,
        }
      : null,
    document: document
      ? {
          id: document.id,
          spaceId: document.spaceId,
          inheritAccess: document.inheritAccess,
          linkedProjectIds: [
            ...new Set(
              [
                document.projectId,
                ...document.links.map((link) => link.projectId),
              ].filter((id): id is string => Boolean(id)),
            ),
          ],
        }
      : null,
    spaceGrants: (space?.grants ?? []).map(toPolicyGrant),
    documentGrants: (document?.grants ?? []).map(toPolicyGrant),
    memberships: userContext.memberships,
    now: new Date(),
  };
}

export async function resolveSpaceAccess(
  spaceId: string,
  principal: PolicyPrincipal,
): Promise<ResolvedAccess> {
  return evaluateSpaceAccess(await loadSpacePolicyInput(spaceId, principal));
}

export async function resolveDocumentAccess(
  documentId: string,
  principal: PolicyPrincipal,
): Promise<ResolvedAccess> {
  return evaluateDocumentAccess(
    await loadDocumentPolicyInput(documentId, principal),
  );
}

/** The full "why" behind a page access decision — for access previews and audits. */
export async function explainDocumentAccess(
  documentId: string,
  principal: PolicyPrincipal,
): Promise<AccessExplanation> {
  const input = await loadDocumentPolicyInput(documentId, principal);

  return {
    access: evaluateDocumentAccess(input),
    sources: explainSources(input),
  };
}

/** The full "why" behind a space access decision. */
export async function explainSpaceAccess(
  spaceId: string,
  principal: PolicyPrincipal,
): Promise<AccessExplanation> {
  const input = await loadSpacePolicyInput(spaceId, principal);

  return {
    access: evaluateSpaceAccess(input),
    sources: explainSources(input),
  };
}

function assertCapability(
  access: ResolvedAccess,
  needed: KnowledgeCapability,
  notFoundMessage: string,
) {
  // No capability at all reads as 404: outsiders must not learn a page exists.
  if (!access.capability) {
    throw new AuthError(notFoundMessage, "NOT_FOUND", 404);
  }
  if (!capabilityAtLeast(access.capability, needed)) {
    throw new AuthError("Insufficient permissions", "FORBIDDEN", 403);
  }
}

/** The signed-in session user as a knowledge principal (401 when signed out). */
export async function sessionKnowledgePrincipal(): Promise<
  PolicyPrincipal & { type: "user" }
> {
  const session = await auth();

  if (!session?.user?.id) {
    throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
  }

  return { type: "user", userId: session.user.id };
}

/**
 * The request's knowledge principal: a `Bearer vksa_…` service-account token resolves to
 * a service-account principal (scope ceiling + allowed-space boundary come from the
 * account row), anything else falls back to the session user.
 */
export async function knowledgePrincipalFromRequest(
  request: NextRequest,
  workspaceId?: string,
): Promise<PolicyPrincipal> {
  const header = request.headers.get("authorization");

  if (header?.startsWith("Bearer vksa_")) {
    const account = await authenticateServiceAccount(header, workspaceId);

    return {
      type: "serviceAccount",
      serviceAccountId: account.id,
      scopes: account.scopes as string[],
      allowedSpaceIds: account.allowedSpaceIds as string[],
    };
  }

  return sessionKnowledgePrincipal();
}

/** Throws 404/403 unless the principal holds `needed` on the space. */
export async function requireSpaceCapability(
  spaceId: string,
  principal: PolicyPrincipal,
  needed: KnowledgeCapability,
  notFoundMessage = "Space not found",
): Promise<ResolvedAccess> {
  const access = await resolveSpaceAccess(spaceId, principal);

  assertCapability(access, needed, notFoundMessage);

  return access;
}

/** Throws 404/403 unless the principal holds `needed` on the page. */
export async function requireDocumentCapability(
  documentId: string,
  principal: PolicyPrincipal,
  needed: KnowledgeCapability,
  notFoundMessage = "Document not found",
): Promise<ResolvedAccess> {
  const access = await resolveDocumentAccess(documentId, principal);

  assertCapability(access, needed, notFoundMessage);
  // Break-glass reads are audited: a workspace admin reaching a page purely through
  // the admin rule leaves a structured trail (ids only — never page content).
  if (access.via === "workspaceAdmin") {
    logger.info("knowledge.access.break_glass", {
      documentId,
      userId: principal.type === "user" ? principal.userId : undefined,
    });
  }

  return access;
}

/**
 * Every document id in a team the principal may read — pre-computed for consumers that
 * must filter BEFORE ranking and limiting (indexed search). Legacy team docs (no space)
 * keep their team visibility; knowledge pages go through the policy. Space access is
 * resolved once per space and reused for inheriting pages; guest-scoped space access is
 * never shortcut (the page's project links decide), so those fall to per-page checks.
 */
export async function accessibleKnowledgeDocIds(
  teamId: string,
  principal: PolicyPrincipal,
): Promise<string[]> {
  const docs = await prisma.document.findMany({
    where: { teamId, archivedAt: null },
    select: { id: true, spaceId: true, inheritAccess: true },
  });
  const spaceIds = [
    ...new Set(
      docs.map((d) => d.spaceId).filter((id): id is string => Boolean(id)),
    ),
  ];
  const spaceAccess = new Map<string, ResolvedAccess>();

  for (const spaceId of spaceIds) {
    spaceAccess.set(spaceId, await resolveSpaceAccess(spaceId, principal));
  }
  const out: string[] = [];

  for (const doc of docs) {
    if (!doc.spaceId) {
      out.push(doc.id);
      continue;
    }
    const inherited = doc.inheritAccess
      ? spaceAccess.get(doc.spaceId)
      : undefined;

    if (inherited?.capability && !inherited.guestScoped) {
      out.push(doc.id);
      continue;
    }
    const access = await resolveDocumentAccess(doc.id, principal);

    if (access.capability) out.push(doc.id);
  }

  return out;
}
