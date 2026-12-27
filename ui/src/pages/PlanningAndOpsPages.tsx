import {DashboardStudio} from "../components/DashboardStudio";
import { CreateDialog, Dialog } from "../components/Dialog";
import { LoadError } from "../components/UI";
import { resultPath } from "../components/navigation";
import { useState } from "react";
import { useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team, userMessage } from "../lib/api";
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
import { Badge, Button, EmptyState, PageHeader, SkeletonRows } from "../components/UI";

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
    kindFilter === "all" ? allHits : allHits.filter((h) => h.kind.toLowerCase().includes(kindFilter));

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

function InitiativeEditor({
  team,
  item,
  all,
}: {
  team: Team;
  item: Record<string, unknown>;
  all: Record<string, unknown>[];
}) {
  const [open, setOpen] = useState(false);
  const qc = useQueryClient();
  const projects = useQuery({
    queryKey: ["initiative-projects", team.id],
    enabled: open,
    queryFn: () =>
      apiFetch<{ projects: { id: string; name: string }[] }>("/api/teams/" + team.id + "/projects"),
  });
  const linked = Array.isArray(item.projectIds) ? item.projectIds.map(String) : [];
  const excluded = new Set([String(item.id)]);
  for (let i = 0; i < all.length; i++) {
    const before = excluded.size;
    for (const candidate of all)
      if (excluded.has(String(candidate.parentId))) excluded.add(String(candidate.id));
    if (before === excluded.size) break;
  }
  const { toast } = useToast();
  const save = useMutation({
    mutationFn: (changes: Record<string, string | string[] | null>) =>
      apiFetch("/api/teams/" + team.id + "/initiatives/" + encodeURIComponent(String(item.id)), {
        method: "PATCH",
        body: JSON.stringify(changes),
      }),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ["initiatives", team.id] });
      void qc.invalidateQueries({ queryKey: ["projects", team.id] });
      setOpen(false);
      toast({ title: "Initiative saved", tone: "success" });
    },
  });
  if (!["OWNER", "ADMIN"].includes(team.role)) return null;
  const currentDate = String(item.targetDate ?? "").slice(0, 10);
  return (
    <div className="mt-3 self-start">
      <Button
        size="xs"
        variant="secondary"
        onClick={() => {
          save.reset();
          setOpen(true);
        }}
      >
        Edit initiative
      </Button>
      {open && (
        <Dialog
          title="Edit initiative"
          onClose={() => {
            if (!save.isPending) setOpen(false);
          }}
        >
          <form
            className="creation-form"
            onSubmit={(event) => {
              event.preventDefault();
              if (save.isPending) return;
              const fields = new FormData(event.currentTarget);
              const name = String(fields.get("name")).trim();
              const health = String(fields.get("health"));
              const target = String(fields.get("target"));
              const changes: Record<string, string | string[] | null> = {};
              const parent = String(fields.get("parentId") ?? "") || null;
              if (parent !== (item.parentId ?? null)) changes.parentId = parent;
              if (projects.data) {
                const selected = fields.getAll("project").map(String);
                if (selected.length !== linked.length || selected.some((id) => !linked.includes(id)))
                  changes.projectIds = selected;
              }
              if (name !== item.name) changes.name = name;
              if (health !== item.health) changes.health = health;
              if (target !== currentDate) changes.targetDate = target ? target + "T00:00:00.000Z" : null;
              if (Object.keys(changes).length) save.mutate(changes);
              else setOpen(false);
            }}
          >
            <label>
              Name
              <input
                data-initial-focus
                required
                pattern=".*\S.*"
                name="name"
                defaultValue={String(item.name)}
              />
            </label>
            <label>
              Health
              <select name="health" defaultValue={String(item.health)}>
                <option value="ON_TRACK">On track</option>
                <option value="AT_RISK">At risk</option>
                <option value="OFF_TRACK">Off track</option>
              </select>
            </label>
            <label>
              Target date
              <input type="date" name="target" defaultValue={currentDate} />
            </label>
            <label>
              Parent initiative
              <select name="parentId" defaultValue={String(item.parentId ?? "")}>
                <option value="">None</option>
                {all
                  .filter((i) => !excluded.has(String(i.id)))
                  .map((i) => (
                    <option key={String(i.id)} value={String(i.id)}>
                      {String(i.name)}
                    </option>
                  ))}
              </select>
            </label>
            {projects.isError && <LoadError query={projects} />}
            {!!projects.data?.projects.length && (
              <fieldset className="max-h-40 overflow-auto">
                <legend>Linked projects</legend>
                {projects.data.projects.map((project) => (
                  <label key={project.id} className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      name="project"
                      value={project.id}
                      defaultChecked={linked.includes(project.id)}
                    />
                    {project.name}
                  </label>
                ))}
              </fieldset>
            )}
            {save.isError && (
              <p role="alert" className="text-danger">
                {userMessage(save.error, "Could not save initiative.")}
              </p>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <Button
                type="button"
                variant="ghost"
                disabled={save.isPending}
                onClick={() => setOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" variant="primary" loading={save.isPending}>
                Save changes
              </Button>
            </div>
          </form>
        </Dialog>
      )}
    </div>
  );
}

type Pipeline = { id: string; name: string; stages: { id: string; name: string }[] };
type Release = {
  id: string;
  name: string;
  revision: number;
  description: string;
  version: string | null;
  commitSha: string | null;
  targetDate: string | null;
  completedAt: string | null;
  pipelineId: string | null;
  stageId: string | null;
};

function ReleaseEditor({ team, item }: { team: Team; item: Record<string, unknown> }) {
  const [open, setOpen] = useState(false);
  const [pipeline, setPipeline] = useState<string | null>(null);
  const client = useQueryClient();
  const base = "/api/teams/" + team.id;
  const url = base + "/releases/" + String(item.id);
  const detail = useQuery({
    queryKey: ["release", team.id, item.id],
    enabled: open,
    queryFn: () => apiFetch<{ release: Release }>(url),
  });
  const pipelines = useQuery({
    queryKey: ["release-pipelines", team.id],
    enabled: open,
    queryFn: () => apiFetch<{ pipelines: Pipeline[] }>(base + "/pipelines"),
  });
  const create = useMutation({
    mutationFn: (name: string) =>
      apiFetch<{ pipeline: Pipeline }>(base + "/pipelines", {
        method: "POST",
        body: JSON.stringify({ name }),
      }),
    onSuccess: async (result) => {
      await pipelines.refetch();
      setPipeline(result.pipeline.id);
    },
  });
  const save = useMutation({
    mutationFn: (body: unknown) => apiFetch(url, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: () => {
      void client.invalidateQueries({ queryKey: ["releases", team.id] });
      void client.invalidateQueries({ queryKey: ["release", team.id, item.id] });
      setOpen(false);
    },
  });
  const current = detail.data?.release;
  const selected = pipeline ?? current?.pipelineId ?? "";
  const stages = pipelines.data?.pipelines.find((p) => p.id === selected)?.stages ?? [];
  return (
    <div className="mt-2 space-y-2 text-xs text-muted">
      <p>
        {String(item.version ?? "Unversioned")} ?{" "}
        {item.targetDate ? "Target " + String(item.targetDate).slice(0, 10) : "No target date"}
      </p>
      {team.role !== "GUEST" && (
        <Button
          size="xs"
          onClick={() => {
            setOpen(true);
            setPipeline(null);
            save.reset();
          }}
        >
          Edit release
        </Button>
      )}
      {open && (
        <Dialog
          title="Edit release"
          onClose={() => {
            if (!save.isPending) setOpen(false);
          }}
        >
          {detail.isError ? (
            <LoadError query={detail} />
          ) : pipelines.isError ? (
            <LoadError query={pipelines} />
          ) : current && pipelines.data ? (
            <>
              <form
                className="creation-form"
                key={current.revision}
                onSubmit={(e) => {
                  e.preventDefault();
                  const data = Object.fromEntries(new FormData(e.currentTarget));
                  save.mutate({
                    ...data,
                    version: data.version || null,
                    commitSha: data.commitSha || null,
                    pipelineId: selected || null,
                    stageId: data.stageId || null,
                    revision: current.revision,
                    targetDate: data.targetDate ? String(data.targetDate) + "T00:00:00.000Z" : null,
                  });
                }}
              >
                <label>
                  Name
                  <input required name="name" defaultValue={current.name} />
                </label>
                <label>
                  Description
                  <textarea name="description" defaultValue={current.description} />
                </label>
                <div className="grid gap-2 sm:grid-cols-2">
                  <label>
                    Version
                    <input name="version" defaultValue={current.version ?? ""} />
                  </label>
                  <label>
                    Target date
                    <input
                      type="date"
                      name="targetDate"
                      defaultValue={current.targetDate?.slice(0, 10) ?? ""}
                    />
                  </label>
                </div>
                <label>
                  Commit
                  <input name="commitSha" defaultValue={current.commitSha ?? ""} />
                </label>
                <label>
                  Pipeline
                  <select value={selected} onChange={(e) => setPipeline(e.target.value)}>
                    <option value="">None</option>
                    {pipelines.data.pipelines.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                {!!selected && (
                  <label>
                    Stage
                    <select
                      name="stageId"
                      key={selected}
                      defaultValue={selected === current.pipelineId ? (current.stageId ?? "") : ""}
                    >
                      <option value="">Unassigned</option>
                      {stages.map((stage) => (
                        <option key={stage.id} value={stage.id}>
                          {stage.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {save.isError && <p role="alert">{userMessage(save.error)}</p>}
                <Button type="submit" variant="primary" loading={save.isPending}>
                  Save release
                </Button>
              </form>
              {team.role!=="GUEST"&&<DeploymentLog key={current.id} url={url+"/deployments"} item={current} team={team} stages={pipelines.data?.pipelines.find(p=>p.id===current.pipelineId)?.stages??[]}/>}
              {["ADMIN", "OWNER"].includes(team.role) && (
                <details className="mt-3 text-sm">
                  <summary className="cursor-pointer">Add a pipeline</summary>
                  <form
                    className="creation-form mt-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      create.mutate(String(new FormData(e.currentTarget).get("name")));
                    }}
                  >
                    <label>
                      Pipeline name
                      <input required name="name" />
                    </label>
                    {create.isError && <p role="alert">{userMessage(create.error)}</p>}
                    <Button loading={create.isPending} type="submit">
                      Create pipeline
                    </Button>
                  </form>
                </details>
              )}
            </>
          ) : (
            <p role="status">Loading release…</p>
          )}
        </Dialog>
      )}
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

  const [params] = useSearchParams();
  const selected = endpoint === "initiatives" ? params.get("initiative") : params.get("release");
  const items = (query.data?.[listKey] ?? []).filter((item) => !selected || item.id === selected);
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
                  {dateVal && <span className="mt-3 text-[12px] text-muted">Created {dateVal}</span>}
                  {endpoint === "releases" && <ReleaseEditor team={team} item={item} />}
                  {endpoint === "initiatives" && (
                    <>
                      <span className="mt-1 text-[12px] text-muted">
                        {item.targetDate
                          ? "Target " + String(item.targetDate).slice(0, 10)
                          : "No target date"}
                      </span>
                      <span className="mt-1 text-xs text-muted">
                        {item.parentId
                          ? "Part of " +
                            String(
                              query.data?.[listKey]?.find((i) => i.id === item.parentId)?.name ??
                                "another initiative",
                            ) +
                            " ? "
                          : ""}
                        {Array.isArray(item.projectIds) ? item.projectIds.length : 0} linked projects
                      </span>
                      <InitiativeEditor team={team} item={item} all={query.data?.[listKey] ?? []} />
                    </>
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
  const [days, setDays] = useState(30);
  const [through, setThrough] = useState("");
  const range = new URLSearchParams({ days: String(days) });
  if (through) range.set("through", through + "T23:59:59.999Z");
  const analytics = useQuery({
    queryKey: ["analytics", team.id, days, through],
    queryFn: () =>
      apiFetch<{
        totalIssues: number;
        completedIssues: number;
        completionRate: number;
        byStatus: Record<string, number>;
        byPriority: Record<string, number>;
        capacity: { plannedPoints: number; availablePoints: number };
        dependencyHealth: { blockedDependencies: number; dependencies: number };
        projectRisk: { activeProjects: number; atRiskProjects: number; overdueProjects: number };
        historicalSeries: Array<{
          day: string;
          wipIssues: number;
          throughput: number;
          scopeAdded: number;
          scopeRemoved: number;
        }>;
      }>(`/api/teams/${team.id}/analytics?${range}`),
  });

  const flow = useQuery({
    queryKey: ["flow", team.id, days, through],
    queryFn: () =>
      apiFetch<{ completedCycleCount: number; averageCycleTimeHours: number }>(
        `/api/teams/${team.id}/flow?${range}`,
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
        <DashboardStudio key={team.id} team={team}/>
        <div className="flex flex-wrap items-center gap-3 text-[13px]">
          <label>
            Period
            <select
              className="ml-2 rounded-md border border-separator bg-surface px-2 py-1"
              value={days}
              onChange={(e) => setDays(Number(e.target.value))}
            >
              {[7, 30, 90, 365].map((n) => (
                <option key={n} value={n}>
                  {n} days
                </option>
              ))}
            </select>
          </label>
          <label>
            Through (UTC)
            <input
              type="date"
              className="ml-2 rounded-md border border-separator bg-surface px-2 py-1"
              value={through}
              onChange={(e) => setThrough(e.target.value)}
            />
          </label>
          {through && (
            <button type="button" className="text-accent" onClick={() => setThrough("")}>
              Use today
            </button>
          )}
        </div>
        {flow.isError && <LoadError query={flow} />}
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
            {analytics.data && (
              <section className="space-y-3 rounded-lg border border-separator p-4 text-[13px]">
                <h3 className="font-semibold">Delivery risks</h3>
                <div className="flex flex-wrap gap-5">
                  <span>
                    Planned capacity {analytics.data.capacity.plannedPoints} /{" "}
                    {analytics.data.capacity.availablePoints} points
                  </span>
                  <span>
                    {analytics.data.dependencyHealth.blockedDependencies} of{" "}
                    {analytics.data.dependencyHealth.dependencies} dependencies blocked
                  </span>
                  <span>
                    {analytics.data.projectRisk.atRiskProjects} projects at risk,{" "}
                    {analytics.data.projectRisk.overdueProjects} overdue
                  </span>
                </div>
                <details>
                  <summary className="cursor-pointer text-muted">Daily history</summary>
                  {analytics.data.historicalSeries.length === 0 ? (
                    <p>No snapshots in this period.</p>
                  ) : (
                    <div className="max-h-64 overflow-auto">
                      <table className="mt-3 w-full text-left tabular-nums">
                        <thead>
                          <tr>
                            <th>Day</th>
                            <th>In progress</th>
                            <th>Completed</th>
                            <th>Added</th>
                            <th>Removed</th>
                          </tr>
                        </thead>
                        <tbody>
                          {analytics.data.historicalSeries.map((point) => (
                            <tr key={point.day}>
                              <td>{point.day}</td>
                              <td>{point.wipIssues}</td>
                              <td>{point.throughput}</td>
                              <td>{point.scopeAdded}</td>
                              <td>{point.scopeRemoved}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </details>
              </section>
            )}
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

type Deployment={id:string;sequence:number;commitSha:string;stage:string;status:string;actorId?:string;createdAt:string;applied:boolean}
function DeploymentLog({url,item,team,stages}:{url:string;item:Release;team:Team;stages:Pipeline["stages"]}){
 const client=useQueryClient();
 const list=useQuery({queryKey:["deployments",url],queryFn:()=>apiFetch<{deployments:Deployment[]}>(url)});
 const save=useMutation({mutationFn:(body:unknown)=>apiFetch(url,{method:"POST",body:JSON.stringify(body)}),
 onSettled:async()=>{await Promise.all([list.refetch(),client.invalidateQueries({queryKey:["release",team.id,item.id]}),client.invalidateQueries({queryKey:["releases",team.id]})])}});
 const rows=list.data?.deployments??[];
 return <details className="mt-3 text-sm">
 <summary className="cursor-pointer">Deployment history</summary>
 {list.isError&&<LoadError query={list}/>}
 {["ADMIN","OWNER"].includes(team.role)&&stages.length>0&&list.data&&<form className="creation-form mt-2" key={rows[0]?.sequence??0} onSubmit={e=>{e.preventDefault();const fields=Object.fromEntries(new FormData(e.currentTarget));save.mutate({...fields,revision:item.revision,sequence:Number(fields.sequence)})}}>
 <p className="text-xs text-muted">Record an existing deployment. Success and rollback update the release to the selected stage and commit. No code runs here.</p>
 <label>Event ID<input required name="deliveryId" maxLength={160}/></label>
 <label>Sequence<input required name="sequence" type="number" min={1} defaultValue={(rows[0]?.sequence??0)+1}/></label>
 <label>Commit<input required name="commitSha" pattern="[a-fA-F0-9]{7,64}" defaultValue={item.commitSha??""}/></label>
 <label>Target stage<select name="stageId" required>{stages.map(s=><option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
 <label>Result<select name="status">{["started","failed","succeeded","rollback"].map(s=><option key={s}>{s}</option>)}</select></label>
 <Button type="submit" loading={save.isPending}>Record event</Button>
 </form>}
 {save.isError&&<p className="text-danger" role="alert">{userMessage(save.error)}</p>}
 <ol className="mt-2 max-h-56 overflow-auto">{rows.map(r=><li key={r.id} className="border-t border-separator py-2 text-xs">
 <p>#{r.sequence} · {r.stage} · {r.status} · <code>{r.commitSha.slice(0,12)}</code></p>
 <p className="break-words text-muted">{new Date(r.createdAt).toLocaleString()} · {r.actorId??"Former member"} · {r.applied?"Applied":"History only"}</p>
 </li>)}</ol>
 </details>
}
