"use client";

import { Button } from "@heroui/react";
import { useState } from "react";
import {
  SparklesIcon,
  CommandLineIcon,
  ChevronDownIcon,
  AdjustmentsHorizontalIcon,
  PlusIcon,
} from "@heroicons/react/24/outline";

import { VerkIcon } from "@/components/verk-logo";

interface Issue {
  id: string;
  title: string;
  priority: "Urgent" | "High" | "Med" | "Low";
  assignee: string;
  isAgent?: boolean;
  cycle: string;
}

type ViewMode = "board" | "list" | "roadmap";
type CycleKey = "cycle4" | "cycle5";

const cycleIssues: Record<CycleKey, Record<string, Issue[]>> = {
  cycle4: {
    Backlog: [
      {
        id: "VRK-18",
        title: "Role-based access & team invitation tokens",
        priority: "Med",
        assignee: "Rupam",
        cycle: "Cycle 4",
      },
      {
        id: "VRK-19",
        title: "Automated Neon database scale-to-zero alerts",
        priority: "Low",
        assignee: "Claude",
        isAgent: true,
        cycle: "Cycle 4",
      },
    ],
    Todo: [
      {
        id: "VRK-06",
        title: "Expose MCP endpoint for Claude Code & Cursor",
        priority: "Urgent",
        assignee: "Claude",
        isAgent: true,
        cycle: "Cycle 4",
      },
      {
        id: "VRK-07",
        title: "One-click Vercel Deploy template with Neon ORM",
        priority: "High",
        assignee: "Rupam",
        cycle: "Cycle 4",
      },
    ],
    "In Progress": [
      {
        id: "VRK-03",
        title: "Keyboard navigation router (G then B, ⌘K)",
        priority: "High",
        assignee: "Rupam",
        cycle: "Cycle 4",
      },
      {
        id: "VRK-12",
        title: "High-density list view with status filter",
        priority: "Med",
        assignee: "Claude",
        isAgent: true,
        cycle: "Cycle 4",
      },
    ],
    Done: [
      {
        id: "VRK-01",
        title: "Next.js App Router full-stack architecture",
        priority: "High",
        assignee: "Rupam",
        cycle: "Cycle 3",
      },
      {
        id: "VRK-02",
        title: "Auth.js v5 credential & session cookies",
        priority: "High",
        assignee: "Rupam",
        cycle: "Cycle 3",
      },
      {
        id: "VRK-05",
        title: "Serverless Prisma schema auto-migrations",
        priority: "Urgent",
        assignee: "Rupam",
        cycle: "Cycle 3",
      },
    ],
  },
  cycle5: {
    Backlog: [
      {
        id: "VRK-25",
        title: "GitHub webhook auto-close on PR merge",
        priority: "Med",
        assignee: "Rupam",
        cycle: "Cycle 5",
      },
    ],
    Todo: [
      {
        id: "VRK-26",
        title: "Linear CSV bulk issue importer",
        priority: "High",
        assignee: "Claude",
        isAgent: true,
        cycle: "Cycle 5",
      },
      {
        id: "VRK-27",
        title: "Scoped agent API keys per workspace",
        priority: "Urgent",
        assignee: "Rupam",
        cycle: "Cycle 5",
      },
    ],
    "In Progress": [
      {
        id: "VRK-24",
        title: "Offline IndexedDB sync conflict dialog",
        priority: "High",
        assignee: "Claude",
        isAgent: true,
        cycle: "Cycle 5",
      },
    ],
    Done: [
      {
        id: "VRK-23",
        title: "Tiptap collaborative spec mentions",
        priority: "Med",
        assignee: "Rupam",
        cycle: "Cycle 5",
      },
    ],
  },
};

const queuedAgentIssues: Issue[] = [
  {
    id: "VRK-20",
    title: "Auto-triaged regression in /api/mcp endpoint",
    priority: "Urgent",
    assignee: "Claude",
    isAgent: true,
    cycle: "Cycle 4",
  },
  {
    id: "VRK-21",
    title: "Add optimistic rollback on 409 revision conflict",
    priority: "High",
    assignee: "Claude",
    isAgent: true,
    cycle: "Cycle 4",
  },
  {
    id: "VRK-22",
    title: "Verify WCAG contrast across custom theme accents",
    priority: "Med",
    assignee: "Claude",
    isAgent: true,
    cycle: "Cycle 4",
  },
];

