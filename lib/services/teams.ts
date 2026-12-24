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
import { syncTriageState } from "@/lib/services/issue-state";

const MAX_TEAM_DEPTH = 32;

/**
 * A team may sit under another team of its own workspace, never under itself or one of its own
 * descendants. Parentage is organisation only: it grants no access to the parent, and a private
 * sub-team stays invisible to the parent's members.
 */
export async function assertNestable(
  db: Prisma.TransactionClient,
  team: { id: string; workspaceId: string },
  parentId: string | null | undefined,
): Promise<void> {
  if (!parentId) return;
  if (parentId === team.id)
    throw new AuthError("A team cannot be its own parent", "BAD_REQUEST", 400);
  let cursor = await db.team.findUnique({
    where: { id: parentId },
    select: { id: true, workspaceId: true, parentId: true },
  });

  if (!cursor || cursor.workspaceId !== team.workspaceId)
    throw new AuthError("Parent team not found", "NOT_FOUND", 404);
  for (let depth = 0; cursor.parentId; depth += 1) {
    if (depth >= MAX_TEAM_DEPTH)
      throw new AuthError("Teams are nested too deeply", "BAD_REQUEST", 400);
    cursor = await db.team.findUnique({
      where: { id: cursor.parentId },
      select: { id: true, workspaceId: true, parentId: true },
    });
    if (!cursor) return;
    if (cursor.id === team.id)
      throw new AuthError(
        "A team cannot be nested under one of its own sub-teams",
        "BAD_REQUEST",
        400,
      );
  }
}

export async function createTeam(input: unknown) {
  const user = await requireUser();
  const data = createTeamSchema.parse(input);

  // A team joins a workspace only on the say-so of one of its members.
  if (data.workspaceId) {
    const seat = await prisma.workspaceMember.findUnique({
      where: {
        workspaceId_userId: {
          workspaceId: data.workspaceId,
          userId: user.id,
        },
      },
      select: { id: true },
    });

    if (!seat)
      throw new AuthError("Not a member of this workspace", "FORBIDDEN", 403);
  }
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
    if (data.parentId) {
      // Nesting under a team takes one of that team's admins, inside its workspace.
      const parent = await tx.team.findUnique({
        where: { id: data.parentId },
        select: { id: true, workspaceId: true },
      });

      if (!parent || parent.workspaceId !== workspaceId)
        throw new AuthError("Parent team not found", "NOT_FOUND", 404);
      const seat = await tx.membership.findUnique({
        where: { userId_teamId: { userId: user.id, teamId: parent.id } },
        select: { role: true },
      });

      assertRole(seat?.role ?? "GUEST", "ADMIN");
      await assertNestable(tx, { id: "", workspaceId }, parent.id);
    }
    const key = data.key ?? (await allocateTeamKey(tx, workspaceId, slug));
    const team = await tx.team.create({
      data: {
        name: data.name,
        slug,
        workspaceId,
        key,
        parentId: data.parentId ?? null,
      },
    });

    await tx.membership.create({
      data: { teamId: team.id, userId: user.id, role: "OWNER" },
    });
    // A team that starts with Triage on starts with its Triage state.
    if (team.triageEnabled) await syncTriageState(tx, team.id);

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
    const current = await tx.team.findUnique({
      where: { id: teamId },
      select: { id: true, workspaceId: true, key: true, isPrivate: true },
    });

    if (!current) throw new AuthError("Team not found", "NOT_FOUND", 404);
    // The key changes through its own path: uniqueness, and the old key kept as an alias.
    if (key !== undefined) await changeTeamKey(tx, current, key);
    for (const memberId of [rest.triageOwnerId,rest.cycleDefaultAssigneeId]) {
      if (memberId && !await tx.membership.count({where:{teamId,userId:memberId,role:{not:"GUEST"},user:{disabled:false}}}))
        throw new AuthError("Choose an active member of this team","BAD_REQUEST",400);
    }
    if (rest.parentId !== undefined)
      await assertNestable(tx, current, rest.parentId);
    const saved = await tx.team.update({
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
    // The Triage state follows the setting, in the same transaction as the change.
    if (rest.triageEnabled !== undefined) await syncTriageState(tx, teamId);
    return saved;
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
