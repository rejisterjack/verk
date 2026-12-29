import {locale as regionalLocale} from "../lib/localization";
import { useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, userMessage, type Team } from "../lib/api";
import { Button, LoadError } from "./UI";

type Run = {
  id: string;
  issueId: string;
  identifier: string;
  revision: number;
  status: string;
  own: boolean;
  canApprove?: boolean;
  actorId: string;
  reviewerId?: string;
  reason?: string;
  createdAt: string;
  budgetCents: number;
  spentCents: number;
  validation: string;
  evidence: { revision: number; version: string; append?: string; requestId?: string };
};
type Overview = {
  enabled: boolean;
  canManage: boolean;
  version: string;
  scopes: string[];
  grant?: { id: string; expiresAt: string };
  runs: Run[];
};
type Command = { path: string; method: "PUT" | "POST" | "PATCH"; body: unknown };
const input = "rounded-md border border-separator bg-field-background px-2 py-1 text-foreground";

export function DelegatedWork({ team }: { team: Team }) {
  const [days, setDays] = useState("7");
  const [issue, setIssue] = useState("");
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [confirm, setConfirm] = useState(false);
  const base = "/api/teams/" + encodeURIComponent(team.id);
  const client = useQueryClient();
  const query = useQuery({
    queryKey: ["agent-runs", team.id],
    queryFn: () => apiFetch<Overview>(base + "/agent/runs"),
  });
  const data = query.data;
  const sources = useQuery({
    queryKey: ["delegation-issues", team.id],
    enabled: !!data?.enabled && !!data.grant,
    queryFn: () =>
      apiFetch<{ issues: { id: string; identifier: string; revision: number; title: string }[] }>(
        base + "/issues?limit=500",
      ),
  });
  const target = sources.data?.issues.find((i) => i.id === issue);
  const command = useMutation({
    mutationFn: ({ path, method, body }: Command) =>
      apiFetch<{ id: string }>(base + "/agent/" + path, { method, body: JSON.stringify(body) }),
    onSuccess: () => {
      setConfirm(false);
      setIssue("");
      setReasons({});
    },
    onSettled: async () => {
      await Promise.all(
        ["agent-runs", "delegation-issues", "issues", "issue-detail", "issue"].map((k) =>
          client.invalidateQueries({ queryKey: [k] }),
        ),
      );
    },
  });
  const busy = command.isPending;
  function act(id: string, action: string) {
    command.mutate({
      path: "runs/" + encodeURIComponent(id),
      method: "PATCH",
      body: { action, reason: reasons[id]?.trim() || undefined },
    });
  }
  if (query.isError) return <LoadError query={query} />;
  if (!data) return <p className="text-[12px] text-muted">Loading delegated work…</p>;
  const { grant, version } = data;
  return (
    <section
      aria-label="Delegated work"
      className="space-y-3 rounded-lg border border-separator bg-background p-4 text-[13px] text-foreground"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">
          Delivery checklist <span className="font-normal text-muted">v{version}</span>
        </h2>
        <Button size="xs" disabled={busy || query.isFetching} onClick={() => void query.refetch()}>
          Refresh
        </Button>
      </div>
      <p className="text-[12px] text-muted">
        Runs locally at zero cost. Reads the selected issue and drafts a checklist for its description. A
        different team administrator must approve the addition.
      </p>
      <p className="text-[12px]">Workspace permissions · {data.scopes.join(" · ")}</p>
      {!data.enabled && (
        <p className="text-muted">
          Enable local deterministic assistance in workspace settings to use this skill.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {grant ? (
          <>
            <span>Access expires {new Date(grant.expiresAt).toLocaleString(regionalLocale)}</span>
            {data.canManage &&
              (confirm ? (
                <>
                  <span>Cancel pending work across this workspace?</span>
                  <Button
                    size="xs"
                    disabled={busy}
                    onClick={() =>
                      command.mutate({
                        path: "grant",
                        method: "PUT",
                        body: { version, revokeId: grant.id },
                      })
                    }
                  >
                    Revoke and cancel
                  </Button>
                  <Button size="xs" onClick={() => setConfirm(false)}>
                    Keep access
                  </Button>
                </>
              ) : (
                <Button size="xs" onClick={() => setConfirm(true)}>
                  Revoke access
                </Button>
              ))}
          </>
        ) : data.canManage ? (
          <>
            <label>
              Grant for{" "}
              <select className={input} value={days} onChange={(e) => setDays(e.target.value)}>
                {[1, 7, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    {n} days
                  </option>
                ))}
              </select>
            </label>
            <Button
              size="xs"
              disabled={busy}
              onClick={() =>
                command.mutate({ path: "grant", method: "PUT", body: { version, days: Number(days) } })
              }
            >
              Install for workspace
            </Button>
          </>
        ) : (
          <span className="text-muted">A workspace administrator can grant access.</span>
        )}
      </div>
      {grant && data.enabled && (
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Source issue"
            className={input + " min-w-0 max-w-full flex-1"}
            value={issue}
            onChange={(e) => setIssue(e.target.value)}
          >
            <option value="">Choose an issue</option>
            {sources.data?.issues.map((i) => (
              <option key={i.id} value={i.id}>
                {i.identifier} · {i.title}
              </option>
            ))}
          </select>
          <Button
            size="sm"
            variant="primary"
            disabled={!target || busy}
            onClick={() =>
              target &&
              command.mutate({
                path: "runs",
                method: "POST",
                body: {
                  grantId: grant.id,
                  issue: target.id,
                  revision: target.revision,
                  requestId: crypto.randomUUID(),
                },
              })
            }
          >
            Queue draft
          </Button>
          {sources.isError && <LoadError query={sources} />}
        </div>
      )}
      {command.isError && (
        <p role="alert" className="text-danger">
          {userMessage(command.error)}
        </p>
      )}
      <div className="max-h-96 space-y-2 overflow-auto">
        {data.runs.map((run) => {
          const pending = ["queued", "awaiting_approval"].includes(run.status);
          const stale = run.revision !== run.evidence.revision;
          return (
            <article key={run.id} className="space-y-2 rounded-lg border border-separator bg-surface p-3">
              <header className="flex flex-wrap items-center gap-2">
                <Link
                  className="font-semibold text-accent"
                  to={"/resolve/issue/" + encodeURIComponent(run.identifier)}
                >
                  {run.identifier}
                </Link>
                <span>
                  Revision {run.evidence.revision} · {run.status.replaceAll("_", " ")}
                </span>
                <span className="text-[12px] text-muted">
                  {new Date(run.createdAt).toLocaleString(regionalLocale)} · {run.spentCents}¢ of {run.budgetCents}¢
                </span>
              </header>
              {run.evidence.append && (
                <pre className="whitespace-pre-wrap break-words text-[12px]">{run.evidence.append}</pre>
              )}
              {run.reason && <p className="break-words">{run.reason}</p>}
              <details className="break-all text-[12px] text-muted">
                <summary className="cursor-pointer">Evidence and attribution</summary>
                <p>
                  Run {run.id} · Skill v{run.evidence.version}
                </p>
                <p>Requested by {run.own ? "you" : run.actorId}</p>
                {run.evidence.requestId && <p>Local request {run.evidence.requestId}</p>}
                {run.validation && <p>{run.validation}</p>}
                {run.reviewerId && <p>Decision by {run.reviewerId}</p>}
              </details>
              {pending && (
                <div className="flex flex-wrap items-center gap-2">
                  {stale && <span className="text-warning">The source changed. Queue a new draft.</span>}
                  {run.own && run.status === "queued" && (
                    <Button
                      size="xs"
                      disabled={busy || stale || !data.enabled || !grant}
                      onClick={() => act(run.id, "resume")}
                    >
                      Generate preview
                    </Button>
                  )}
                  {(run.canApprove ?? !run.own) && run.status === "awaiting_approval" && (
                    <>
                      <input
                        aria-label={"Decision reason for " + run.identifier}
                        className={input + " min-w-0 flex-1"}
                        maxLength={1000}
                        placeholder="Reason required for rejection"
                        value={reasons[run.id] ?? ""}
                        onChange={(e) => setReasons({ ...reasons, [run.id]: e.target.value })}
                      />
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={busy || stale || !data.enabled || !grant}
                        onClick={() => act(run.id, "approve")}
                      >
                        Approve and apply
                      </Button>
                      <Button
                        size="xs"
                        disabled={busy || !reasons[run.id]?.trim()}
                        onClick={() => act(run.id, "reject")}
                      >
                        Reject
                      </Button>
                    </>
                  )}
                  {(run.own || run.status === "queued") && (
                    <Button size="xs" disabled={busy} onClick={() => act(run.id, "cancel")}>
                      Cancel run
                    </Button>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}