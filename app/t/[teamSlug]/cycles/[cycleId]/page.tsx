import { PlanningArchiveButton } from "@/components/planning-archive-button";
import NextLink from "next/link";
import { notFound } from "next/navigation";

import { Input, Label, TextField } from "@/components/ui/form-controls";
import { ConfirmDelete } from "@/components/confirm-delete";
import { BurndownChart, ScopeSummary } from "@/components/cycle-charts";
import { UpdateCycleForm } from "@/components/cycle-forms";
import { FavoriteButton } from "@/components/favorite-button";
import { SubmitButton as Button } from "@/components/submit-button";
import { ViewToolbar } from "@/components/page-header";
import { PriorityChip, StatusChip } from "@/components/status-chip";
import { PauseIcon, PlayIcon } from "@heroicons/react/24/outline";
import {
  deleteCycleAction,
  pauseCycleAction,
  resumeCycleAction,
  updateCycleAction,
} from "@/lib/actions/cycles";
import { saveCapacityAction } from "@/lib/actions/planning";
import { listCycleCapacity } from "@/lib/services/planning";
import { requireTeamBySlug } from "@/lib/rbac";
import { cycleAnalytics } from "@/lib/services/cycle-analytics";
import * as cyclesService from "@/lib/services/cycles";
import { favoriteIds } from "@/lib/services/favorites";
import { estimatePoints } from "@/lib/estimate-points";
import { issueKeyFor } from "@/lib/team-key";

