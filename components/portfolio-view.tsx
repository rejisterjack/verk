import type { workspacePortfolio } from "@/lib/services/portfolio";

import { EditInitiativeForm } from "@/components/initiative-forms";
import { SubmitButton as Button } from "@/components/submit-button";
import { WorkspaceInitiativeForm } from "@/components/workspace-forms";

type Payload = Awaited<ReturnType<typeof workspacePortfolio>>;

const HEALTH_TONE: Record<string, string> = {
  ON_TRACK: "text-success",
  AT_RISK: "text-warning",
  OFF_TRACK: "text-danger",
};

/**
 * The workspace portfolio: cross-team initiatives with their key results at the top,
 * then one card per visible team with aggregate health only — WIP, throughput, cycle
 * time, SLA, capacity, late projects and initiatives. No issue content, and nothing
 * from teams the viewer is not allowed to see.
 */
export function PortfolioView({
  canAdmin,
  createAction,
  deleteAction,
  payload,
  teams,
  updateAction,
  workspaceId,
}: {
  canAdmin: boolean;
  createAction: (formData: FormData) => Promise<void>;
  deleteAction: (formData: FormData) => Promise<void>;
  payload: Payload;
  teams: Array<{ id: string; label: string }>;
  updateAction: (formData: FormData) => Promise<void>;
  workspaceId: string;
}) {
  return (
    <section
      aria-labelledby="portfolio-heading"
      className="space-y-4 rounded-xl border border-separator bg-overlay p-5 shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2
            className="text-[14px] font-semibold text-foreground"
            id="portfolio-heading"
          >
            Portfolio
          </h2>
          <p className="text-[12px] text-muted">
            Aggregate health across your teams — no issue content leaves a team.
          </p>
        </div>
        <a
          className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
          href={`/api/workspaces/${workspaceId}/portfolio/export`}
        >
          Export NDJSON
        </a>
      </div>

      {canAdmin && teams.length ? (
        <div className="rounded-lg border border-separator bg-surface/50 p-3">
          <WorkspaceInitiativeForm action={createAction} teams={teams} />
        </div>
      ) : null}

      <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {(
          [
            ["Open issues", payload.totals.openIssues],
            ["In progress (WIP)", payload.totals.wip],
            ["SLA breached", payload.totals.slaBreached],
            ["At-risk initiatives", payload.totals.atRiskInitiatives],
          ] as const
        ).map(([label, value]) => (
          <div
            key={label}
            className="rounded-lg border border-separator bg-surface px-3 py-2.5"
          >
            <dt className="text-[11px] text-muted">{label}</dt>
            <dd className="mt-0.5 text-xl font-semibold tabular-nums text-foreground">
              {value}
            </dd>
          </div>
        ))}
      </dl>

      {payload.workspaceInitiatives.length ? (
        <div>
          <h3 className="text-[12px] font-semibold text-foreground">
            Cross-team initiatives
          </h3>
          <ul className="mt-2 grid gap-2 lg:grid-cols-2">
            {payload.workspaceInitiatives.map((initiative) => (
              <li
                key={initiative.id}
                className="rounded-lg border border-separator bg-background px-3 py-2"
              >
                <p className="flex items-center justify-between gap-2 text-[13px]">
                  <span className="font-medium text-foreground">
                    {initiative.name}
                  </span>
                  <span
                    className={`text-[11px] font-medium ${HEALTH_TONE[initiative.health] ?? ""}`}
                  >
                    {initiative.health.replaceAll("_", " ")}
                  </span>
                </p>
                {initiative.targetDate ? (
                  <p className="text-[11px] tabular-nums text-muted">
                    Target {initiative.targetDate.toISOString().slice(0, 10)}
                  </p>
                ) : null}
                {initiative.keyResults.length ? (
                  <ul className="mt-1.5 space-y-1">
                    {initiative.keyResults.map((kr) => (
                      <li key={kr.name} className="text-[11px] text-muted">
                        {kr.name} · {kr.current}/{kr.target}
                      </li>
                    ))}
                  </ul>
                ) : null}
                {canAdmin ? (
                  <div className="mt-2 flex flex-wrap items-center gap-2 border-t border-separator pt-2">
                    <EditInitiativeForm
                      action={updateAction}
                      health={initiative.health}
                      initiativeId={initiative.id}
                      name={initiative.name}
                      targetDate={initiative.targetDate}
                    />
                    <form action={deleteAction}>
                      <input
                        name="initiativeId"
                        type="hidden"
                        value={initiative.id}
                      />
                      <Button size="sm" type="submit" variant="danger">
                        Delete
                      </Button>
                    </form>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div className="grid gap-3 md:grid-cols-2">
        {payload.teams.map((team) => (
          <div
            key={team.team.id}
            className="rounded-lg border border-separator bg-background p-3"
          >
            <p className="flex items-center justify-between gap-2">
              <a
                className="inline-flex min-h-6 items-center truncate text-[13px] font-medium text-foreground hover:text-accent"
                href={`/t/${team.team.slug}/issues`}
              >
                {team.team.name}
              </a>
              <span className="shrink-0 text-[11px] tabular-nums text-muted">
                {team.snapshotDay ? `as of ${team.snapshotDay}` : "no snapshot"}
              </span>
            </p>
            <dl className="mt-2 grid grid-cols-3 gap-1.5 text-[11px]">
              <div>
                <dt className="text-muted">Open</dt>
                <dd className="font-semibold tabular-nums text-foreground">
                  {team.openIssues}
                </dd>
              </div>
              <div>
                <dt className="text-muted">WIP</dt>
                <dd className="font-semibold tabular-nums text-foreground">
                  {team.wip ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Cycle p50</dt>
                <dd className="font-semibold tabular-nums text-foreground">
                  {team.cycleTimeP50 ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted">SLA breached</dt>
                <dd
                  className={`font-semibold tabular-nums ${team.slaBreached ? "text-danger" : "text-foreground"}`}
                >
                  {team.slaBreached ?? "—"}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Pts left</dt>
                <dd className="font-semibold tabular-nums text-foreground">
                  {team.remainingPoints}
                </dd>
              </div>
              <div>
                <dt className="text-muted">Late projects</dt>
                <dd
                  className={`font-semibold tabular-nums ${team.lateProjects.length ? "text-warning" : "text-foreground"}`}
                >
                  {team.lateProjects.length}
                </dd>
              </div>
            </dl>
            {team.initiatives.length ? (
              <ul className="mt-2 space-y-0.5 border-t border-separator pt-1.5">
                {team.initiatives.slice(0, 3).map((initiative) => (
                  <li
                    key={initiative.id}
                    className="flex items-center justify-between text-[11px]"
                  >
                    <span
                      className="truncate text-foreground"
                      title={initiative.name}
                    >
                      {initiative.name}
                    </span>
                    <span
                      className={`shrink-0 font-medium ${HEALTH_TONE[initiative.health] ?? ""}`}
                    >
                      {initiative.health.replaceAll("_", " ")}
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ))}
      </div>
    </section>
  );
}
