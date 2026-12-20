import { prisma } from "@/lib/db";
import { getMembership } from "@/lib/rbac";
import { findTeamByKey } from "@/lib/services/team-keys";

/**
 * The team a Linear-shaped URL points at, but only if `userId` is a member of it. A workspace
 * that does not exist, a key nobody uses, and a team the user is not in all answer `null`, so a
 * redirect never tells a stranger which teams exist. The key may be a current or an old one.
 */
export async function resolveTeamForUser(
  workspaceSlug: string,
  teamKey: string,
  userId: string,
): Promise<{ id: string; slug: string } | null> {
  const workspace = await prisma.workspace.findUnique({
    where: { slug: workspaceSlug },
    select: { id: true },
  });

  if (!workspace) return null;
  const team = await findTeamByKey(workspace.id, teamKey);

  if (!team) return null;
  const membership = await getMembership(userId, team.id);

  return membership ? { id: team.id, slug: team.slug } : null;
}

/** The user's first team (oldest membership) in a workspace, or `null`. For workspace-level URLs. */
export async function firstTeamForUser(
  workspaceSlug: string,
  userId: string,
  membersOnly = false,
): Promise<{ id: string; slug: string } | null> {
  const membership = await prisma.membership.findFirst({
    where: {
      userId,
      ...(membersOnly ? { role: { not: "GUEST" as const } } : {}),
      team: { workspace: { slug: workspaceSlug } },
    },
    orderBy: { createdAt: "asc" },
    select: { team: { select: { id: true, slug: true } } },
  });

  return membership?.team ?? null;
}

/** The team slug of a project in this workspace, if the user is on a team that owns or contributes to it. */
export async function resolveProjectForUser(
  workspaceSlug: string,
  projectId: string,
  userId: string,
): Promise<{ teamSlug: string } | null> {
  const project = await prisma.project.findFirst({
    where: { id: projectId, team: { workspace: { slug: workspaceSlug } } },
    select: {
      team: { select: { id: true, slug: true } },
      contributors: { select: { team: { select: { id: true, slug: true } } } },
    },
  });

  if (!project) return null;
  const teams = [project.team, ...project.contributors.map((link) => link.team)];

  for (const team of teams) {
    if (await getMembership(userId, team.id)) return { teamSlug: team.slug };
  }
  return null;
}

/** The team slug of a cycle in this workspace, if the user is a member of that team. */
export async function resolveCycleForUser(
  workspaceSlug: string,
  cycleId: string,
  userId: string,
): Promise<{ teamSlug: string } | null> {
  const cycle = await prisma.cycle.findFirst({
    where: { id: cycleId, team: { workspace: { slug: workspaceSlug } } },
    select: { team: { select: { id: true, slug: true } } },
  });

  if (!cycle) return null;

  return (await getMembership(userId, cycle.team.id))
    ? { teamSlug: cycle.team.slug }
    : null;
}

/** The team slug of a document in this workspace, if the user is a member of that team. */
export async function resolveDocumentForUser(
  workspaceSlug: string,
  docId: string,
  userId: string,
): Promise<{ teamSlug: string } | null> {
  const doc = await prisma.document.findFirst({
    where: { id: docId, team: { workspace: { slug: workspaceSlug } } },
    select: { team: { select: { id: true, slug: true } } },
  });

  if (!doc) return null;

  return (await getMembership(userId, doc.team.id))
    ? { teamSlug: doc.team.slug }
    : null;
}

/** The team slug of a saved view in this workspace, if the user is a member of that team. */
export async function resolveSavedViewForUser(
  workspaceSlug: string,
  viewId: string,
  userId: string,
): Promise<{ teamSlug: string } | null> {
  const view = await prisma.savedView.findFirst({
    where: {
      id: viewId,
      OR: [{ shared: true }, { ownerId: userId }],
      team: { workspace: { slug: workspaceSlug } },
    },
    select: { team: { select: { id: true, slug: true } } },
  });

  if (!view) return null;

  return (await getMembership(userId, view.team.id))
    ? { teamSlug: view.team.slug }
    : null;
}
