import type {
  KnowledgeCapability,
  KnowledgeGrantSubject,
  Prisma,
} from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { emitDomainEvent } from "@/lib/services/domain-events";
import {
  requireDocumentCapability,
  requireSpaceCapability,
  type PolicyPrincipal,
} from "@/lib/services/knowledge-policy";

/**
 * Grant management for spaces and pages. MANAGE is required to see or change grants;
 * every subject must belong to the grant's workspace; every mutation leaves a domain
 * event and an audit row. Only the policy evaluator consumes grant rows — this module
 * never makes access decisions itself.
 */

const SUBJECT_TYPES: KnowledgeGrantSubject[] = [
  "USER",
  "TEAM",
  "SERVICE_ACCOUNT",
];

export type GrantInput = {
  subjectType: KnowledgeGrantSubject;
  subjectId: string;
  capability: KnowledgeCapability;
  expiresAt?: Date | null;
};

/** The subject must exist inside the workspace the grant will live in. */
async function requireSubjectInWorkspace(
  workspaceId: string,
  subjectType: KnowledgeGrantSubject,
  subjectId: string,
) {
  if (!SUBJECT_TYPES.includes(subjectType)) {
    throw new AuthError("Unknown subject type", "BAD_REQUEST", 400);
  }
  if (subjectType === "USER") {
    const direct = await prisma.workspaceMember.findUnique({
      where: { workspaceId_userId: { workspaceId, userId: subjectId } },
      select: { id: true },
    });
    const viaTeam =
      direct ??
      (await prisma.membership.findFirst({
        where: { userId: subjectId, team: { workspaceId } },
        select: { id: true },
      }));

    if (!viaTeam) {
      throw new AuthError("User not found in this workspace", "NOT_FOUND", 404);
    }

    return;
  }
  if (subjectType === "TEAM") {
    const team = await prisma.team.findFirst({
      where: { id: subjectId, workspaceId },
      select: { id: true },
    });

    if (!team) {
      throw new AuthError("Team not found in this workspace", "NOT_FOUND", 404);
    }

    return;
  }
  const account = await prisma.serviceAccount.findFirst({
    where: { id: subjectId, workspaceId },
    select: { id: true },
  });

  if (!account) {
    throw new AuthError(
      "Service account not found in this workspace",
      "NOT_FOUND",
      404,
    );
  }
}

/**
 * Audit rows and domain events are team-keyed; knowledge spaces are workspace-keyed.
 * Anchor to the space's home team, falling back to the workspace's first team — the
 * same anchor pages use.
 */
async function anchorTeamId(
  workspaceId: string,
  homeTeamId: string | null,
): Promise<string | null> {
  if (homeTeamId) return homeTeamId;

  return (
    (
      await prisma.team.findFirst({
        where: { workspaceId },
        orderBy: { createdAt: "asc" },
        select: { id: true },
      })
    )?.id ?? null
  );
}

async function noteGrantEvent(input: {
  teamId: string;
  userId: string;
  action: "grant.created" | "grant.updated" | "grant.removed";
  resourceType: "knowledge_space" | "document";
  resourceId: string;
  subjectType: KnowledgeGrantSubject;
  subjectId: string;
  capability: KnowledgeCapability;
  workspaceId: string | null;
}) {
  // Without an anchor team there is nowhere to key the audit row — skip cleanly.
  if (!input.teamId) return;
  await emitDomainEvent(
    {
      teamId: input.teamId,
      type: `knowledge.${input.action}`,
      actorId: input.userId,
      resourceType: input.resourceType,
      resourceId: input.resourceId,
      payload: {
        subjectType: input.subjectType,
        subjectId: input.subjectId,
        capability: input.capability,
        workspaceId: input.workspaceId,
      },
    },
    { bestEffort: true },
  );
  await prisma.auditLog
    .create({
      data: {
        teamId: input.teamId,
        actorId: input.userId,
        actorLabel: input.userId,
        action: `knowledge.${input.action}`,
        targetType:
          input.resourceType === "knowledge_space"
            ? "KnowledgeSpace"
            : "Document",
        targetId: input.resourceId,
        summary: `${input.capability} → ${input.subjectType} ${input.subjectId}`,
      },
    })
    .catch(() => undefined);
}

