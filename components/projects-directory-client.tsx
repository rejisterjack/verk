"use client";

import {
  CalendarIcon,
  FlagIcon,
  FolderIcon,
  MagnifyingGlassIcon,
  PlusIcon,
  XMarkIcon,
} from "@heroicons/react/24/outline";
import { Button, Input } from "@heroui/react";
import clsx from "clsx";
import NextLink from "next/link";
import { useMemo, useState } from "react";

import { EmptyState } from "@/components/empty-state";
import {
  CreateProjectForm,
  type ProjectFormOption,
} from "@/components/projects-page-forms";
import { SelectField } from "@/components/ui/select-field";

export type ProjectDirectoryItem = {
  id: string;
  name: string;
  summary: string;
  status: "BACKLOG" | "PLANNED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  customStatus?: { id: string; name: string; color: string; type: string } | null;
  startDate: string | null;
  targetDate: string | null;
  updatedAt: string;
  lead: { id: string; name: string | null; email: string } | null;
  initiative: { id: string; name: string } | null;
  milestoneCount: number;
  issueCount: number;
  doneCount: number;
};

const STATUS_META: Record<
  ProjectDirectoryItem["status"],
  { label: string; dot: string; badge: string }
> = {
  IN_PROGRESS: {
    label: "In progress",
    dot: "bg-accent",
    badge: "border-accent/30 bg-accent-soft text-accent-soft-foreground",
  },
  PLANNED: {
    label: "Planned",
    dot: "bg-warning",
    badge: "border-warning/30 bg-warning-soft text-warning-soft-foreground",
  },
  BACKLOG: {
    label: "Backlog",
    dot: "bg-muted/55",
    badge: "border-separator bg-default/70 text-muted",
  },
  COMPLETED: {
    label: "Completed",
    dot: "bg-success",
    badge: "border-success/30 bg-success-soft text-success-soft-foreground",
  },
  CANCELLED: {
    label: "Canceled",
    dot: "bg-danger/70",
    badge: "border-danger/25 bg-danger-soft text-danger-soft-foreground",
  },
};

const STATUS_TABS: {
  key: "ALL" | ProjectDirectoryItem["status"];
  label: string;
}[] = [
  { key: "ALL", label: "All" },
  { key: "IN_PROGRESS", label: "Active" },
  { key: "PLANNED", label: "Planned" },
  { key: "BACKLOG", label: "Backlog" },
  { key: "COMPLETED", label: "Completed" },
  { key: "CANCELLED", label: "Canceled" },
];

const SORT_OPTIONS: ProjectFormOption[] = [
  { id: "updated", label: "Recently updated" },
  { id: "name", label: "Name (A–Z)" },
  { id: "target", label: "Target date" },
  { id: "progress", label: "Progress" },
];

const SHORT_DATE = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});

function formatShortDate(iso: string | null): string | null {
  if (!iso) return null;
  const date = new Date(iso);

  return Number.isNaN(date.getTime()) ? null : SHORT_DATE.format(date);
}

function isOverdue(item: ProjectDirectoryItem, todayIso: string): boolean {
  if (!item.targetDate) return false;
  if (item.status === "COMPLETED" || item.status === "CANCELLED") return false;

  return item.targetDate.slice(0, 10) < todayIso;
}

