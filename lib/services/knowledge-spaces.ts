import type { KnowledgeCapability, Role } from "@/lib/generated/prisma/client";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { uniquePageSlug } from "@/lib/knowledge/markdown";
import {
  requireSpaceCapability,
  resolveSpaceAccess,
  type PolicyPrincipal,
} from "@/lib/services/knowledge-policy";

/**
 * Knowledge spaces: the workspace-owned containers for page trees. Every read and write
 * resolves access through the knowledge-policy service — never through raw membership
 * checks. Management (create/rename/delete, visibility, review defaults) is admin-only;
 * usage is grant/visibility-driven.
 */

export type KnowledgeSpaceInput = {
  name: string;
  slug?: string;
  description?: string;
  visibility?: "WORKSPACE" | "RESTRICTED";
  defaultCapability?: KnowledgeCapability;
  teamId?: string | null;
  reviewIntervalDays?: number | null;
};

function slugifySpaceSlug(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64)
      .replace(/-+$/g, "") || "space"
  );
}

/** Every space in the workspace the principal can see, with its effective access. */
export async function listKnowledgeSpaces(
  workspaceId: string,
  principal: PolicyPrincipal,
) {
  const spaces = await prisma.knowledgeSpace.findMany({
    where: { workspaceId },
    orderBy: { name: "asc" },
    include: { _count: { select: { documents: true } } },
  });
  const withAccess = await Promise.all(
    spaces.map(async (space) => ({
      space,
      access: await resolveSpaceAccess(space.id, principal),
    })),
  );

  return withAccess
    .filter(({ access }) => access.capability)
    .map(({ space, access }) => ({
      id: space.id,
      name: space.name,
      slug: space.slug,
      description: space.description,
      visibility: space.visibility,
      defaultCapability: space.defaultCapability,
      reviewIntervalDays: space.reviewIntervalDays,
      teamId: space.teamId,
      documentCount: space._count.documents,
      access,
    }));
}

export async function createKnowledgeSpace(
  workspaceId: string,
  principal: PolicyPrincipal & { type: "user" },
  workspaceRole: Role,
  input: KnowledgeSpaceInput,
) {
  if (workspaceRole !== "ADMIN" && workspaceRole !== "OWNER") {
    throw new AuthError(
      "Only workspace admins can create spaces",
      "FORBIDDEN",
      403,
    );
  }
  const name = input.name.trim();

  if (!name) throw new AuthError("Name is required", "BAD_REQUEST", 400);
  if (input.teamId) {
    const team = await prisma.team.findFirst({
      where: { id: input.teamId, workspaceId },
      select: { id: true },
    });

    if (!team) {
      throw new AuthError("Team not found in this workspace", "NOT_FOUND", 404);
    }
  }
  const siblings = await prisma.knowledgeSpace.findMany({
    where: { workspaceId },
    select: { slug: true },
  });
  const slug = uniquePageSlug(
    input.slug ? slugifySpaceSlug(input.slug) : slugifySpaceSlug(name),
    siblings.map((s) => s.slug),
  );

  return prisma.knowledgeSpace.create({
    data: {
      workspaceId,
      teamId: input.teamId ?? null,
      name,
      slug,
      description: input.description?.trim() ?? "",
      visibility: input.visibility ?? "WORKSPACE",
      defaultCapability: input.defaultCapability ?? "VIEW",
      reviewIntervalDays: input.reviewIntervalDays ?? null,
    },
  });
}

export async function updateKnowledgeSpace(
  workspaceId: string,
  principal: PolicyPrincipal & { type: "user" },
  workspaceRole: Role,
  spaceId: string,
  input: Partial<KnowledgeSpaceInput>,
) {
  if (workspaceRole !== "ADMIN" && workspaceRole !== "OWNER") {
    throw new AuthError(
      "Only workspace admins can update spaces",
      "FORBIDDEN",
      403,
    );
  }
  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: spaceId, workspaceId },
  });

  if (!space) throw new AuthError("Space not found", "NOT_FOUND", 404);

  return prisma.knowledgeSpace.update({
    where: { id: space.id },
    data: {
      ...(input.name !== undefined
        ? { name: input.name.trim() || space.name }
        : {}),
      ...(input.description !== undefined
        ? { description: input.description.trim() }
        : {}),
      ...(input.visibility !== undefined
        ? { visibility: input.visibility }
        : {}),
      ...(input.defaultCapability !== undefined
        ? { defaultCapability: input.defaultCapability }
        : {}),
      ...(input.reviewIntervalDays !== undefined
        ? { reviewIntervalDays: input.reviewIntervalDays }
        : {}),
    },
  });
}

export async function deleteKnowledgeSpace(
  workspaceId: string,
  principal: PolicyPrincipal & { type: "user" },
  workspaceRole: Role,
  spaceId: string,
) {
  if (workspaceRole !== "ADMIN" && workspaceRole !== "OWNER") {
    throw new AuthError(
      "Only workspace admins can delete spaces",
      "FORBIDDEN",
      403,
    );
  }
  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: spaceId, workspaceId },
    include: { _count: { select: { documents: true } } },
  });

  if (!space) throw new AuthError("Space not found", "NOT_FOUND", 404);
  if (space._count.documents > 0) {
    throw new AuthError(
      "Move or delete this space's pages first",
      "BAD_REQUEST",
      400,
    );
  }

  await prisma.knowledgeSpace.delete({ where: { id: space.id } });
}

/** Read access to one space; throws 404 for outsiders, 403 for members without access. */
export async function requireSpace(
  spaceId: string,
  principal: PolicyPrincipal,
  needed: KnowledgeCapability = "VIEW",
) {
  const access = await requireSpaceCapability(spaceId, principal, needed);

  const space = await prisma.knowledgeSpace.findUnique({
    where: { id: spaceId },
    include: { team: { select: { id: true, name: true, slug: true } } },
  });

  return { space: space!, access };
}