function cleanCapability(value: unknown): KnowledgeCapability {
  const capability = String(value ?? "VIEW").toUpperCase();

  if (!["VIEW", "COMMENT", "EDIT", "MANAGE"].includes(capability)) {
    throw new AuthError("Unknown capability", "BAD_REQUEST", 400);
  }

  return capability as KnowledgeCapability;
}

function cleanExpiry(value: unknown): Date | null {
  if (value === undefined || value === null) return null;
  const date = value instanceof Date ? value : new Date(String(value));

  if (Number.isNaN(date.getTime()) || date <= new Date()) {
    throw new AuthError("Expiry must be in the future", "BAD_REQUEST", 400);
  }

  return date;
}

const GRANT_SELECT = {
  id: true,
  subjectType: true,
  subjectId: true,
  capability: true,
  expiresAt: true,
  grantedById: true,
  createdAt: true,
} as const;

async function resolveSubjectLabels(
  workspaceId: string,
  grants: Array<{ subjectType: KnowledgeGrantSubject; subjectId: string }>,
) {
  void workspaceId;
  const userIds = grants
    .filter((g) => g.subjectType === "USER")
    .map((g) => g.subjectId);
  const teamIds = grants
    .filter((g) => g.subjectType === "TEAM")
    .map((g) => g.subjectId);
  const accountIds = grants
    .filter((g) => g.subjectType === "SERVICE_ACCOUNT")
    .map((g) => g.subjectId);
  const [users, teams, accounts] = await Promise.all([
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, email: true },
        })
      : [],
    teamIds.length
      ? prisma.team.findMany({
          where: { id: { in: teamIds } },
          select: { id: true, name: true },
        })
      : [],
    accountIds.length
      ? prisma.serviceAccount.findMany({
          where: { id: { in: accountIds } },
          select: { id: true, name: true },
        })
      : [],
  ]);
  const userById = new Map(users.map((u) => [u.id, u]));
  const teamById = new Map(teams.map((t) => [t.id, t]));
  const accountById = new Map(accounts.map((a) => [a.id, a]));

  return grants.map((grant) => ({
    ...grant,
    subjectLabel:
      grant.subjectType === "USER"
        ? (userById.get(grant.subjectId)?.name ??
          userById.get(grant.subjectId)?.email ??
          "Unknown user")
        : grant.subjectType === "TEAM"
          ? (teamById.get(grant.subjectId)?.name ?? "Unknown team")
          : (accountById.get(grant.subjectId)?.name ??
            "Unknown service account"),
  }));
}

// ---- Space grants -------------------------------------------------------------------------

export async function listSpaceGrants(
  spaceId: string,
  principal: PolicyPrincipal,
) {
  await requireSpaceCapability(spaceId, principal, "MANAGE", "Space not found");
  const space = await prisma.knowledgeSpace.findUnique({
    where: { id: spaceId },
    select: { id: true, workspaceId: true },
  });

  if (!space) throw new AuthError("Space not found", "NOT_FOUND", 404);
  const grants = await prisma.knowledgeSpaceGrant.findMany({
    where: { spaceId },
    select: GRANT_SELECT,
    orderBy: { createdAt: "asc" },
  });

  return resolveSubjectLabels(space.workspaceId, grants);
}

