import type { Prisma, Role } from "@/lib/generated/prisma/client";
import { randomBytes } from "node:crypto";

import { recordWorkspaceAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";
import { sha256 } from "@/lib/utils";
import { shouldTouchApiKey } from "@/lib/api-key-usage";
import { rememberCredential } from "@/lib/services/effective-access";

export const workspacePrefix = "vwk_";

/** A workspace member's keys, each with the teams a key can be limited to. */
export async function keySettings(userId: string) {
  return prisma.workspaceMember.findMany({
    where: { userId, user: { disabled: false } },
    select: {
      id: true,
      role: true,
      workspace: { select: { id: true, name: true } },
      credentials: {
        where: { revokedAt: null },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          prefix: true,
          readOnly: true,
          allowedTeamIds: true,
          lastUsedAt: true,
        },
      },
      user: {
        select: {
          memberships: {
            select: {
              teamId: true,
              team: { select: { name: true, key: true, workspaceId: true } },
            },
          },
        },
      },
    },
  });
}

export type WorkspaceKeyInput =
  | { action: "create"; name: string; readOnly: boolean; teamIds?: string[] }
  | { action: "rotate" | "revoke"; id: string };

type KeyEvent = {
  action: "api_key.created" | "api_key.revoked";
  id?: string;
  name: string;
  prefix: string;
};

/**
 * Create, rotate or revoke one of the person's workspace keys. A key is its user's: it reaches
 * the teams they still sit in, narrowed to `teamIds` when they chose any, and a guest's key is
 * read only. Rotating ends the old key the moment the new one exists, in one transaction, and
 * keeps its name, access and team scope. Each key is audited against the workspace.
 */
export async function changeWorkspaceKey(
  userId: string,
  membershipId: string,
  input: WorkspaceKeyInput,
) {
  const outcome: { workspaceId?: string; events: KeyEvent[] } = { events: [] };
  const token = await prisma.$transaction(async (tx) => {
    const owner = await tx.workspaceMember.findFirst({
      where: { id: membershipId, userId, user: { disabled: false } },
      select: { role: true, workspaceId: true },
    });

    if (!owner) throw new AuthError("Workspace unavailable", "FORBIDDEN", 403);
    outcome.workspaceId = owner.workspaceId;
    let name: string;
    let readOnly: boolean;
    let teamIds: string[] | undefined;

    if (input.action === "create") {
      name = input.name.trim();
      if (!name || name.length > 80)
        throw new AuthError(
          "Enter a key name of up to 80 characters",
          "BAD_REQUEST",
          400,
        );
      readOnly = input.readOnly;
      teamIds = await checkedTeamIds(
        tx,
        userId,
        owner.workspaceId,
        input.teamIds,
      );
    } else {
      // The conditional update also serializes concurrent rotations of one key.
      const old = await tx.workspaceApiKey.update({
        where: { id: input.id, membershipId, revokedAt: null },
        data: { revokedAt: new Date() },
        select: {
          id: true,
          name: true,
          prefix: true,
          readOnly: true,
          allowedTeamIds: true,
        },
      });

      if (input.action === "revoke") {
        outcome.events.push({
          action: "api_key.revoked",
          id: old?.id,
          name: old.name,
          prefix: old.prefix ?? "",
        });

        return null;
      }
      ({ name, readOnly } = old);
      teamIds = old.allowedTeamIds?.length ? old.allowedTeamIds : undefined;
    }
    const secret = workspacePrefix + randomBytes(32).toString("hex");
    const created = await tx.workspaceApiKey.create({
      data: {
        membershipId,
        name,
        readOnly: readOnly || owner.role === "GUEST",
        prefix: secret.slice(0, 12),
        keyHash: await sha256(secret),
        ...(teamIds ? { allowedTeamIds: teamIds } : {}),
      },
      select: { id: true },
    });

    outcome.events.push({
      action: "api_key.created",
      id: created?.id,
      name,
      prefix: secret.slice(0, 12),
    });

    return secret;
  });

  for (const event of outcome.events)
    await audit(outcome.workspaceId, userId, event);

  return token;
}

