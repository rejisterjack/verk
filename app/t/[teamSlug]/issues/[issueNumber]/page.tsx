import { notFound, redirect } from "next/navigation";

import { prisma } from "@/lib/db";
import { canSeeIssue } from "@/lib/services/guest-scope";
import { IssueScheduling } from "@/components/issue-scheduling";
import { IssueNavigation } from "@/components/issue-navigation";
import { IssueMove } from "@/components/issue-move";
import { movedIssueDestination } from "@/lib/services/issue-move";
import { issueKeyFor } from "@/lib/team-key";
import { issueSchedules } from "@/lib/services/issue-schedules";
import { IssueEditor } from "@/components/issue-editor";
import { requireTeamBySlug } from "@/lib/rbac";
import { favoriteIds } from "@/lib/services/favorites";
import * as issuesService from "@/lib/services/issues";
import * as cyclesService from "@/lib/services/cycles";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";
import { getWorkflow } from "@/lib/services/workflow";

export default async function IssueDetailPage({
  params,
}: {
  params: Promise<{ teamSlug: string; issueNumber: string }>;
}) {
  const { teamSlug, issueNumber: issueNumberRaw } = await params;
  const issueNumber = Number(issueNumberRaw);

  if (!Number.isInteger(issueNumber) || issueNumber < 1 || issueNumber > 2147483647) notFound();

  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const { team, membership, user } = teamCtx;
  const issue = await issuesService.getIssueByNumber(team.id, issueNumber);

  if (!issue) {
    const destination = await movedIssueDestination(team.id, issueNumber, user.id);
    if (destination) redirect(`/t/${destination.teamSlug}/issues/${destination.number}`);
    notFound();
  }
  if (!(await canSeeIssue(team.id, user.id, issue))) notFound();

  const starred = await favoriteIds(user.id, team.id, "issue");
  const [cycles, members, projects, labels, workflows, neighbors, schedules] =
    await Promise.all([
      cyclesService.listCycles(team.id),
      membersService.listMembers(team.id),
      projectsService.listProjects(team.id, user.id),
      labelsService.listLabels(team.id),
      getWorkflow(team.id),
      issuesService.issueNeighbors(
        team.id,
        user.id,
        membership,
        issue.number,
        !!issue.archivedAt,
      ),
      membership.role === "GUEST" || issue.archivedAt
        ? null
        : issueSchedules(team.id, user.id, issue.id),
    ]);
  // The issue's project phases feed the phase selector (empty when unplanned).
  const phases = issue.projectId
    ? await prisma.projectPhase.findMany({
        where: { projectId: issue.projectId, teamId: team.id },
        orderBy: { position: "asc" },
        select: { id: true, name: true },
      })
    : [];

  const isGuest = membership.role === "GUEST";
  const destinations = isGuest || issue.archivedAt ? [] : await prisma.team.findMany({
    where: {
      id: { not: team.id }, workspaceId: team.workspaceId,
      memberships: { some: { userId: user.id, role: { not: "GUEST" } } },
    },
    select: { id: true, name: true },
    orderBy: [{ name: "asc" }, { id: "asc" }],
  });
  const canDelete =
    !isGuest &&
    (membership.role === "ADMIN" ||
      membership.role === "OWNER" ||
      issue.creatorId === user.id);

  return (
    <>
      <IssueNavigation
        identifier={issueKeyFor(team, issue.number)}
        issueNumber={issue.number}
        project={issue.project}
        teamName={team.name}
        teamSlug={teamSlug}
        title={issue.title}
        {...neighbors}
      />
      <IssueMove teamId={team.id} issueId={issue.id} targets={destinations} />
      {schedules && (
        <IssueScheduling
          issueId={issue.id}
          schedules={schedules}
          teamSlug={teamSlug}
        />
      )}
      <IssueEditor
        archived={Boolean(issue.archivedAt)}
        canDelete={canDelete}
        createdAt={issue.createdAt.toISOString()}
        createdBy={
          issue.externalCreator ?? issue.creator.name ?? issue.creator.email
        }
        currentUserId={user.id}
        cycles={cycles.map((c) => ({ id: c.id, name: c.name }))}
        estimateScale={team.estimateScale}
        favorite={starred.has(issue.id)}
        githubRepo={team.githubRepo}
        initialIssue={{
          id: issue.id,
          number: issue.number,
          title: issue.title,
          description: issue.description,
          status: issue.status,
          priority: issue.priority,
          estimate: issue.estimate,
          dueDate: issue.dueDate?.toISOString() ?? null,
          startDate: issue.startDate?.toISOString() ?? null,
          assigneeId: issue.assigneeId,
          cycleId: issue.cycleId,
          projectId: issue.projectId,
          milestoneId: issue.milestoneId,
          workflowStatusId: issue.workflowStatusId,
          revision: issue.revision,
        }}
        initialLabelIds={issue.labels.map((l) => l.labelId)}
        issueNumber={issue.number}
        labels={[
          ...labels,
          ...issue.labels.flatMap(({ label }) =>
            label.retiredAt
              ? [{ ...label, name: label.name + " (retired)" }]
              : [],
          ),
        ].map((l) => ({
          id: l.id,
          name: l.name,
          color: l.color,
          group: l.group,
        }))}
        members={members.map((m) => m.user)}
        milestones={projects.flatMap((p) =>
          p.milestones.map((m) => ({ id: m.id, name: `${p.name}: ${m.name}` })),
        )}
        phases={phases}
        projects={projects.map((p) => ({ id: p.id, name: p.name }))}
        readOnly={isGuest}
        slaHours={team.slaHours}
        slaWindow={{
          timezone: team.timezone,
          startHour: team.slaStartHour,
          endHour: team.slaEndHour,
          weekdays: team.slaWeekdays,
        }}
        teamId={team.id}
        teamSlug={teamSlug}
        workflows={workflows.map((workflow) => ({
          id: workflow.id,
          name: workflow.name,
          key: workflow.key,
        }))}
      />
    </>
  );
}
