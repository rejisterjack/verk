import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { phasesEnabled } from "@/lib/feature-flags";
import { requireTeamBySlug } from "@/lib/rbac";
import { projectPhaseAnalytics } from "@/lib/services/phases";
import { prisma } from "@/lib/db";

const STATUS_COLORS: Record<string, string> = {
  PLANNED: "bg-surface text-muted border-separator",
  ACTIVE: "bg-accent-soft text-accent-soft-foreground border-accent/40",
  COMPLETED: "bg-success-soft text-success-soft-foreground border-success/40",
  CANCELLED: "bg-danger-soft text-danger-soft-foreground border-danger/40",
};

function fmt(date: Date | null): string {
  return date ? date.toISOString().slice(0, 10) : "—";
}

/**
 * Roadmap: the project's phases as a timeline (position order, planned date ranges)
 * with milestones marked along the way. Undated phases render as a simple sequence —
 * planning before scheduling is the normal first step.
 */
export default async function ProjectRoadmapPage({
  params,
}: {
  params: Promise<{ teamSlug: string; projectId: string }>;
}) {
  if (!phasesEnabled()) notFound();
  const { teamSlug, projectId } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const project = await prisma.project.findFirst({
    where: { id: projectId, teamId: teamCtx.team.id },
    select: { id: true, name: true },
  });

  if (!project) notFound();
  void redirect;

  const analytics = await projectPhaseAnalytics(projectId, teamCtx.team.id);
  const dated = analytics.phases.filter((phase) => phase.startDate);
  const rangeStart = analytics.timeline.start;
  const rangeEnd = analytics.timeline.end;
  const totalMs =
    rangeStart && rangeEnd
      ? Math.max(rangeEnd.getTime() - rangeStart.getTime(), 1)
      : 0;
  const pct = (date: Date) =>
    rangeStart && totalMs
      ? Math.max(
          0,
          Math.min(
            100,
            ((date.getTime() - rangeStart.getTime()) / totalMs) * 100,
          ),
        )
      : 0;

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <a
            className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
            href={`/t/${teamSlug}/projects/${projectId}/phases`}
          >
            ← Phases
          </a>
        }
        description="Phases and milestones across the project timeline."
        title={`Roadmap · ${project.name}`}
      />
      <div className="mx-auto w-full max-w-4xl space-y-5 px-4 py-6 md:px-6">
        {analytics.phases.length === 0 ? (
          <EmptyState
            description="Create phases or instantiate a template to view the project roadmap."
            title="No phases yet"
          />
        ) : dated.length >= 1 && rangeStart && rangeEnd ? (
          <div className="space-y-2 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <div className="flex justify-between text-[11px] tabular-nums text-muted">
              <span>{fmt(rangeStart)}</span>
              <span>{fmt(rangeEnd)}</span>
            </div>
            {analytics.phases.map((phase) => {
              const start = phase.startDate ?? rangeStart;
              const end = phase.endDate ?? phase.startDate ?? rangeEnd;
              const left = pct(start);
              const width = Math.max(pct(end) - left, 2);

              return (
                <div key={phase.phaseId} className="flex items-center gap-2">
                  <span
                    className="w-36 shrink-0 truncate text-[12px] text-foreground"
                    title={phase.name}
                  >
                    {phase.name}
                  </span>
                  <div className="relative h-6 flex-1 rounded-md bg-surface/50">
                    <div
                      className={`absolute inset-y-1 flex items-center rounded border px-1.5 text-[11px] font-medium ${STATUS_COLORS[phase.status] ?? ""}`}
                      style={{ left: `${left}%`, width: `${width}%` }}
                      title={`${fmt(phase.startDate)} → ${fmt(phase.endDate)}`}
                    >
                      <span className="truncate">{phase.scope.percent}%</span>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        ) : (
          <ol className="space-y-3">
            {analytics.phases.map((phase, index) => (
              <li
                key={phase.phaseId}
                className="flex items-center justify-between gap-3 rounded-lg border border-separator bg-overlay px-4 py-3"
              >
                <span className="flex items-center gap-2 text-[13px]">
                  <span className="tabular-nums text-muted">{index + 1}.</span>
                  <span className="font-medium text-foreground">
                    {phase.name}
                  </span>
                  <span
                    className={`rounded-full border px-2 py-0.5 text-[11px] ${STATUS_COLORS[phase.status] ?? ""}`}
                  >
                    {phase.status.toLowerCase()}
                  </span>
                </span>
                <span className="text-[12px] tabular-nums text-muted">
                  {phase.scope.done}/{phase.scope.total} done ·{" "}
                  {fmt(phase.startDate)} → {fmt(phase.endDate)}
                </span>
              </li>
            ))}
          </ol>
        )}
        {analytics.milestones.length > 0 ? (
          <section className="space-y-2 rounded-xl border border-separator bg-overlay p-4 shadow-sm">
            <h2 className="text-[12px] font-semibold uppercase tracking-wider text-muted">
              Milestones
            </h2>
            <ul className="space-y-1 text-[12px]">
              {analytics.milestones.map((milestone) => (
                <li
                  key={milestone.id}
                  className="flex items-center justify-between gap-2"
                >
                  <span className="text-foreground">◆ {milestone.name}</span>
                  <span className="tabular-nums text-muted">
                    {fmt(milestone.targetDate)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}