/** The teams a key may be limited to: none given is every team; a named one must be the person's own. */
async function checkedTeamIds(
  tx: Prisma.TransactionClient,
  userId: string,
  workspaceId: string,
  teamIds: string[] | undefined,
): Promise<string[] | undefined> {
  const unique = [...new Set((teamIds ?? []).filter(Boolean))];

  if (!unique.length) return undefined;
  const held = await tx.membership.count({
    where: { userId, teamId: { in: unique }, team: { workspaceId } },
  });

  if (held !== unique.length)
    throw new AuthError("Choose teams you belong to", "BAD_REQUEST", 400);

  return unique;
}

async function audit(
  workspaceId: string | undefined,
  userId: string,
  event: KeyEvent,
) {
  if (!workspaceId) return;

  return recordWorkspaceAudit({
    workspaceId,
    actor: { id: userId },
    action: event.action,
    targetType: "workspace_api_key",
    targetId: event.id,
    summary: `${event.action === "api_key.created" ? "Created" : "Revoked"} workspace API key "${event.name}"${event.prefix ? ` (${event.prefix}…)` : ""}`,
    metadata: { prefix: event.prefix },
  });
}

export async function authenticateWorkspaceKey(token: string) {
  const key = await prisma.workspaceApiKey.findUnique({
    where: {
      keyHash: await sha256(token),
      revokedAt: null,
      membership: { user: { disabled: false } },
    },
    select: {
      id: true,
      readOnly: true,
      lastUsedAt: true,
      allowedTeamIds: true,
      membership: { select: { userId: true, workspaceId: true, role: true } },
    },
  });

  if (!key) throw new AuthError("Invalid API key", "UNAUTHORIZED", 401);
  if (shouldTouchApiKey(key.lastUsedAt)) {
    await prisma.workspaceApiKey.updateMany({
      where: { id: key.id, revokedAt: null },
      data: { lastUsedAt: new Date() },
    });
  }

  // A key is its user's: it goes where its user still has a seat, and no further. A workspace
  // guest's key is a guest everywhere; a read-only one changes nothing; a team scope is a
  // ceiling the policy applies on every request.
  const roleCap = key.membership.role === "GUEST" ? "GUEST" : undefined;
  const teamIds = key.allowedTeamIds?.length ? key.allowedTeamIds : undefined;

  rememberCredential({ userId: key.membership.userId, roleCap, teamIds });

  return {
    keyId: key.id,
    userId: key.membership.userId,
    workspaceId: key.membership.workspaceId,
    readOnly: key.readOnly || key.membership.role === "GUEST",
    roleCap,
    teamIds,
  };
}

/**
 * Every live workspace key in the workspace, for an administrator: who holds it, what it
 * reaches and when it was last used. Never the key itself — only its short prefix.
 */
export async function listWorkspaceKeys(workspaceId: string, role: Role) {
  assertRole(role, "ADMIN");

  return prisma.workspaceApiKey.findMany({
    where: { revokedAt: null, membership: { workspaceId } },
    select: {
      id: true,
      name: true,
      prefix: true,
      readOnly: true,
      allowedTeamIds: true,
      createdAt: true,
      lastUsedAt: true,
      membership: {
        select: { user: { select: { id: true, name: true, email: true } } },
      },
    },
    orderBy: [{ lastUsedAt: "desc" }, { createdAt: "desc" }],
    take: 500,
  });
}

/** A workspace administrator ends any workspace key in the workspace. */
export async function revokeWorkspaceKey(
  workspaceId: string,
  keyId: string,
  role: Role,
  actor?: { id: string; name?: string | null; email?: string | null } | null,
) {
  assertRole(role, "ADMIN");
  const key = await prisma.workspaceApiKey.findFirst({
    where: { id: keyId, revokedAt: null, membership: { workspaceId } },
    select: { id: true, name: true, prefix: true },
  });

  if (!key) throw new AuthError("API key not found", "NOT_FOUND", 404);
  await prisma.workspaceApiKey.update({
    where: { id: key.id },
    data: { revokedAt: new Date() },
  });
  await recordWorkspaceAudit({
    workspaceId,
    actor,
    action: "api_key.revoked",
    targetType: "workspace_api_key",
    targetId: key.id,
    summary: `Revoked workspace API key "${key.name}" (${key.prefix}…)`,
    metadata: { prefix: key.prefix, revokedBy: "workspace_admin" },
  });
}
