import { Prisma, Role } from "@/lib/generated/prisma/client";
import { type AuditEvent, recordAudit } from "@/lib/audit";
import { prisma } from "@/lib/db";
import { AuthError, assertRole, requireUser } from "@/lib/rbac";
import {
  allocateTeamKey,
  changeTeamKey,
  isTeamKeyFree,
} from "@/lib/services/team-keys";
import { slugify } from "@/lib/utils";
import { createTeamSchema, updateTeamSchema } from "@/lib/validators";

export async function createTeam(input: unknown) {
  const user = await requireUser();
  const data = createTeamSchema.parse(input);
  const base = data.slug ?? slugify(data.name);
  // A first team brings its own workspace into existence, atomically. A team created
  // inside an existing workspace just joins it. Either way the team can never exist
  // without one — the database enforces it since the workspace-tenancy step.
  const needsWorkspace = !data.workspaceId;
  let slug = base || "team";
  let attempt = 0;

  while (
    (await prisma.team.findUnique({ where: { slug } })) ||
    (needsWorkspace && (await prisma.workspace.findUnique({ where: { slug } })))
  ) {
    attempt += 1;
    slug = `${base}-${attempt}`;
  }

  return prisma.$transaction(async (tx) => {
    const workspaceId =
      data.workspaceId ??
      (
        await tx.workspace.create({
          data: {
            name: data.name,
            slug,
            members: { create: { userId: user.id, role: "OWNER" } },
          },
        })
      ).id;

    // An explicit key must be free in the workspace; otherwise one is derived from the slug.
    if (data.key && !(await isTeamKeyFree(tx, workspaceId, data.key))) {
      throw new AuthError(
        `The key ${data.key} is already used in this workspace`,
        "CONFLICT",
        409,
      );
    }
    const key = data.key ?? (await allocateTeamKey(tx, workspaceId, slug));
    const team = await tx.team.create({
      data: { name: data.name, slug, workspaceId, key },
    });

    await tx.membership.create({
      data: { teamId: team.id, userId: user.id, role: "OWNER" },
    });

    return team;
  });
}

export async function updateTeam(
  teamId: string,
  input: unknown,
  role: Role,
  actor?: AuditEvent["actor"],
) {
  assertRole(role, "ADMIN");
  const data = updateTeamSchema.parse(input);

  if (data.slug) {
    const existing = await prisma.team.findFirst({
      where: { slug: data.slug, NOT: { id: teamId } },
    });

    if (existing) {
      throw new AuthError("Slug already taken", "CONFLICT", 409);
    }
  }

  const { slaHours, key, ...rest } = data;

  const updated = await prisma.$transaction(async (tx) => {
    // The key changes through its own path: uniqueness, and the old key kept as an alias.
    if (key !== undefined) {
      const current = await tx.team.findUnique({
        where: { id: teamId },
        select: { id: true, workspaceId: true, key: true },
      });

      if (!current) throw new AuthError("Team not found", "NOT_FOUND", 404);
      await changeTeamKey(tx, current, key);
    }

    return tx.team.update({
      where: { id: teamId },
      data: {
        ...rest,
        ...(slaHours === null
          ? { slaHours: Prisma.JsonNull }
          : slaHours !== undefined
            ? { slaHours }
            : {}),
      },
    });
  });

  // Name only the settings that were sent, never their values (some are tokens).
  const changed = [
    ...Object.keys(rest),
    ...(key !== undefined ? ["key"] : []),
    ...(slaHours !== undefined ? ["slaHours"] : []),
  ];

  if (changed.length) {
    await recordAudit({
      teamId,
      actor,
      action: "team.updated",
      targetType: "team",
      targetId: teamId,
      summary: `Changed team settings: ${changed.join(", ")}`,
      metadata: { fields: changed.join(",") },
    });
  }

  return updated;
}

export async function deleteTeam(teamId: string, role: Role) {
  assertRole(role, "OWNER");
  await prisma.team.delete({ where: { id: teamId } });
}

export async function getTeamBySlug(slug: string) {
  return prisma.team.findUnique({ where: { slug } });
}
