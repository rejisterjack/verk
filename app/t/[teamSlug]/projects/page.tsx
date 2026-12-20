import { discussionScope } from "@/lib/services/guest-scope";
import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { ViewToolbar } from "@/components/page-header";
import {
  ProjectsDirectoryClient,
  type ProjectDirectoryItem,
} from "@/components/projects-directory-client";
import { prisma } from "@/lib/db";
import { requireTeamBySlug, roleAtLeast } from "@/lib/rbac";
import * as membersService from "@/lib/services/members";
import { listProjectStates } from "@/lib/services/project-states";
import * as projectsService from "@/lib/services/projects";

export default async function ProjectsPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx: Awaited<ReturnType<typeof requireTeamBySlug>>;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }

  const teamId = teamCtx.team.id;
  const canCreate = roleAtLeast(teamCtx.membership.role, "MEMBER");

  const [projects, initiatives, members, issueStats, projectStates] =
    await Promise.all([
      projectsService.listProjects(teamId, teamCtx.user.id),
      projectsService.listInitiatives(teamId, teamCtx.membership),
      membersService.listMembers(teamId),
      prisma.issue.groupBy({
        by: ["projectId", "status"],
        where: {
          ...(await discussionScope(
            teamId,
            teamCtx.user.id,
            teamCtx.membership.role,
          )),
          projectId: { not: null },
          archivedAt: null,
        },
        _count: { _all: true },
      }),
      listProjectStates(teamId),
    ]);

  const countsByProject = new Map<string, { total: number; done: number }>();

  for (const row of issueStats) {
    if (!row.projectId) continue;
    const entry = countsByProject.get(row.projectId) ?? { total: 0, done: 0 };

    entry.total += row._count._all;
    if (row.status === "DONE" || row.status === "CANCELLED") {
      entry.done += row._count._all;
    }
    countsByProject.set(row.projectId, entry);
  }

  async function createProject(formData: FormData) {
    "use server";
    const ctx = await requireTeamBySlug(teamSlug, "MEMBER");
    if (ctx.team.id !== teamId) notFound();
    const name = String(formData.get("name") ?? "").trim();

    if (!name) return;
    const startRaw = String(formData.get("startDate") ?? "");
    const targetRaw = String(formData.get("targetDate") ?? "");
    const statusRaw = String(formData.get("status") ?? "").trim();
    const statusIdRaw = String(formData.get("statusId") ?? "").trim();
    const leadId = String(formData.get("leadId") ?? "").trim();
    const initiativeId = String(formData.get("initiativeId") ?? "").trim();

    const created = await projectsService.createProject(ctx.team.id, {
      name,
      summary: String(formData.get("summary") ?? ""),
      ...(statusIdRaw
        ? { statusId: statusIdRaw }
        : statusRaw
          ? { status: statusRaw }
          : {}),
      leadId: leadId || null,
      initiativeId: initiativeId || null,
      initiativeIds: formData.getAll("initiativeIds").map(String),
      startDate: startRaw ? new Date(startRaw) : null,
      targetDate: targetRaw ? new Date(targetRaw) : null,
    });

    redirect(`/t/${teamSlug}/projects/${created.id}`);
  }

  const directoryItems: ProjectDirectoryItem[] = projects.map((project) => {
    const stats = countsByProject.get(project.id);

    return {
      id: project.id,
      name: project.name,
      summary: project.summary,
      status: project.status,
      customStatus: project.customStatus
        ? {
            id: project.customStatus.id,
            name: project.customStatus.name,
            color: project.customStatus.color,
            type: project.customStatus.type,
          }
        : null,
      startDate: project.startDate ? project.startDate.toISOString() : null,
      targetDate: project.targetDate ? project.targetDate.toISOString() : null,
      updatedAt: project.updatedAt.toISOString(),
      lead: project.lead,
      initiative: project.initiative,
      milestoneCount: project.milestones.length,
      issueCount: stats?.total ?? project._count.issues,
      doneCount: stats?.done ?? 0,
    };
  });

  const memberOptions = members.map((member) => ({
    id: member.user.id,
    label: member.user.name ?? member.user.email,
  }));

  const initiativeOptions = initiatives.map((initiative) => ({
    id: initiative.id,
    label: initiative.name,
  }));

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        actions={
          <>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/initiatives`}
            >
              Initiatives →
            </NextLink>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/roadmap`}
            >
              Roadmap →
            </NextLink>
          </>
        }
        description="Plan deliverables, track milestones, and monitor project progress."
        title="Projects"
        titleAdornment={
          projects.length > 0 ? (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {projects.length}
            </span>
          ) : null
        }
      />

      <ProjectsDirectoryClient
        canCreate={canCreate}
        createAction={createProject}
        initiatives={initiativeOptions}
        members={memberOptions}
        projectStates={projectStates.map((s) => ({ id: s.id, label: s.name }))}
        projects={directoryItems}
        teamSlug={teamSlug}
        todayIso={new Date().toISOString().slice(0, 10)}
      />
    </div>
  );
}
