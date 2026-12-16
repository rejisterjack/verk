import NextLink from "next/link";
import { notFound, redirect } from "next/navigation";

import { ViewToolbar } from "@/components/page-header";
import { SubmitButton } from "@/components/submit-button";
import { Input, Label, TextField } from "@/components/ui/form-controls";
import { SelectField } from "@/components/ui/select-field";
import { PRIORITY_LABELS, STATUS_LABELS } from "@/lib/labels";
import { requireTeamBySlug } from "@/lib/rbac";
import * as cyclesService from "@/lib/services/cycles";
import { flowReport } from "@/lib/services/flow-report";
import * as labelsService from "@/lib/services/labels";
import * as membersService from "@/lib/services/members";
import * as projectsService from "@/lib/services/projects";
import {
  insightCounts,
  listSavedInsights,
  saveInsight,
} from "@/lib/services/surface";

type FlowDay = {
  day: string;
  counts: {
    BACKLOG: number;
    TODO: number;
    IN_PROGRESS: number;
    DONE: number;
    CANCELLED: number;
  };
};

const FLOW_SERIES = [
  {
    key: "DONE",
    label: "Done",
    fill: "var(--accent)",
    opacity: 1,
    dotClass: "bg-accent",
  },
  {
    key: "IN_PROGRESS",
    label: "In progress",
    fill: "var(--warning)",
    opacity: 0.9,
    dotClass: "bg-warning",
  },
  {
    key: "TODO",
    label: "Todo",
    fill: "var(--foreground)",
    opacity: 0.25,
    dotClass: "bg-foreground/25",
  },
  {
    key: "BACKLOG",
    label: "Backlog",
    fill: "var(--muted)",
    opacity: 0.35,
    dotClass: "bg-muted/35",
  },
  {
    key: "CANCELLED",
    label: "Canceled",
    fill: "var(--danger)",
    opacity: 0.65,
    dotClass: "bg-danger/65",
  },
] as const;

