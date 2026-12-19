import { randomBytes } from "node:crypto";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { sha256 } from "@/lib/utils";
import { shouldTouchApiKey } from "@/lib/api-key-usage";

export const workspacePrefix = "vwk_";

export async function keySettings(userId: string) {
  return prisma.workspaceMember.findMany({
    where: { userId, user: { disabled: false } },
    select: {
      id: true,
      role: true,
      workspace: { select: { name: true } },
      credentials: {
        where: { revokedAt: null },
        orderBy: { createdAt: "desc" },
        select: {
          id: true,
          name: true,
          prefix: true,
          readOnly: true,
          lastUsedAt: true,
        },
      },
    },
  });
}

export async function changeWorkspaceKey(
  userId: string,
  membershipId: string,
  input:
    | { action: "create"; name: string; readOnly: boolean }
    | { action: "rotate" | "revoke"; id: string },
) {
  return prisma.$transaction(async (tx) => {
    const owner = await tx.workspaceMember.findFirst({
      where: { id: membershipId, userId, user: { disabled: false } },
      select: { role: true },
    });

    if (!owner) throw new AuthError("Workspace unavailable", "FORBIDDEN", 403);
    let name: string;
    let readOnly: boolean;

    if (input.action === "create") {
      name = input.name.trim();
      if (!name || name.length > 80)
        throw new AuthError(
          "Enter a key name of up to 80 characters",
          "BAD_REQUEST",
          400,
        );
      readOnly = input.readOnly;
    } else {
      // The conditional update also serializes concurrent rotations of one key.
      const old = await tx.workspaceApiKey.update({
        where: { id: input.id, membershipId, revokedAt: null },
        data: { revokedAt: new Date() },
        select: { name: true, readOnly: true },
      });

      if (input.action === "revoke") return null;
      ({ name, readOnly } = old);
    }
    const token = workspacePrefix + randomBytes(32).toString("hex");

    await tx.workspaceApiKey.create({
      data: {
        membershipId,
        name,
        readOnly: readOnly || owner.role === "GUEST",
        prefix: token.slice(0, 12),
        keyHash: await sha256(token),
      },
    });

    return token;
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

  return {
    userId: key.membership.userId,
    workspaceId: key.membership.workspaceId,
    readOnly: key.readOnly || key.membership.role === "GUEST",
  };
}
