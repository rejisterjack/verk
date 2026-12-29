import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { CreateDialog } from "./Dialog";
import { IssueLink } from "./AgentWork";
import { Badge, formatRelativeTime } from "./UI";
import { statusLabel } from "./Icons";
import { type Team, apiFetch, userMessage } from "../lib/api";
import { type Usage, usageSummary } from "../lib/agentResults";
import { locale } from "../lib/localization";

type Change = {
  id: string;
  number: number;
  title: string;
  field: string;
  outcome: string | null;
  at: number;
};
type Release = {
  id: string;
  name: string;
  targetDate: number | null;
  total: number;
  unfinished: number;
  failed: number;
  exceptions: number;
  verified: number;
  partial: boolean;
  holdCount: number;
  holds: { number: number; title: string; reason: string }[];
};
type AgentTotals = {
  agentName: string;
  submissions: number;
  pricedCount: number;
  costMicros: number | null;
  accepted: number;
  changesRequested: number;
  exceptions: number;
  pending: number;
  medianApprovalMs: number | null;
  expired: number;
  released: number;
};
export type ProductSummary = {
  capturedAt: number;
  recent: Change[];
  releases: Release[];
  usage: Usage & {
    submissions: number; inputCount: number; outputCount: number; pricedCount: number;
    agentCount: number; agents: AgentTotals[];
  };
};

type ProductRow = { team: Team; data: { issues: ProductSummary } };
const link = "inline-flex min-h-7 items-center text-[12px] font-medium text-accent hover:underline";
const muted = "text-[12px] text-muted";

export function NewProduct({ teams }: { teams: Team[] }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const suggested =
    name
      .replace(/[^a-z0-9]/gi, "")
      .slice(0, 3)
      .toUpperCase() || "VRK";
  const prefix = key || suggested;
  const taken = teams.some((team) => team.key === prefix);
  const create = useMutation({
    mutationFn: () =>
      apiFetch<{ team: Team }>("/api/teams", {
        method: "POST",
        body: JSON.stringify({ name: name.trim(), key: prefix }),
      }),
    onSuccess: async ({ team }) => {
      await qc.invalidateQueries({ queryKey: ["me"] });
      setName("");
      setKey("");
      navigate(`/t/${team.slug}/today?scope=product`);
    },
    onError: () => {
      /* The dialog keeps the draft and reports the error. */
    },
  });
  return (
    <CreateDialog
      title="Add product"
      submit="Create product"
      pending={create.isPending}
      onCreate={() => (taken ? Promise.reject() : create.mutateAsync())}
    >
      <p className={muted}>
        Each product gets its own team, issue prefix, agent connections and product memory.
      </p>
      <label className="block text-[13px]">
        Product name
        <input
          className="mt-1 block w-full rounded-md border border-separator bg-field-background p-2"
          required
          pattern=".*\S.*"
          maxLength={100}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="block text-[13px]">
        Issue prefix
        <input
          className="mt-1 block w-full rounded-md border border-separator bg-field-background p-2 font-mono"
          placeholder={suggested}
          pattern="[A-Z0-9]+"
          maxLength={8}
          value={key}
          onChange={(e) => setKey(e.target.value.toUpperCase())}
        />
      </label>
      {taken ? (
        <p role="alert" className="text-[12px] text-warning">
          Choose a different prefix. {prefix} is already in use.
        </p>
      ) : (
        <p className={muted}>The first issue will be {prefix}-1.</p>
      )}
      {create.isError && (
        <p role="alert" className="text-[12px] text-danger">
          {userMessage(create.error)}
        </p>
      )}
    </CreateDialog>
  );
}

export function ProductLinks({ team }: { team: Team }) {
  return (
    <nav
      aria-label={`Product links for ${team.name}`}
      className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1"
    >
      <span className="font-mono text-[12px] text-muted">{team.key}</span>
      {[
        ["issues", "Issues"],
        ["docs", "Architecture"],
        ["docs?memory=1", "Memory"],
        ["releases", "Releases"],
        ["mcp", "Repository & MCP"],
        ["agents", "Agents"],
      ].map(([path, label]) => (
        <Link key={path} className={link} to={`/t/${team.slug}/${path}`}>
          {label}
        </Link>
      ))}
    </nav>
  );
}

