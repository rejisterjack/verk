import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

import { z } from "zod";

import { type Role, type Prisma } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";

const credentialSchema = z.object({
  provider: z
    .string()
    .trim()
    .min(1)
    .max(48)
    .regex(/^[a-z0-9][a-z0-9._-]*$/),
  name: z.string().trim().min(1).max(80),
  secret: z.string().min(1).max(32_768),
  teamId: z.string().cuid().nullable().optional(),
});

function encryptionKey(): Buffer {
  const raw = process.env.CREDENTIAL_ENCRYPTION_KEY;

  if (!raw) {
    throw new AuthError(
      "Credential encryption is not configured",
      "CREDENTIAL_ENCRYPTION_UNAVAILABLE",
      503,
    );
  }
  const key = /^[a-f\d]{64}$/i.test(raw)
    ? Buffer.from(raw, "hex")
    : Buffer.from(raw, "base64");

  if (key.length !== 32) {
    throw new AuthError(
      "Credential encryption key must be 32 bytes",
      "CREDENTIAL_ENCRYPTION_INVALID",
      503,
    );
  }

  return key;
}

export function encryptCredential(secret: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", encryptionKey(), iv);
  const ciphertext = Buffer.concat([
    cipher.update(secret, "utf8"),
    cipher.final(),
  ]);

  return {
    ciphertext: ciphertext.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decryptCredential(input: {
  ciphertext: string;
  iv: string;
  authTag: string;
}) {
  const decipher = createDecipheriv(
    "aes-256-gcm",
    encryptionKey(),
    Buffer.from(input.iv, "base64"),
  );

  decipher.setAuthTag(Buffer.from(input.authTag, "base64"));

  return Buffer.concat([
    decipher.update(Buffer.from(input.ciphertext, "base64")),
    decipher.final(),
  ]).toString("utf8");
}

export async function listIntegrationCredentials(
  workspaceId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");

  return prisma.integrationCredential.findMany({
    where: { workspaceId },
    select: {
      id: true,
      provider: true,
      name: true,
      teamId: true,
      keyVersion: true,
      lastUsedAt: true,
      rotatedAt: true,
      createdAt: true,
      updatedAt: true,
    },
    orderBy: [{ provider: "asc" }, { name: "asc" }],
  });
}

export async function putIntegrationCredential(
  workspaceId: string,
  actorId: string,
  actorRole: Role,
  input: unknown,
  db: Pick<Prisma.TransactionClient, "team" | "integrationCredential"> = prisma,
) {
  assertRole(actorRole, "ADMIN");
  const data = credentialSchema.parse(input);

  if (data.teamId) {
    const team = await db.team.findFirst({
      where: { id: data.teamId, workspaceId },
      select: { id: true },
    });

    if (!team) throw new AuthError("Team not found", "NOT_FOUND", 404);
  }
  const encrypted = encryptCredential(data.secret);
  const existing = await db.integrationCredential.findUnique({
    where: {
      workspaceId_provider_name: {
        workspaceId,
        provider: data.provider,
        name: data.name,
      },
    },
    select: { id: true, keyVersion: true },
  });

  if (existing) {
    return db.integrationCredential.update({
      where: { id: existing.id },
      data: {
        ...encrypted,
        teamId: data.teamId ?? null,
        keyVersion: existing.keyVersion + 1,
        rotatedAt: new Date(),
      },
      select: {
        id: true,
        provider: true,
        name: true,
        teamId: true,
        keyVersion: true,
        rotatedAt: true,
      },
    });
  }

  return db.integrationCredential.create({
    data: {
      workspaceId,
      createdById: actorId,
      provider: data.provider,
      name: data.name,
      teamId: data.teamId ?? null,
      ...encrypted,
    },
    select: {
      id: true,
      provider: true,
      name: true,
      teamId: true,
      keyVersion: true,
      rotatedAt: true,
    },
  });
}

export async function readIntegrationSecret(input: {
  workspaceId: string;
  provider: string;
  name: string;
}) {
  const credential = await prisma.integrationCredential.findUnique({
    where: {
      workspaceId_provider_name: {
        workspaceId: input.workspaceId,
        provider: input.provider,
        name: input.name,
      },
    },
  });

  if (!credential) return null;
  const secret = decryptCredential(credential);

  await prisma.integrationCredential.update({
    where: { id: credential.id },
    data: { lastUsedAt: new Date() },
  });

  return secret;
}

export async function deleteIntegrationCredential(
  workspaceId: string,
  credentialId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");
  const result = await prisma.integrationCredential.deleteMany({
    where: { id: credentialId, workspaceId },
  });

  if (!result.count) {
    throw new AuthError("Credential not found", "NOT_FOUND", 404);
  }
}
