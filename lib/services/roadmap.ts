import { projectScopes } from "./portfolio-progress";
import { emptyScope } from "@/lib/portfolio-progress";
import { prisma } from "@/lib/db";
import {
  accessFromTeam,
  grantOn,
  onTeam,
  workspaceIssueScope,
} from "@/lib/services/effective-access";
import {
  buildRoadmap,
  type InitiativeInput,
  type ProjectInput,
} from "@/lib/roadmap";

/**
 * The initiative tree with progress and health, for one team. Counts come from two grouped
 * queries rather than loading every issue. A limited guest only sees the projects they were
 * given, and the counts inside them.
 */
export async function getRoadmap(teamId: string, userId?: string | null) {
  const access = userId ? await accessFromTeam(teamId, userId) : null;
  const grant = access ? grantOn(access, teamId) : undefined;
  const allowed =
    grant?.role === "GUEST" && grant.guestProjectIds.length
      ? { id: { in: grant.guestProjectIds } }
      : null;
  // The limit holds for a contributed project as much as for an owned one.
  const onTeamVisible = allowed
    ? { AND: [onTeam(teamId), allowed] }
    : onTeam(teamId);
  // Issues are read with the caller's own grant on the team each issue belongs to, never
  // with their role in this team: a shared project holds another team's issues too.
  const issueRead = access ? workspaceIssueScope(access) : { teamId };
  const [initiatives, projects, byProject] = await Promise.all([
    prisma.initiative.findMany({
      where: { OR: [{ teamId }, ...(access?.workspaceId ? [{ workspaceId:access.workspaceId }] : [])] },
      select: {
        id: true,
        name: true,
        parentId: true,
        targetDate: true,
        health: true,
      },
      orderBy: { createdAt: "asc" },
    }),
    prisma.project.findMany({
      where: { ...onTeamVisible, archivedAt:null },
      select: {
        id: true,
        name: true,
        status: true,
        customStatus: {
          select: { id: true, name: true, color: true, type: true },
        },
        startDate: true,
        targetDate: true,
        initiativeId: true,
        initiativeLinks: { select: {initiativeId:true} },
        updates: { where: {archivedAt:null}, select: {health:true}, orderBy: [{createdAt:"desc"},{id:"desc"}], take:1 },
      },
    }),
    projectScopes(issueRead, onTeamVisible),
  ]);
  const toProject = (project: (typeof projects)[number]): ProjectInput => ({
    id: project.id,
    name: project.name,
    status: project.status,
    customStatus: project.customStatus,
    startDate: project.startDate,
    targetDate: project.targetDate,
    issues: byProject.get(project.id) ?? emptyScope(),
    reportedHealth: project.updates[0]?.health,
  });
  const ids = new Set(initiatives.map(i => i.id));
  const byInitiative = new Map<string, ProjectInput[]>();
  const loose: ProjectInput[] = [];
  for (const project of projects) {
    const links = new Set(project.initiativeLinks.map(l => l.initiativeId));
    if (project.initiativeId) links.add(project.initiativeId);
    const visible = [...links].filter(id => ids.has(id));
    const item = toProject(project);
    if (!visible.length) loose.push(item);
    for (const id of visible) {
      const group = byInitiative.get(id) ?? [];
      group.push(item);
      byInitiative.set(id, group);
    }
  }
  const tree: InitiativeInput[] = initiatives.map(initiative => ({
    ...initiative, projects: byInitiative.get(initiative.id) ?? [],
  }));
  return {
    roots: buildRoadmap(tree),
    loose: buildRoadmap([
      {
        id: "__loose__",
        name: "No initiative",
        parentId: null,
        targetDate: null,
        health: "ON_TRACK",
        projects: loose,
      },
    ])[0]!,
  };
}