function changeLabel(change: Change) {
  switch (change.field) {
    case "created":
      return "Issue created";
    case "status":
      return statusLabel(change.outcome ?? "");
    case "agentClaim":
      return "Claimed";
    case "agentReleased":
      return "Released";
    case "agentResult":
      return "Submitted for review";
    case "agentReview":
      return change.outcome === "accepted" ? "Accepted" : "Changes requested";
    default:
      return "Updated";
  }
}

function visitKey(userId: string, teamId: string) {
  return `verk.today.last.${userId}.${teamId}`;
}

export function SinceLastVisit({ rows, teams, userId }: { rows: ProductRow[]; teams: Team[]; userId: string }) {
  // Remember only the last successful visit on this device. Keep a stable baseline
  // through re-fetches while the page is open, including React strict mode.
  const [baseline] = useState(
    () =>
      new Map(
        teams.map((team) => {
          try {
            return [team.id, Number(localStorage.getItem(visitKey(userId, team.id))) || 0] as const;
          } catch {
            return [team.id, 0] as const;
          }
        }),
      ),
  );
  useEffect(() => {
    if (document.visibilityState !== "visible") return;
    for (const { team, data } of rows) {
      if (!data.issues.capturedAt) continue;
      const key = visitKey(userId, team.id);
      try {
        if (Number(localStorage.getItem(key)) < data.issues.capturedAt) {
          localStorage.setItem(key, String(data.issues.capturedAt));
        }
      } catch {
        /* No persistent storage, so retain recent progress only. */
      }
    }
  }, [rows, userId]);
  const events = rows
    .flatMap(({ team, data }) => {
      const since = baseline.get(team.id);
      return since ? data.issues.recent.filter((item) => item.at > since).map((item) => ({ team, item })) : [];
    })
    .sort((a, b) => b.item.at - a.item.at);
  if (!rows.some((row) => baseline.get(row.team.id))) return null;
  const capped = rows.some((row) => {
    const since = baseline.get(row.team.id);
    return since && row.data.issues.recent.length === 50 && row.data.issues.recent[49].at > since;
  });
  return (
    <details className="rounded-lg border border-separator bg-overlay px-4 py-3 text-[13px]">
      <summary className="font-semibold">
        Since your last visit
        <span className="ml-2 font-normal text-muted">
          {events.length}
          {capped && "+"} updates on this device
        </span>
      </summary>
      <p className="mt-2 text-[12px] text-muted">
        Up to 50 recent issue and agent events per product since you last opened Today here.
      </p>
      <div className="verk-scroll-thin max-h-64 divide-y divide-separator overflow-auto">
        {events.map(({ team, item }) => (
          <div key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <IssueLink team={team} issue={{ identifier: `${team.key}-${item.number}`, title: item.title }} />
            <span className={muted}>
              {changeLabel(item)} · {formatRelativeTime(new Date(item.at).toISOString())}
            </span>
          </div>
        ))}
      </div>
    </details>
  );
}

export function releaseReadiness(item: Release) {
  if (item.partial) return { tone: "warning", label: "Limited visibility" } as const;
  if (!item.total) return { tone: "neutral", label: "No linked issues" } as const;
  if (item.failed) return { tone: "danger", label: `${item.failed} failed` } as const;
  if (item.unfinished) return { tone: "warning", label: `${item.unfinished} unfinished` } as const;
  if (item.exceptions) return { tone: "warning", label: "Review exceptions" } as const;
  if (item.holdCount || item.verified !== item.total) return { tone: "warning", label: "Evidence incomplete" } as const;
  return { tone: "success", label: "Ready for release review" } as const;
}

