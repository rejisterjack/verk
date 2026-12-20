import { archivedPlanningRecords } from "@/lib/services/planning-archive";
import { PlanningArchiveButton } from "@/components/planning-archive-button";
import type { IssueStatus, Priority } from "@/lib/generated/prisma/client";

import { ArchiveBoxIcon, ArrowDownTrayIcon } from "@heroicons/react/24/outline";
import { revalidatePath } from "next/cache";
import { notFound, redirect } from "next/navigation";
import NextLink from "next/link";

import { ArchiveTabs } from "@/components/archive-tabs";
import { BoardDisplayMenu } from "@/components/board-display-menu";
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
import { IssuesTabs } from "@/components/issues-tabs";
import { parseIssueTab, statusForTab } from "@/lib/issue-tabs";
import {
  buildBoardColumns,
  parseBoardGroupBy,
  parseBoardSortBy,
  resolveIssueColumnKey,
} from "@/lib/board-columns";
import {
  parseGroupBy,
  parseHiddenProperties,
  parseSortBy,
  parseSubGroup,
} from "@/lib/list-display";
import { IssuesListClient } from "@/components/issues-list-client";
import { IssuesTableView } from "@/components/issues-table-view";
import { RecentlyDeletedList } from "@/components/recently-deleted-list";
import { TimelineChart } from "@/components/timeline-chart";
import { addDays, visibleRange } from "@/lib/timeline";
import { ViewToolbar } from "@/components/page-header";
import { deletedAgo, parseArchiveView } from "@/lib/archives";
import { prisma } from "@/lib/db";
import { estimateOptions, normalizeScale } from "@/lib/estimate-points";
import { requireTeamBySlug } from "@/lib/rbac";
import * as issuesService from "@/lib/services/issues";
import * as cyclesService from "@/lib/services/cycles";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";
import * as viewsService from "@/lib/services/views";
import { effectivePreferences } from "@/lib/services/preferences";
import { getWorkflow } from "@/lib/services/workflow";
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
    boardSort?: string;
    workflowStatusId?: string;
    labelGroup?: string;
    archived?: string;
    filter?: string;
    listGroup?: string;
    listSort?: string;
    listSub?: string;
    listHide?: string;
    assigneeId?: string;
    projectId?: string;
    tab?: string;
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
  const archiveView = parseArchiveView(query.archived);
  if (archiveView === "projects" || archiveView === "cycles") {
    if (isGuest) notFound();
    const kind = archiveView === "cycles" ? "cycle" : "project";
    const rows = await archivedPlanningRecords(team.id, kind, membership.role);
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ViewToolbar
          title={`Archived ${archiveView}`}
          actions={<ArchiveTabs current={archiveView} teamSlug={teamSlug} />}
        />
        <div className="min-h-0 flex-1 overflow-auto p-4">
          <p className="mb-4 text-[13px] text-muted">
            Archived {archiveView} keep their linked issues.{" "}
            {kind === "cycle" && "Restored cycles remain inactive."}
          </p>
          {!rows.length ? (
            <p className="py-8 text-center text-[14px] text-muted">
              No archived {archiveView}
            </p>
          ) : (
            <ul className="divide-y divide-separator rounded-lg border border-separator bg-surface">
              {rows.map((row) => (
                <li
                  key={row.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <div className="min-w-0">
                    <NextLink
                      href={`/t/${teamSlug}/${archiveView}/${row.id}`}
                      className="break-words text-[14px] font-medium text-foreground hover:underline"
                    >
                      {row.name}
                    </NextLink>
                    <p className="text-[12px] text-muted">
                      Archived {row.archivedAt?.toISOString().slice(0, 10)}
                    </p>
                  </div>
                  {(membership.role === "ADMIN" ||
                    membership.role === "OWNER") && (
                    <PlanningArchiveButton
                      teamId={team.id}
                      kind={kind}
                      id={row.id}
                      archived
                    />
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    );
  }
  // The workspace's display defaults (row 1.09) fill in what the link names not; a saved view
  // then fills in what it remembers, and the URL always wins.
  const preferences = query.view
    ? null
    : await effectivePreferences(team.workspaceId, user.id);
  let listGroup = parseGroupBy(query.listGroup ?? preferences?.issueGroup);
  let listSort = parseSortBy(query.listSort ?? preferences?.issueSort);
  let listSub = parseSubGroup(query.listSub, listGroup);
  const listHide = parseHiddenProperties(query.listHide);
  let boardGroup = parseBoardGroupBy(query.group);
  const boardSort = parseBoardSortBy(query.boardSort);
  // The All / Active / Backlog tab narrows the list by status. The board shows every column.
  const tab = parseIssueTab(query.tab);

  // An advanced filter tree: from a saved v2 view, or from `?filter=<json>`.
  let advancedFilter: unknown = query.filter || undefined;
  let filters: {
    status?: IssueStatus;
    priority?: Priority;
    cycleId?: string;
    search?: string;
    assigneeId?: string;
    projectId?: string;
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
    const views = await viewsService.listViews(team.id, user.id);
    const saved = views.find((v) => v.id === query.view);

    if (!saved) notFound();
    if (saved.filterJson && typeof saved.filterJson === "object") {
      const {
        listGroup: savedGroup,
        listSub: savedSub,
        listSort: savedSort,
        ...stored
      } = saved.filterJson as Record<string, unknown>;

      // A view remembers how its list was grouped and sorted; the URL still wins.
      if (!query.listGroup) listGroup = parseGroupBy(savedGroup);
      if (!query.listSub) listSub = parseSubGroup(savedSub, listGroup);
      if (!query.group) boardGroup = parseBoardGroupBy(savedGroup);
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
  } else if (query.assigneeId) {
    filters.assigneeId = query.assigneeId;
  }
  if (query.projectId) filters.projectId = query.projectId;

  // The team's archives hold two views (G01): the issues it archived, which stay until somebody
  // deletes them, and the ones it deleted and can still take back for a while. Both are plain
  // lists: boards only show live issues.
  const archivedView = archiveView === "archived";
  const deletedView = archiveView === "deleted";
  const layout = query.layout ?? preferences?.issueLayout ?? "list";
  const isBoard = layout === "board" && !archiveView;
  const isTable = layout === "table" && !archiveView;
  const isTimeline = layout === "timeline" && !archiveView;
  const mine = query.assignee === "me";
  const listStatus =
    isBoard || archivedView
      ? filters.status
      : statusForTab(tab, filters.status);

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
    isBoard || deletedView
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
            status: listStatus,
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

  // Deleted issues are read here once, with the date already put into words so the browser
  // renders the same sentence the server did. A restore goes through the API and refreshes.
  const deletedIssues =
    deletedView && !isGuest
      ? (
          await issuesService.listDeletedIssues(
            team.id,
            membership.role,
            new Date(),
            user.id,
          )
        ).map((item) => ({
          ...item,
          deletedAt: item.deletedAt.toISOString(),
          deletedAgo: deletedAgo(item.deletedAt),
        }))
      : [];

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
  const boardColumnMeta = buildBoardColumns({
    groupBy: boardGroup,
    workflows,
    projects: projectOpts,
    members: memberOpts,
  });

  const issues = isBoard
    ? boardIssues.filter((i) => {
        if (filters.assigneeId && i.assigneeId !== filters.assigneeId) {
          return false;
        }
        if (
          filters.workflowStatusId &&
          i.workflowStatusId !== filters.workflowStatusId
        ) {
          return false;
        }

        return true;
      })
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
  const title = deletedView
    ? "Recently deleted"
    : archivedView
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
    query.assigneeId ||
    query.projectId ||
    query.view ||
    (!isBoard && !archivedView && tab !== "all"),
  );
  const clearFiltersHref = (() => {
    const params = new URLSearchParams();

    if (mine) params.set("assignee", "me");
    if (isBoard) params.set("layout", "board");
    if (query.group) params.set("group", query.group);
    if (query.boardSort) params.set("boardSort", query.boardSort);
    const qs = params.toString();

    return `/t/${teamSlug}/issues${qs ? `?${qs}` : ""}`;
  })();

  return (
    <div
      className={
        isBoard || deletedView || issues.length > 0
          ? "flex h-full min-h-0 flex-col overflow-hidden"
          : "flex min-h-full flex-col"
      }
    >
      <ViewToolbar
        actions={
          <>
            <NextLink
              aria-label={archiveView ? "Back to issues" : "Archive"}
              className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-default hover:text-foreground"
              href={
                archiveView
                  ? `/t/${teamSlug}/issues`
                  : `/t/${teamSlug}/issues?archived=true`
              }
              title={archiveView ? "Back to issues" : "Archive"}
            >
              <ArchiveBoxIcon className="size-4" />
            </NextLink>
            {archiveView ? (
              <ArchiveTabs
                current={archiveView}
                teamSlug={teamSlug}
                planning={!isGuest}
              />
            ) : null}
            {deletedView ? null : (
              <a
                aria-label="Export CSV"
                className="inline-flex size-7 items-center justify-center rounded-md text-muted transition-colors hover:bg-default hover:text-foreground"
                href={`/api/teams/${team.id}/export`}
                title="Export CSV"
              >
                <ArrowDownTrayIcon className="size-4" />
              </a>
            )}
            {archivedView ? null : (
              <IssuesLayoutToggle
                layout={
                  isBoard
                    ? "board"
                    : isTable
                      ? "table"
                      : isTimeline
                        ? "timeline"
                        : "list"
                }
                mine={mine}
                teamSlug={teamSlug}
              />
            )}
          </>
        }
        filters={
          deletedView ? undefined : (
            <>
              {archivedView || isBoard ? null : (
                <IssuesTabs teamSlug={teamSlug} />
              )}
              <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-1.5">
                <IssueFiltersForm
                  activeCycleId={activeCycle?.id}
                  assigneeId={query.assigneeId}
                  clearHref={clearFiltersHref}
                  cycleId={query.cycleId}
                  cycles={cycles.map((c) => ({ id: c.id, name: c.name }))}
                  hasActiveFilters={hasActiveFilters}
                  hidden={{
                    assignee: mine ? "me" : undefined,
                    layout: isBoard ? "board" : undefined,
                    view: query.view,
                    group: query.group,
                    boardSort: query.boardSort,
                  }}
                  labelGroup={filters.labelGroup}
                  labelGroups={labelGroups}
                  memberOptions={members.map((m) => ({
                    id: m.user.id,
                    label: m.user.name ?? m.user.email,
                  }))}
                  priority={query.priority}
                  projectId={query.projectId}
                  projectOptions={projectOpts.map((project) => ({
                    id: project.id,
                    label: project.name,
                  }))}
                  search={query.search}
                  workflowStatusId={query.workflowStatusId}
                  workflows={workflows.map((workflow) => ({
                    id: workflow.id,
                    name: workflow.name,
                  }))}
                />
                <FilterBuilder
                  canSave={!isGuest}
                  error={filterError}
                  initial={activeFilter}
                  options={{
                    members: memberOpts,
                    projects: projectOpts,
                    cycles: cycleOpts,
                    milestones: milestoneOpts,
                    workflows: workflows.map((w) => ({
                      id: w.id,
                      name: w.name,
                    })),
                    labels: labelOpts,
                  }}
                  teamSlug={teamSlug}
                />
                {archivedView ? null : isBoard ? (
                  <BoardDisplayMenu
                    groupBy={boardGroup}
                    sortBy={boardSort}
                    teamId={team.id}
                  />
                ) : (
                  <IssuesDisplayMenu
                    groupBy={listGroup}
                    hiddenProps={listHide}
                    sortBy={listSort}
                    subGroupBy={listSub}
                  />
                )}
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
              </div>
            </>
          )
        }
        title={title}
        titleAdornment={
          activeCycle ? (
            <NextLink
              className="group inline-flex min-w-0 max-w-full items-center gap-2 rounded-full border border-separator bg-surface/70 py-0.5 pl-2.5 pr-2.5 text-[12px] leading-5 text-muted transition-colors hover:border-accent/40 hover:text-foreground"
              href={`/t/${teamSlug}/cycles/${activeCycle.id}`}
              title={`Open ${activeCycle.name}`}
            >
              <span
                aria-hidden
                className="size-1.5 shrink-0 rounded-full bg-accent"
              />
              <span className="max-w-[9rem] truncate font-medium text-foreground sm:max-w-none">
                {activeCycle.name}
              </span>
              <span
                aria-hidden
                className="h-1.5 w-11 overflow-hidden rounded-full bg-separator/85"
              >
                <span
                  className="block h-full rounded-full bg-accent transition-[width]"
                  style={{
                    width: `${cycleTotal ? Math.round((cycleDone / cycleTotal) * 100) : 0}%`,
                  }}
                />
              </span>
              <span className="font-medium tabular-nums text-foreground/80">
                {cycleDone}/{cycleTotal}
              </span>
              {cycleDaysLeft != null ? (
                <span className="text-muted">
                  {cycleDaysLeft === 0
                    ? "ends today"
                    : `${cycleDaysLeft}d left`}
                </span>
              ) : null}
            </NextLink>
          ) : null
        }
      />

      {deletedView ? (
        isGuest ? (
          <div className="p-4">
            <EmptyState
              description="Guests do not see the issues this team deleted."
              title="Nothing to show"
            />
          </div>
        ) : (
          <RecentlyDeletedList
            canRestoreAll={
              membership.role === "ADMIN" || membership.role === "OWNER"
            }
            initialItems={deletedIssues}
            recoveryDays={issuesService.DELETED_RETENTION_DAYS}
            teamId={team.id}
            teamKey={team.key}
            teamSlug={teamSlug}
            userId={user.id}
          />
        )
      ) : issues.length === 0 && archivedView ? (
        <EmptyState
          description="An archived issue is kept here, with its number and its history, until somebody deletes it. Restore one to bring it back to your issues."
          title="Nothing archived"
        />
      ) : issues.length === 0 && !(isBoard && hasActiveFilters) ? (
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
                    labelIds: template.labelIds,
                  }))}
                  workflows={workflows.map((workflow) => ({
                    id: workflow.id,
                    name: workflow.name,
                    isDefault: workflow.isDefault,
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
          clearFiltersHref={hasActiveFilters ? clearFiltersHref : undefined}
          columnAvatars={boardColumnMeta.columnAvatars}
          columnColors={boardColumnMeta.columnColors}
          columnLabels={boardColumnMeta.columnLabels}
          columnStatus={boardColumnMeta.columnStatus}
          columnWorkflowIds={boardColumnMeta.columnWorkflowIds}
          columns={boardColumnMeta.columns}
          filters={{
            cycleId: filters.cycleId,
            priority: filters.priority,
            search: filters.search,
            labelIds: groupLabelIds,
            workflowStatusId: filters.workflowStatusId,
          }}
          groupBy={boardGroup}
          initialIssues={boardIssues
            .filter((i) => {
              if (filters.assigneeId && i.assigneeId !== filters.assigneeId) {
                return false;
              }
              if (
                filters.workflowStatusId &&
                i.workflowStatusId !== filters.workflowStatusId
              ) {
                return false;
              }

              return true;
            })
            .map((i) => ({
              ...i,
              number: i.number,
              createdAt: i.createdAt,
              dueDate: i.dueDate,
              estimate: i.estimate,
              projectName: i.project?.name ?? null,
              subIssueTotal: i.children.length,
              subIssueDone: i.children.filter((c) => c.status === "DONE")
                .length,
              commentCount: i._count.comments,
              labels: i.labels
                .map((row) => labelById.get(row.labelId))
                .filter((label): label is NonNullable<typeof label> =>
                  Boolean(label),
                )
                .map((label) => ({
                  id: label.id,
                  name: label.name,
                  color: label.color,
                })),
              columnKey: resolveIssueColumnKey(i, boardGroup, workflowById),
              revision: i.revision,
            }))}
          members={memberOpts}
          readOnly={isGuest}
          slaHours={team.slaHours}
          slaWindow={{
            timezone: team.timezone,
            startHour: team.slaStartHour,
            endHour: team.slaEndHour,
            weekdays: team.slaWeekdays,
          }}
          sortBy={boardSort}
          teamId={team.id}
          teamName={team.name}
          teamSlug={teamSlug}
          workflows={workflows.map((workflow) => ({
            id: workflow.id,
            name: workflow.name,
            key: workflow.key,
          }))}
        />
      ) : isTimeline ? (
        <div className="px-4 py-4 md:px-6">
          <TimelineChart
            range={visibleRange("quarter")}
            sections={[
              {
                key: "issues",
                title: "Issues with dates",
                rows: listResult.issues
                  .filter((issue) => issue.dueDate || issue.startDate)
                  .map((issue) => {
                    const end = issue.dueDate ?? issue.startDate!;
                    const start = issue.startDate ?? addDays(end, -7);
                    const done =
                      issue.status === "DONE" || issue.status === "CANCELLED";

                    return {
                      id: issue.id,
                      label: issue.title,
                      sublabel: `${issue.number != null ? `#${issue.number}` : ""}`,
                      href: `/t/${teamSlug}/issues/${issue.number}`,
                      start,
                      end,
                      tone: done
                        ? ("done" as const)
                        : issue.status === "IN_PROGRESS"
                          ? ("active" as const)
                          : end < new Date()
                            ? ("off" as const)
                            : ("planned" as const),
                    };
                  }),
              },
            ]}
            teamSlug={teamSlug}
            zoom="quarter"
          />
          {(() => {
            const undated = listResult.issues.filter(
              (issue) => !issue.dueDate && !issue.startDate,
            ).length;

            return undated > 0 ? (
              <p className="mt-3 text-[12px] text-muted">
                {undated} issue{undated === 1 ? " has" : "s have"} no start or
                due date and {undated === 1 ? "is" : "are"} not on the timeline.
                Set a due date on an issue to place it here.
              </p>
            ) : null;
          })()}
        </div>
      ) : isTable ? (
        <IssuesTableView
          issues={listResult.issues.map((issue) => ({
            id: issue.id,
            assigneeId: issue.assigneeId,
            number: issue.number,
            title: issue.title,
            status: issue.status,
            priority: issue.priority,
            estimate: issue.estimate,
            dueDate: issue.dueDate ? issue.dueDate.toISOString() : null,
            createdAt: issue.createdAt.toISOString(),
            projectName: issue.project?.name ?? null,
            cycleName: issue.cycle?.name ?? null,
            assigneeName: issue.assignee
              ? (issue.assignee.name ?? issue.assignee.email)
              : null,
            labels: issue.labels.map((row) => ({
              id: row.label.id,
              name: row.label.name,
            })),
          }))}
          members={members.map((m) => ({
            id: m.user.id,
            label: m.user.name ?? m.user.email,
          }))}
          readOnly={isGuest}
          teamId={team.id}
          teamSlug={teamSlug}
        />
      ) : (
        <IssuesListClient
          archived={archivedView}
          canBulkDelete={
            membership.role === "ADMIN" || membership.role === "OWNER"
          }
          cycles={cycles.map((cycle) => ({ id: cycle.id, name: cycle.name }))}
          estimates={estimateOptions(normalizeScale(team.estimateScale))}
          filters={{
            status: listStatus,
            priority: filters.priority,
            cycleId: filters.cycleId,
            search: filters.search,
            labelIds: groupLabelIds,
          }}
          groupBy={listGroup}
          hiddenProps={listHide}
          initialCursor={listResult.nextCursor}
          initialIssues={listResult.issues.map((issue) => ({
            createdAt: issue.createdAt.toISOString(),
            dueDate: issue.dueDate ? issue.dueDate.toISOString() : null,
            estimate: issue.estimate,
            id: issue.id,
            number: issue.number,
            title: issue.title,
            description: issue.description,
            status: issue.status,
            priority: issue.priority,
            workflowStatusId: issue.workflowStatusId,
            projectId: issue.projectId,
            projectName: issue.project?.name ?? null,
            assignee: issue.assignee,
            cycle: issue.cycle,
            labelIds: issue.labels.map((row) => row.labelId),
            labels: issue.labels.map((row) => ({
              id: row.label.id,
              name: row.label.name,
              color: row.label.color,
            })),
          }))}
          keepServerList={
            activeFilter != null ||
            Boolean(query.workflowStatusId) ||
            Boolean(query.projectId) ||
            Boolean(query.assigneeId) ||
            Boolean(filters.labelGroup)
          }
          labelOptions={labels.map((label) => ({
            id: label.id,
            name: label.name,
          }))}
          members={memberOpts}
          projectNames={Object.fromEntries(
            projectOpts.map((project) => [project.id, project.name]),
          )}
          projects={projectOpts}
          readOnly={isGuest}
          slaHours={team.slaHours}
          slaWindow={{
            timezone: team.timezone,
            startHour: team.slaStartHour,
            endHour: team.slaEndHour,
            weekdays: team.slaWeekdays,
          }}
          sortBy={listSort}
          subGroupBy={listSub}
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
    const actor = await requireTeamBySlug(teamSlug, "MEMBER");
    if (actor.team.id !== teamId) notFound();

    await viewsService.createView(
      teamId,
      {
        name,
        filterJson,
        layout,
        pinned: true,
        shared: formData.get("shared") === "on",
      },
      actor.user.id,
    );
    revalidatePath(`/t/${teamSlug}`, "layout");
  }

  return <SaveViewForm action={saveView} />;
}