function CumulativeFlowChart({ flow }: { flow: FlowDay[] }) {
  const latest = flow[flow.length - 1];
  const totals = flow.map(
    (d) =>
      d.counts.BACKLOG +
      d.counts.TODO +
      d.counts.IN_PROGRESS +
      d.counts.DONE +
      d.counts.CANCELLED,
  );
  const maxTotal = Math.max(1, ...totals);
  const svgW = 540;
  const chartH = 136;
  const padTop = 8;
  const padBottom = 24;
  const padLeft = 28;
  const plotW = svgW - padLeft - 8;
  const step = plotW / Math.max(1, flow.length);
  const barW = Math.max(10, Math.min(24, step - 8));

  return (
    <div className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold text-foreground">
            Cumulative flow
          </h2>
          <p className="text-[11px] text-muted">
            Daily status distribution over the last {flow.length} days
          </p>
        </div>
        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
          14 days
        </span>
      </div>

      <div className="mb-3 flex flex-wrap gap-x-3.5 gap-y-1.5 text-[11px] text-muted">
        {FLOW_SERIES.map((series) => (
          <span key={series.key} className="inline-flex items-center gap-1.5">
            <span
              className={`inline-block size-2 rounded-full ${series.dotClass}`}
            />
            <span>{series.label}</span>
            {latest ? (
              <span className="font-medium tabular-nums text-foreground">
                {latest.counts[series.key]}
              </span>
            ) : null}
          </span>
        ))}
      </div>

      <svg
        aria-label="14-day cumulative flow chart"
        className="h-auto w-full"
        role="img"
        viewBox={`0 0 ${svgW} ${padTop + chartH + padBottom}`}
      >
        {(maxTotal >= 2 ? [0, 0.5, 1] : [0, 1]).map((ratio) => {
          const y = padTop + chartH * (1 - ratio);
          const tickVal = Math.round(maxTotal * ratio);

          return (
            <g key={ratio}>
              <line
                stroke="var(--separator)"
                strokeDasharray={ratio === 0 ? undefined : "3 3"}
                strokeWidth={1}
                x1={padLeft}
                x2={svgW - 4}
                y1={y}
                y2={y}
              />
              <text
                className="fill-muted text-[11px]"
                dominantBaseline="middle"
                textAnchor="end"
                x={padLeft - 6}
                y={y}
              >
                {tickVal}
              </text>
            </g>
          );
        })}

        {flow.map((day, idx) => {
          const x = padLeft + idx * step + (step - barW) / 2;
          let currentY = padTop + chartH;
          const showLabel =
            idx === 0 ||
            idx === Math.floor(flow.length / 2) ||
            idx === flow.length - 1;
          const tip = `${day.day} — Done: ${day.counts.DONE}, In progress: ${day.counts.IN_PROGRESS}, Todo: ${day.counts.TODO}, Backlog: ${day.counts.BACKLOG}, Canceled: ${day.counts.CANCELLED}`;

          return (
            <g key={day.day}>
              <title>{tip}</title>
              {FLOW_SERIES.map((series) => {
                const count = day.counts[series.key];

                if (count <= 0) return null;
                const h = Math.max(1.5, (count / maxTotal) * chartH);

                currentY -= h;

                return (
                  <rect
                    key={series.key}
                    fill={series.fill}
                    fillOpacity={series.opacity}
                    height={h}
                    rx={1.5}
                    width={barW}
                    x={x}
                    y={currentY}
                  />
                );
              })}
              {showLabel ? (
                <text
                  className="fill-muted text-[11px]"
                  textAnchor="middle"
                  x={x + barW / 2}
                  y={padTop + chartH + 15}
                >
                  {day.day.slice(5)}
                </text>
              ) : null}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function WeeklyThroughputChart({
  weekly,
}: {
  weekly: { label: string; created: number; done: number }[];
}) {
  const max = Math.max(
    1,
    ...weekly.flatMap((week) => [week.created, week.done]),
  );
  const svgW = 540;
  const chartH = 136;
  const padTop = 8;
  const padBottom = 24;
  const padLeft = 28;
  const plotW = svgW - padLeft - 8;
  const step = plotW / Math.max(1, weekly.length);
  const pairGap = 4;
  const barW = Math.max(8, Math.min(18, (step - 16) / 2));

  return (
    <div className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-[13px] font-semibold text-foreground">
            Weekly throughput
          </h2>
          <p className="text-[11px] text-muted">
            Created vs. completed issues per week
          </p>
        </div>
        <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] text-muted">
          8 weeks
        </span>
      </div>

      <div className="mb-3 flex items-center gap-4 text-[11px] text-muted">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-accent" />
          Created
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block size-2 rounded-full bg-accent/40" />
          Completed
        </span>
      </div>

      <svg
        aria-label="Weekly created and completed issue counts"
        className="h-auto w-full"
        role="img"
        viewBox={`0 0 ${svgW} ${padTop + chartH + padBottom}`}
      >
        {(max >= 2 ? [0, 0.5, 1] : [0, 1]).map((ratio) => {
          const y = padTop + chartH * (1 - ratio);
          const tickVal = Math.round(max * ratio);

          return (
            <g key={ratio}>
              <line
                stroke="var(--separator)"
                strokeDasharray={ratio === 0 ? undefined : "3 3"}
                strokeWidth={1}
                x1={padLeft}
                x2={svgW - 4}
                y1={y}
                y2={y}
              />
              <text
                className="fill-muted text-[11px]"
                dominantBaseline="middle"
                textAnchor="end"
                x={padLeft - 6}
                y={y}
              >
                {tickVal}
              </text>
            </g>
          );
        })}

        {weekly.map((week, idx) => {
          const pairW = barW * 2 + pairGap;
          const x = padLeft + idx * step + (step - pairW) / 2;
          const createdH =
            week.created > 0 ? Math.max(2, (week.created / max) * chartH) : 0;
          const doneH =
            week.done > 0 ? Math.max(2, (week.done / max) * chartH) : 0;

          return (
            <g key={week.label}>
              <title>
                {`${week.label}: ${week.created} created, ${week.done} completed`}
              </title>
              <rect
                fill="var(--accent)"
                height={createdH}
                rx={2}
                width={barW}
                x={x}
                y={padTop + chartH - createdH}
              />
              <rect
                fill="var(--accent)"
                fillOpacity={0.38}
                height={doneH}
                rx={2}
                width={barW}
                x={x + barW + pairGap}
                y={padTop + chartH - doneH}
              />
              <text
                className="fill-muted text-[11px]"
                textAnchor="middle"
                x={x + pairW / 2}
                y={padTop + chartH + 15}
              >
                {week.label}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

const compactDateInput =
  "!h-7 !min-h-7 !px-2.5 !py-0 !text-[12px] leading-none";

export default async function InsightsPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { teamSlug } = await params;
  const query = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const pick = (key: string) => {
    const value = query[key];

    return typeof value === "string" && value ? value : undefined;
  };
  const filter = {
    status: pick("status"),
    priority: pick("priority"),
    assigneeId: pick("assigneeId"),
    projectId: pick("projectId"),
    cycleId: pick("cycleId"),
    labelId: pick("labelId"),
    from: pick("from"),
    to: pick("to"),
    group: pick("group"),
  };
  const hasActiveFilter = Boolean(
    filter.status ||
    filter.priority ||
    filter.assigneeId ||
    filter.projectId ||
    filter.cycleId ||
    filter.labelId ||
    filter.from ||
    filter.to ||
    (filter.group && filter.group !== "assignee"),
  );
  const teamId = teamCtx.team.id;
  const canEdit = teamCtx.membership.role !== "GUEST";

  const [stats, members, projects, cycles, labels, saved, flow] =
    await Promise.all([
      insightCounts(teamId, filter),
      membersService.listMembers(teamId),
      projectsService.listProjects(teamId),
      cyclesService.listCycles(teamId),
      labelsService.listLabels(teamId),
      listSavedInsights(teamId),
      flowReport(teamId, teamCtx.user.id),
    ]);
  const cards = await Promise.all(
    saved.map(async (card) => ({
      card,
      stats: await insightCounts(
        teamId,
        (card.filterJson ?? {}) as typeof filter,
      ),
    })),
  );

  const statuses = [
    "BACKLOG",
    "TODO",
    "IN_PROGRESS",
    "DONE",
    "CANCELLED",
  ] as const;
  const priorities = ["NONE", "URGENT", "HIGH", "MEDIUM", "LOW"] as const;

  const sortedCycleTimes = flow.cycleTimes.slice().sort((a, b) => a - b);
  const medianCycleDays = sortedCycleTimes.length
    ? sortedCycleTimes[Math.floor(sortedCycleTimes.length / 2)]!
    : null;
  const completionPct =
    stats.created > 0 ? Math.round((stats.done / stats.created) * 100) : 0;
  const inProgressCount = stats.byStatus.IN_PROGRESS ?? 0;

  const activeGroup = pick("group") ?? "assignee";
  const groupTitle =
    activeGroup === "project"
      ? "By project"
      : activeGroup === "label"
        ? "By label"
        : "By assignee";

  const groupedRows = (
    activeGroup === "project"
      ? stats.byProject.map((row) => ({
          key: row.projectId ?? "none",
          label:
            projects.find((project) => project.id === row.projectId)?.name ??
            "No project",
          count: row.count,
        }))
      : activeGroup === "label"
        ? stats.byLabel.map((row) => ({
            key: row.labelId,
            label:
              labels.find((label) => label.id === row.labelId)?.name ?? "Label",
            count: row.count,
          }))
        : stats.byAssignee.map((row) => ({
            key: row.assigneeId ?? "none",
            label:
              members.find((member) => member.user.id === row.assigneeId)?.user
                .name ?? "Unassigned",
            count: row.count,
          }))
  ).sort((a, b) => b.count - a.count);

  const maxGroupedCount = Math.max(1, ...groupedRows.map((r) => r.count));
  const statusRows = statuses.map((status) => ({
    key: status,
    label: STATUS_LABELS[status],
    count: stats.byStatus[status] ?? 0,
  }));
  const maxStatusCount = Math.max(1, ...statusRows.map((r) => r.count));

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <NextLink
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/t/${teamSlug}/insights/builder`}
          >
            Open builder →
          </NextLink>
        }
        description={`Created ${stats.created} · Completed ${stats.done}`}
        title="Insights"
      />

      <div className="mx-auto w-full max-w-6xl space-y-6 px-4 py-6 md:px-6">
        {/* KPI summary cards */}
        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div className="rounded-xl border border-separator bg-overlay px-4 py-3.5 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Total issues
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
              {stats.created}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">
              In selected filter range
            </p>
          </div>

          <div className="rounded-xl border border-separator bg-overlay px-4 py-3.5 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Completed
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
              {stats.done}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">
              {completionPct}% completion rate
            </p>
          </div>

          <div className="rounded-xl border border-separator bg-overlay px-4 py-3.5 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              In progress
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
              {inProgressCount}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">
              Currently active work
            </p>
          </div>

          <div className="rounded-xl border border-separator bg-overlay px-4 py-3.5 shadow-sm">
            <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
              Median cycle time
            </p>
            <p className="mt-1 text-2xl font-semibold tabular-nums tracking-tight text-foreground">
              {medianCycleDays !== null ? `${medianCycleDays}d` : "—"}
            </p>
            <p className="mt-0.5 text-[12px] text-muted">
              {flow.cycleTimes.length > 0
                ? `${flow.cycleTimes.length} completed with start time`
                : "No completed issues with start time"}
            </p>
          </div>
        </section>

        {/* Visual charts row */}
        <section className="grid gap-4 lg:grid-cols-2">
          <CumulativeFlowChart flow={flow.flow} />
          <WeeklyThroughputChart weekly={stats.weekly} />
        </section>

        {/* Filter & Save card toolbar */}
        <section className="space-y-4 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
          <form
            data-compact-form
            className="grid gap-3 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-5"
            method="get"
          >
            <SelectField
              defaultValue={pick("status") ?? ""}
              label="Status"
              name="status"
              options={[
                { id: "", label: "Any status" },
                ...statuses.map((status) => ({
                  id: status,
                  label: STATUS_LABELS[status],
                })),
              ]}
              size="sm"
            />
            <SelectField
              defaultValue={pick("priority") ?? ""}
              label="Priority"
              name="priority"
              options={[
                { id: "", label: "Any priority" },
                ...priorities.map((priority) => ({
                  id: priority,
                  label: PRIORITY_LABELS[priority],
                })),
              ]}
              size="sm"
            />
            <SelectField
              defaultValue={pick("assigneeId") ?? ""}
              label="Assignee"
              name="assigneeId"
              options={[
                { id: "", label: "Any assignee" },
                ...members.map((member) => ({
                  id: member.user.id,
                  label: member.user.name ?? member.user.email,
                })),
              ]}
              size="sm"
            />
            <SelectField
              defaultValue={pick("projectId") ?? ""}
              label="Project"
              name="projectId"
              options={[
                { id: "", label: "Any project" },
                ...projects.map((project) => ({
                  id: project.id,
                  label: project.name,
                })),
              ]}
              size="sm"
            />
            <SelectField
              defaultValue={pick("cycleId") ?? ""}
              label="Cycle"
              name="cycleId"
              options={[
                { id: "", label: "Any cycle" },
                ...cycles.map((cycle) => ({ id: cycle.id, label: cycle.name })),
              ]}
              size="sm"
            />
            <SelectField
              defaultValue={pick("labelId") ?? ""}
              label="Label"
              name="labelId"
              options={[
                { id: "", label: "Any label" },
                ...labels.map((label) => ({ id: label.id, label: label.name })),
              ]}
              size="sm"
            />
            <SelectField
              defaultValue={activeGroup}
              label="Group by"
              name="group"
              options={[
                { id: "assignee", label: "Assignee" },
                { id: "label", label: "Label" },
                { id: "project", label: "Project" },
              ]}
              size="sm"
            />
            <TextField defaultValue={pick("from") ?? ""} name="from">
              <Label className="text-[12px] font-medium text-muted">From</Label>
              <Input className={compactDateInput} type="date" />
            </TextField>
            <TextField defaultValue={pick("to") ?? ""} name="to">
              <Label className="text-[12px] font-medium text-muted">To</Label>
              <Input className={compactDateInput} type="date" />
            </TextField>
            <div className="flex items-end gap-2">
              <SubmitButton
                className="h-7 px-3 text-[12px]"
                pendingLabel="Applying…"
                size="sm"
                variant="primary"
              >
                Apply filters
              </SubmitButton>
              {hasActiveFilter ? (
                <NextLink
                  className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] text-muted transition-colors hover:bg-default hover:text-foreground"
                  href={`/t/${teamSlug}/insights`}
                >
                  Reset
                </NextLink>
              ) : null}
            </div>
          </form>

          {canEdit ? (
            <form
              data-compact-form
              action={async (formData) => {
                "use server";
                const name = String(formData.get("name") ?? "").trim();

                if (!name) return;
                await saveInsight(teamId, name, filter);
                redirect(`/t/${teamSlug}/insights`);
              }}
              className="flex flex-wrap items-center justify-between gap-2 border-t border-separator pt-3"
            >
              <span className="text-[12px] text-muted">
                Save this filtered view as a reusable insight card:
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <TextField isRequired className="w-full sm:w-56" name="name">
                  <Label className="sr-only">Save this filter</Label>
                  <Input
                    className={compactDateInput}
                    placeholder="Card name (e.g. Sprint scope)"
                  />
                </TextField>
                <SubmitButton
                  className="h-7 px-3 text-[12px]"
                  pendingLabel="Saving…"
                  size="sm"
                  variant="secondary"
                >
                  Save card
                </SubmitButton>
              </div>
            </form>
          ) : null}
        </section>

        {/* Saved cards */}
        {cards.length > 0 ? (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-[13px] font-semibold text-foreground">
                Saved cards
              </h2>
              <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium text-muted">
                {cards.length}
              </span>
            </div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {cards.map(({ card, stats: cardStats }) => {
                const groupKey = String(
                  (card.filterJson as { group?: string } | null)?.group ??
                    "assignee",
                );
                const cardRows =
                  groupKey === "project"
                    ? cardStats.byProject.map((row) => ({
                        key: row.projectId ?? "none",
                        label:
                          projects.find(
                            (project) => project.id === row.projectId,
                          )?.name ?? "No project",
                        count: row.count,
                      }))
                    : groupKey === "label"
                      ? cardStats.byLabel.map((row) => ({
                          key: row.labelId,
                          label:
                            labels.find((label) => label.id === row.labelId)
                              ?.name ?? "Label",
                          count: row.count,
                        }))
                      : cardStats.byAssignee.map((row) => ({
                          key: row.assigneeId ?? "none",
                          label:
                            members.find(
                              (member) => member.user.id === row.assigneeId,
                            )?.user.name ?? "Unassigned",
                          count: row.count,
                        }));

                return (
                  <div
                    key={card.id}
                    className="rounded-xl border border-separator bg-overlay p-4 shadow-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium text-foreground">{card.name}</p>
                      <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] capitalize text-muted">
                        {groupKey}
                      </span>
                    </div>
                    <p className="mt-1 text-[12px] text-muted">
                      {cardStats.created} created · {cardStats.done} completed
                    </p>
                    <ul className="mt-3 space-y-1.5 border-t border-separator pt-2.5 text-[12px]">
                      {cardRows.slice(0, 5).map((row) => (
                        <li
                          key={row.key}
                          className="flex items-center justify-between gap-2"
                        >
                          <span
                            className="truncate text-muted"
                            title={row.label}
                          >
                            {row.label}
                          </span>
                          <span className="font-medium tabular-nums text-foreground">
                            {row.count}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Breakdown cards */}
        <section className="grid gap-4 lg:grid-cols-3">
          <div className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-foreground">
                {groupTitle}
              </h2>
              <span className="text-[11px] tabular-nums text-muted">
                {groupedRows.length} groups
              </span>
            </div>
            {groupedRows.length === 0 ? (
              <p className="py-4 text-[12px] text-muted">No matching issues.</p>
            ) : (
              <ul className="space-y-2.5 text-[13px]">
                {groupedRows.map((row) => (
                  <li key={row.key} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="truncate text-foreground"
                        title={row.label}
                      >
                        {row.label}
                      </span>
                      <span className="shrink-0 text-[12px] font-medium tabular-nums text-muted">
                        {row.count}
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-default">
                      <div
                        className="h-full rounded-full bg-accent/80"
                        style={{
                          width: `${Math.max(4, (row.count / maxGroupedCount) * 100)}%`,
                        }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-foreground">
                By status
              </h2>
              <span className="text-[11px] tabular-nums text-muted">
                {stats.created} total
              </span>
            </div>
            <ul className="space-y-2.5 text-[13px]">
              {statusRows.map((row) => (
                <li key={row.key} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span
                      className="truncate text-foreground"
                      title={row.label}
                    >
                      {row.label}
                    </span>
                    <span className="shrink-0 text-[12px] font-medium tabular-nums text-muted">
                      {row.count}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-default">
                    <div
                      className="h-full rounded-full bg-accent/65"
                      style={{
                        width:
                          row.count > 0
                            ? `${Math.max(4, (row.count / maxStatusCount) * 100)}%`
                            : "0%",
                      }}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>

          <div className="rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-foreground">
                Cycles
              </h2>
              <span className="text-[11px] tabular-nums text-muted">
                {stats.cycles.length} recent
              </span>
            </div>
            {stats.cycles.length === 0 ? (
              <p className="py-4 text-[12px] text-muted">No cycles yet.</p>
            ) : (
              <ul className="space-y-2.5 text-[13px]">
                {stats.cycles.map((cycle) => (
                  <li key={cycle.id} className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span
                        className="truncate text-foreground"
                        title={cycle.name}
                      >
                        {cycle.name}
                      </span>
                      <span className="shrink-0 text-[12px] font-medium tabular-nums text-muted">
                        {cycle.percent}%
                      </span>
                    </div>
                    <div className="h-1.5 overflow-hidden rounded-full bg-default">
                      <div
                        className="h-full rounded-full bg-accent"
                        style={{ width: `${cycle.percent}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
