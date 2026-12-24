import type { teamAnalytics } from "@/lib/services/analytics";

type Payload = Awaited<ReturnType<typeof teamAnalytics>>;

function StatCard({
  label,
  value,
  tone = "text-foreground",
}: {
  label: string;
  value: string | number | null;
  tone?: string;
}) {
  return (
    <div className="rounded-lg border border-separator bg-surface px-3 py-2.5">
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className={`mt-0.5 text-xl font-semibold tabular-nums ${tone}`}>
        {value ?? "—"}
      </dd>
    </div>
  );
}

/**
 * The snapshot-driven reports: WIP, throughput, cycle time, aging, SLA and the flow
 * table, plus live project risk, dependency health, capacity and forecast. Reads only
 * precomputed daily rows and small aggregates — never the issue history.
 */
export function AnalyticsReports({ payload }: { payload: Payload }) {
  const latest = payload.latest;
  const capacity = payload.capacity;
  const projects = payload.projects;

  return (
    <section
      aria-labelledby="analytics-heading"
      className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
    >
      <div>
        <h2
          className="text-[14px] font-semibold text-foreground"
          id="analytics-heading"
        >
          Analytics
        </h2>
        <p className="text-[12px] text-muted">
          Computed daily from snapshots
          {payload.latestDay ? ` · through ${payload.latestDay}` : ""}.
        </p>
      </div>

      {!latest ? (
        <p className="text-[12px] text-muted">
          No snapshots yet — the daily maintenance job writes the first one
          tonight.
        </p>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            <StatCard label="Open (WIP)" value={latest.wip.total} />
            <StatCard
              label="In progress"
              value={latest.wip.counts.IN_PROGRESS ?? 0}
            />
            <StatCard
              label="Velocity (pts/day)"
              tone="text-success"
              value={payload.velocityPointsPerDay}
            />
            <StatCard label="Cycle p50 (d)" value={latest.cycleTime.p50} />
            <StatCard
              label="SLA breached"
              tone={latest.sla.breached > 0 ? "text-danger" : undefined}
              value={latest.sla.breached}
            />
            <StatCard
              label="Late projects"
              tone={projects.late.length > 0 ? "text-warning" : undefined}
              value={projects.late.length}
            />
          </dl>
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="rounded-lg border border-separator bg-background">
              <p className="border-b border-separator px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Aging (open issues)
              </p>
              <dl className="grid grid-cols-2 divide-x divide-y divide-separator text-center sm:grid-cols-4 sm:divide-y-0">
                {(
                  [
                    ["0–7d", latest.wip.aging.d0_7],
                    ["8–14d", latest.wip.aging.d8_14],
                    ["15–30d", latest.wip.aging.d15_30],
                    ["30d+", latest.wip.aging.d30plus],
                  ] as const
                ).map(([label, value]) => (
                  <div key={label} className="px-2 py-2">
                    <dt className="text-[11px] text-muted">{label}</dt>
                    <dd className="text-[16px] font-semibold tabular-nums text-foreground">
                      {value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="rounded-lg border border-separator bg-background">
              <p className="border-b border-separator px-3 py-2 text-[11px] font-semibold uppercase tracking-wider text-muted">
                Capacity &amp; forecast
              </p>
              <dl className="grid grid-cols-2 gap-y-1 px-3 py-2 text-[12px]">
                <dt className="text-muted">Remaining points</dt>
                <dd className="text-right tabular-nums text-foreground">
                  {capacity.remainingPoints}
                </dd>
                <dt className="text-muted">Cycle capacity</dt>
                <dd className="text-right tabular-nums text-foreground">
                  {capacity.cycleCapacityPoints ?? "—"}
                </dd>
                <dt className="text-muted">Velocity (pts/day)</dt>
                <dd className="text-right tabular-nums text-foreground">
                  {capacity.velocityPointsPerDay}
                </dd>
                <dt className="text-muted">Forecast</dt>
                <dd className="text-right tabular-nums text-foreground">
                  {capacity.forecastDays == null
                    ? "—"
                    : `${capacity.forecastDays}d`}
                </dd>
              </dl>
            </div>
          </div>

          {projects.byStatus.length > 0 && (
            <dl aria-label="Projects by status" className="flex flex-wrap gap-2 text-xs">
              {projects.byStatus.map(({ status, customStatus, count }) => (
                <div key={customStatus?.id ?? status} className="flex gap-2 rounded-md border border-separator bg-surface px-2 py-1">
                  <dt>{customStatus?.name ?? status.toLowerCase().replaceAll("_", " ")}</dt>
                  <dd className="font-medium tabular-nums">{count}</dd>
                </div>
              ))}
            </dl>
          )}
          {projects.blockedProjects.length ? (
            <div className="rounded-lg border border-warning/40 bg-warning-soft px-3 py-2 text-[12px]">
              <p className="font-medium text-warning-soft-foreground">
                {projects.dependencyConflicts} blocked by overdue dependencies
              </p>
              <ul className="mt-1 space-y-0.5 text-muted">
                {projects.blockedProjects.slice(0, 5).map((blocked) => (
                  <li key={`${blocked.project}-${blocked.waitsOn}`}>
                    {blocked.project} waits on {blocked.waitsOn}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <div className="overflow-x-auto rounded-lg border border-separator bg-background">
            <table className="w-full text-[12px]">
              <caption className="sr-only">Daily flow</caption>
              <thead>
                <tr className="border-b border-separator text-left text-[11px] uppercase tracking-wider text-muted">
                  <th className="px-3 py-2 font-medium" scope="col">
                    Day
                  </th>
                  <th className="px-3 py-2 font-medium" scope="col">
                    Backlog
                  </th>
                  <th className="px-3 py-2 font-medium" scope="col">
                    Todo
                  </th>
                  <th className="px-3 py-2 font-medium" scope="col">
                    In progress
                  </th>
                  <th className="px-3 py-2 font-medium" scope="col">
                    Done (day)
                  </th>
                  <th className="px-3 py-2 font-medium" scope="col">
                    Points (day)
                  </th>
                </tr>
              </thead>
              <tbody>
                {[...payload.flow]
                  .reverse()
                  .slice(0, 14)
                  .map((entry) => (
                    <tr
                      key={entry.day}
                      className="border-b border-separator/50 last:border-0"
                    >
                      <td className="px-3 py-1.5 tabular-nums text-foreground">
                        {entry.day}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums">
                        {entry.counts.BACKLOG ?? 0}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums">
                        {entry.counts.TODO ?? 0}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums">
                        {entry.counts.IN_PROGRESS ?? 0}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums">
                        {entry.completed}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums">
                        {entry.completedPoints}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
