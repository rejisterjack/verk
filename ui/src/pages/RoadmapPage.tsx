import { LoadError } from "../components/UI";
import { Link } from "react-router-dom";
import { useOutletContext } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import {
  healthLabel,
  healthTone,
  IconCalendar,
  IconInitiatives,
  IconRoadmap,
  StatusIcon,
  statusLabel,
} from "../components/Icons";
import { Badge, EmptyState, PageHeader, SkeletonRows } from "../components/UI";

interface RoadmapData {
  projects: Array<{
    id: string;
    name: string;
    status: string;
    startDate: string | null;
    targetDate: string | null;
  }>;
  cycles: Array<{
    id: string;
    name: string;
    startDate: string;
    endDate: string;
    isActive: boolean;
  }>;
  initiatives: Array<{
    id: string;
    name: string;
    health: string;
    targetDate: string | null;
  }>;
  conflicts: Array<{ message: string }>;
}

export function RoadmapPage() {
  const { team } = useOutletContext<{ team: Team }>();

  const roadmapQ = useQuery({
    queryKey: ["roadmap", team.id],
    queryFn: () => apiFetch<RoadmapData>(`/api/teams/${team.id}/roadmap`),
  });

  const data = roadmapQ.data;
  const projects = data?.projects ?? [];
  const dates = projects
    .flatMap((p) => [p.startDate, p.targetDate])
    .map((d) => Date.parse(d ?? ""))
    .filter(Number.isFinite);
  const start = Math.min(...dates);
  const duration = Math.max(1, Math.max(...dates) - start);
  const position = (date: string) => (100 * (Date.parse(date) - start)) / duration;
  const cycles = data?.cycles ?? [];
  const initiatives = data?.initiatives ?? [];
  const conflicts = data?.conflicts ?? [];

  return (
    <div className="flex h-full flex-col">
      <PageHeader count={projects.length} icon={<IconRoadmap size={15} />} title="Roadmap" />

      <div className="verk-scroll-thin flex-1 space-y-5 overflow-auto p-5">
        {conflicts.length > 0 && (
          <div
            className="rounded-xl border border-danger/30 bg-danger-soft px-4 py-3 text-[12px] font-medium text-danger-soft-foreground"
            role="alert"
          >
            {conflicts.length} project dependencies need review.
          </div>
        )}

        {roadmapQ.isError ? (
          <LoadError query={roadmapQ} />
        ) : roadmapQ.isLoading ? (
          <SkeletonRows count={5} />
        ) : (
          <>
            {/* Active & Upcoming Cycles Strip */}
            {cycles.length > 0 && (
              <section className="rounded-lg border border-separator bg-background p-4">
                <h2 className="flex items-center gap-2 text-[12px] font-semibold uppercase tracking-wider text-muted">
                  <IconCalendar size={13} />
                  <span>Upcoming cycles</span>
                </h2>
                <div className="resource-grid mt-3">
                  {cycles.slice(0, 8).map((c) => (
                    <div
                      key={c.id}
                      className={`rounded-lg border px-3 py-2.5 text-[12px] ${
                        c.isActive
                          ? "border-accent/50 bg-accent-soft/45"
                          : "border-separator bg-surface/60"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="truncate font-semibold text-foreground">{c.name}</span>
                        {c.isActive && (
                          <Badge dot mono tone="accent">
                            Now
                          </Badge>
                        )}
                      </div>
                      <div className="mt-1 font-mono text-[11px] text-muted">
                        {c.startDate.slice(5, 10)} → {c.endDate.slice(5, 10)}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* Project Timeline */}
            <section className="rounded-lg border border-separator bg-background p-4">
              <div className="flex items-center justify-between">
                <h2 className="text-[13px] font-semibold text-foreground">Project schedule</h2>
                <span className="font-mono text-[11px] text-muted">{projects.length} total</span>
              </div>

              {projects.length === 0 ? (
                <div className="mt-3">
                  <EmptyState
                    description="Create projects with target dates to visualize your team's delivery timeline."
                    icon={<IconRoadmap size={18} />}
                    action={
                      <Link className="font-medium text-accent" to={`/t/${team.slug}/projects`}>
                        Go to projects
                      </Link>
                    }
                    title="No projects scheduled yet"
                  />
                </div>
              ) : (
                <div className="mt-3 divide-y divide-separator/70 overflow-hidden rounded-lg border border-separator">
                  {projects.map((p) => {
                    const left = p.startDate ? position(p.startDate) : 0;
                    const right = p.targetDate ? position(p.targetDate) : 100;
                    return (
                      <div
                        key={p.id}
                        className="grid items-center gap-3 bg-overlay px-4 py-3 lg:grid-cols-[minmax(160px,1.2fr)_2fr_auto]"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <StatusIcon size={14} status={p.status} />
                          <Link
                            className="truncate text-[13px] font-medium hover:text-accent"
                            to={`/t/${team.slug}/projects?project=${encodeURIComponent(p.id)}`}
                          >
                            {p.name}
                          </Link>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className="w-14 shrink-0 font-mono text-[11px] text-muted">
                            {p.startDate?.slice(5, 10) ?? "TBD"}
                          </span>
                          <div className="relative h-2.5 flex-1 overflow-hidden rounded-full bg-surface">
                            {p.startDate && p.targetDate && right >= left && (
                              <div
                                className="absolute h-full rounded-full bg-accent"
                                style={{
                                  left: `${Math.min(99, left)}%`,
                                  width: `${Math.max(1, right - left)}%`,
                                }}
                              />
                            )}
                          </div>
                          <span className="w-14 shrink-0 text-right font-mono text-[11px] text-muted">
                            {p.targetDate?.slice(5, 10) ?? "TBD"}
                          </span>
                        </div>
                        <Badge mono tone={healthTone(p.status)}>
                          {statusLabel(p.status)}
                        </Badge>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Initiatives Health */}
            <section className="rounded-lg border border-separator bg-background p-4">
              <h2 className="flex items-center gap-2 text-[13px] font-semibold text-foreground">
                <IconInitiatives className="text-muted" size={14} />
                <span>Initiatives Health</span>
              </h2>
              {initiatives.length === 0 ? (
                <p className="mt-2 text-[12px] text-muted">No initiatives created yet.</p>
              ) : (
                <div className="mt-3 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
                  {initiatives.map((i) => (
                    <div
                      key={i.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-separator bg-surface/60 px-3.5 py-2.5"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[13px] font-medium text-foreground">
                          {i.name}
                        </div>
                        {i.targetDate && (
                          <div className="font-mono text-[11px] text-muted">
                            Target {i.targetDate.slice(0, 10)}
                          </div>
                        )}
                      </div>
                      <Badge dot tone={healthTone(i.health)}>
                        {healthLabel(i.health)}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </>
        )}
      </div>
    </div>
  );
}
