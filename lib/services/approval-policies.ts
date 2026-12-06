import { z } from "zod";

import { type Role } from "@/lib/generated/prisma/client";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { assertRole } from "@/lib/rbac";

const policySchema = z.object({
  name: z.string().trim().min(1).max(80),
  actionPattern: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[a-z][a-z0-9._*-]*$/),
  minimumRole: z.enum(["MEMBER", "ADMIN", "OWNER"]).default("ADMIN"),
  requiresApproval: z.boolean().default(true),
  enabled: z.boolean().default(true),
});

export async function listApprovalPolicies(
  workspaceId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");

  return prisma.approvalPolicy.findMany({
    where: { workspaceId },
    orderBy: [{ enabled: "desc" }, { name: "asc" }],
  });
}

export async function createApprovalPolicy(
  workspaceId: string,
  actorId: string,
  actorRole: Role,
  input: unknown,
) {
  assertRole(actorRole, "ADMIN");
  const data = policySchema.parse(input);

  return prisma.approvalPolicy.create({
    data: { workspaceId, createdById: actorId, ...data },
  });
}

export async function updateApprovalPolicy(
  workspaceId: string,
  policyId: string,
  actorRole: Role,
  input: unknown,
) {
  assertRole(actorRole, "ADMIN");
  const data = policySchema.partial().parse(input);
  const result = await prisma.approvalPolicy.updateMany({
    where: { id: policyId, workspaceId },
    data,
  });

  if (!result.count) throw new AuthError("Policy not found", "NOT_FOUND", 404);

  return prisma.approvalPolicy.findUniqueOrThrow({ where: { id: policyId } });
}

export async function deleteApprovalPolicy(
  workspaceId: string,
  policyId: string,
  actorRole: Role,
) {
  assertRole(actorRole, "ADMIN");
  const result = await prisma.approvalPolicy.deleteMany({
    where: { id: policyId, workspaceId },
  });

  if (!result.count) throw new AuthError("Policy not found", "NOT_FOUND", 404);
}

function matches(pattern: string, kind: string) {
  if (pattern === "*") return true;
  if (pattern.endsWith("*")) return kind.startsWith(pattern.slice(0, -1));

  return pattern === kind;
}

export async function approvalRequirement(workspaceId: string, kind: string) {
  const policies = await prisma.approvalPolicy.findMany({
    where: { workspaceId, enabled: true },
    orderBy: { createdAt: "asc" },
  });
  const policy = policies.find((candidate) =>
    matches(candidate.actionPattern, kind),
  );

  return policy
    ? {
        required: policy.requiresApproval,
        minimumRole: policy.minimumRole,
        policyId: policy.id,
      }
    : { required: true, minimumRole: "ADMIN" as Role, policyId: null };
}