export async function upsertSpaceGrant(
  userId: string,
  principal: PolicyPrincipal,
  spaceId: string,
  input: GrantInput,
) {
  await requireSpaceCapability(spaceId, principal, "MANAGE", "Space not found");
  const space = await prisma.knowledgeSpace.findUnique({
    where: { id: spaceId },
    select: { id: true, workspaceId: true, team: { select: { id: true } } },
  });

  if (!space) throw new AuthError("Space not found", "NOT_FOUND", 404);
  await requireSubjectInWorkspace(
    space.workspaceId,
    input.subjectType,
    input.subjectId,
  );
  const capability = cleanCapability(input.capability);
  const expiresAt = cleanExpiry(input.expiresAt);
  const existing = await prisma.knowledgeSpaceGrant.findUnique({
    where: {
      spaceId_subjectType_subjectId: {
        spaceId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
      },
    },
    select: { id: true },
  });
  const grant = existing
    ? await prisma.knowledgeSpaceGrant.update({
        where: { id: existing.id },
        data: { capability, expiresAt },
        select: GRANT_SELECT,
      })
    : await prisma.knowledgeSpaceGrant.create({
        data: {
          spaceId,
          workspaceId: space.workspaceId,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          capability,
          expiresAt,
          grantedById: userId,
        },
        select: GRANT_SELECT,
      });

  await noteGrantEvent({
    teamId:
      (await anchorTeamId(space.workspaceId, space.team?.id ?? null)) ?? "",
    userId,
    action: existing ? "grant.updated" : "grant.created",
    resourceType: "knowledge_space",
    resourceId: spaceId,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    capability,
    workspaceId: space.workspaceId,
  });

  return grant;
}

export async function removeSpaceGrant(
  userId: string,
  principal: PolicyPrincipal,
  spaceId: string,
  grantId: string,
) {
  await requireSpaceCapability(spaceId, principal, "MANAGE", "Space not found");
  const grant = await prisma.knowledgeSpaceGrant.findFirst({
    where: { id: grantId, spaceId },
    select: { id: true, subjectType: true, subjectId: true, capability: true },
  });

  if (!grant) {
    throw new AuthError("Grant not found", "NOT_FOUND", 404);
  }
  await prisma.knowledgeSpaceGrant.delete({ where: { id: grant.id } });
  const space = await prisma.knowledgeSpace.findUnique({
    where: { id: spaceId },
    select: { workspaceId: true, team: { select: { id: true } } },
  });

  await noteGrantEvent({
    teamId:
      (await anchorTeamId(space?.workspaceId ?? "", space?.team?.id ?? null)) ??
      "",
    userId,
    action: "grant.removed",
    resourceType: "knowledge_space",
    resourceId: spaceId,
    subjectType: grant.subjectType,
    subjectId: grant.subjectId,
    capability: grant.capability,
    workspaceId: space?.workspaceId ?? null,
  });
}

// ---- Document grants ----------------------------------------------------------------------

export async function listDocumentGrants(
  pageId: string,
  principal: PolicyPrincipal,
) {
  await requireDocumentCapability(pageId, principal, "MANAGE");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: { id: true, workspaceId: true },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);
  const grants = await prisma.documentGrant.findMany({
    where: { documentId: pageId },
    select: GRANT_SELECT,
    orderBy: { createdAt: "asc" },
  });

  return resolveSubjectLabels(page.workspaceId ?? "", grants);
}

export async function upsertDocumentGrant(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  input: GrantInput,
) {
  await requireDocumentCapability(pageId, principal, "MANAGE");
  const page = await prisma.document.findUnique({
    where: { id: pageId },
    select: { id: true, workspaceId: true, teamId: true },
  });

  if (!page) throw new AuthError("Document not found", "NOT_FOUND", 404);
  await requireSubjectInWorkspace(
    page.workspaceId ?? "",
    input.subjectType,
    input.subjectId,
  );
  const capability = cleanCapability(input.capability);
  const expiresAt = cleanExpiry(input.expiresAt);
  const existing = await prisma.documentGrant.findUnique({
    where: {
      documentId_subjectType_subjectId: {
        documentId: pageId,
        subjectType: input.subjectType,
        subjectId: input.subjectId,
      },
    },
    select: { id: true },
  });
  const grant = existing
    ? await prisma.documentGrant.update({
        where: { id: existing.id },
        data: { capability, expiresAt },
        select: GRANT_SELECT,
      })
    : await prisma.documentGrant.create({
        data: {
          documentId: pageId,
          workspaceId: page.workspaceId,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          capability,
          expiresAt,
          grantedById: userId,
        },
        select: GRANT_SELECT,
      });

  await noteGrantEvent({
    teamId: page.teamId,
    userId,
    action: existing ? "grant.updated" : "grant.created",
    resourceType: "document",
    resourceId: pageId,
    subjectType: input.subjectType,
    subjectId: input.subjectId,
    capability,
    workspaceId: page.workspaceId,
  });

  return grant;
}

