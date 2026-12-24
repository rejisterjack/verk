import { useOutletContext } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";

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

  return (
    <div className="space-y-6 p-6">
      <div>
        <h1 className="text-base font-semibold">Roadmap & Portfolio Timeline</h1>
        <p className="text-xs text-muted">
          Initiatives, projects, cycles, and dependency conflict detection across your team.
        </p>
      </div>

      {(data?.conflicts.length ?? 0) > 0 && (
        <div className="rounded-lg border border-danger/40 bg-danger/10 p-3 text-xs text-danger">
          {data!.conflicts.length} circular project dependency conflict(s) detected.
        </div>
      )}

      <section className="rounded-xl border border-separator bg-overlay p-4">
        <h2 className="text-sm font-semibold">Project Schedule</h2>
        <div className="mt-3 space-y-2.5">
          {(data?.projects ?? []).map((p) => (
            <div
              key={p.id}
              className="rounded-lg border border-separator bg-surface p-3 text-xs"
            >
              <div className="flex items-center justify-between">
                <span className="font-medium text-foreground">{p.name}</span>
                <span className="rounded-full bg-default px-2 py-0.5 font-mono text-[10px] text-muted">
                  {p.status}
                </span>
              </div>
              <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-default">
                <div
                  className="h-full rounded-full bg-accent"
                  style={{
                    width:
                      p.status === "COMPLETED"
                        ? "100%"
                        : p.status === "IN_PROGRESS"
                          ? "60%"
                          : "25%",
                  }}
                />
              </div>
              <div className="mt-1 flex justify-between font-mono text-[10px] text-muted">
                <span>Start: {p.startDate?.slice(0, 10) ?? "TBD"}</span>
                <span>Target: {p.targetDate?.slice(0, 10) ?? "TBD"}</span>
              </div>
            </div>
          ))}
          {(data?.projects.length ?? 0) === 0 && (
            <p className="text-xs text-muted">No projects scheduled yet.</p>
          )}
        </div>
      </section>

      <section className="rounded-xl border border-separator bg-overlay p-4">
        <h2 className="text-sm font-semibold">Initiatives Health</h2>
        <div className="mt-3 grid gap-2 sm:grid-cols-2">
          {(data?.initiatives ?? []).map((i) => (
            <div
              key={i.id}
              className="flex items-center justify-between rounded-lg border border-separator bg-surface px-3 py-2.5 text-xs"
            >
              <span className="font-medium">{i.name}</span>
              <span className="rounded-full bg-default px-2 py-0.5 font-mono text-[10px] text-accent">
                {i.health}
              </span>
            </div>
          ))}
          {(data?.initiatives.length ?? 0) === 0 && (
            <p className="text-xs text-muted">No initiatives created yet.</p>
          )}
        </div>
      </section>
    </div>
  );
}