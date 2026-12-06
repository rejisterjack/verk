import { z } from "zod";

import { type Role } from "@/lib/generated/prisma/client";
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

  return { account, token };
}

export async function revokeServiceAccount(
  workspaceId: string,
  serviceAccountId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");
  const result = await prisma.serviceAccount.updateMany({
    where: { id: serviceAccountId, workspaceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  if (!result.count) {
    throw new AuthError("Service account not found", "NOT_FOUND", 404);
  }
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