export async function removeDocumentGrant(
  userId: string,
  principal: PolicyPrincipal,
  pageId: string,
  grantId: string,
) {
  await requireDocumentCapability(pageId, principal, "MANAGE");
  const grant = await prisma.documentGrant.findFirst({
    where: { id: grantId, documentId: pageId },
    select: {
      id: true,
      subjectType: true,
      subjectId: true,
      capability: true,
      document: { select: { teamId: true, workspaceId: true } },
    },
  });

  if (!grant) {
    throw new AuthError("Grant not found", "NOT_FOUND", 404);
  }
  await prisma.documentGrant.delete({ where: { id: grant.id } });
  await noteGrantEvent({
    teamId: grant.document.teamId,
    userId,
    action: "grant.removed",
    resourceType: "document",
    resourceId: pageId,
    subjectType: grant.subjectType,
    subjectId: grant.subjectId,
    capability: grant.capability,
    workspaceId: grant.document.workspaceId,
  });
}

// ---- Subject search (for grant pickers) ----------------------------------------------------

/** Search grantable subjects in a workspace: users, teams, service accounts. */
export async function searchGrantSubjects(
  workspaceId: string,
  principal: PolicyPrincipal,
  query: string,
) {
  // Any workspace member may look up colleagues; MANAGE holders see service accounts too.
  const workspaceRole =
    principal.type === "user"
      ? ((
          await prisma.workspaceMember.findUnique({
            where: {
              workspaceId_userId: { workspaceId, userId: principal.userId },
            },
            select: { role: true },
          })
        )?.role ?? null)
      : null;

  if (principal.type === "user" && !workspaceRole) {
    throw new AuthError("Not a member of this workspace", "NOT_FOUND", 404);
  }
  const q = query.trim().toLowerCase();
  const nameOrEmail: Prisma.UserWhereInput[] = q
    ? [
        {
          OR: [
            { name: { contains: q, mode: "insensitive" } },
            { email: { contains: q, mode: "insensitive" } },
          ],
        },
      ]
    : [];
  const userWhere: Prisma.UserWhereInput = {
    AND: [
      {
        OR: [
          { workspaceMembers: { some: { workspaceId } } },
          { memberships: { some: { team: { workspaceId } } } },
        ],
      },
      ...nameOrEmail,
    ],
  };
  const [members, teams, accounts] = await Promise.all([
    prisma.user.findMany({
      where: userWhere,
      select: { id: true, name: true, email: true },
      take: 10,
    }),
    prisma.team.findMany({
      where: {
        workspaceId,
        ...(q
          ? {
              name: { contains: q, mode: "insensitive" as const },
            }
          : {}),
      },
      select: { id: true, name: true },
      take: 10,
    }),
    workspaceRole === "ADMIN" || workspaceRole === "OWNER"
      ? prisma.serviceAccount.findMany({
          where: {
            workspaceId,
            revokedAt: null,
            ...(q
              ? {
                  name: { contains: q, mode: "insensitive" as const },
                }
              : {}),
          },
          select: { id: true, name: true },
          take: 10,
        })
      : Promise.resolve([]),
  ]);

  return {
    users: members.map((m) => ({
      subjectType: "USER" as const,
      id: m.id,
      label: m.name ?? m.email,
      detail: m.email,
    })),
    teams: teams.map((t) => ({
      subjectType: "TEAM" as const,
      id: t.id,
      label: t.name,
      detail: "Team",
    })),
    serviceAccounts: accounts.map((a) => ({
      subjectType: "SERVICE_ACCOUNT" as const,
      id: a.id,
      label: a.name,
      detail: "Service account",
    })),
  };
}
