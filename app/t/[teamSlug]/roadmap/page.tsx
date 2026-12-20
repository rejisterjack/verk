import type { Health, RoadmapNode } from "@/lib/roadmap";

import NextLink from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/empty-state";
import { ViewToolbar } from "@/components/page-header";
import { RoadmapReschedule } from "@/components/roadmap-reschedule";
import { requireTeamBySlug } from "@/lib/rbac";
import { dependencyReport } from "@/lib/services/project-dependencies";
import { getRoadmap } from "@/lib/services/roadmap";

const HEALTH: Record<
  Health,
  { label: string; badgeClass: string; dotClass: string }
> = {
  ON_TRACK: {
    label: "On track",
    badgeClass:
      "border-success/30 bg-success-soft text-success-soft-foreground",
    dotClass: "bg-success",
  },
  AT_RISK: {
    label: "At risk",
    badgeClass:
      "border-warning/30 bg-warning-soft text-warning-soft-foreground",
    dotClass: "bg-warning",
  },
  OFF_TRACK: {
    label: "Off track",
    badgeClass: "border-danger/30 bg-danger-soft text-danger-soft-foreground",
    dotClass: "bg-danger",
  },
};

function day(date: Date | null) {
  return date ? date.toISOString().slice(0, 10) : "No date";
}

