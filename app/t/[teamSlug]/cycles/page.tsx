import { CalendarIcon } from "@heroicons/react/24/outline";
import clsx from "clsx";
import NextLink from "next/link";
import { notFound } from "next/navigation";

import {
  BurndownChart,
  ScopeSummary,
  VelocityChart,
} from "@/components/cycle-charts";
import { CycleScopeHeader } from "@/components/cycle-create-panel";
import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { SubmitButton as Button } from "@/components/submit-button";
import {
  advanceCycleAction,
  createCycleAction,
  scheduleNextCycleAction,
  setActiveCycleAction,
} from "@/lib/actions/cycles";
import { requireTeamBySlug } from "@/lib/rbac";
import { cycleAnalytics, teamVelocity } from "@/lib/services/cycle-analytics";
import * as cyclesService from "@/lib/services/cycles";

const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function formatRange(start: Date, end: Date): string {
  return `${SHORT_DATE.format(start)} – ${SHORT_DATE.format(end)}`;
}

function durationDays(start: Date, end: Date): number {
  return Math.max(
    1,
    Math.round((end.getTime() - start.getTime()) / 86_400_000),
  );
}

function daysDiffFromNow(target: Date, now: Date): number {
  return Math.ceil((target.getTime() - now.getTime()) / 86_400_000);
}

function cycleStats(cycle: {
  _count: { issues: number };
  byStatus: Record<string, number>;
}) {
  const total = cycle._count.issues;
  const done = cycle.byStatus.DONE ?? 0;
  const cancelled = cycle.byStatus.CANCELLED ?? 0;
  const inProgress = cycle.byStatus.IN_PROGRESS ?? 0;
  const todo = cycle.byStatus.TODO ?? 0;
  const backlog = cycle.byStatus.BACKLOG ?? 0;
  const settled = done + cancelled;
  const percent = total ? Math.round((settled / total) * 100) : 0;

  return {
    total,
    done,
    cancelled,
    inProgress,
    todo,
    backlog,
    settled,
    percent,
  };
}