export default async function CycleDetailPage({
  params,
}: {
  params: Promise<{ teamSlug: string; cycleId: string }>;
}) {
  const { teamSlug, cycleId } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug);
  } catch {
    notFound();
  }

  const cycle = await cyclesService.getCycle(teamCtx.team.id, cycleId);

  if (!cycle) notFound();

  const [starred, analytics, capacity] = await Promise.all([
    favoriteIds(teamCtx.user.id, teamCtx.team.id, "cycle"),
    cycleAnalytics(teamCtx.team.id, cycleId),
    listCycleCapacity(teamCtx.team.id, cycleId),
  ]);
  const usePoints = analytics.points.some((p) => p.scope > 0);
  const done = cycle.issues.filter((i) => i.status === "DONE").length;
  const total = cycle.issues.length;
  const points = cycle.issues.reduce(
    (sum, issue) => sum + estimatePoints(issue.estimate),
    0,
  );
  const exceptions = (cycle.exceptionDates ?? []).map(
    (date) => date.toISOString().slice(0, 10),
  );
  const pausedMs = cycle.pausedMs + (cycle.pausedAt ? Date.now() - cycle.pausedAt.getTime() : 0);
  const pausedDays = Math.round((pausedMs / 86_400_000) * 10) / 10;

  return (
    <div className="flex min-h-full flex-col">
      <ViewToolbar
        actions={
          <>
            {cycle.isActive && !cycle.archivedAt ? (
              cycle.pausedAt ? (
                <form
                  action={async () => {
                    "use server";
                    await resumeCycleAction(teamSlug, cycleId);
                  }}
                >
                  <Button
                    aria-label="Resume cycle"
                    className="h-7 px-2.5 text-[12px]"
                    size="sm"
                    type="submit"
                    variant="secondary"
                  >
                    <PlayIcon className="size-3.5" aria-hidden />
                    Resume
                  </Button>
                </form>
              ) : (
                <form
                  action={async () => {
                    "use server";
                    await pauseCycleAction(teamSlug, cycleId);
                  }}
                >
                  <Button
                    aria-label="Pause cycle"
                    className="h-7 px-2.5 text-[12px]"
                    size="sm"
                    type="submit"
                    variant="secondary"
                  >
                    <PauseIcon className="size-3.5" aria-hidden />
                    Pause
                  </Button>
                </form>
              )
            ) : null}
            {(teamCtx.membership.role === "ADMIN" ||
              teamCtx.membership.role === "OWNER") && (
              <PlanningArchiveButton
                teamId={teamCtx.team.id}
                kind="cycle"
                id={cycleId}
                archived={Boolean(cycle.archivedAt)}
              />
            )}
            <FavoriteButton
              initial={starred.has(cycleId)}
              kind="cycle"
              targetId={cycleId}
              teamSlug={teamSlug}
            />
          </>
        }
        description={`${cycle.startDate.toISOString().slice(0, 10)} → ${cycle.endDate.toISOString().slice(0, 10)} · ${done}/${total} done · ${points}${cycle.capacityPoints == null ? "" : `/${cycle.capacityPoints}`} pts${cycle.pausedAt ? ` · paused (${pausedDays}d so far)` : pausedDays > 0 ? ` · was paused ${pausedDays}d` : ""}`}
        title={cycle.name}
        titleAdornment={
          cycle.pausedAt ? (
            <span className="rounded-full border border-warning/30 bg-warning-soft px-2 py-0.5 text-[11px] font-medium text-warning-soft-foreground">
              Paused
            </span>
          ) : null
        }
      />
      <div className="flex flex-1 flex-col lg:flex-row">
        <div className="min-w-0 flex-1">
          <div className="space-y-4 border-b border-separator px-4 py-3">
            <div>
              <h2 className="mb-1 text-[12px] font-medium uppercase tracking-wide text-muted">
                Burndown
              </h2>
              <BurndownChart
                data={usePoints ? analytics.points : analytics.issueCount}
                unit={usePoints ? "pts" : "issues"}
              />
            </div>
            <ScopeSummary scope={analytics.scope} />
            <dl className="grid grid-cols-2 gap-2 text-[12px] sm:grid-cols-4">
              <div>
                <dt className="text-muted">Avg days to done</dt>
                <dd className="tabular-nums text-foreground">
                  {analytics.completion.averageDaysToComplete}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Reopened</dt>
                <dd className="tabular-nums text-foreground">
                  {analytics.completion.reopenedIssues}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Carried in</dt>
                <dd className="tabular-nums text-foreground">
                  {analytics.completion.carriedInIssues}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Added after start</dt>
                <dd className="tabular-nums text-foreground">
                  {analytics.completion.addedAfterStart}
                </dd>
              </div>
            </dl>
            {exceptions.length ? (
              <p className="text-[11px] text-muted">
                Exceptional dates (ideal line holds): {exceptions.join(", ")}
              </p>
            ) : null}
            {analytics.people.length ? (
              <div>
                <h2 className="mb-1 text-[12px] font-medium uppercase tracking-wide text-muted">
                  By assignee
                </h2>
                <ul className="space-y-1 text-[12px]">
                  {analytics.people.map((person) => (
                    <li key={person.name} className="flex items-center gap-2">
                      <span className="w-32 truncate">{person.name}</span>
                      <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-default">
                        <span
                          className="block h-full bg-accent"
                          style={{
                            width: `${person.assigned ? Math.round((person.done / person.assigned) * 100) : 0}%`,
                          }}
                        />
                      </span>
                      <span className="w-24 text-right text-muted">
                        {person.done}/{person.assigned} pts
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
            <p className="mt-2 text-[11px] text-muted">
              {Object.entries(
                cycle.issues.reduce<Record<string, number>>((acc, issue) => {
                  acc[issue.status] = (acc[issue.status] ?? 0) + 1;

                  return acc;
                }, {}),
              )
                .map(([status, count]) => `${status} ${count}`)
                .join(" · ") || "No issues"}
            </p>
          </div>
          <ul className="divide-y divide-separator">
            {cycle.issues.map((issue) => (
              <li
                key={issue.id}
                className="flex h-[var(--row-h)] items-center gap-3 px-4 text-[13px]"
              >
                <span className="w-16 shrink-0 font-mono text-[11px] text-muted">
                  {issueKeyFor(teamCtx.team, issue.number)}
                </span>
                <NextLink
                  className="min-w-0 flex-1 truncate hover:text-accent"
                  href={`/t/${teamSlug}/issues/${issue.number}`}
                >
                  {issue.title}
                </NextLink>
                <StatusChip status={issue.status} />
                <PriorityChip priority={issue.priority} />
              </li>
            ))}
          </ul>
        </div>
        <aside className="w-full shrink-0 border-t border-separator px-4 py-3 lg:w-72 lg:border-l lg:border-t-0">
          <p className="mb-3 text-[11px] font-medium uppercase tracking-wide text-muted">
            Properties
          </p>
          <UpdateCycleForm
            action={async (formData) => {
              "use server";
              await updateCycleAction(teamSlug, cycleId, formData);
            }}
            cycle={cycle}
          />
          <div className="mt-4 space-y-2">
            <h2 className="text-[12px] font-medium uppercase tracking-wide text-muted">
              Person capacity
            </h2>
            {capacity.overflow ? (
              <p className="text-[12px] text-danger">
                {capacity.overflow.used} points is over the cycle cap of{" "}
                {capacity.overflow.teamCap}.
              </p>
            ) : null}
            <p className="text-[12px] tabular-nums text-muted">
              Planned {capacity.totals.planned} · assigned{" "}
              {capacity.totals.assigned}
              {capacity.totals.unassigned
                ? ` (${capacity.totals.unassigned} unassigned)`
                : ""}{" "}
              · done {capacity.totals.done}
            </p>
            {capacity.rows.map((row) => (
              <form
                key={row.userId}
                action={saveCapacityAction.bind(null, teamSlug, cycleId)}
                className="grid grid-cols-[minmax(0,1fr)_3.25rem_3.25rem_auto] items-center gap-1.5 text-[12px]"
              >
                <input name="userId" type="hidden" value={row.userId} />
                <span
                  className="min-w-0 truncate"
                  title={`${row.name}: ${row.assigned} pts assigned, ${row.openIssues} open`}
                >
                  {row.name}
                  <span className="ml-1 tabular-nums text-muted">
                    {row.assigned} pts
                    {row.remaining < 0 ? (
                      <span className="text-danger"> · over</span>
                    ) : null}
                  </span>
                </span>
                <TextField
                  className="w-full"
                  defaultValue={String(row.points ?? "")}
                  name="points"
                >
                  <Label className="sr-only">{`${row.name} points`}</Label>
                  <Input
                    className="!h-7 !min-h-7 !px-1.5 !py-0 !text-[12px] leading-none"
                    min={0}
                    placeholder="Pts"
                    type="number"
                  />
                </TextField>
                <TextField
                  className="w-full"
                  defaultValue={String(row.daysOff ?? "")}
                  name="daysOff"
                >
                  <Label className="sr-only">{`${row.name} days off`}</Label>
                  <Input
                    className="!h-7 !min-h-7 !px-1.5 !py-0 !text-[12px] leading-none"
                    min={0}
                    placeholder="Off"
                    type="number"
                  />
                </TextField>
                <Button
                  className="h-7 px-2.5 text-[12px]"
                  size="sm"
                  type="submit"
                >
                  Save
                </Button>
              </form>
            ))}
          </div>
          {teamCtx.membership.role === "ADMIN" ||
          teamCtx.membership.role === "OWNER" ? (
            <form
              action={async () => {
                "use server";
                await deleteCycleAction(teamSlug, cycleId);
              }}
              className="mt-4"
            >
              <ConfirmDelete
                submit
                label="Delete cycle"
                prompt="Delete cycle? Issues in it are kept."
                size="sm"
                triggerClassName="h-7 text-[12px]"
              />
            </form>
          ) : null}
        </aside>
      </div>
    </div>
  );
}