function Bar({ percent }: { percent: number }) {
  return (
    <div
      aria-label={`${percent}% done`}
      className="h-1.5 w-24 shrink-0 overflow-hidden rounded-full bg-default"
      role="img"
    >
      <div
        className="h-full rounded-full bg-accent"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}

function HealthBadge({
  health,
  declared,
}: {
  health: Health;
  declared?: string;
}) {
  const info = HEALTH[health];
  const differs = declared && declared !== health;

  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium ${info.badgeClass}`}
      >
        <span className={`size-1.5 rounded-full ${info.dotClass}`} />
        {info.label}
      </span>
      {differs ? (
        <span className="text-[11px] text-muted">
          (set to {HEALTH[declared as Health]?.label.toLowerCase() ?? declared})
        </span>
      ) : null}
    </span>
  );
}

function countStats(nodes: RoadmapNode[]): {
  initiatives: number;
  projects: number;
  onTrack: number;
  attention: number;
} {
  let initiatives = 0;
  let projects = 0;
  let onTrack = 0;
  let attention = 0;

  for (const node of nodes) {
    initiatives += 1;
    if (node.health === "ON_TRACK") onTrack += 1;
    else attention += 1;

    for (const p of node.projects) {
      projects += 1;
      if (p.health === "ON_TRACK") onTrack += 1;
      else attention += 1;
    }

    const sub = countStats(node.children);

    initiatives += sub.initiatives;
    projects += sub.projects;
    onTrack += sub.onTrack;
    attention += sub.attention;
  }

  return { initiatives, projects, onTrack, attention };
}

function RoadmapProjectRows({
  node,
  teamSlug,
  canEdit,
  depth = 0,
}: {
  node: RoadmapNode;
  teamSlug: string;
  canEdit: boolean;
  depth?: number;
}) {
  return (
    <>
      {node.projects.length > 0 ? (
        <ul className="divide-y divide-separator/70">
          {node.projects.map((project) => (
            <li
              key={project.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 text-[13px] transition-colors hover:bg-surface/40"
              style={
                depth > 0 ? { paddingLeft: `${16 + depth * 16}px` } : undefined
              }
            >
              <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">
                <NextLink
                  className="truncate font-medium text-foreground hover:text-accent"
                  href={`/t/${teamSlug}/projects/${project.id}`}
                >
                  {project.name}
                </NextLink>
                {project.customStatus ? (
                  <span className="inline-flex items-center gap-1.5 rounded-full border border-separator bg-background px-2 py-0.5 text-[11px] font-medium text-foreground">
                    <span
                      aria-hidden
                      className="size-1.5 rounded-full"
                      style={{ backgroundColor: project.customStatus.color }}
                    />
                    {project.customStatus.name}
                  </span>
                ) : null}
                <HealthBadge health={project.health} />
                <span className="whitespace-nowrap text-[12px] tabular-nums text-muted">
                  {day(project.start)} → {day(project.target)}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Bar percent={project.rollup.percent} />
                  <span className="w-20 text-right text-[12px] tabular-nums text-muted">
                    {project.rollup.done}/{project.rollup.total} ·{" "}
                    {project.rollup.percent}%
                  </span>
                </div>
                {canEdit ? (
                  <RoadmapReschedule
                    projectId={project.id}
                    start={project.start ? day(project.start) : ""}
                    target={project.target ? day(project.target) : ""}
                    teamSlug={teamSlug}
                  />
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      ) : node.children.length === 0 ? (
        <p className="px-4 py-3 text-[12px] text-muted">
          No projects assigned to this initiative yet.
        </p>
      ) : null}

      {node.children.map((child) => (
        <div
          key={child.id}
          className="ml-4 border-l-2 border-separator border-t border-t-separator/70"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 bg-surface/40 px-4 py-2.5 text-[13px]">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <span className="font-semibold text-foreground">
                {child.name}
              </span>
              <HealthBadge
                declared={child.declaredHealth}
                health={child.health}
              />
              {child.target ? (
                <span className="whitespace-nowrap text-[12px] tabular-nums text-muted">
                  Target {day(child.target)}
                </span>
              ) : null}
            </div>
            <div className="flex items-center gap-2">
              <Bar percent={child.rollup.percent} />
              <span className="w-20 text-right text-[12px] tabular-nums text-muted">
                {child.rollup.done}/{child.rollup.total} ·{" "}
                {child.rollup.percent}%
              </span>
            </div>
          </div>
          <RoadmapProjectRows
            canEdit={canEdit}
            depth={depth + 1}
            node={child}
            teamSlug={teamSlug}
          />
        </div>
      ))}
    </>
  );
}

export default async function RoadmapPage({
  params,
}: {
  params: Promise<{ teamSlug: string }>;
}) {
  const { teamSlug } = await params;
  let teamCtx;

  try {
    teamCtx = await requireTeamBySlug(teamSlug, "GUEST");
  } catch {
    notFound();
  }
  const [{ roots, loose }, report] = await Promise.all([
    getRoadmap(teamCtx.team.id, teamCtx.user.id),
    dependencyReport(teamCtx.team.id, teamCtx.user.id),
  ]);
  const empty = roots.length === 0 && loose.projects.length === 0;
  const canEdit = teamCtx.membership.role !== "GUEST";
  const stats = countStats(roots);
  const totalProjects = stats.projects + loose.projects.length;

  return (
    <div className="flex flex-col">
      <ViewToolbar
        actions={
          <div className="flex items-center gap-2">
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/initiatives`}
            >
              Initiatives
            </NextLink>
            <NextLink
              className="inline-flex h-7 items-center rounded-md border border-separator bg-surface px-2.5 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
              href={`/t/${teamSlug}/timeline`}
            >
              Timeline →
            </NextLink>
          </div>
        }
        description="Initiatives and their projects, with progress rolled up from issues and computed health."
        title="Roadmap"
      />

      <div className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 md:px-6">
        {!empty ? (
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Initiatives
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {stats.initiatives}
              </p>
            </div>
            <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Projects
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-foreground">
                {totalProjects}
              </p>
            </div>
            <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                On track
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-success">
                {stats.onTrack +
                  loose.projects.filter((p) => p.health === "ON_TRACK").length}
              </p>
            </div>
            <div className="rounded-xl border border-separator bg-overlay px-4 py-3 shadow-sm">
              <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                Needs attention
              </p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-warning">
                {stats.attention +
                  loose.projects.filter((p) => p.health !== "ON_TRACK").length}
              </p>
            </div>
          </section>
        ) : null}

        {report.conflicts.length ? (
          <section
            aria-label="Dependency conflicts"
            className="rounded-xl border border-warning/40 bg-warning-soft p-4 text-[12px]"
          >
            <p className="font-semibold text-warning-soft-foreground">
              {report.conflicts.length} dependency conflict
              {report.conflicts.length === 1 ? "" : "s"}
            </p>
            <ul className="mt-1.5 space-y-1 text-foreground">
              {report.conflicts.map((item) => (
                <li key={item.projectId + item.dependsOnId}>
                  <NextLink
                    className="hover:text-accent hover:underline"
                    href={`/t/${teamSlug}/projects/${item.projectId}`}
                  >
                    {item.message}
                  </NextLink>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {empty ? (
          <EmptyState
            action={
              <NextLink
                className="inline-flex h-8 items-center rounded-md border border-separator bg-surface px-3 text-[12px] font-medium text-foreground transition-colors hover:bg-default"
                href={`/t/${teamSlug}/initiatives`}
              >
                Create an initiative →
              </NextLink>
            }
            description="Nothing planned yet. Create an initiative and give projects a start and target date."
            title="Roadmap is empty"
          />
        ) : (
          <div className="space-y-4">
            {roots.map((root) => (
              <section
                key={root.id}
                className="overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator bg-surface/60 px-4 py-3">
                  <div className="flex min-w-0 flex-wrap items-center gap-2.5">
                    <h2 className="text-[16px] font-semibold text-foreground">
                      {root.name}
                    </h2>
                    <HealthBadge
                      declared={root.declaredHealth}
                      health={root.health}
                    />
                    {root.target ? (
                      <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] tabular-nums text-muted">
                        Target {day(root.target)}
                      </span>
                    ) : null}
                  </div>
                  <div className="flex items-center gap-2">
                    <Bar percent={root.rollup.percent} />
                    <span className="w-20 text-right text-[12px] tabular-nums text-muted">
                      {root.rollup.done}/{root.rollup.total} ·{" "}
                      {root.rollup.percent}%
                    </span>
                  </div>
                </div>
                <RoadmapProjectRows
                  canEdit={canEdit}
                  node={root}
                  teamSlug={teamSlug}
                />
              </section>
            ))}

            {loose.projects.length ? (
              <section className="overflow-hidden rounded-xl border border-separator bg-overlay shadow-sm">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator bg-surface/60 px-4 py-3">
                  <div className="flex items-center gap-2.5">
                    <h2 className="text-[16px] font-semibold text-foreground">
                      {loose.name}
                    </h2>
                    <span className="rounded-full border border-separator bg-surface px-2 py-0.5 text-[11px] tabular-nums text-muted">
                      {loose.projects.length}{" "}
                      {loose.projects.length === 1 ? "project" : "projects"}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <Bar percent={loose.rollup.percent} />
                    <span className="w-20 text-right text-[12px] tabular-nums text-muted">
                      {loose.rollup.done}/{loose.rollup.total} ·{" "}
                      {loose.rollup.percent}%
                    </span>
                  </div>
                </div>
                <RoadmapProjectRows
                  canEdit={canEdit}
                  node={loose}
                  teamSlug={teamSlug}
                />
              </section>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
