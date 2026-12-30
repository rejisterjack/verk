import { ProjectIssues } from "../components/ProjectIssues";
import {locale as regionalLocale} from "../lib/localization";
import { DelegatedWork } from "../components/DelegatedWork";
import { IsolatedRunsPanel } from "../components/IsolatedRunsPanel";
import { LocalAssistance } from "../components/WorkspaceControls";
import { ProposalReview } from "../components/ProposalReview";
import { ProjectPhases } from "../components/ProjectPhases";
import { NativeRuns } from "../components/NativeLaunch";
import { ReviewPolicy } from "../components/ReviewPolicy";
import { AgentResultCard, ClaimRow, ReviewRow } from "../components/AgentWork";
import { type AgentClaim, agentResultsQuery, invalidateAgentWork } from "../lib/agentResults";
import { CreateDialog, Dialog } from "../components/Dialog";
import { useReportError } from "../components/Toast";
import { LoadError } from "../components/UI";
import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useRef, useState } from "react";
import { useOutletContext } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, type Team } from "../lib/api";
import { MarkdownView } from "../lib/markdown";
import {
  healthLabel,
  healthTone,
  IconAgents,
  IconBolt,
  IconCalendar,
  IconProjects,
  IconX,
  StatusIcon,
  statusLabel,
} from "../components/Icons";
import { useToast } from "../components/Toast";
import {
  Badge,
  Button,
  CopyButton,
  EmptyState,
  formatRelativeTime,
  PageHeader,
  SkeletonRows,
} from "../components/UI";