export function ReleaseReadiness({ rows }: { rows: ProductRow[] }) {
  const releases = rows.flatMap(({ team, data }) => data.issues.releases.map((release) => ({ team, release })));
  return (
    <div className="space-y-2">
      {releases.length ? (
        <>
          <div className="divide-y divide-separator rounded-lg border border-separator bg-overlay px-4 text-[13px]">
            {releases.map(({ team, release }) => {
              const state = releaseReadiness(release);
              return (
                <div className="space-y-1 py-3" key={release.id}>
                  <div className="flex flex-wrap justify-between gap-2">
                    <Link
                      to={`/t/${team.slug}/releases`}
                      className="font-medium hover:text-accent hover:underline [overflow-wrap:anywhere]"
                    >
                      {release.name}
                    </Link>
                    <Badge tone={state.tone}>{state.label}</Badge>
                  </div>
                  <p className={muted}>
                    {team.name} · {release.partial ? "A full assessment is unavailable" :
                      `${release.verified}/${release.total} reviewed with evidence`}
                    {release.targetDate != null &&
                      " · Due " + new Date(release.targetDate).toLocaleDateString(locale)}
                  </p>
                  {release.holdCount > 0 && (
                    <details className="space-y-2 text-[12px]">
                      <summary className="font-medium text-accent">
                        Investigate {release.holdCount} {release.holdCount === 1 ? "issue" : "issues"}
                      </summary>
                      {release.holds.map(item => <div key={item.number}>
                        <IssueLink team={team} issue={{ identifier: `${team.key}-${item.number}`, title: item.title }} />
                        <p className={muted}>{item.reason}</p>
                      </div>)}
                      {release.holdCount > release.holds.length &&
                        <Link className={link} to={`/t/${team.slug}/releases`}>See the full release</Link>}
                    </details>
                  )}
                </div>
              );
            })}
          </div>
          <p className={muted}>
            Upcoming releases require completed issues, human approval and fresh provider CI for code. Verify
            the final build before shipping.
          </p>
        </>
      ) : (
        <p className={muted}>
          No upcoming releases. Link work to a release to track unfinished tasks and missing evidence.
        </p>
      )}
    </div>
  );
}

function approvalTime(ms: number) {
  if (ms < 60_000) return "under 1 min";
  if (ms < 3_600_000) return Math.floor(ms / 60_000) + " min";
  if (ms < 86_400_000) return (ms / 3_600_000).toFixed(1) + " hr";
  return (ms / 86_400_000).toFixed(1) + " days";
}

function AgentStats({ item }: { item: AgentTotals }) {
  const reviews = item.accepted + item.changesRequested;
  const cost = usageSummary({ inputTokens: null, outputTokens: null, costMicros: item.costMicros });
  return <div className="space-y-1 border-t border-separator py-2 text-[12px] tabular-nums [overflow-wrap:anywhere]">
    <div className="flex flex-wrap items-baseline justify-between gap-1">
      <p className="font-medium">{item.agentName}</p>
      <p>{reviews ? `${item.accepted}/${reviews} reviews accepted` : "No decisions"}</p>
    </div>
    <p className={muted}>
      {item.changesRequested} {item.changesRequested === 1 ? "change" : "changes"} requested · {item.pending} pending
      {" · "}{item.exceptions} {item.exceptions === 1 ? "exception" : "exceptions"}
    </p>
    {item.medianApprovalMs != null &&
      <p className={muted}>Median time to approval · {approvalTime(item.medianApprovalMs)}</p>}
    {(item.expired > 0 || item.released > 0) &&
      <p className={muted}>{item.expired} expired · {item.released} released without a result</p>}
    <p>{cost || "Cost unknown"} · {item.pricedCount}/{item.submissions} submissions priced</p>
  </div>;
}

export function UsageReport({ rows }: { rows: ProductRow[] }) {
  const usage = rows.filter((row) => row.data.issues.usage.agentCount > 0);
  if (!usage.length)
    return <p className={muted}>No submissions or unfinished runs in the last 30 days.</p>;
  return (
    <div className="space-y-2">
      <div className="divide-y divide-separator rounded-lg border border-separator bg-overlay px-4 text-[13px]">
        {usage.map(({ team, data }) => {
          const item = data.issues.usage;
          const partial = item.inputCount !== item.submissions || item.outputCount !== item.submissions;
          return (
            <div className="space-y-1 py-3" key={team.id}>
              <p className="font-medium">{team.name}</p>
              {item.submissions > 0 && <p className="tabular-nums">{usageSummary(item) || "Usage not supplied"}</p>}
              {item.submissions > 0 && <p className={muted}>
                {item.pricedCount}/{item.submissions} submissions include costs
                {partial && " · Token counts incomplete"}
              </p>}
              {item.agents.map(agent => <AgentStats key={agent.agentName} item={agent} />)}
              {item.agentCount > item.agents.length &&
                <p className={muted}>Showing the {item.agents.length} most active of {item.agentCount} agent names.</p>}
            </div>
          );
        })}
      </div>
      <p className={muted}>Visible submissions and unfinished runs over 30 days, grouped by reported name.
        Approval time starts at submission. Costs and tokens are agent-reported and exclude missing data.</p>
    </div>
  );
}
