import { temporaryFailure } from "../lib/workspaceSession";
import { useQueries, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { Link, useNavigate, useOutletContext, useSearchParams } from "react-router-dom";
import { ReviewRow, ClaimRow, IssueLink } from "../components/AgentWork";
import {
  NewProduct, ProductLinks, type ProductSummary, ReleaseReadiness, SinceLastVisit, UsageReport,
} from "../components/ProductOverview";
import { CreateDialog } from "../components/Dialog";
import {
  IconActivity, IconAgents, IconCalendar, IconCheck, IconDocs, IconIssues,
  IconRefresh, IconTriage, IconReleases, IconInsights, PRIORITIES, priorityLabel,
} from "../components/Icons";
import { useReportError } from "../components/Toast";
import { Badge, Button, PageHeader, SkeletonRows, formatRelativeTime } from "../components/UI";
import { type AgentClaim, type AgentResult, changedRequirements, failedChecks, resultStatus } from "../lib/agentResults";
import { apiFetch, type Team, type User } from "../lib/api";
import { locale } from "../lib/localization";

type Work = { id: string; number: number; title: string };
type Ready = Work & { priority: (typeof PRIORITIES)[number]; dueDate: number | null; claimExpired: boolean };
type Blocked = Work & { blockedBy: number; blockerTitle: string };
type Finished = Work & { finishedAt: number };
type Decision = { id: string; identifier: string; title: string; body: string; updatedAt: string };
type Overview = {
  issues: ProductSummary & { open: number; blockedCount: number; ready: Ready[]; blocked: Blocked[]; done: Finished[] };
  claims: AgentClaim[];
  results: AgentResult[];
  decisions: Decision[];
  memory: { pending: number; stale: number; proposals: { id: string; statement: string; identifier: string }[] } | null;
};

function teamIssue(team: Team, item: Work) {
  return { identifier: `${team.key}-${item.number}`, title: item.title };
}

function urgency(result: AgentResult) {
  if (changedRequirements(result)) return 0;
  if (failedChecks(result)) return 1;
  return result.gateFailures.length ? 2 : 3;
}

function Section({
  icon, title, children, count, action,
}: { icon: ReactNode; title: string; children: ReactNode; count?: number; action?: ReactNode }) {
  return (
    <section aria-label={title} className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted">{icon}</span>
        <h2 className="text-[14px] font-semibold">{title}</h2>
        {count != null && <Badge tone={count ? "accent" : "neutral"}>{count}</Badge>}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      {children}
    </section>
  );
}

function NewIssue({ team }: { team: Team }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const reportError = useReportError();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <CreateDialog
      title="New issue"
      submit="Create and open"
      pending={busy}
      onCreate={async () => {
        if (busy || !title.trim()) return Promise.reject();
        setBusy(true);
        try {
          const { issue } = await apiFetch<{ issue: { identifier: string } }>(`/api/teams/${team.id}/issues`, {
            method: "POST",
            body: JSON.stringify({ title: title.trim(), status: "TODO" }),
          });
          void qc.invalidateQueries({ queryKey: ["today", team.id] });
          void qc.invalidateQueries({ queryKey: ["issues", team.id] });
          navigate(`/t/${team.slug}/issues?issue=${encodeURIComponent(issue.identifier)}`);
        } catch (error) {
          reportError(error);
          throw error;
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="block text-[13px] font-medium">
        Issue title for {team.name}
        <input
          className="mt-2 block w-full rounded-md border border-separator bg-field-background p-2"
          required pattern=".*\S.*" value={title} onChange={event => setTitle(event.target.value)}
        />
      </label>
      <p className="text-[12px] text-muted">Add requirements, acceptance criteria and agent instructions in the issue.</p>
    </CreateDialog>
  );
}

function OverviewTable({ rows }: { rows: { team: Team; data: Overview }[] }) {
  return (
    <div className="@container verk-scroll-thin max-h-60 overflow-auto rounded-lg border border-separator bg-overlay">
      <table className="w-full text-right text-[12px] tabular-nums">
        <caption className="sr-only">Work by team</caption>
        <thead className="sticky top-0 bg-surface text-muted @max-xl:sr-only">
          <tr>
            <th className="px-3 py-2 text-left font-medium" scope="col">Product</th>
            {["Open issues", "Active claims", "Needs review", "Blocked"].map(label =>
              <th key={label} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{label}</th>,
            )}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ team, data }) => {
            const pending = data.results.filter(r => r.status === "pending").length;
            const guest = team.role === "GUEST";
            return (
              <tr key={team.id} className="border-t border-separator hover:bg-surface @max-xl:grid @max-xl:grid-cols-4 @max-xl:pb-2 @max-xl:text-center">
                <th scope="row" className="min-w-36 px-3 py-2 text-left text-[13px] font-medium [overflow-wrap:anywhere] @max-xl:col-span-4">
                  <Link to={`/t/${team.slug}/issues`} className="hover:text-accent hover:underline">{team.name}</Link>
                </th>
                <td className="px-3">
                  <span aria-hidden="true" className="block text-[11px] text-muted @xl:hidden">Open</span>
                  {data.issues.open}
                </td>
                <td className="px-3">
                  <span aria-hidden="true" className="block text-[11px] text-muted @xl:hidden">Claims</span>
                  {guest ? "—" : data.claims.length}
                </td>
                <td className="px-3">
                  <span aria-hidden="true" className="block text-[11px] text-muted @xl:hidden">Review</span>
                  {guest ? "—" : pending ? (
                    <Link className="font-medium text-accent underline" to={`/t/${team.slug}/agents`}
                      aria-label={`Review ${pending} submissions for ${team.name}`}>{pending}</Link>
                  ) : 0}
                </td>
                <td className={data.issues.blockedCount ? "px-3 text-warning" : "px-3"}>
                  <span aria-hidden="true" className="block text-[11px] text-muted @xl:hidden">Blocked</span>
                  {data.issues.blockedCount}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

const panel = "divide-y divide-separator rounded-lg border border-separator bg-overlay px-4 text-[13px]";
const muted = "text-[12px] leading-relaxed text-muted";
const link = "text-[12px] font-medium text-accent hover:underline";

export default function TodayPage() {
  const { team, teams, user } = useOutletContext<{ team: Team; teams: Team[]; user: User }>();
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const selectedTeam = params.get("scope") === "product" ? team : undefined;
  const target = selectedTeam ?? team;
  const selected = selectedTeam ? [selectedTeam] : teams;
  const queries = useQueries({
    queries: selected.map(t => ({
      queryKey: ["today", t.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        apiFetch<Overview>(`/api/teams/${t.id}/today`, { signal }),
      retry: false,
      refetchInterval: 45_000,
      refetchOnWindowFocus: true,
      staleTime: 0,
    })),
  });
  const rows = queries.flatMap(({ data, error }, index) =>
    data && (!error || temporaryFailure(error)) ? [{ team: selected[index], data }] : [],
  );
  const pending = rows.flatMap(({ team, data }) =>
    data.results.filter(r => r.status === "pending").map(result => ({ team, result })),
  ).sort((a, b) => Number(b.result.canReview) - Number(a.result.canReview)
    || urgency(a.result) - urgency(b.result) || Date.parse(a.result.submittedAt) - Date.parse(b.result.submittedAt));
  const active = rows.flatMap(({ team, data }) => data.claims.map(claim => ({ team, claim })));
  const concerns = rows.filter(({ data }) => data.memory?.pending || data.memory?.stale);
  const staleClaims = active.filter(({ claim }) => claim.contextChanged);
  const blocked = rows.flatMap(({ team, data }) => data.issues.blocked.map(item => ({ team, item })));
  const blockedCount = rows.reduce((sum, row) => sum + row.data.issues.blockedCount, 0);
  const ready = rows.flatMap(({ team, data }) => data.issues.ready.map(item => ({ team, item })))
    .sort(({ item: a }, { item: b }) =>
      PRIORITIES.indexOf(a.priority) - PRIORITIES.indexOf(b.priority) ||
      (a.dueDate ?? Infinity) - (b.dueDate ?? Infinity),
    ).slice(0, 8);
  const decisions = rows.flatMap(({ team, data }) => data.decisions.map(item => ({ team, item })))
    .sort((a, b) => Date.parse(b.item.updatedAt) - Date.parse(a.item.updatedAt)).slice(0, 6);
  const progress = rows.flatMap(({ team, data }) => {
    const history = data.results.filter(r => r.status !== "pending");
    return [
      ...history.map(r => ({
        id: r.id, team, issue: r, time: Date.parse(r.reviewedAt || r.submittedAt),
        label: resultStatus[r.status], detail: r.reviewNote || r.summary,
      })),
      ...data.issues.done.filter(item => !history.some(r =>
        r.issueId === item.id && (r.status === "accepted" || r.status === "completed"),
      )).map(item => ({
        id: item.id, team, issue: teamIssue(team, item), time: item.finishedAt, label: "Done", detail: "",
      })),
    ];
  }).sort((a, b) => b.time - a.time).slice(0, 8);
  const review = pending.find(p => p.result.canReview);
  const stale = staleClaims[0];
  const memory = concerns[0];
  const next = ready[0];
  const unblock = blocked[0];
  const priority = stale ? {
    label: `Restart ${stale.claim.identifier}`, context: `${stale.claim.agentName} is working from an outdated brief.`,
    path: `/t/${stale.team.slug}/agents`,
  } : review ? {
    label: `Review ${review.result.identifier}`,
    context: [ "Requirements changed. Ask for a fresh result.", "Resolve failing checks.", "Ask for missing evidence.", "Check the changes before accepting." ][urgency(review.result)],
    path: `/t/${review.team.slug}/issues?issue=${review.result.identifier}`,
  } : memory ? {
    label: `Review ${memory.team.name} decisions`, context: "Resolve open questions before the next handoff.",
    path: `/t/${memory.team.slug}/docs?memory=1`,
  } : next ? {
    label: `Open ${next.team.key}-${next.item.number}`, context: `${priorityLabel(next.item.priority)} · ${next.item.title}`,
    path: `/t/${next.team.slug}/issues?issue=${next.item.id}`,
  } : unblock ? {
    label: `Open ${unblock.team.key}-${unblock.item.blockedBy}`, context: `Resolve this dependency to unblock ${unblock.item.title}.`,
    path: `/t/${unblock.team.slug}/issues?issue=${unblock.team.key}-${unblock.item.blockedBy}`,
  } : null;
  const totalOpen = rows.reduce((sum, row) => sum + row.data.issues.open, 0);
  const busy = queries.some(query => query.isFetching);
  const members = rows.some(row => row.team.role !== "GUEST");
  const date = new Date().toLocaleDateString(locale, { weekday: "long", month: "long", day: "numeric" });
  const firstRun = !concerns.length && !rows.some(row => row.data.issues.releases.length) && !totalOpen && !progress.length && !pending.length && !active.length && !decisions.length;

  return (
    <div className="flex h-full flex-col">
      <PageHeader title="Today" icon={<IconCalendar />} actions={
        <>
          {teams.length > 1 && (
            <select className="h-7 max-w-44 rounded-md border border-separator bg-overlay px-2 text-[12px]"
              aria-label="Show work for" value={selectedTeam?.id ?? ""} onChange={e => {
                const product = teams.find(t => t.id === e.target.value);
                navigate(product ? `/t/${product.slug}/today?scope=product` : `/t/${team.slug}/today`);
              }}>
              <option value="">All products</option>
              {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          )}
          <Button aria-label="Refresh today" title="Refresh today" disabled={busy}
            onClick={() => queries.forEach(query => void query.refetch())}><IconRefresh size={13} /></Button>
          {["OWNER", "ADMIN"].includes(team.role) && <NewProduct teams={teams} />}
          {target.role !== "GUEST" && <NewIssue key={target.id} team={target} />}
        </>
      } />
      <div className="verk-scroll-thin min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl space-y-4 px-4 py-5 sm:px-6">
          <div>
            <p className="text-[12px] font-medium text-muted">{date}</p>
            <h2 className="mt-1 text-xl font-semibold tracking-tight">
              {selectedTeam?.name ?? (teams.length > 1 ? "Across your products" : team.name)}
            </h2>
            {target.role !== "GUEST" && <ProductLinks team={target} />}
          </div>
          {queries.map((query, i) => query.isError && (
            <div key={selected[i].id} role="alert" className="flex flex-wrap items-center gap-2 rounded-lg bg-warning-soft p-3 text-[13px] text-warning-soft-foreground">
              {query.data && temporaryFailure(query.error)
                ? "Showing the last update for " + selected[i].name + ". Refresh before taking action."
                : "Couldn’t load " + selected[i].name + ". Its work is excluded from this view."}
              <Button onClick={() => void query.refetch()}>Try again</Button>
            </div>
          ))}
          {queries.some(q => q.isPending) && <SkeletonRows count={3} />}
          {rows.length > 0 && (
            <>
              {priority && (
                <section aria-label="Recommended next step" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-accent/30 bg-overlay px-4 py-3 text-[13px] [overflow-wrap:anywhere]">
                  <h2 className="font-semibold">Start here</h2>
                  <Link className="font-medium text-accent underline" to={priority.path}>{priority.label}</Link>
                  <p className="line-clamp-2 text-muted">{priority.context}</p>
                </section>
              )}
              <SinceLastVisit rows={rows} teams={teams} userId={user.id} />
              {rows.length > 1 && <details className="space-y-2 text-[13px]">
                <summary className="font-semibold">All products · {totalOpen} open · {pending.length} for review · {blockedCount} blocked</summary>
                <OverviewTable rows={rows} />
              </details>}
              {firstRun ? (
                <section className="rounded-xl border border-separator bg-overlay p-6">
                  <h2 className="mb-2 text-[16px] font-semibold">Start with one issue</h2>
                  <p className="max-w-lg text-[13px] leading-relaxed text-muted">
                    Create an issue, write down what counts as done and share the brief with a coding agent.
                    Return here to review the result or request changes.
                  </p>
                  <div className="mt-4 flex flex-wrap items-center gap-4">
                    <Link className={link} to={`/t/${target.slug}/issues`}>Browse issues</Link>
                    {target.role !== "GUEST" && <Link className={link} to={`/t/${target.slug}/mcp`}>Connect an agent</Link>}
                  </div>
                </section>
              ) : (
                <div className="grid min-w-0 gap-7 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
                  <div className="min-w-0 space-y-6">
                    {members && (
                      <Section title="Needs your review" icon={<IconCheck />} count={pending.length}>
                        {pending.length ? <div className={panel}>{pending.map(({ team, result }) => (
                          <ReviewRow key={result.id} team={team} result={result} />
                        ))}</div> : <p className={muted}>No agent submissions waiting for review.</p>}
                      </Section>
                    )}
                    {blockedCount > 0 && (
                      <Section title="Blocked" icon={<IconTriage />} count={blockedCount}>
                        <div className={panel}>
                          {blocked.map(({ team, item }) => (
                            <div key={item.id} className="space-y-1 py-3">
                              <IssueLink team={team} issue={teamIssue(team, item)} />
                              <p className={muted}>
                                Waiting on{" "}
                                <Link className={link} to={`/t/${team.slug}/issues?issue=${team.key}-${item.blockedBy}`}>
                                  {team.key}-{item.blockedBy} · {item.blockerTitle}
                                </Link>
                              </p>
                            </div>
                          ))}
                        </div>
                        {blockedCount > blocked.length && <p className={muted}>Showing up to eight blocked issues per team.</p>}
                      </Section>
                    )}
                    <Section title="Up next" icon={<IconIssues />}>
                      {ready.length ? (
                        <div className={panel}>
                          {ready.map(({ team, item }) => (
                            <div key={item.id} className="space-y-1 py-3">
                              <IssueLink team={team} issue={teamIssue(team, item)} />
                              <p className={muted}>
                                {team.name} · {priorityLabel(item.priority)}
                                {item.dueDate != null && <> · Due {new Date(item.dueDate).toLocaleDateString(locale)}</>}
                                {item.claimExpired && <span className="text-warning"> · Claim expired</span>}
                              </p>
                            </div>
                          ))}
                        </div>
                      ) : <p className={muted}>No unblocked Todo issues assigned to you or unassigned.</p>}
                    </Section>
                  </div>
                  <div className="min-w-0 space-y-6">
                    {members && (
                      <Section title="Active claims" icon={<IconAgents />} count={active.length}
                        action={target.role !== "GUEST" && <Link className={link} to={`/t/${target.slug}/agents`}>Manage {target.key}</Link>}>
                        {active.length ? (
                          <div className={panel}>
                            {active.map(({ team, claim }) => <ClaimRow key={claim.claimId} team={team} claim={claim} />)}
                          </div>
                        ) : <p className={muted}>No active claims. Work appears here when an agent reserves an issue.</p>}
                      </Section>
                    )}
                    {concerns.length > 0 && <Section title="Decisions to review" icon={<IconDocs />}>
                      <div className={panel}>
                        {concerns.map(({ team, data }) => (
                          <div key={team.id} className="py-3">
                            <Link className={link} to={`/t/${team.slug}/docs?memory=1`}>
                              {team.name} · {data.memory?.pending} proposed · {data.memory?.stale} need a refresh
                            </Link>
                            {data.memory?.proposals.slice(0, 2).map(item => (
                              <p key={item.id} className="mt-1 line-clamp-2">{item.identifier} · {item.statement}</p>
                            ))}
                          </div>
                        ))}
                      </div>
                    </Section>}
                    {members && <Section title="Release readiness" icon={<IconReleases />}>
                      <ReleaseReadiness rows={rows} />
                    </Section>}
                    <Section title="Recent progress" icon={<IconActivity />}>
                      {progress.length ? (
                        <div className={panel}>
                          {progress.map(({ team, id, time, issue, label, detail }) => (
                            <div key={id} className="space-y-1 py-3">
                              <p className={muted}>{label} · {formatRelativeTime(new Date(time).toISOString())}</p>
                              <IssueLink team={team} issue={issue} />
                              {detail && <p className={`line-clamp-2 ${muted}`}>{detail}</p>}
                            </div>
                          ))}
                        </div>
                      ) : <p className={muted}>Completed issues and reviewed submissions will appear here.</p>}
                    </Section>
                    {members && <Section title="Agent usage" icon={<IconInsights />}>
                      <UsageReport rows={rows} />
                    </Section>}
                    {members && (
                      <Section title="Recent decisions" icon={<IconDocs />}>
                        {decisions.length ? (
                          <div className={panel}>
                            {decisions.map(({ team, item }) => (
                              <div key={item.id} className="space-y-1 py-3">
                                <IssueLink team={team} issue={item} />
                                <p className="line-clamp-3 whitespace-pre-wrap text-[13px]">{item.body}</p>
                                <p className={muted}>{team.name} · {formatRelativeTime(item.updatedAt)}</p>
                              </div>
                            ))}
                          </div>
                        ) : <p className={muted}>Mark a comment as a decision to keep it with the next agent’s brief.</p>}
                      </Section>
                    )}
                  </div>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