export default async function CyclesPage({
  params,
  searchParams,
}: {
  params: Promise<{ teamSlug: string }>;
  searchParams: Promise<{ scope?: string }>;
}) {
  const { teamSlug } = await params;
  const { scope } = await searchParams;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }
  const { team } = teamCtx;
  const [cycles, velocity] = await Promise.all([
    cyclesService.listCycles(team.id),
    teamVelocity(team.id),
  ]);

  const now = new Date();
  const upcoming = cycles.filter(
    (c) => !c.isActive && c.startDate.getTime() > now.getTime(),
  );
  const current = cycles.filter((c) => c.isActive);
  const past = cycles.filter(
    (c) => !c.isActive && c.startDate.getTime() <= now.getTime(),
  );

  const activeCycle = current[0] ?? null;
  const isCurrentView = scope === "current";
  const isUpcomingView = scope === "upcoming";
  const isScopedView = isCurrentView || isUpcomingView;
  const activeScope: "all" | "current" | "upcoming" = isCurrentView
    ? "current"
    : isUpcomingView
      ? "upcoming"
      : "all";

  const activeAnalytics =
    isCurrentView && activeCycle
      ? await cycleAnalytics(team.id, activeCycle.id, { now })
      : null;

  const sections = isCurrentView
    ? [{ label: "Current", rows: current }]
    : isUpcomingView
      ? [{ label: "Upcoming", rows: upcoming }]
      : [
          { label: "Current", rows: current },
          { label: "Upcoming", rows: upcoming },
          { label: "Past", rows: past },
        ];

  const toolbarTitle = isCurrentView
    ? "Current"
    : isUpcomingView
      ? "Upcoming"
      : "Cycles";

  const toolbarDescription = isCurrentView
    ? "Live progress, burndown, and teammate workload for the sprint in progress."
    : isUpcomingView
      ? "Scheduled cycles queued after the active sprint."
      : "Plan sprints, monitor velocity, and manage upcoming delivery windows.";

  const scheduleForm = (
    <form
      action={async () => {
        "use server";
        await scheduleNextCycleAction(teamSlug);
      }}
    >
      <Button
        className="h-7 text-[12px]"
        size="sm"
        type="submit"
        variant="secondary"
      >
        Schedule upcoming
      </Button>
    </form>
  );

  const advanceForm = (
    <form
      action={async () => {
        "use server";
        await advanceCycleAction(teamSlug);
      }}
    >
      <Button
        className="h-7 text-[12px]"
        size="sm"
        type="submit"
        variant="secondary"
      >
        Start next cycle
      </Button>
    </form>
  );

  async function createCycle(formData: FormData) {
    "use server";
    await createCycleAction(teamSlug, formData);
  }

  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <ViewToolbar
        actions={
          // With cycles on, the next one is created and rolled over automatically, so the manual
          // buttons stay out of the way; they remain for a team that runs cycles by hand.
          team.cyclesEnabled ? null : isCurrentView ? (
            advanceForm
          ) : isUpcomingView ? (
            scheduleForm
          ) : (
            <>
              {scheduleForm}
              {advanceForm}
            </>
          )
        }
        description={toolbarDescription}
        title={toolbarTitle}
        titleAdornment={
          isCurrentView && activeCycle ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
              <span className="size-1.5 rounded-full bg-accent" />
              {activeCycle.pausedAt
                ? `Paused${activeCycle.pausedMs ? ` · was paused ${Math.round(activeCycle.pausedMs / 86_400_000)}d` : ""}`
                : (() => {
                    const left = daysDiffFromNow(activeCycle.endDate, now);

                    if (left < 0) return `${Math.abs(left)}d overdue`;
                    if (left === 0) return "Ends today";

                    return `${left}d left`;
                  })()}
            </span>
          ) : (
            <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
              {isUpcomingView ? upcoming.length : cycles.length}
            </span>
          )
        }
      />

      <CycleScopeHeader
        counts={{
          all: cycles.length,
          current: current.length,
          upcoming: upcoming.length,
        }}
        createAction={createCycle}
        createLabel={isUpcomingView ? "Add upcoming cycle" : "New cycle"}
        defaultOpen={!isCurrentView && cycles.length === 0}
        scope={activeScope}
        showCreateToggle={!isCurrentView}
        teamSlug={teamSlug}
      />

      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-5 md:px-6">
        <div className="mx-auto w-full max-w-6xl space-y-5">
          {/* CURRENT VIEW */}
          {isCurrentView ? (
            current.length === 0 ? (
              <div className="space-y-4">
                <div className="rounded-xl border border-separator bg-overlay shadow-sm">
                  <EmptyState
                    action={
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        {advanceForm}
                        <NextLink
                          className="rounded-md border border-separator bg-surface px-3 py-1.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                          href={`/t/${teamSlug}/cycles?scope=upcoming`}
                        >
                          View upcoming
                        </NextLink>
                      </div>
                    }
                    description="Start the next cycle or activate an existing cycle below."
                    title="No active cycle"
                  />
                </div>

                {cycles.length > 0 ? (
                  <section className="overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm">
                    <div className="border-b border-separator bg-surface/60 px-4 py-2 text-[11px] font-medium uppercase tracking-wider text-muted">
                      Available cycles
                    </div>
                    <ul className="divide-y divide-separator">
                      {cycles.map((cycle) => (
                        <li
                          key={cycle.id}
                          className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px]"
                        >
                          <div className="min-w-0">
                            <NextLink
                              className="font-medium text-foreground hover:text-accent"
                              href={`/t/${teamSlug}/cycles/${cycle.id}`}
                            >
                              {cycle.name}
                            </NextLink>
                            <p className="text-[12px] tabular-nums text-muted">
                              {formatRange(cycle.startDate, cycle.endDate)} ·{" "}
                              {cycle._count.issues} issues
                            </p>
                          </div>
                          <form
                            action={async () => {
                              "use server";
                              await setActiveCycleAction(teamSlug, cycle.id);
                            }}
                          >
                            <Button size="sm" type="submit" variant="secondary">
                              Set active
                            </Button>
                          </form>
                        </li>
                      ))}
                    </ul>
                  </section>
                ) : null}
              </div>
            ) : (
              current.map((cycle, index) => {
                const stats = cycleStats(cycle);
                const daysLeft = daysDiffFromNow(cycle.endDate, now);
                const totalDays = durationDays(cycle.startDate, cycle.endDate);
                const analytics = index === 0 ? activeAnalytics : null;
                const usePoints = Boolean(
                  analytics?.points.some((p) => p.scope > 0),
                );
                const totalPoints = analytics
                  ? analytics.people.reduce((sum, p) => sum + p.assigned, 0)
                  : 0;
                const donePoints = analytics
                  ? analytics.people.reduce((sum, p) => sum + p.done, 0)
                  : 0;

                return (
                  <div key={cycle.id} className="space-y-5">
                    {/* Hero Sprint Summary Card */}
                    <section className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm">
                      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-separator pb-4">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              aria-hidden
                              className="size-2.5 rounded-full bg-accent ring-2 ring-accent/25"
                            />
                            <NextLink
                              className="text-[16px] font-semibold text-foreground transition-colors hover:text-accent"
                              href={`/t/${teamSlug}/cycles/${cycle.id}`}
                            >
                              {cycle.name}
                            </NextLink>
                            <span className="rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
                              Active
                            </span>
                            <span
                              className={clsx(
                                "rounded-full border px-2 py-0.5 text-[11px] font-medium tabular-nums",
                                daysLeft < 0
                                  ? "border-danger/30 bg-danger-soft text-danger-soft-foreground"
                                  : daysLeft <= 2
                                    ? "border-warning/30 bg-warning-soft text-warning-soft-foreground"
                                    : "border-separator bg-surface text-muted",
                              )}
                            >
                              {daysLeft < 0
                                ? `${Math.abs(daysLeft)}d overdue`
                                : daysLeft === 0
                                  ? "Ends today"
                                  : `${daysLeft}d remaining`}
                            </span>
                          </div>
                          <p className="flex items-center gap-1.5 text-[12px] tabular-nums text-muted">
                            <CalendarIcon className="size-3.5 shrink-0" />
                            <span>
                              {formatRange(cycle.startDate, cycle.endDate)} (
                              {totalDays}d sprint)
                            </span>
                          </p>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                          <NextLink
                            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                            href={`/t/${teamSlug}/issues?cycle=${cycle.id}`}
                          >
                            Issues →
                          </NextLink>
                          <NextLink
                            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                            href={`/t/${teamSlug}/issues?layout=board&cycle=${cycle.id}`}
                          >
                            Board →
                          </NextLink>
                          <NextLink
                            className="inline-flex h-7 items-center rounded-md bg-accent px-2.5 text-[12px] font-medium text-accent-foreground transition-opacity hover:opacity-90"
                            href={`/t/${teamSlug}/cycles/${cycle.id}`}
                          >
                            Manage cycle
                          </NextLink>
                        </div>
                      </div>

                      {/* 4 Sprint KPIs */}
                      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <div className="rounded-lg border border-separator bg-surface/60 px-3.5 py-2.5">
                          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                            Progress
                          </p>
                          <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                            {stats.percent}%
                          </p>
                        </div>
                        <div className="rounded-lg border border-separator bg-surface/60 px-3.5 py-2.5">
                          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                            Completed
                          </p>
                          <p className="mt-0.5 text-lg font-semibold tabular-nums text-success">
                            {stats.settled}/{stats.total}
                            <span className="ml-1 text-[12px] font-normal text-muted">
                              issues
                            </span>
                          </p>
                        </div>
                        <div className="rounded-lg border border-separator bg-surface/60 px-3.5 py-2.5">
                          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                            In progress
                          </p>
                          <p className="mt-0.5 text-lg font-semibold tabular-nums text-accent">
                            {stats.inProgress}
                            <span className="ml-1 text-[12px] font-normal text-muted">
                              active
                            </span>
                          </p>
                        </div>
                        <div className="rounded-lg border border-separator bg-surface/60 px-3.5 py-2.5">
                          <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                            Points
                          </p>
                          <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                            {donePoints}/{totalPoints}
                            {cycle.capacityPoints != null ? (
                              <span className="ml-1 text-[12px] font-normal text-muted">
                                (cap {cycle.capacityPoints})
                              </span>
                            ) : null}
                          </p>
                        </div>
                      </div>

                      {/* Segmented Breakdown Bar */}
                      <div className="space-y-2">
                        <div
                          aria-label="Cycle status breakdown"
                          className="flex h-2 w-full overflow-hidden rounded-full bg-default"
                        >
                          {stats.total > 0 ? (
                            <>
                              {stats.settled > 0 ? (
                                <div
                                  className="h-full bg-success transition-[width]"
                                  style={{
                                    width: `${(stats.settled / stats.total) * 100}%`,
                                  }}
                                />
                              ) : null}
                              {stats.inProgress > 0 ? (
                                <div
                                  className="h-full bg-accent transition-[width]"
                                  style={{
                                    width: `${(stats.inProgress / stats.total) * 100}%`,
                                  }}
                                />
                              ) : null}
                              {stats.todo > 0 ? (
                                <div
                                  className="h-full bg-warning/75 transition-[width]"
                                  style={{
                                    width: `${(stats.todo / stats.total) * 100}%`,
                                  }}
                                />
                              ) : null}
                            </>
                          ) : null}
                        </div>
                        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[12px] text-muted">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="size-2 rounded-full bg-success" />
                            Done {stats.done}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="size-2 rounded-full bg-accent" />
                            In progress {stats.inProgress}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="size-2 rounded-full bg-warning/75" />
                            Todo {stats.todo}
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="size-2 rounded-full bg-muted/40" />
                            Backlog {stats.backlog}
                          </span>
                        </div>
                      </div>
                    </section>

                    {/* Analytics & Assignee Workload */}
                    {analytics ? (
                      <div className="grid gap-4 lg:grid-cols-2">
                        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
                          <div className="flex items-center justify-between">
                            <h2 className="text-[13px] font-semibold text-foreground">
                              Burndown & scope
                            </h2>
                            <span className="text-[11px] uppercase tracking-wider text-muted">
                              {usePoints ? "Points" : "Issues"}
                            </span>
                          </div>
                          <BurndownChart
                            data={
                              usePoints
                                ? analytics.points
                                : analytics.issueCount
                            }
                            unit={usePoints ? "pts" : "issues"}
                          />
                          <div className="border-t border-separator pt-3">
                            <ScopeSummary scope={analytics.scope} />
                          </div>
                        </section>

                        <section className="space-y-3 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
                          <div className="flex items-center justify-between">
                            <h2 className="text-[13px] font-semibold text-foreground">
                              By assignee
                            </h2>
                            <span className="text-[11px] text-muted">
                              Completed / assigned
                            </span>
                          </div>
                          {analytics.people.length === 0 ? (
                            <p className="rounded-lg border border-dashed border-separator px-3 py-6 text-center text-[12px] text-muted">
                              No issues in this cycle yet.
                            </p>
                          ) : (
                            <ul className="space-y-2.5">
                              {analytics.people.map((person) => {
                                const personPct = person.assigned
                                  ? Math.round(
                                      (person.done / person.assigned) * 100,
                                    )
                                  : 0;

                                return (
                                  <li
                                    key={person.name}
                                    className="space-y-1 text-[12px]"
                                  >
                                    <div className="flex items-center justify-between gap-2">
                                      <span
                                        className="truncate font-medium text-foreground"
                                        title={person.name}
                                      >
                                        {person.name}
                                      </span>
                                      <span className="shrink-0 tabular-nums text-muted">
                                        {person.done}/{person.assigned} pts ·{" "}
                                        {person.issues}{" "}
                                        {person.issues === 1
                                          ? "issue"
                                          : "issues"}
                                      </span>
                                    </div>
                                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-default">
                                      <div
                                        className="h-full rounded-full bg-accent transition-[width]"
                                        style={{ width: `${personPct}%` }}
                                      />
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          )}
                        </section>
                      </div>
                    ) : null}
                  </div>
                );
              })
            )
          ) : null}

          {/* ALL CYCLES & UPCOMING VIEWS */}
          {!isCurrentView ? (
            cycles.length === 0 ? (
              <div className="rounded-xl border border-separator bg-overlay shadow-sm">
                <EmptyState
                  action={
                    <div className="flex flex-wrap items-center justify-center gap-2">
                      {scheduleForm}
                      {team.cyclesEnabled ? null : advanceForm}
                    </div>
                  }
                  description={
                    team.cyclesEnabled
                      ? "Cycles run automatically: start the first one and the next is created as each ends."
                      : "Create a cycle to group issues into timeboxed sprints."
                  }
                  title="No cycles yet"
                />
              </div>
            ) : isUpcomingView && upcoming.length === 0 ? (
              <div className="rounded-xl border border-separator bg-overlay shadow-sm">
                <EmptyState
                  action={team.cyclesEnabled ? null : scheduleForm}
                  description={
                    team.cyclesEnabled
                      ? "The next cycle is created automatically when the current one is under way."
                      : "Use Schedule upcoming to generate the next sprint from your team cadence, or open Add upcoming cycle above."
                  }
                  title="No upcoming cycles"
                />
              </div>
            ) : (
              <>
                {!isScopedView && velocity.points.length > 0 ? (
                  <section className="space-y-4 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <h2 className="text-[13px] font-semibold text-foreground">
                          Team velocity
                        </h2>
                        <p className="text-[12px] text-muted">
                          Planned vs. completed points across recent sprints.
                        </p>
                      </div>
                      <span className="rounded-full border border-separator bg-surface px-2.5 py-0.5 text-[11px] font-medium tabular-nums text-foreground">
                        Avg {velocity.average} pts/cycle
                      </span>
                    </div>
                    <VelocityChart
                      average={velocity.average}
                      points={velocity.points}
                      unit="pts"
                    />
                  </section>
                ) : null}

                {isUpcomingView ? (
                  <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                    <div className="rounded-lg border border-separator bg-overlay px-3.5 py-2.5 shadow-sm">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Scheduled
                      </p>
                      <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                        {upcoming.length}
                      </p>
                    </div>
                    <div className="rounded-lg border border-separator bg-overlay px-3.5 py-2.5 shadow-sm">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Planned issues
                      </p>
                      <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                        {upcoming.reduce((s, c) => s + c._count.issues, 0)}
                      </p>
                    </div>
                    <div className="col-span-2 rounded-lg border border-separator bg-overlay px-3.5 py-2.5 shadow-sm sm:col-span-1">
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                        Total capacity
                      </p>
                      <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                        {upcoming.reduce(
                          (s, c) => s + (c.capacityPoints ?? 0),
                          0,
                        )}{" "}
                        pts
                      </p>
                    </div>
                  </div>
                ) : null}

                {sections.map((section) =>
                  section.rows.length > 0 ? (
                    <section
                      key={section.label}
                      className="overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm"
                    >
                      {!isScopedView ? (
                        <div className="flex items-center justify-between border-b border-separator bg-surface/60 px-4 py-2">
                          <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
                            {section.label}
                          </h2>
                          <span className="text-[11px] tabular-nums text-muted">
                            {section.rows.length}
                          </span>
                        </div>
                      ) : (
                        <div className="hidden items-center gap-4 border-b border-separator bg-surface/60 px-4 py-2 text-[11px] font-medium uppercase tracking-wider text-muted md:flex">
                          <span className="min-w-0 flex-1">Cycle</span>
                          <span className="w-56 shrink-0">Dates</span>
                          <span className="w-40 shrink-0">Progress</span>
                          <span className="w-36 shrink-0 text-right">
                            Actions
                          </span>
                        </div>
                      )}

                      <ul className="divide-y divide-separator">
                        {section.rows.map((cycle) => {
                          const stats = cycleStats(cycle);
                          const startsIn = daysDiffFromNow(
                            cycle.startDate,
                            now,
                          );
                          const endsIn = daysDiffFromNow(cycle.endDate, now);
                          const sprintDays = durationDays(
                            cycle.startDate,
                            cycle.endDate,
                          );

                          return (
                            <li
                              key={cycle.id}
                              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[13px] transition-colors hover:bg-default/40 md:flex-nowrap"
                            >
                              {/* Name + Timing Pill */}
                              <div className="flex min-w-0 flex-1 basis-full items-center gap-2.5 md:basis-0">
                                <span
                                  aria-hidden
                                  className={clsx(
                                    "size-2 shrink-0 rounded-full",
                                    cycle.isActive
                                      ? "bg-accent"
                                      : startsIn > 0
                                        ? "bg-warning"
                                        : "bg-muted/45",
                                  )}
                                />
                                <NextLink
                                  className="truncate font-medium text-foreground transition-colors hover:text-accent"
                                  href={`/t/${teamSlug}/cycles/${cycle.id}`}
                                >
                                  {cycle.name}
                                </NextLink>
                                {cycle.isActive ? (
                                  <span className="shrink-0 rounded-full border border-accent/30 bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-soft-foreground">
                                    Active ·{" "}
                                    {endsIn <= 0
                                      ? "ends today"
                                      : `${endsIn}d left`}
                                  </span>
                                ) : startsIn > 0 ? (
                                  <span className="shrink-0 rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] font-medium tabular-nums text-muted">
                                    Starts in {startsIn}d
                                  </span>
                                ) : null}
                                {cycle.capacityPoints != null ? (
                                  <span className="hidden shrink-0 rounded-md border border-separator bg-surface px-1.5 py-px font-mono text-[11px] text-muted sm:inline">
                                    {cycle.capacityPoints} pts cap
                                  </span>
                                ) : null}
                              </div>

                              {/* Date Range */}
                              <div className="w-auto shrink-0 whitespace-nowrap text-[12px] tabular-nums text-muted md:w-56">
                                {formatRange(cycle.startDate, cycle.endDate)}
                                <span className="ml-1 text-muted">
                                  ({sprintDays}d)
                                </span>
                              </div>

                              {/* Segmented Progress Bar + Count */}
                              <div className="flex w-auto shrink-0 items-center gap-2 md:w-40">
                                <div
                                  aria-hidden
                                  className="flex h-1.5 w-16 overflow-hidden rounded-full bg-default"
                                >
                                  {stats.total > 0 ? (
                                    <>
                                      {stats.settled > 0 ? (
                                        <div
                                          className="h-full bg-success"
                                          style={{
                                            width: `${(stats.settled / stats.total) * 100}%`,
                                          }}
                                        />
                                      ) : null}
                                      {stats.inProgress > 0 ? (
                                        <div
                                          className="h-full bg-accent"
                                          style={{
                                            width: `${(stats.inProgress / stats.total) * 100}%`,
                                          }}
                                        />
                                      ) : null}
                                    </>
                                  ) : null}
                                </div>
                                <span className="text-[12px] tabular-nums text-muted">
                                  {stats.total > 0
                                    ? `${stats.settled}/${stats.total} done`
                                    : "0 issues"}
                                </span>
                              </div>

                              {/* Quick Actions */}
                              <div className="ml-auto flex shrink-0 items-center justify-end gap-1.5 md:ml-0 md:w-36">
                                <NextLink
                                  className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                                  href={`/t/${teamSlug}/issues?cycle=${cycle.id}`}
                                >
                                  Issues
                                </NextLink>
                                {!cycle.isActive ? (
                                  <form
                                    action={async () => {
                                      "use server";
                                      await setActiveCycleAction(
                                        teamSlug,
                                        cycle.id,
                                      );
                                    }}
                                  >
                                    <Button
                                      size="sm"
                                      type="submit"
                                      variant="secondary"
                                    >
                                      Set active
                                    </Button>
                                  </form>
                                ) : (
                                  <NextLink
                                    className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                                    href={`/t/${teamSlug}/issues?layout=board&cycle=${cycle.id}`}
                                  >
                                    Board
                                  </NextLink>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  ) : null,
                )}
              </>
            )
          ) : null}
        </div>
      </div>
    </div>
  );
}
