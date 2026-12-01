import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import { ArchiveBoxIcon, ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import NextLink from "next/link";

import { BoardView } from "@/components/board-view";
import { CreateIssueForm } from "@/components/create-issue-form";
import {
  IssueFiltersForm,
  SaveViewForm,
} from "@/components/issue-filters-form";
import { EmptyState } from "@/components/empty-state";
import { FilterBuilder } from "@/components/filter-builder";
import { IssuesDisplayMenu } from "@/components/issues-display-menu";
import { IssuesLayoutToggle } from "@/components/issues-layout-toggle";
import { parseGroupBy, parseSortBy } from "@/lib/list-display";
import { IssuesListClient } from "@/components/issues-list-client";
import { ViewToolbar } from "@/components/page-header";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { requireTeamBySlug } from "@/lib/rbac";
import * as issuesService from "@/lib/services/issues";
import * as cyclesService from "@/lib/services/cycles";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";
import * as viewsService from "@/lib/services/views";
import { statusToWorkflowKey } from "@/lib/labels";
import { getWorkflow } from "@/lib/services/workflow";
import { TYPE_COLORS, TYPE_TO_STATUS } from "@/lib/workflow";
import { listTemplates } from "@/lib/services/surface";
import { type Filter } from "@/lib/issue-filter";
import { serverTranslator } from "@/lib/server-locale";
import { parseIssueQuery } from "@/lib/issue-query";

export default async function IssuesPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{
    status?: string;
    priority?: string;
    cycleId?: string;
    search?: string;
    assignee?: string;
    layout?: string;
    view?: string;
    group?: string;
    workflowStatusId?: string;
    labelGroup?: string;
    archived?: string;
    filter?: string;
    listGroup?: string;
    listSort?: string;
  }>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const { team, user, membership } = teamCtx;
  const isGuest = membership.role === "GUEST";
  let listGroup = parseGroupBy(query.listGroup);
  let listSort = parseSortBy(query.listSort);

  // An advanced filter tree: from a saved v2 view, or from `?filter=<json>`.
  let advancedFilter: unknown = query.filter || undefined;
  let filters: {
    status?: IssueStatus;
    priority?: Priority;
    cycleId?: string;
    search?: string;
    assigneeId?: string;
    workflowStatusId?: string;
    labelGroup?: string;
  } = {
    status: (query.status || undefined) as IssueStatus | undefined,
    priority: (query.priority || undefined) as Priority | undefined,
    cycleId: query.cycleId || undefined,
    search: query.search || undefined,
    workflowStatusId: query.workflowStatusId || undefined,
    labelGroup: query.labelGroup?.trim() || undefined,
  };

  if (query.view) {
    const views = await viewsService.listViews(team.id);
    const saved = views.find((v) => v.id === query.view);

    if (saved && saved.filterJson && typeof saved.filterJson === "object") {
      const {
        listGroup: savedGroup,
        listSort: savedSort,
        ...stored
      } = saved.filterJson as Record<string, unknown>;

      // A view remembers how its list was grouped and sorted; the URL still wins.
      if (!query.listGroup) listGroup = parseGroupBy(savedGroup);
      if (!query.listSort) listSort = parseSortBy(savedSort);
      if (stored.version === 2) {
        // Advanced view: the filter tree runs through the filter engine.
        advancedFilter = stored.filter;
      } else {
        filters = { ...filters, ...(stored as typeof filters) };
      }
      if (saved.layout === "BOARD" && !query.layout) {
        redirect(`/t/${teamSlug}/issues?view=${saved.id}&layout=board`);
      }
    }
  }

  // Check the advanced filter now, so a bad `?filter=` shows a message instead of an error page.
  let filterError: string | null = null;
  let activeFilter: Filter | null = null;

  if (advancedFilter !== undefined && advancedFilter !== "") {
    try {
      activeFilter = parseIssueQuery(String(advancedFilter));
    } catch (error) {
      filterError =
        error instanceof Error ? error.message : "That filter is not valid";
      advancedFilter = undefined;
    }
  }

  if (query.assignee === "me") {
    filters.assigneeId = user.id;
  }

  const archivedView = query.archived === "true";
  // The archive is always a list: boards only show live issues.
  const isBoard = query.layout === "board" && !archivedView;
  const mine = query.assignee === "me";

  const [
    listResult,
    boardIssues,
    cycles,
    members,
    projects,
    labels,
    workflows,
    templates,
  ] = await Promise.all([
    isBoard
      ? Promise.resolve({
          issues: [] as Awaited<
            ReturnType<typeof issuesService.listIssues>
          >["issues"],
          nextCursor: undefined as string | undefined,
        })
      : issuesService.listIssues(
          team.id,
          {
            ...filters,
            archived: archivedView,
            filter: advancedFilter,
            take: 100,
          },
          { userId: user.id },
        ),
    isBoard
      ? issuesService.getBoardIssues(
          team.id,
          {
            cycleId: filters.cycleId,
            priority: filters.priority,
            search: filters.search,
            labelGroup: filters.labelGroup,
            filter: advancedFilter,
          },
          { userId: user.id },
        )
      : Promise.resolve([]),
    cyclesService.listCycles(team.id),
    membersService.listMembers(team.id),
    projectsService.listProjects(team.id),
    labelsService.listLabels(team.id),
    getWorkflow(team.id),
    listTemplates(team.id),
  ]);

  const visibleWorkflows = workflows.filter((w) => w.type !== "canceled");
  const boardColumns = visibleWorkflows.map((w) => w.key);
  const columnLabels = Object.fromEntries(
    visibleWorkflows.map((w) => [w.key, w.name]),
  );
  // A column's coarse status comes from its type alone, so custom statuses work like the
  // built-in ones (a status's key says nothing about what it means).
  const columnStatus = Object.fromEntries(
    visibleWorkflows.map((w) => [w.key, TYPE_TO_STATUS[w.type]]),
  );
  const columnWorkflowIds = Object.fromEntries(
    visibleWorkflows.map((w) => [w.key, w.id]),
  );
  const workflowById = new Map(workflows.map((w) => [w.id, w.key]));

  const projectOpts = projects.map((p) => ({ id: p.id, name: p.name }));
  const milestoneOpts = projects.flatMap((p) =>
    p.milestones.map((m) => ({ id: m.id, name: `${p.name}: ${m.name}` })),
  );
  const labelOpts = labels.map((l) => ({
    id: l.id,
    name: l.name,
    color: l.color,
    group: l.group,
  }));
  const labelGroups = [
    ...new Set(
      labels.flatMap((label) =>
        label.group?.trim() ? [label.group.trim()] : [],
      ),
    ),
  ].sort();
  const groupLabelIds = filters.labelGroup
    ? labels
        .filter((label) => label.group?.trim() === filters.labelGroup)
        .map((label) => label.id)
    : undefined;
  const cycleOpts = cycles.map((c) => ({ id: c.id, name: c.name }));
  const memberOpts = members.map((m) => m.user);

  const issues = isBoard
    ? boardIssues.filter((i) =>
        filters.assigneeId ? i.assigneeId === filters.assigneeId : true,
      )
    : listResult.issues;

  const activeCycle = cycles.find((c) => c.isActive);
  const labelById = new Map(labels.map((label) => [label.id, label]));
  // Cycle progress counts every issue in the cycle, whatever the board filter shows.
  const cycleProgress = activeCycle
    ? await prisma.issue.groupBy({
        by: ["status"],
        where: { teamId: team.id, cycleId: activeCycle.id, archivedAt: null },
        _count: { _all: true },
      })
    : [];
  const cycleTotal = cycleProgress.reduce(
    (sum, row) => sum + row._count._all,
    0,
  );
  const cycleDone =
    cycleProgress.find((row) => row.status === "DONE")?._count._all ?? 0;
  const cycleDaysLeft = activeCycle?.endDate
    ? Math.max(
        0,
        Math.ceil((activeCycle.endDate.getTime() - Date.now()) / 86_400_000),
      )
    : null;
  const title = archivedView
    ? "Archive"
    : mine
      ? "My issues"
      : isBoard
        ? "Board"
        : "Issues";
  const hasActiveFilters = Boolean(
    activeFilter ||
    query.search ||
    query.priority ||
    query.cycleId ||
    query.workflowStatusId ||
    query.status ||
    query.labelGroup ||
    query.view,
  );
  const clearFiltersHref = (() => {
    const params = new URLSearchParams();

    if (mine) params.set("assignee", "me");
    if (isBoard) params.set("layout", "board");
    if (query.group) params.set("group", query.group);
    const qs = params.toString();

    return `/t/${teamSlug}/issues${qs ? `?${qs}` : ""}`;
  })();

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <>
            <NextLink
              aria-label={archivedView ? "Back to issues" : "Archive"}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-muted/60 hover:text-foreground"
              href={
                archivedView
                  ? `/t/${teamSlug}/issues`
                  : `/t/${teamSlug}/issues?archived=true`
              }
              title={archivedView ? "Back to issues" : "Archive"}
            >
              <ArchiveBoxIcon className="size-4" />
            </NextLink>
            <a
              aria-label="Export CSV"
              className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-muted/60 hover:text-foreground"
              href={`/api/teams/${team.id}/export`}
              title="Export CSV"
            >
              <ArrowDownTrayIcon className="size-4" />
            </a>
            {archivedView || isBoard ? null : (
              <IssuesDisplayMenu groupBy={listGroup} sortBy={listSort} />
            )}
            {archivedView ? null : (
              <IssuesLayoutToggle
                group={query.group}
                layout={isBoard ? "board" : "list"}
                mine={mine}
                teamSlug={teamSlug}
              />
            )}
          </>
        }
        filters={
          <>
            <FilterBuilder
              canSave={!isGuest}
              error={filterError}
              initial={activeFilter}
              options={{
                members: memberOpts,
                projects: projectOpts,
                cycles: cycleOpts,
                milestones: milestoneOpts,
                workflows: workflows.map((w) => ({ id: w.id, name: w.name })),
                labels: labelOpts,
              }}
              teamSlug={teamSlug}
            />
            <IssueFiltersForm
              activeCycleId={activeCycle?.id}
              cycleId={query.cycleId}
              cycles={cycles.map((c) => ({ id: c.id, name: c.name }))}
              hidden={{
                assignee: mine ? "me" : undefined,
                layout: isBoard ? "board" : undefined,
                view: query.view,
                group: query.group,
              }}
              labelGroup={filters.labelGroup}
              labelGroups={labelGroups}
              priority={query.priority}
              search={query.search}
              workflowStatusId={query.workflowStatusId}
              workflows={workflows.map((workflow) => ({
                id: workflow.id,
                name: workflow.name,
              }))}
            />
            {!isGuest ? (
              <SaveViewButton
                advancedFilter={activeFilter}
                filters={{
                  status: query.status,
                  priority: query.priority,
                  cycleId: query.cycleId,
                  search: query.search,
                  workflowStatusId: query.workflowStatusId,
                  labelGroup: filters.labelGroup,
                  assigneeId: mine ? user.id : undefined,
                  listGroup: listGroup === "none" ? undefined : listGroup,
                  listSort: listSort === "manual" ? undefined : listSort,
                }}
                layout={isBoard ? "BOARD" : "LIST"}
                teamId={team.id}
                teamSlug={teamSlug}
              />
            ) : null}
          </>
        }
        title={title}
        titleAdornment={
          activeCycle ? (
            <NextLink
              className="group inline-flex shrink-0 items-center gap-2 rounded-full border border-separator bg-surface/60 py-0.5 pl-2.5 pr-2 text-[12px] leading-5 text-muted transition-colors hover:border-accent/40 hover:text-foreground"
              href={`/t/${teamSlug}/cycles/${activeCycle.id}`}
              title={`Open ${activeCycle.name}`}
            >
              <span aria-hidden className="size-1.5 rounded-full bg-accent" />
              <span className="font-medium text-foreground">
                {activeCycle.name}
              </span>
              <span
                aria-hidden
                className="h-1 w-10 overflow-hidden rounded-full bg-muted/70"
              >
                <span
                  className="block h-full rounded-full bg-accent"
                  style={{
                    width: `${cycleTotal ? Math.round((cycleDone / cycleTotal) * 100) : 0}%`,
                  }}
                />
              </span>
              <span className="tabular-nums">
                {cycleDone}/{cycleTotal}
              </span>
              {cycleDaysLeft != null ? (
                <span className="text-muted/70">
                  {cycleDaysLeft === 0
                    ? "ends today"
                    : `${cycleDaysLeft}d left`}
                </span>
              ) : null}
            </NextLink>
          ) : null
        }
      />

      {issues.length === 0 && archivedView ? (
        <EmptyState
          description="Archived issues stay here for 30 days, then are deleted for good. Restore one to bring it back."
          title="Nothing archived"
        />
      ) : issues.length === 0 ? (
        hasActiveFilters ? (
          <EmptyState
            action={
              <NextLink
                className="rounded-md bg-accent px-3 py-1.5 text-[13px] font-medium text-accent-foreground"
                href={clearFiltersHref}
              >
                Clear filters
              </NextLink>
            }
            description="Try adjusting search or filters, or clear them to see all issues."
            title={(await serverTranslator())("issues.empty")}
          />
        ) : mine ? (
          <EmptyState
            description="Issues assigned to you show up here."
            title="Nothing assigned to you"
          />
        ) : (
          <EmptyState
            action={
              !isGuest ? (
                <CreateIssueForm
                  cycles={cycleOpts}
                  estimateScale={team.estimateScale}
                  labels={labelOpts}
                  members={memberOpts}
                  milestones={milestoneOpts}
                  projects={projectOpts}
                  teamId={team.id}
                  teamSlug={teamSlug}
                  templates={templates.map((template) => ({
                    id: template.id,
                    name: template.name,
                    title: template.title,
                    description: template.description,
                    priority: template.priority,
                    estimate: template.estimate,
                  }))}
                  workflows={workflows.map((workflow) => ({
                    id: workflow.id,
                    name: workflow.name,
                  }))}
                />
              ) : undefined
            }
            description={
              isGuest
                ? "No issues are visible in this team yet."
                : "Create your first issue or import from Linear in Settings → Import."
            }
            title="No issues yet"
          />
        )
      ) : isBoard ? (
        <BoardView
          canCreate={!isGuest}
          columnColors={Object.fromEntries(
            visibleWorkflows.map((w) => [w.key, w.color ?? TYPE_COLORS[w.type]]),
          )}
          columnLabels={columnLabels}
          columnStatus={columnStatus}
          columnWorkflowIds={columnWorkflowIds}
          columns={
            query.group === "priority"
              ? ["URGENT", "HIGH", "MEDIUM", "LOW", "NONE"]
              : query.group === "project"
                ? ["none", ...projectOpts.map((project) => project.id)]
                : boardColumns.length
                  ? boardColumns
                  : (["backlog", "todo", "in_progress", "done"] as string[])
          }
          filters={{
            cycleId: filters.cycleId,
            priority: filters.priority,
            search: filters.search,
            labelIds: groupLabelIds,
          }}
          groupBy={
            query.group === "priority" || query.group === "project"
              ? query.group
              : "status"
          }
          initialIssues={issues.map((i) => ({
            ...i,
            number: i.number,
            labels:
              "labels" in i && Array.isArray(i.labels)
                ? i.labels
                    .map((row) => labelById.get(row.labelId))
                    .filter((label): label is NonNullable<typeof label> =>
                      Boolean(label),
                    )
                    .map((label) => ({
                      id: label.id,
                      name: label.name,
                      color: label.color,
                    }))
                : [],
            columnKey:
              query.group === "priority"
                ? i.priority
                : query.group === "project"
                  ? (i.projectId ?? "none")
                  : ("workflowStatusId" in i &&
                      typeof i.workflowStatusId === "string" &&
                      workflowById.get(i.workflowStatusId)) ||
                    statusToWorkflowKey(i.status),
            revision:
              "revision" in i ? (i as { revision?: number }).revision : 0,
          }))}
          readOnly={isGuest}
          slaHours={team.slaHours}
          slaWindow={{
            timezone: team.timezone,
            startHour: team.slaStartHour,
            endHour: team.slaEndHour,
            weekdays: team.slaWeekdays,
          }}
          teamId={team.id}
          teamName={team.name}
          teamSlug={teamSlug}
          workflows={workflows.map((workflow) => ({
            id: workflow.id,
            name: workflow.name,
            key: workflow.key,
          }))}
        />
      ) : (
        <IssuesListClient
          archived={archivedView}
          canBulkDelete={
            membership.role === "ADMIN" || membership.role === "OWNER"
          }
          filters={{
            status: filters.status,
            priority: filters.priority,
            cycleId: filters.cycleId,
            search: filters.search,
            labelIds: groupLabelIds,
          }}
          groupBy={listGroup}
          initialCursor={listResult.nextCursor}
          initialIssues={listResult.issues.map((issue) => ({
            createdAt: issue.createdAt.toISOString(),
            id: issue.id,
            number: issue.number,
            title: issue.title,
            description: issue.description,
            status: issue.status,
            priority: issue.priority,
            workflowStatusId: issue.workflowStatusId,
            projectId: issue.projectId,
            assignee: issue.assignee,
            cycle: issue.cycle,
            labelIds: issue.labels.map((row) => row.labelId),
          }))}
          keepServerList={
            activeFilter != null || Boolean(query.workflowStatusId)
          }
          members={memberOpts}
          projectNames={Object.fromEntries(
            projectOpts.map((project) => [project.id, project.name]),
          )}
          readOnly={isGuest}
          slaHours={team.slaHours}
          slaWindow={{
            timezone: team.timezone,
            startHour: team.slaStartHour,
            endHour: team.slaEndHour,
            weekdays: team.slaWeekdays,
          }}
          sortBy={listSort}
          teamId={team.id}
          teamName={team.name}
          teamSlug={teamSlug}
          workflows={workflows.map((workflow) => ({
            id: workflow.id,
            name: workflow.name,
            key: workflow.key,
          }))}
        />
      )}
    </div>
  );
}

function SaveViewButton({
  teamId,
  teamSlug,
  filters,
  advancedFilter = null,
  layout = "LIST",
}: {
  teamId: string;
  teamSlug: string;
  filters: Record<string, string | undefined>;
  advancedFilter?: Filter | null;
  layout?: "LIST" | "BOARD";
}) {
  async function saveView(formData: FormData) {
    "use server";
    const name = String(formData.get("name") ?? "").trim();

    if (!name) return;
    const filterJson: Record<string, unknown> = advancedFilter
      ? { version: 2, filter: advancedFilter }
      : {};

    if (!advancedFilter) {
      for (const [k, v] of Object.entries(filters)) {
        if (v) filterJson[k] = v;
      }
    }
    const session = await auth();

    await viewsService.createView(teamId, {
      name,
      filterJson,
      layout,
      pinned: true,
      shared: formData.get("shared") === "on",
      ownerId: session?.user?.id ?? null,
    });
    revalidatePath(`/t/${teamSlug}`, "layout");
  }

  return <SaveViewForm action={saveView} />;
}
