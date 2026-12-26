import { CreateDialog } from "../components/Dialog";
import { LoadError } from "../components/UI";
import { resultPath } from "../components/navigation";
import { useState } from "react";
import { useNavigate, useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import {
  healthTone,
  IconDocs,
  IconDownload,
  IconInitiatives,
  IconInsights,
  IconIssues,
  IconProjects,
  IconReleases,
  IconSearch,
  PriorityIcon,
  priorityLabel,
  StatusIcon,
  statusLabel,
} from "../components/Icons";
import { useToast } from "../components/Toast";
import { Badge, EmptyState, PageHeader, SkeletonRows } from "../components/UI";

export function SearchPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const navigate = useNavigate();
  const [q, setQ] = useState("");
  const [kindFilter, setKindFilter] = useState<string>("all");

  const res = useQuery({
    queryKey: ["search", team.id, q],
    enabled: Boolean(q.trim()),
    queryFn: () =>
      apiFetch<{
        results: Array<{
          id: string;
          kind: string;
          identifier?: string;
          title: string;
          snippet: string;
        }>;
      }>(`/api/teams/${team.id}/search?q=${encodeURIComponent(q)}`),
  });

  const base = `/t/${team.slug}`;
  const allHits = res.data?.results ?? [];
  const hits =
    kindFilter === "all"
      ? allHits
      : allHits.filter((h) => h.kind.toLowerCase().includes(kindFilter));

  const openHit = (hit: { id: string; kind: string }) => {
    navigate(resultPath(base, hit));
  };

  return (
    <div className="flex h-full flex-col">
      <PageHeader count={hits.length} icon={<IconSearch size={15} />} title="Search" />

      <div className="verk-scroll-thin flex-1 overflow-auto p-5">
        <div className="mx-auto max-w-3xl space-y-5 pt-5">
          <div className="relative flex items-center">
            <IconSearch className="pointer-events-none absolute left-3.5 text-muted" size={16} />
            <input
              aria-label="Search workspace"
              autoFocus
              className="h-11 w-full rounded-xl border border-separator bg-overlay pr-4 pl-10 text-[14px] text-foreground shadow-card placeholder:text-muted focus:border-accent focus:outline-none"
              onChange={(e) => setQ(e.target.value)}
              placeholder='Search issues, comments, projects… (try type:issue or "quoted phrase")'
              value={q}
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {(["all", "issue", "comment", "project", "doc"] as const).map((k) => (
              <button
                key={k}
                className={`rounded-full border px-3 py-1 text-[11px] font-medium capitalize transition-colors ${
                  kindFilter === k
                    ? "border-accent/40 bg-accent-soft text-accent-soft-foreground"
                    : "border-separator bg-overlay text-muted hover:text-foreground"
                }`}
                onClick={() => setKindFilter(k)}
                type="button"
              >
                {k === "all" ? `All (${allHits.length})` : k}
              </button>
            ))}
          </div>

          {res.isError ? (
            <LoadError query={res} />
          ) : res.isLoading ? (
            <SkeletonRows count={5} />
          ) : hits.length === 0 ? (
            <EmptyState
              description={
                q.trim()
                  ? `No results found for “${q}”. Try broader keywords or remove a filter.`
                  : "Find issues, comments, documents and projects."
              }
              icon={<IconSearch size={18} />}
              title={q.trim() ? "No matches found" : "Search your workspace"}
            />
          ) : (
            <div className="divide-y divide-separator">
              {hits.map((hit) => {
                const icon = hit.kind.includes("project") ? (
                  <IconProjects className="text-muted" size={14} />
                ) : hit.kind.includes("doc") ? (
                  <IconDocs className="text-muted" size={14} />
                ) : (
                  <IconIssues className="text-muted" size={14} />
                );
                return (
                  <button
                    key={hit.id}
                    className="block w-full border-b border-separator p-4 text-left transition-colors hover:bg-surface"
                    onClick={() => openHit(hit)}
                    type="button"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      {icon}
                      <Badge mono tone="neutral">
                        {hit.kind}
                      </Badge>
                      {hit.identifier && (
                        <span className="font-mono text-[12px] text-muted">{hit.identifier}</span>
                      )}
                      <span className="text-[13px] font-medium text-foreground">{hit.title}</span>
                    </div>
                    {hit.snippet && (
                      <p className="mt-1.5 line-clamp-2 text-[12px] text-muted">{hit.snippet}</p>
                    )}
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function SimpleResourcePage({
  title,
  endpoint,
  listKey,
  createLabel,
  extraFields,
}: {
  title: string;
  endpoint: string;
  listKey: string;
  createLabel?: string;
  extraFields?: Record<string, string>;
}) {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");

  const query = useQuery({
    queryKey: [endpoint, team.id],
    queryFn: () =>
      apiFetch<Record<string, Array<Record<string, unknown>>>>(`/api/teams/${team.id}/${endpoint}`),
  });

  const createMut = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/${endpoint}`, {
        method: "POST",
        body: JSON.stringify({
          name: name.trim(),
          title: name.trim(),
          ...extraFields,
        }),
      }),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: [endpoint, team.id] });
      toast({ title: `Added to ${title}`, tone: "success" });
    },
  });

  const items = query.data?.[listKey] ?? [];
  const icon = endpoint === "releases" ? <IconReleases size={15} /> : <IconInitiatives size={15} />;

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          createLabel ? (
            <CreateDialog
              title={endpoint === "releases" ? "New release" : "New initiative"}
              submit="Add"
              pending={createMut.isPending}
              onCreate={() => createMut.mutateAsync()}
            >
              <label>
                Name
                <input
                  required
                  pattern=".*\S.*"
                  data-initial-focus
                  aria-label={createLabel}
                  onChange={(e) => setName(e.target.value)}
                  placeholder={`${createLabel}…`}
                  value={name}
                />
              </label>
            </CreateDialog>
          ) : undefined
        }
        count={items.length}
        icon={icon}
        title={title}
      />

      <div className="verk-scroll-thin flex-1 overflow-auto p-5">
        {query.isError ? (
          <LoadError query={query} />
        ) : query.isLoading ? (
          <SkeletonRows count={4} />
        ) : items.length === 0 ? (
          <EmptyState
            description={`Create your first entry to start tracking ${title.toLowerCase()} across your team.`}
            icon={icon}
            title={`No ${title.toLowerCase()} yet`}
          />
        ) : (
          <div className="resource-grid">
            {items.map((item, idx) => {
              const badgeVal = String(item.status ?? item.state ?? item.type ?? item.health ?? "");
              const dateVal = String(item.createdAt ?? item.updatedAt ?? "").slice(0, 10);
              return (
                <div
                  key={String(item.id ?? item.issueId ?? idx)}
                  className="flex flex-col rounded-lg border border-separator bg-background p-4 transition-colors hover:border-foreground/20"
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[13px] font-semibold text-foreground">
                      {String(item.name ?? item.title ?? item.identifier ?? "Untitled")}
                    </span>
                    {badgeVal && (
                      <Badge dot mono tone={healthTone(badgeVal)}>
                        {badgeVal.toLowerCase().replaceAll("_", " ")}
                      </Badge>
                    )}
                  </div>
                  {dateVal && (
                    <span className="mt-3 font-mono text-[11px] text-muted">{dateVal}</span>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

export function AnalyticsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const analytics = useQuery({
    queryKey: ["analytics", team.id],
    queryFn: () =>
      apiFetch<{
        totalIssues: number;
        completedIssues: number;
        completionRate: number;
        byStatus: Record<string, number>;
        byPriority: Record<string, number>;
      }>(`/api/teams/${team.id}/analytics`),
  });

  const flow = useQuery({
    queryKey: ["flow", team.id],
    queryFn: () =>
      apiFetch<{ completedCycleCount: number; averageCycleTimeHours: number }>(
        `/api/teams/${team.id}/flow`,
      ),
  });

  const total = analytics.data?.totalIssues ?? 0;
  const completed = analytics.data?.completedIssues ?? 0;
  const rate = analytics.data?.completionRate ?? 0;
  const avgCycle = flow.data?.averageCycleTimeHours ?? 0;
  const byStatus = Object.entries(analytics.data?.byStatus ?? {});
  const byPriority = Object.entries(analytics.data?.byPriority ?? {});
  const maxStatus = Math.max(1, ...byStatus.map(([, v]) => v));
  const maxPriority = Math.max(1, ...byPriority.map(([, v]) => v));

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          <a
            className="inline-flex h-7 items-center gap-1.5 rounded-md border border-separator bg-overlay px-2.5 text-[12px] font-medium text-foreground shadow-card transition-colors hover:bg-default"
            href={`/api/teams/${team.id}/export`}
          >
            <IconDownload size={12} />
            Export CSV
          </a>
        }
        icon={<IconInsights size={15} />}
        title="Analytics"
      />

      <div className="verk-scroll-thin flex-1 space-y-5 overflow-auto p-5">
        {analytics.isError ? (
          <LoadError query={analytics} />
        ) : analytics.isLoading ? (
          <SkeletonRows count={4} />
        ) : !total ? (
          <EmptyState
            title="No activity yet"
            description="As your team works on issues, you’ll see progress and completion trends here."
            icon={<IconInsights size={20} />}
          />
        ) : (
          <>
            {/* KPI Grid */}
            <div className="metrics grid grid-cols-2 gap-4 lg:grid-cols-4">
              <div className="rounded-lg border border-separator bg-background p-4">
                <div className="text-[12px] font-medium text-muted">Total Issues</div>
                <div className="mt-1.5 tabular-nums text-[26px] font-semibold tracking-tight text-foreground">
                  {total}
                </div>
              </div>
              <div className="rounded-lg border border-separator bg-background p-4">
                <div className="text-[12px] font-medium text-muted">Completed</div>
                <div className="mt-1.5 tabular-nums text-[26px] font-semibold tracking-tight text-foreground">
                  {completed}
                </div>
              </div>
              <div className="rounded-lg border border-separator bg-background p-4">
                <div className="text-[12px] font-medium text-muted">Completion Rate</div>
                <div className="mt-1.5 tabular-nums text-[26px] font-semibold tracking-tight text-success">
                  {rate.toFixed(1)}%
                </div>
                <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface">
                  <div
                    className="h-full rounded-full bg-success transition-all"
                    style={{ width: `${Math.min(100, Math.max(0, rate))}%` }}
                  />
                </div>
              </div>
              <div className="rounded-lg border border-separator bg-background p-4">
                <div className="text-[12px] font-medium text-muted">Average cycle time</div>
                <div className="mt-1.5 tabular-nums text-[26px] font-semibold tracking-tight text-foreground">
                  {avgCycle.toFixed(1)}h
                </div>
              </div>
            </div>

            {/* Breakdown Charts */}
            <div className="responsive-grid grid gap-4 md:grid-cols-2">
              <section className="rounded-lg border border-separator bg-background p-4">
                <h2 className="text-[13px] font-semibold text-foreground">By status</h2>
                <div className="mt-3 space-y-2.5">
                  {byStatus.length === 0 ? (
                    <p className="text-[12px] text-muted">No status data yet.</p>
                  ) : (
                    byStatus.map(([status, count]) => (
                      <div key={status} className="space-y-1">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="flex items-center gap-2 font-medium text-foreground">
                            <StatusIcon size={13} status={status} />
                            {statusLabel(status)}
                          </span>
                          <span className="font-mono text-[11px] text-muted">{count}</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                          <div
                            className="h-full rounded-full bg-accent transition-all"
                            style={{ width: `${(count / maxStatus) * 100}%` }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>

              <section className="rounded-lg border border-separator bg-background p-4">
                <h2 className="text-[13px] font-semibold text-foreground">By priority</h2>
                <div className="mt-3 space-y-2.5">
                  {byPriority.length === 0 ? (
                    <p className="text-[12px] text-muted">No priority data yet.</p>
                  ) : (
                    byPriority.map(([priority, count]) => (
                      <div key={priority} className="space-y-1">
                        <div className="flex items-center justify-between text-[12px]">
                          <span className="flex items-center gap-2 font-medium text-foreground">
                            <PriorityIcon priority={priority} size={13} />
                            {priorityLabel(priority)}
                          </span>
                          <span className="font-mono text-[11px] text-muted">{count}</span>
                        </div>
                        <div className="h-2 w-full overflow-hidden rounded-full bg-surface">
                          <div
                            className="h-full rounded-full bg-accent/75 transition-all"
                            style={{ width: `${(count / maxPriority) * 100}%` }}
                          />
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </section>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export { SettingsHubPage as SettingsPage } from "./SettingsHubPage";