export function ProjectsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const [name, setName] = useState("");
  const [params, setParams] = useSearchParams();
  const selectedId = params.get("project");
  const setSelectedId = (id: string | null) => setParams(id ? { project: id } : {});
  const opener = useRef<HTMLButtonElement | null>(null);
  const closeButton = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!selectedId) {
      opener.current?.focus();
      return;
    }
    closeButton.current?.focus();
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || document.querySelector('[role="dialog"],dialog[open]')) return;
      if (event.target instanceof HTMLElement && event.target.closest("input,textarea,select,[contenteditable=true]")) return;
      setParams({});
    }
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [selectedId, setParams]);
  const [milestoneName, setMilestoneName] = useState("");
  const [updateBody, setUpdateBody] = useState("");
  const [updateHealth, setUpdateHealth] = useState("ON_TRACK");

  const projectsQuery = useQuery({
    queryKey: ["projects", team.id],
    queryFn: () =>
      apiFetch<{
        projects: Array<{
          id: string;
          name: string;
          status: string;
          summary: string;
          targetDate: string | null;
        }>;
      }>(`/api/teams/${team.id}/projects`),
  });

  const milestonesQuery = useQuery({
    queryKey: ["milestones", team.id, selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{
        milestones: Array<{ id: string; name: string; targetDate: string | null }>;
      }>(`/api/teams/${team.id}/projects/${selectedId}/milestones`),
  });

  const updatesQuery = useQuery({
    queryKey: ["proj-updates", team.id, selectedId],
    enabled: Boolean(selectedId),
    queryFn: () =>
      apiFetch<{
        updates: Array<{ id: string; body: string; health: string; createdAt: string }>;
      }>(`/api/teams/${team.id}/projects/${selectedId}/updates`),
  });

  const createProject = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/projects`, {
        method: "POST",
        body: JSON.stringify({ name: name.trim() }),
      }),
    onSuccess: () => {
      setName("");
      void qc.invalidateQueries({ queryKey: ["projects", team.id] });
      toast({ title: "Project created", tone: "success" });
    },
  });

  const addMilestone = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/projects/${selectedId}/milestones`, {
        method: "POST",
        body: JSON.stringify({ name: milestoneName.trim() }),
      }),
    onSuccess: () => {
      setMilestoneName("");
      void qc.invalidateQueries({ queryKey: ["milestones", team.id, selectedId] });
      toast({ title: "Milestone added", tone: "success" });
    },
  });

  const addUpdate = useMutation({
    mutationFn: () =>
      apiFetch(`/api/teams/${team.id}/projects/${selectedId}/updates`, {
        method: "POST",
        body: JSON.stringify({ body: updateBody.trim(), health: updateHealth }),
      }),
    onSuccess: () => {
      setUpdateBody("");
      void qc.invalidateQueries({ queryKey: ["proj-updates", team.id, selectedId] });
      toast({ title: "Status update posted", tone: "success" });
    },
  });

  const projects = projectsQuery.data?.projects ?? [];
  const active = projects.find((p) => p.id === selectedId);

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          <CreateDialog
            title="New project"
            submit="Create"
            pending={createProject.isPending}
            onCreate={() => createProject.mutateAsync()}
          >
            <label>
              Name
              <input
                required
                pattern=".*\S.*"
                data-initial-focus
                aria-label="New project name"
                onChange={(e) => setName(e.target.value)}
                placeholder="New project name…"
                value={name}
              />
            </label>
          </CreateDialog>
        }
        count={projects.length}
        icon={<IconProjects size={15} />}
        title="Projects"
      />

      <div className="detail-split flex min-h-0 flex-1 overflow-hidden">
        <div className="verk-scroll-thin flex-1 overflow-auto p-5">
          {projectsQuery.isError ? (
            <LoadError query={projectsQuery} />
          ) : projectsQuery.isLoading ? (
            <SkeletonRows count={4} />
          ) : projects.length === 0 ? (
            <EmptyState
              description="Group related issues into projects with milestones, target dates, and regular health updates."
              icon={<IconProjects size={18} />}
              title="No projects yet"
            />
          ) : (
            <div className="resource-grid">
              {projects.map((p) => {
                const isSelected = selectedId === p.id;

                return (
                  <button
                    key={p.id}
                    className={`flex min-w-0 flex-col rounded-lg border p-4 text-left transition-colors ${
                      isSelected
                        ? "border-accent bg-overlay ring-1 ring-accent/25"
                        : "border-separator bg-overlay hover:border-foreground/25 hover:bg-surface"
                    }`}
                    onClick={event => { opener.current = event.currentTarget; setSelectedId(p.id); }}
                    type="button"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <StatusIcon size={14} status={p.status} />
                        <span className="truncate text-[13px] font-semibold text-foreground">{p.name}</span>
                      </div>
                      <Badge mono tone={healthTone(p.status)}>
                        {statusLabel(p.status)}
                      </Badge>
                    </div>
                    {p.summary && <p className="mt-2 line-clamp-2 text-[12px] text-muted">{p.summary}</p>}
                    <div className="mt-auto pt-4">
                      <div className="flex items-center text-[12px] text-muted">
                        <span className="inline-flex items-center gap-1">
                          <IconCalendar size={11} />
                          {p.targetDate ? p.targetDate.slice(0, 10) : "No target"}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* Project Detail Drawer */}
        {active && (
          <aside className="verk-scroll-thin animate-verk-slide-in flex w-full max-w-[400px] shrink-0 flex-col gap-5 overflow-y-auto border-l border-separator bg-surface p-4 shadow-dialog sm:w-96">
            <div className="flex items-start justify-between gap-2 border-b border-separator pb-3">
              <div>
                <div className="flex items-center gap-2">
                  <StatusIcon size={15} status={active.status} />
                  <h2 className="text-[15px] font-semibold text-foreground">{active.name}</h2>
                </div>
                <div className="mt-1 flex items-center gap-2">
                  <Badge mono tone={healthTone(active.status)}>
                    {statusLabel(active.status)}
                  </Badge>
                  {active.targetDate && (
                    <span className="font-mono text-[11px] text-muted">
                      Due {active.targetDate.slice(0, 10)}
                    </span>
                  )}
                </div>
              </div>
              <button
                ref={closeButton} aria-label="Close project drawer"
                className="rounded-md p-1 text-muted hover:bg-default hover:text-foreground"
                onClick={() => setSelectedId(null)}
                type="button"
              >
                <IconX size={14} />
              </button>
            </div>

            <ProjectIssues key={"issues-" + active.id} team={team} projectId={active.id} />
            <ProjectPhases key={active.id} team={team} projectId={active.id} />

            <section>
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">Milestones</h3>
              <div className="mt-2 space-y-1.5">
                {milestonesQuery.isError ? <LoadError query={milestonesQuery} /> : milestonesQuery.isFetching && <p role="status">Loading milestones…</p>}
                {addMilestone.isError && <p role="alert" className="text-danger">Couldn’t save milestone. Try again.</p>}
                {(milestonesQuery.data?.milestones ?? []).map((m) => (
                  <div
                    key={m.id}
                    className="flex items-center gap-2 rounded-lg border border-separator bg-overlay px-3 py-2 text-[12px] shadow-card"
                  >
                    <IconCalendar className="text-muted" size={12} />
                    <span className="flex-1 truncate font-medium text-foreground">{m.name}</span>
                    {m.targetDate && (
                      <span className="font-mono text-[11px] text-muted">{m.targetDate.slice(0, 10)}</span>
                    )}
                  </div>
                ))}
                {milestonesQuery.isSuccess && !milestonesQuery.isFetching && milestonesQuery.data.milestones.length === 0 && (
                  <p className="text-[12px] text-muted">No milestones yet.</p>
                )}
              </div>
              {team.role !== "GUEST" && <form
                className="mt-2.5 flex gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (milestoneName.trim()) addMilestone.mutate();
                }}
              >
                <input
                  className="h-7 flex-1 rounded-md border border-separator bg-field-background px-2.5 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                  onChange={(e) => setMilestoneName(e.target.value)}
                  placeholder="Add milestone…"
                  value={milestoneName}
                />
                <Button loading={addMilestone.isPending} size="sm" type="submit" variant="secondary">
                  Add
                </Button>
              </form>}
            </section>

            <section className="border-t border-separator pt-4">
              <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
                Status Updates
              </h3>
              {team.role !== "GUEST" && <form
                className="mt-2.5 space-y-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (updateBody.trim()) addUpdate.mutate();
                }}
              >
                <select
                  className="h-7 w-full rounded-md border border-separator bg-field-background px-2 text-[12px] focus:border-accent focus:outline-none"
                  onChange={(e) => setUpdateHealth(e.target.value)}
                  value={updateHealth}
                >
                  <option value="ON_TRACK">On Track</option>
                  <option value="AT_RISK">At Risk</option>
                  <option value="OFF_TRACK">Off Track</option>
                </select>
                <textarea
                  className="h-20 w-full resize-none rounded-lg border border-separator bg-field-background p-2.5 text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
                  onChange={(e) => setUpdateBody(e.target.value)}
                  placeholder="Write a project update…"
                  value={updateBody}
                />
                <Button
                  className="w-full"
                  disabled={!updateBody.trim()}
                  loading={addUpdate.isPending}
                  size="sm"
                  type="submit"
                  variant="primary"
                >
                  Post update
                </Button>
              </form>}

              <div className="mt-3 space-y-2">
                {updatesQuery.isError ? <LoadError query={updatesQuery} /> : updatesQuery.isFetching && <p role="status">Loading updates…</p>}
                {addUpdate.isError && <p role="alert" className="text-danger">Couldn’t post update. Try again.</p>}
                {(updatesQuery.data?.updates ?? []).map((u) => (
                  <div key={u.id} className="rounded-lg border border-separator bg-overlay p-3 shadow-card">
                    <div className="flex items-center justify-between">
                      <Badge dot tone={healthTone(u.health)}>
                        {healthLabel(u.health)}
                      </Badge>
                      <span className="text-[11px] text-muted">{formatRelativeTime(u.createdAt)}</span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap text-[12px] leading-relaxed text-foreground">
                      {u.body}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </aside>
        )}
      </div>
    </div>
  );
}

export function AgentsPage() {
  const { team } = useOutletContext<{ team: Team }>();
  const qc = useQueryClient();
  const { toast } = useToast();
  const reportError = useReportError();
  const [issueRef, setIssueRef] = useState("");
  const [blocked, setBlocked] = useState<{ revision: number; contextHash: string } | null>(null);
  const [override, setOverride] = useState("");
  const [snapshot, setSnapshot] = useState<{
    teamId: string;
    markdown: string;
    tokenEstimate: number;
    tokenBudget: number;
    manifest: { items: Array<{ elided: boolean }> };
  } | null>(null);
  const snapshotMd = snapshot?.teamId === team.id ? snapshot.markdown : null;
  const [budget, setBudget] = useState("16000");
  const [snapView, setSnapView] = useState<"rendered" | "raw">("rendered");
  const [generating, setGenerating] = useState(false);

  const [release, setRelease] = useState<AgentClaim | null>(null);
  const [leaseTokens, setLeaseTokens] = useState(new Map<string, string>());
  const [limit, setLimit] = useState(8);
  const member = team.role !== "GUEST";
  const admin = team.role === "OWNER" || team.role === "ADMIN";
  const claimsQuery = useQuery({
    queryKey: ["agent-claims", team.id],
    queryFn: () => apiFetch<{ claims: AgentClaim[] }>(`/api/teams/${team.id}/agent/claims`),
    enabled: member,
    refetchInterval: 30_000,
  });
  const results = useQuery({ ...agentResultsQuery(team.id), enabled: member });
  const pending = results.data?.results.filter(r => r.status === "pending") ?? [];
  const history = results.data?.results.filter(r => r.status !== "pending") ?? [];

  const claimMut = useMutation({
    mutationFn: async () => {
      const issue = issueRef.trim();
      const baseline = blocked ?? await apiFetch<{ revision: number; contextHash: string; blocked: boolean }>(
        `/api/teams/${team.id}/agent/context-state/${encodeURIComponent(issue)}`,
      );
      if ("blocked" in baseline && baseline.blocked && !blocked) {
        setBlocked(baseline);
        return false;
      }
      const lease = await apiFetch<{ claimToken: string; claimId: string }>(`/api/teams/${team.id}/agent/claims`, {
        method: "POST",
        body: JSON.stringify({
          issue, agentName: "Manual reservation", expectedRevision: baseline.revision,
          expectedContextHash: baseline.contextHash,
          ...(blocked ? { overrideReason: override.trim() } : {}),
        }),
      });
      // Kept only for the lifetime of this screen, outside query and mutation caches.
      setLeaseTokens(current => new Map(current).set(lease.claimId, lease.claimToken));
      return true;
    },
    onError: error => {
      setBlocked(null);
      setOverride("");
      reportError(error);
    },
    onSuccess: claimed => {
      if (!claimed) return;
      setBlocked(null);
      setOverride("");
      setIssueRef("");
      toast({ title: "Issue claimed", tone: "success" });
    },
    onSettled: () => invalidateAgentWork(qc, team.id),
  });

  const releaseMut = useMutation({
    mutationFn: (claim: AgentClaim) => {
      const claimToken = leaseTokens.get(claim.claimId);
      return apiFetch(`/api/teams/${team.id}/agent/claims/${claim.issueId}/release`, {
        method: "POST",
        body: JSON.stringify(claimToken ? { claimToken } : { force: true, claimId: claim.claimId }),
      });
    },
    onError: reportError,
    onSuccess: (_, claim) => {
      const queryKey = ["agent-claims", team.id];
      void qc.cancelQueries({ queryKey });
      qc.setQueryData<{ claims: AgentClaim[] }>(queryKey, current =>
        current && { ...current, claims: current.claims.filter(item => item.claimId !== claim.claimId) });
      setLeaseTokens(current => {
        const next = new Map(current);
        next.delete(claim.claimId);
        return next;
      });
      setRelease(null);
      toast({ title: "Claim released", tone: "default" });
    },
    onSettled: () => invalidateAgentWork(qc, team.id),
  });

  const generateSnapshot = async () => {
    setGenerating(true);
    try {
      const res = await apiFetch<Omit<NonNullable<typeof snapshot>, "teamId">>(
        `/api/teams/${team.id}/agent/context`,
        {
          method: "POST",
          body: JSON.stringify({ kind: "team", targetId: team.id, tokenBudget: Number(budget) }),
        },
      );
      setSnapshot({ ...res, teamId: team.id });
      toast({ title: "Agent brief generated", tone: "success" });
    } finally {
      setGenerating(false);
    }
  };

  const claims = claimsQuery.data?.claims ?? [];
  if (!member) {
    return (
      <div className="flex h-full flex-col">
        <PageHeader title="Coding agents" icon={<IconAgents />} />
        <p className="p-5 text-[13px] text-muted">Team membership is required to manage coding agents.</p>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      <PageHeader
        actions={
          <form
            className="flex flex-wrap items-center gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              void generateSnapshot().catch(reportError);
            }}
          >
            <label className="text-[12px] text-muted">
              Token limit
              <input
                type="number"
                min={256}
                max={128000}
                required
                className="ml-2 w-24 rounded-md border border-separator bg-field-background px-2 py-1 text-foreground"
                value={budget}
                onChange={(event) => setBudget(event.target.value)}
              />
            </label>
            <Button loading={generating} size="sm" variant="secondary" type="submit">
              <IconBolt size={12} />
              Create team brief
            </Button>
          </form>
        }
        count={claims.length}
        icon={<IconAgents size={15} />}
        title="Coding agents"
      />

      <div className="verk-scroll-thin flex-1 space-y-5 overflow-auto p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Link className="text-[13px] font-medium text-accent hover:underline" to={`/t/${team.slug}/mcp`}>
            Connect an agent to {team.name}
          </Link>
          <Button disabled={claimsQuery.isFetching || results.isFetching} onClick={() => {
            void claimsQuery.refetch();
            void results.refetch();
          }}>Refresh agent work</Button>
        </div>
        <NativeRuns team={team} />
        <section className="space-y-2">
          <h2 className="text-[14px] font-semibold">Needs review ({pending.length})</h2>
          {results.isError ? <LoadError query={results} /> : results.isPending ? <SkeletonRows count={1} /> :
            pending.length ? (
              <div className="divide-y divide-separator rounded-lg border border-separator bg-overlay px-4 text-[13px]">
                {pending.map(result => <ReviewRow key={result.id} team={team} result={result} />)}
              </div>
            ) : <p className="text-[12px] text-muted">Submissions appear here when an agent returns work for review.</p>}
        </section>
        <section>
          <h2 className="mb-2 text-[14px] font-semibold">Active claims ({claims.length})</h2>
          {claimsQuery.isError ? <LoadError query={claimsQuery} /> : claimsQuery.isPending ? <SkeletonRows count={1} /> :
            claims.length ? (
              <div className="divide-y divide-separator rounded-lg border border-separator bg-overlay px-4">
                {claims.map(claim => (
                  <ClaimRow key={claim.claimId} team={team} claim={claim}
                    actions={(admin || leaseTokens.has(claim.claimId)) && (
                      <Button disabled={releaseMut.isPending} onClick={() => setRelease(claim)} variant="danger">
                        {leaseTokens.has(claim.claimId) ? "Release claim" : "Force release"}
                      </Button>
                    )} />
                ))}
              </div>
            ) : <p className="text-[12px] text-muted">When an agent reserves work, its issue and claim expiry will appear here.</p>}
        </section>
        {release && (
          <Dialog title={`Release ${release.identifier}?`} onClose={() => { if (!releaseMut.isPending) setRelease(null); }}>
            <p className="text-[13px]">
              This ends the reservation by {release.agentName}. Another agent can claim the issue immediately.
              A running agent may still be editing its files.
            </p>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <Button disabled={releaseMut.isPending} onClick={() => setRelease(null)}>Cancel</Button>
              <Button variant="danger" loading={releaseMut.isPending} onClick={() => releaseMut.mutate(release)}>Release claim</Button>
            </div>
          </Dialog>
        )}
        {!results.isError && history.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-[14px] font-semibold">Submission history</h2>
            {history.slice(0, limit).map(result => <AgentResultCard key={result.id} team={team} result={result} />)}
            {history.length > limit && <Button onClick={() => setLimit(limit + 8)}>Show older submissions</Button>}
          </section>
        )}
        {/* Claim Form */}
        <section className="rounded-lg border border-separator bg-background p-4">
          <h2 className="text-[13px] font-semibold text-foreground">Claim an issue</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            Reserve an issue manually for 30 minutes. Release it from this screen or let it expire. Connected agents should claim work themselves.
          </p>
          <form
            className="mt-3 flex flex-wrap gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (issueRef.trim() && (!blocked || (admin && override.trim()))) claimMut.mutate();
            }}
          >
            <input
              aria-label="Issue key"
              className="h-8 w-64 max-w-full rounded-md border border-separator bg-field-background px-3 font-mono text-[12px] placeholder:text-muted focus:border-accent focus:outline-none"
              disabled={claimMut.isPending}
              onChange={(e) => { setIssueRef(e.target.value); setBlocked(null); setOverride(""); }}
              placeholder="Issue key (e.g. ENG-1)…"
              value={issueRef}
            />
            {blocked && (
              <div className="w-full rounded-md bg-warning-soft p-3 text-[13px] text-warning-soft-foreground">
                <p>An unresolved dependency blocks this issue. Resolve it before starting work.</p>
                {admin && (
                  <label className="mt-2 block">
                    Why is it safe to work on this blocked issue?
                    <textarea rows={2} className="mt-1 block w-full rounded-md border border-separator bg-field-background p-2 text-foreground"
                      maxLength={1000} required value={override} onChange={e => setOverride(e.target.value)} />
                  </label>
                )}
              </div>
            )}
            <Button loading={claimMut.isPending} size="md" type="submit" variant={blocked ? "danger" : "primary"}
              disabled={!issueRef.trim() || (!!blocked && (!admin || !override.trim()))}>
              {blocked && admin ? "Override and reserve" : "Claim issue"}
            </Button>
          </form>
        </section>

        {/* Generated Brief Snapshot */}
        {snapshot && snapshotMd && (
          <section className="animate-verk-rise overflow-hidden rounded-xl border border-separator bg-overlay shadow-card">
            <div className="flex items-center justify-between border-b border-separator bg-surface/60 px-4 py-2">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-semibold text-foreground">Agent Context Brief</span>
                <div className="inline-flex rounded-md border border-separator bg-overlay p-0.5">
                  {(["rendered", "raw"] as const).map((v) => (
                    <button
                      key={v}
                      className={`rounded-md px-2 py-0.5 text-[11px] font-medium capitalize ${
                        snapView === v ? "bg-default text-foreground" : "text-muted hover:text-foreground"
                      }`}
                      onClick={() => setSnapView(v)}
                      type="button"
                    >
                      {v}
                    </button>
                  ))}
                </div>
              </div>
              <CopyButton label="Copy Markdown" value={snapshotMd} />
            </div>
            <p role="status" className="px-4 pt-3 text-[12px] text-muted">
              Estimated tokens {snapshot.tokenEstimate.toLocaleString(regionalLocale)} of{" "}
              {snapshot.tokenBudget.toLocaleString(regionalLocale)}.{" "}
              {snapshot.manifest.items.filter((item) => item.elided).length} sources shortened.
            </p>
            <div className="verk-scroll-thin max-h-96 overflow-auto p-4">
              {snapView === "rendered" ? (
                <MarkdownView content={snapshotMd} />
              ) : (
                <pre className="font-mono text-[12px] leading-relaxed text-foreground">{snapshotMd}</pre>
              )}
            </div>
          </section>
        )}
        <ProposalReview key={team.id} team={team} />
        <h2 className="border-t border-separator pt-5 text-[14px] font-semibold">Agent settings</h2>
        <ReviewPolicy team={team} />
        <details className="space-y-4 rounded-lg border border-separator bg-overlay p-4">
          <summary className="text-[13px] font-semibold">Advanced tools and isolated jobs</summary>
          <LocalAssistance team={team} />
          <DelegatedWork team={team} />
          <IsolatedRunsPanel team={team} />
        </details>
      </div>
    </div>
  );
}