export function HeroShowcase() {
  const [activeCycle, setActiveCycle] = useState<CycleKey>("cycle4");
  const [viewMode, setViewMode] = useState<ViewMode>("board");
  const [addedIssues, setAddedIssues] = useState<Issue[]>([]);
  const [cmdOpen, setCmdOpen] = useState(false);

  const baseColumns = cycleIssues[activeCycle];
  const columns: Record<string, Issue[]> = {
    ...baseColumns,
    Todo:
      activeCycle === "cycle4"
        ? [...addedIssues, ...baseColumns.Todo]
        : baseColumns.Todo,
  };

  const allIssues = Object.entries(columns).flatMap(([status, list]) =>
    list.map((issue) => ({ ...issue, status })),
  );
  const issueCount = allIssues.length;

  const handleSimulateAgentAdd = () => {
    setActiveCycle("cycle4");
    setAddedIssues((prev) => {
      if (prev.length >= queuedAgentIssues.length) return [];
      const next = queuedAgentIssues[prev.length]!;

      return [next, ...prev];
    });
  };

  const cycleLabel =
    activeCycle === "cycle4"
      ? "Active: Cycle 04 (Sprint)"
      : "Upcoming: Cycle 05 (Next)";

  const doneCount = columns.Done?.length ?? 0;
  const inProgressCount = columns["In Progress"]?.length ?? 0;
  const todoCount = columns.Todo?.length ?? 0;
  const backlogCount = columns.Backlog?.length ?? 0;
  const completionPct = issueCount
    ? Math.round((doneCount / issueCount) * 100)
    : 0;

  return (
    <div className="relative mx-auto mt-10 w-full max-w-5xl">
      {/* Ambient lighting glow */}
      <div
        aria-hidden
        className="pointer-events-none absolute -top-14 left-1/2 h-[300px] w-[84%] -translate-x-1/2 rounded-full bg-gradient-to-tr from-accent/20 via-accent/10 to-transparent blur-3xl"
      />

      {/* Main framed container */}
      <div className="relative overflow-hidden rounded-xl border border-separator bg-surface shadow-2xl transition-all duration-300">
        {/* App Title Bar / Chrome */}
        <div className="flex min-h-12 flex-wrap items-center justify-between gap-2 border-b border-separator bg-surface px-4 py-2">
          <div className="flex items-center gap-3">
            <div className="flex items-center gap-1.5">
              <span className="inline-block h-3 w-3 rounded-full bg-danger/80" />
              <span className="inline-block h-3 w-3 rounded-full bg-warning/80" />
              <span className="inline-block h-3 w-3 rounded-full bg-success/80" />
            </div>
            <span className="rounded-full border border-separator bg-overlay px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wider text-muted">
              Sample
            </span>

            <div className="hidden sm:flex items-center gap-2 border-l border-separator pl-3 text-xs text-muted">
              <VerkIcon glow={false} size={16} />
              <span className="font-display font-semibold text-foreground">
                Verk Workspace
              </span>
              <span className="text-muted">/</span>
              <Button
                className="h-7 items-center gap-1 rounded-md border border-separator bg-overlay px-2.5 text-xs text-foreground hover:border-foreground/30"
                size="sm"
                variant="ghost"
                onPress={() =>
                  setActiveCycle((prev) =>
                    prev === "cycle4" ? "cycle5" : "cycle4",
                  )
                }
              >
                <span>{cycleLabel}</span>
                <ChevronDownIcon className="h-3 w-3 text-muted" />
              </Button>
            </div>
          </div>

          <div className="relative flex items-center gap-2">
            <Button
              aria-expanded={cmdOpen}
              className="hidden h-7 items-center gap-1.5 rounded-md border border-separator bg-overlay px-2.5 font-mono text-[11px] text-muted hover:border-foreground/30 hover:text-foreground md:inline-flex"
              size="sm"
              variant="ghost"
              onPress={() => setCmdOpen((v) => !v)}
            >
              <CommandLineIcon className="h-3.5 w-3.5 text-accent" />
              <span>⌘K Command Menu</span>
            </Button>

            {cmdOpen && (
              <div className="absolute right-0 top-9 z-30 w-64 rounded-lg border border-separator bg-overlay p-2 text-left shadow-xl">
                <div className="px-2 py-1 font-mono text-[10px] uppercase tracking-wider text-muted">
                  Quick Actions
                </div>
                <div className="mt-1 flex flex-col gap-0.5">
                  <button
                    className="flex h-7 items-center justify-between rounded-md px-2 text-xs text-foreground hover:bg-default"
                    type="button"
                    onClick={() => {
                      setViewMode("board");
                      setCmdOpen(false);
                    }}
                  >
                    <span>Switch to Board View</span>
                    <kbd className="font-mono text-[10px] text-muted">G B</kbd>
                  </button>
                  <button
                    className="flex h-7 items-center justify-between rounded-md px-2 text-xs text-foreground hover:bg-default"
                    type="button"
                    onClick={() => {
                      setViewMode("list");
                      setCmdOpen(false);
                    }}
                  >
                    <span>Switch to List View</span>
                    <kbd className="font-mono text-[10px] text-muted">G L</kbd>
                  </button>
                  <button
                    className="flex h-7 items-center justify-between rounded-md px-2 text-xs text-foreground hover:bg-default"
                    type="button"
                    onClick={() => {
                      setViewMode("roadmap");
                      setCmdOpen(false);
                    }}
                  >
                    <span>Open Cycle Roadmaps</span>
                    <kbd className="font-mono text-[10px] text-muted">G C</kbd>
                  </button>
                  <button
                    className="flex h-7 items-center justify-between rounded-md px-2 text-xs text-accent hover:bg-default"
                    type="button"
                    onClick={() => {
                      handleSimulateAgentAdd();
                      setCmdOpen(false);
                    }}
                  >
                    <span>Create Agent Issue</span>
                    <kbd className="font-mono text-[10px] text-muted">C</kbd>
                  </button>
                </div>
              </div>
            )}

            <span className="inline-flex h-7 items-center gap-1.5 rounded-full border border-accent/30 bg-accent-soft px-2.5 font-mono text-[11px] font-semibold text-accent-soft-foreground">
              <SparklesIcon className="h-3 w-3 text-accent" />
              <span>MCP Native</span>
            </span>

            <Button
              className="h-7 items-center gap-1 rounded-md px-2.5 text-xs font-semibold shadow-xs"
              size="sm"
              onPress={handleSimulateAgentAdd}
            >
              <PlusIcon className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {addedIssues.length >= queuedAgentIssues.length
                  ? "Reset Issues"
                  : "Add Agent Issue"}
              </span>
              <span className="sm:hidden">Add</span>
            </Button>
          </div>
        </div>

        {/* Board Header Utilities */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-separator/80 bg-background/60 px-4 py-2 text-xs text-muted">
          <div className="flex items-center gap-1" role="tablist">
            {(
              [
                { id: "board", label: "Board View" },
                { id: "list", label: "List View" },
                { id: "roadmap", label: "Cycle Roadmaps" },
              ] as const
            ).map((tab) => {
              const active = viewMode === tab.id;

              return (
                <button
                  key={tab.id}
                  aria-selected={active}
                  className={`h-7 rounded-md px-2.5 text-xs transition-colors ${
                    tab.id === "roadmap"
                      ? "hidden sm:inline-flex items-center"
                      : "inline-flex items-center"
                  } ${
                    active
                      ? "bg-overlay font-semibold text-foreground shadow-xs border border-separator"
                      : "border border-transparent text-muted hover:bg-default/60 hover:text-foreground"
                  }`}
                  role="tab"
                  type="button"
                  onClick={() => setViewMode(tab.id)}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>
          <div className="flex items-center gap-3 text-[11px]">
            <span className="flex items-center gap-1">
              <AdjustmentsHorizontalIcon className="h-3.5 w-3.5" /> Filter:{" "}
              {activeCycle === "cycle4" ? "Cycle 04" : "Cycle 05"}
            </span>
            <span className="font-mono font-medium text-accent">
              {issueCount} issues
            </span>
          </div>
        </div>

        {/* View Canvas */}
        {viewMode === "board" && (
          <div className="grid grid-cols-1 gap-3 bg-background/70 p-4 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries(columns).map(([colName, colIssues]) => (
              <div
                key={colName}
                className="flex flex-col gap-2 rounded-xl border border-separator/80 bg-surface p-2.5"
              >
                <div className="flex items-center justify-between px-1.5 py-1">
                  <div className="flex items-center gap-2">
                    <span
                      className={`h-2 w-2 rounded-full ${
                        colName === "Done"
                          ? "bg-success"
                          : colName === "In Progress"
                            ? "bg-accent"
                            : colName === "Todo"
                              ? "bg-warning"
                              : "bg-muted"
                      }`}
                    />
                    <span className="font-mono text-xs font-semibold uppercase tracking-wider text-muted">
                      {colName}
                    </span>
                  </div>
                  <span className="rounded border border-separator bg-overlay px-1.5 py-0.5 font-mono text-[10px] text-muted">
                    {colIssues.length}
                  </span>
                </div>

                <div className="flex flex-col gap-2">
                  {colIssues.map((issue) => (
                    <div
                      key={issue.id}
                      className="group cursor-default rounded-lg border border-separator bg-overlay p-3 text-left shadow-xs transition-all duration-150 hover:-translate-y-0.5 hover:border-accent/50 hover:shadow-md"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span className="font-mono font-medium text-muted">
                          {issue.id}
                        </span>
                        <div className="flex items-center gap-1.5">
                          {issue.isAgent && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[9px] font-semibold text-accent-soft-foreground">
                              🤖 Agent
                            </span>
                          )}
                          <span
                            className={`font-mono text-[10px] font-semibold ${
                              issue.priority === "Urgent"
                                ? "text-danger"
                                : issue.priority === "High"
                                  ? "text-accent"
                                  : "text-muted"
                            }`}
                          >
                            {issue.priority}
                          </span>
                        </div>
                      </div>
                      <p className="mt-1.5 text-xs font-medium leading-snug text-foreground">
                        {issue.title}
                      </p>
                      <div className="mt-2.5 flex items-center justify-between border-t border-separator/60 pt-2 text-[10px] text-muted">
                        <span className="flex items-center gap-1.5 font-mono text-[10px]">
                          <span className="inline-flex h-4 w-4 items-center justify-center rounded-full border border-separator bg-surface font-semibold text-[9px] text-foreground">
                            {issue.assignee[0]}
                          </span>
                          {issue.assignee}
                        </span>
                        <span className="rounded border border-separator/70 bg-surface px-1.5 py-0.5 font-mono text-[9px] text-muted">
                          {issue.cycle}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        {viewMode === "list" && (
          <div className="bg-background/70 p-4">
            <div className="divide-y divide-separator/70 overflow-hidden rounded-lg border border-separator bg-overlay text-left">
              {allIssues.map((issue) => (
                <div
                  key={issue.id}
                  className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs hover:bg-surface/60"
                >
                  <div className="flex min-w-0 items-center gap-3">
                    <span className="w-14 shrink-0 font-mono text-[11px] text-muted">
                      {issue.id}
                    </span>
                    <span className="truncate font-medium text-foreground">
                      {issue.title}
                    </span>
                  </div>
                  <div className="flex shrink-0 items-center gap-2.5">
                    {issue.isAgent && (
                      <span className="hidden rounded bg-accent-soft px-1.5 py-0.5 font-mono text-[10px] font-semibold text-accent-soft-foreground sm:inline-flex">
                        🤖 Agent
                      </span>
                    )}
                    <span className="rounded border border-separator bg-surface px-2 py-0.5 font-mono text-[10px] text-muted">
                      {issue.status}
                    </span>
                    <span
                      className={`w-12 text-right font-mono text-[10px] font-semibold ${
                        issue.priority === "Urgent"
                          ? "text-danger"
                          : issue.priority === "High"
                            ? "text-accent"
                            : "text-muted"
                      }`}
                    >
                      {issue.priority}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {viewMode === "roadmap" && (
          <div className="bg-background/70 p-4 text-left">
            <div className="rounded-lg border border-separator bg-overlay p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-separator pb-3">
                <div>
                  <h4 className="font-display text-sm font-semibold text-foreground">
                    {cycleLabel}
                  </h4>
                  <p className="font-mono text-xs text-muted">
                    {issueCount} scoped issues · {doneCount} shipped
                  </p>
                </div>
                <span className="rounded-full border border-accent/30 bg-accent-soft px-2.5 py-0.5 font-mono text-xs font-semibold text-accent-soft-foreground">
                  {completionPct}% complete
                </span>
              </div>
              <div className="h-2.5 w-full overflow-hidden rounded-full border border-separator bg-surface">
                <div
                  className="h-full bg-accent transition-all duration-300"
                  style={{ width: `${completionPct}%` }}
                />
              </div>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: "Backlog", count: backlogCount, dot: "bg-muted" },
                  { label: "Todo", count: todoCount, dot: "bg-warning" },
                  {
                    label: "In Progress",
                    count: inProgressCount,
                    dot: "bg-accent",
                  },
                  { label: "Done", count: doneCount, dot: "bg-success" },
                ].map((stat) => (
                  <div
                    key={stat.label}
                    className="rounded-lg border border-separator bg-surface/60 p-3"
                  >
                    <div className="flex items-center gap-2 text-xs text-muted">
                      <span className={`h-2 w-2 rounded-full ${stat.dot}`} />
                      <span className="font-mono uppercase">{stat.label}</span>
                    </div>
                    <p className="mt-1 font-mono text-lg font-semibold text-foreground">
                      {stat.count}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Status bar */}
        <div className="flex items-center justify-between border-t border-separator bg-surface px-4 py-2 text-[11px] text-muted">
          <div className="flex items-center gap-2">
            <span className="inline-block h-2 w-2 rounded-full bg-muted" />
            <span className="font-mono font-medium text-foreground">
              Sample board
            </span>
            <span className="text-muted">|</span>
            <span className="font-mono text-[10px]">
              Illustration only. Not a live workspace.
            </span>
          </div>
          <div className="hidden font-mono text-[10px] text-muted sm:block">
            Tip: Press{" "}
            <kbd className="rounded border border-separator bg-overlay px-1 py-0.5">
              C
            </kbd>{" "}
            to create issue
          </div>
        </div>
      </div>
    </div>
  );
}