function initialsFor(name: string | null, email: string): string {
  const src = (name || email).trim();
  const parts = src.split(/\s+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0]![0]}${parts[parts.length - 1]![0]}`.toUpperCase();
  }

  return src.slice(0, 2).toUpperCase();
}

export function ProjectsDirectoryClient({
  teamSlug,
  projects,
  members,
  initiatives,
  projectStates = [],
  canCreate,
  todayIso,
  createAction,
}: {
  teamSlug: string;
  projects: ProjectDirectoryItem[];
  members: ProjectFormOption[];
  initiatives: ProjectFormOption[];
  projectStates?: ProjectFormOption[];
  canCreate: boolean;
  todayIso: string;
  createAction: (formData: FormData) => void | Promise<void>;
}) {
  const [statusFilter, setStatusFilter] = useState<
    "ALL" | ProjectDirectoryItem["status"]
  >("ALL");
  const [customStatusFilter, setCustomStatusFilter] =
    useState<string>("__all__");
  const [initiativeFilter, setInitiativeFilter] = useState<string>("__all__");
  const [sortBy, setSortBy] = useState<string>("updated");
  const [query, setQuery] = useState("");
  const [showCreate, setShowCreate] = useState(
    () => projects.length === 0 && canCreate,
  );

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { ALL: projects.length };

    for (const p of projects) {
      counts[p.status] = (counts[p.status] ?? 0) + 1;
    }

    return counts;
  }, [projects]);

  const totalIssues = useMemo(
    () => projects.reduce((sum, p) => sum + p.issueCount, 0),
    [projects],
  );
  const totalDone = useMemo(
    () => projects.reduce((sum, p) => sum + p.doneCount, 0),
    [projects],
  );

  const initiativeOptions = useMemo<ProjectFormOption[]>(() => {
    if (!initiatives.length) return [];

    return [
      { id: "__all__", label: "All initiatives" },
      { id: "__none__", label: "No initiative" },
      ...initiatives,
    ];
  }, [initiatives]);

  const visibleProjects = useMemo(() => {
    const q = query.trim().toLowerCase();

    const filtered = projects.filter((project) => {
      if (statusFilter !== "ALL" && project.status !== statusFilter) {
        return false;
      }
      if (customStatusFilter === "__none__" && project.customStatus) {
        return false;
      }
      if (
        customStatusFilter !== "__all__" &&
        customStatusFilter !== "__none__" &&
        project.customStatus?.id !== customStatusFilter
      ) {
        return false;
      }
      if (initiativeFilter === "__none__" && project.initiative) {
        return false;
      }
      if (
        initiativeFilter !== "__all__" &&
        initiativeFilter !== "__none__" &&
        project.initiative?.id !== initiativeFilter
      ) {
        return false;
      }
      if (!q) return true;

      return (
        project.name.toLowerCase().includes(q) ||
        project.summary.toLowerCase().includes(q) ||
        (project.initiative?.name.toLowerCase().includes(q) ?? false) ||
        (project.lead?.name?.toLowerCase().includes(q) ?? false) ||
        (project.lead?.email.toLowerCase().includes(q) ?? false)
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortBy === "name") {
        return a.name.localeCompare(b.name);
      }
      if (sortBy === "target") {
        const ta = a.targetDate ? new Date(a.targetDate).getTime() : Infinity;
        const tb = b.targetDate ? new Date(b.targetDate).getTime() : Infinity;

        return ta - tb;
      }
      if (sortBy === "progress") {
        const pa = a.issueCount ? a.doneCount / a.issueCount : -1;
        const pb = b.issueCount ? b.doneCount / b.issueCount : -1;

        return pb - pa;
      }

      return new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime();
    });
  }, [
    projects,
    statusFilter,
    customStatusFilter,
    initiativeFilter,
    query,
    sortBy,
  ]);

  const hasFilters =
    statusFilter !== "ALL" ||
    customStatusFilter !== "__all__" ||
    initiativeFilter !== "__all__" ||
    query.trim().length > 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Sticky Filter & Controls Strip */}
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-2.5 border-b border-separator bg-background/95 px-4 py-2 backdrop-blur-md">
        {/* Status Filter Pills — toggle buttons, not tabs (they filter, no panels) */}
        <div
          aria-label="Filter projects by status"
          className="flex flex-wrap items-center gap-1"
          role="group"
        >
          {STATUS_TABS.map((tab) => {
            const count = statusCounts[tab.key] ?? 0;

            if (tab.key !== "ALL" && count === 0 && statusFilter !== tab.key) {
              return null;
            }
            const active = statusFilter === tab.key;

            return (
              <button
                key={tab.key}
                aria-pressed={active}
                className={clsx(
                  "inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-[12px] font-medium transition-colors",
                  active
                    ? "border-separator bg-default text-foreground shadow-sm"
                    : "border-separator/70 bg-transparent text-muted hover:bg-default/60 hover:text-foreground",
                )}
                type="button"
                onClick={() => setStatusFilter(tab.key)}
              >
                <span>{tab.label}</span>
                <span className="text-[11px] font-normal tabular-nums text-muted">
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search, Initiative Filter, Sort, New Project */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative flex items-center">
            <MagnifyingGlassIcon className="pointer-events-none absolute left-2.5 size-3.5 text-muted" />
            <Input
              aria-label="Search projects"
              className="h-7 w-44 pl-7 pr-7 text-[12px] sm:w-52"
              placeholder="Search projects…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query ? (
              <button
                aria-label="Clear search"
                className="absolute right-1.5 rounded-md p-0.5 text-muted hover:text-foreground"
                type="button"
                onClick={() => setQuery("")}
              >
                <XMarkIcon className="size-3.5" />
              </button>
            ) : null}
          </div>

          {projectStates.length > 0 ? (
            <div className="w-40">
              <SelectField
                hideLabel
                aria-label="Filter by project status"
                label="Project status"
                options={[
                  { id: "__all__", label: "All statuses" },
                  { id: "__none__", label: "Default status" },
                  ...projectStates,
                ]}
                size="sm"
                value={customStatusFilter}
                onChange={(k) =>
                  setCustomStatusFilter(k ? String(k) : "__all__")
                }
              />
            </div>
          ) : null}

          {initiativeOptions.length > 0 ? (
            <div className="w-40">
              <SelectField
                hideLabel
                aria-label="Filter by initiative"
                label="Initiative"
                options={initiativeOptions}
                size="sm"
                value={initiativeFilter}
                onChange={(k) => setInitiativeFilter(k ? String(k) : "__all__")}
              />
            </div>
          ) : null}

          <div className="w-44">
            <SelectField
              hideLabel
              aria-label="Sort projects"
              label="Sort"
              options={SORT_OPTIONS}
              size="sm"
              value={sortBy}
              onChange={(k) => setSortBy(k ? String(k) : "updated")}
            />
          </div>

          {canCreate ? (
            <Button
              className="h-7 text-[12px]"
              size="sm"
              variant={showCreate ? "secondary" : "primary"}
              onPress={() => setShowCreate((open) => !open)}
            >
              {showCreate ? (
                <XMarkIcon className="size-3.5" />
              ) : (
                <PlusIcon className="size-3.5" />
              )}
              <span>{showCreate ? "Hide form" : "New project"}</span>
            </Button>
          ) : null}
        </div>
      </div>

      {/* Scrollable Workspace Content */}
      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <div className="mx-auto w-full max-w-6xl space-y-4">
          {showCreate && canCreate ? (
            <CreateProjectForm
              action={createAction}
              initiatives={initiatives}
              members={members}
              projectStates={projectStates}
              onCancel={
                projects.length > 0 ? () => setShowCreate(false) : undefined
              }
            />
          ) : null}

          {projects.length > 0 ? (
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              <div className="rounded-lg border border-separator bg-overlay px-3.5 py-2.5 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Active
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                  {statusCounts.IN_PROGRESS ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-separator bg-overlay px-3.5 py-2.5 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Planned
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                  {statusCounts.PLANNED ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-separator bg-overlay px-3.5 py-2.5 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Completed
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-success">
                  {statusCounts.COMPLETED ?? 0}
                </p>
              </div>
              <div className="rounded-lg border border-separator bg-overlay px-3.5 py-2.5 shadow-sm">
                <p className="text-[11px] font-medium uppercase tracking-wider text-muted">
                  Issue completion
                </p>
                <p className="mt-0.5 text-lg font-semibold tabular-nums text-foreground">
                  {totalDone}/{totalIssues}
                  {totalIssues > 0 ? (
                    <span className="ml-1.5 text-[12px] font-normal text-muted">
                      ({Math.round((totalDone / totalIssues) * 100)}%)
                    </span>
                  ) : null}
                </p>
              </div>
            </div>
          ) : null}

          {projects.length === 0 ? (
            <EmptyState
              action={
                canCreate && !showCreate ? (
                  <Button
                    className="h-7 text-[12px]"
                    size="sm"
                    variant="primary"
                    onPress={() => setShowCreate(true)}
                  >
                    <PlusIcon className="size-3.5" />
                    <span>New project</span>
                  </Button>
                ) : undefined
              }
              description="Group related issues into milestones, assign a project lead, and link deliverables to your roadmap initiatives."
              title="No projects yet"
            />
          ) : visibleProjects.length === 0 ? (
            <div className="rounded-xl border border-separator bg-overlay px-6 py-10 text-center shadow-sm">
              <p className="text-[13px] font-medium text-foreground">
                No projects match these filters
              </p>
              <p className="mt-1 text-[12px] text-muted">
                Try clearing the search query, initiative filter, or status tab.
              </p>
              {hasFilters ? (
                <Button
                  className="mt-3"
                  size="sm"
                  variant="secondary"
                  onPress={() => {
                    setStatusFilter("ALL");
                    setCustomStatusFilter("__all__");
                    setInitiativeFilter("__all__");
                    setQuery("");
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
            </div>
          ) : (
            <div className="overflow-hidden rounded-lg border border-separator/80 bg-background">
              {/* Linear-style quiet directory header */}
              <div className="hidden items-center gap-4 border-b border-separator/70 bg-surface/50 px-4 py-2 text-[11px] font-medium text-muted md:flex">
                <span className="min-w-0 flex-1">Name</span>
                <span className="hidden w-36 shrink-0 xl:block">
                  Initiative
                </span>
                <span className="hidden w-32 shrink-0 lg:block">Lead</span>
                <span className="hidden w-32 shrink-0 lg:block">
                  Target date
                </span>
                <span className="w-28 shrink-0">Issues</span>
                <span className="w-28 shrink-0">Status</span>
              </div>

              <ul className="divide-y divide-separator/60">
                {visibleProjects.map((project) => {
                  const statusMeta = STATUS_META[project.status];
                  const pct = project.issueCount
                    ? Math.round((project.doneCount / project.issueCount) * 100)
                    : 0;
                  const targetLabel = formatShortDate(project.targetDate);
                  const startLabel = formatShortDate(project.startDate);
                  const overdue = isOverdue(project, todayIso);

                  return (
                    <li key={project.id}>
                      <NextLink
                        className="group flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 text-[13px] transition-colors hover:bg-default/45 md:flex-nowrap"
                        href={`/t/${teamSlug}/projects/${project.id}`}
                      >
                        {/* Project Title + Summary — basis-full keeps the title
                            readable on phones; fixed-width siblings wrap below. */}
                        <div className="flex min-w-0 flex-1 basis-full items-start gap-2.5 md:basis-0">
                          <span className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md border border-separator bg-surface text-muted transition-colors group-hover:border-accent/40 group-hover:text-accent">
                            <FolderIcon className="size-3.5" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className="truncate font-medium text-foreground transition-colors group-hover:text-accent"
                                title={project.name}
                              >
                                {project.name}
                              </span>
                              {project.milestoneCount > 0 ? (
                                <span className="inline-flex items-center gap-1 rounded-full border border-separator bg-surface px-1.5 py-px text-[11px] font-medium text-muted">
                                  <FlagIcon className="size-2.5" />
                                  <span>{project.milestoneCount}</span>
                                </span>
                              ) : null}
                            </div>
                            <p className="mt-0.5 truncate text-[12px] text-muted">
                              {project.summary || "No summary added"}
                            </p>
                          </div>
                        </div>

                        {/* Initiative */}
                        <div className="hidden w-36 shrink-0 xl:block">
                          {project.initiative ? (
                            <span
                              className="inline-flex max-w-full items-center truncate rounded-full border border-separator bg-background px-2 py-0.5 text-[11px] font-medium text-muted"
                              title={project.initiative.name}
                            >
                              {project.initiative.name}
                            </span>
                          ) : (
                            <span className="text-[11px] text-muted">—</span>
                          )}
                        </div>

                        {/* Lead */}
                        <div className="hidden w-32 shrink-0 items-center gap-1.5 lg:flex">
                          {project.lead ? (
                            <>
                              <span
                                aria-hidden
                                className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-accent-soft text-[11px] font-semibold text-accent-soft-foreground ring-1 ring-accent/25"
                              >
                                {initialsFor(
                                  project.lead.name,
                                  project.lead.email,
                                )}
                              </span>
                              <span
                                className="truncate text-[12px] text-foreground/85"
                                title={project.lead.name ?? project.lead.email}
                              >
                                {project.lead.name ?? project.lead.email}
                              </span>
                            </>
                          ) : (
                            <span className="text-[11px] text-muted">—</span>
                          )}
                        </div>

                        {/* Target date */}
                        <div className="hidden w-32 shrink-0 items-center gap-1.5 text-[12px] lg:flex">
                          {targetLabel || startLabel ? (
                            <span
                              className={clsx(
                                "inline-flex items-center gap-1 truncate tabular-nums",
                                overdue
                                  ? "font-medium text-danger"
                                  : "text-muted",
                              )}
                              title={
                                startLabel && targetLabel
                                  ? `${startLabel} → ${targetLabel}`
                                  : (targetLabel ?? startLabel ?? undefined)
                              }
                            >
                              <CalendarIcon className="size-3.5 shrink-0" />
                              <span className="truncate">
                                {targetLabel ?? `Starts ${startLabel}`}
                              </span>
                            </span>
                          ) : (
                            <span className="text-[11px] text-muted">—</span>
                          )}
                        </div>

                        {/* Issues & completion % */}
                        <div className="flex w-28 shrink-0 items-center gap-2">
                          <span className="text-[12px] tabular-nums text-muted">
                            {project.issueCount}
                          </span>
                          <div
                            aria-hidden
                            className="h-1.5 w-12 overflow-hidden rounded-full bg-default"
                          >
                            <div
                              className={clsx(
                                "h-full rounded-full transition-[width]",
                                pct === 100 ? "bg-success" : "bg-accent",
                              )}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="text-[11px] tabular-nums text-muted">
                            {pct}%
                          </span>
                        </div>

                        {/* Status */}
                        <div className="w-28 shrink-0">
                          {project.customStatus ? (
                            <span className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-separator bg-background px-2 py-0.5 text-[11px] font-medium leading-4 text-foreground">
                              <span
                                aria-hidden
                                className="size-1.5 shrink-0 rounded-full"
                                style={{
                                  backgroundColor: project.customStatus.color,
                                }}
                              />
                              <span className="truncate">
                                {project.customStatus.name}
                              </span>
                            </span>
                          ) : (
                            <span
                              className={clsx(
                                "inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[11px] font-medium leading-4",
                                statusMeta.badge,
                              )}
                            >
                              <span
                                aria-hidden
                                className={clsx(
                                  "size-1.5 shrink-0 rounded-full",
                                  statusMeta.dot,
                                )}
                              />
                              {statusMeta.label}
                            </span>
                          )}
                        </div>
                      </NextLink>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
