import { z } from "zod";

import { type Role } from "@/lib/generated/prisma/client";
import { recordWorkspaceAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { randomToken, sha256 } from "@/lib/utils";

const SERVICE_SCOPES = [
  "proposals:read",
  "proposals:write",
  "issues:read",
  "issues:write",
  "knowledge:read",
  "knowledge:write",
  "knowledge:review",
  "plans:read",
  "plans:write",
] as const;

const createSchema = z.object({
  name: z.string().trim().min(1).max(80),
  role: z.enum(["MEMBER", "ADMIN"]).default("MEMBER"),
  scopes: z
    .array(z.enum(SERVICE_SCOPES))
    .max(SERVICE_SCOPES.length)
    .default(["proposals:read", "proposals:write"]),
  allowedTeamIds: z.array(z.string().cuid()).max(100).default([]),
  allowedSpaceIds: z.array(z.string().cuid()).max(100).default([]),
  expiresAt: z.coerce.date().nullable().optional(),
});

export async function listServiceAccounts(
  workspaceId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");

  return prisma.serviceAccount.findMany({
    where: { workspaceId },
    select: {
      id: true,
      name: true,
      role: true,
      scopes: true,
      allowedTeamIds: true,
      allowedSpaceIds: true,
      tokenPrefix: true,
      expiresAt: true,
      lastUsedAt: true,
      revokedAt: true,
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
  });
}

export async function createServiceAccount(
  workspaceId: string,
  actorId: string,
  actorRole: Role,
  input: unknown,
) {
  assertRole(actorRole, "ADMIN");
  const data = createSchema.parse(input);
  const uniqueTeamIds = [...new Set(data.allowedTeamIds)];
  const uniqueSpaceIds = [...new Set(data.allowedSpaceIds)];
  const teamCount = await prisma.team.count({
    where: { workspaceId, id: { in: uniqueTeamIds } },
  });

  if (teamCount !== uniqueTeamIds.length) {
    throw new AuthError("One or more teams were not found", "NOT_FOUND", 404);
  }
  const spaceCount = await prisma.knowledgeSpace.count({
    where: { workspaceId, id: { in: uniqueSpaceIds } },
  });

  if (spaceCount !== uniqueSpaceIds.length) {
    throw new AuthError("One or more spaces were not found", "NOT_FOUND", 404);
  }
  if (data.expiresAt && data.expiresAt <= new Date()) {
    throw new AuthError("Expiry must be in the future", "INVALID_EXPIRY", 400);
  }
  const token = `vksa_${randomToken(32)}`;
  const account = await prisma.serviceAccount.create({
    data: {
      workspaceId,
      createdById: actorId,
      name: data.name,
      role: data.role,
      scopes: [...new Set(data.scopes)],
      allowedTeamIds: uniqueTeamIds,
      allowedSpaceIds: uniqueSpaceIds,
      tokenHash: await sha256(token),
      tokenPrefix: token.slice(0, 13),
      expiresAt: data.expiresAt ?? null,
    },
    select: {
      id: true,
      name: true,
      role: true,
      scopes: true,
      allowedTeamIds: true,
      allowedSpaceIds: true,
      tokenPrefix: true,
      expiresAt: true,
      createdAt: true,
    },
  });

  await recordWorkspaceAudit({
    workspaceId,
    actor: { id: actorId },
    action: "service_account.created",
    targetType: "service_account",
    targetId: account.id,
    summary: `Created service account "${account.name}" (${account.role})`,
    metadata: {
      role: account.role,
      scopes: account.scopes,
      teamCount: account.allowedTeamIds.length,
    },
  });

  return { account, token };
}

export async function revokeServiceAccount(
  workspaceId: string,
  serviceAccountId: string,
  actorRole: Role,
  actor?: { id: string; name?: string | null; email?: string | null } | null,
) {
  assertRole(actorRole, "ADMIN");
  const account = await prisma.serviceAccount.findFirst({
    where: { id: serviceAccountId, workspaceId, revokedAt: null },
    select: { id: true, name: true },
  });

  if (!account) {
    throw new AuthError("Service account not found", "NOT_FOUND", 404);
  }
  await prisma.serviceAccount.update({
    where: { id: account.id },
    data: { revokedAt: new Date() },
  });
  await recordWorkspaceAudit({
    workspaceId,
    actor,
    action: "service_account.revoked",
    targetType: "service_account",
    targetId: account.id,
    summary: `Revoked service account "${account.name}"`,
  });
}

/**
 * A `vksa_` bearer presented to the Linear-shaped GraphQL endpoint: the account, when it is
 * live (not revoked, not expired), else null. The caller records it as the request's credential
 * so the access policy resolves the account's own grants — never its creator's memberships —
 * and caps them by its role.
 */
export async function resolveServiceAccountToken(token: string) {
  if (!token.startsWith("vksa_")) return null;
  const account = await prisma.serviceAccount.findUnique({
    where: { tokenHash: await sha256(token) },
  });

  if (
    !account ||
    account.revokedAt ||
    (account.expiresAt && account.expiresAt <= new Date())
  )
    return null;

  return account;
}

export async function authenticateServiceAccount(
  authorization: string | null,
  workspaceId?: string,
  requiredScope?: (typeof SERVICE_SCOPES)[number],
) {
  if (!authorization?.startsWith("Bearer vksa_")) {
    throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
  }
  const token = authorization.slice("Bearer ".length);
  const account = await prisma.serviceAccount.findUnique({
    where: { tokenHash: await sha256(token) },
  });

  if (
    !account ||
    account.revokedAt ||
    (account.expiresAt && account.expiresAt <= new Date()) ||
    (workspaceId && account.workspaceId !== workspaceId)
  ) {
    throw new AuthError("Unauthorized", "UNAUTHORIZED", 401);
  }
  if (requiredScope && !account.scopes.includes(requiredScope)) {
    throw new AuthError("Forbidden", "FORBIDDEN", 403);
  }

  void prisma.serviceAccount.update({
    where: { id: account.id },
    data: { lastUsedAt: new Date() },
  });

  return account;
}
