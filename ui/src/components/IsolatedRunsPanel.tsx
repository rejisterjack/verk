import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { apiFetch, type Team, userMessage } from "../lib/api";
import { locale as regionalLocale } from "../lib/localization";
import { Badge, Button, CopyButton, LoadError } from "./UI";
import { useToast } from "./Toast";

interface IsolatedPolicy {
  emergencyDisabled: boolean;
  allowlistedRepos: string[];
  protectedBranches: string[];
  maxDurationSeconds: number;
  maxBudgetCents: number;
  networkEgress: "none" | "loopback" | "allowlist";
  updatedAt: string;
}

interface IsolatedRun {
  id: string;
  issueId: string;
  own: boolean;
  canApprove?: boolean;
  repository: string;
  baseBranch: string;
  workingBranch: string;
  status: string;
  budgetCents: number;
  spentCents: number;
  maxDurationSeconds: number;
  baseSha: string | null;
  headSha: string | null;
  validationPassed: boolean;
  validationLog: string;
  reviewId: string | null;
  decisionReason: string | null;
  leaseExpiresAt: string;
  createdAt: string;
}

const field =
  "min-w-0 rounded-md border border-separator bg-field-background px-2.5 py-1.5 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none";

function statusTone(status: string): "accent" | "success" | "danger" | "warning" | "neutral" {
  switch (status) {
    case "approved":
      return "success";
    case "awaiting_review":
      return "warning";
    case "running":
    case "validating":
      return "accent";
    case "failed":
    case "rejected":
    case "canceled":
    case "expired":
      return "danger";
    default:
      return "neutral";
  }
}

export function IsolatedRunsPanel({ team }: { team: Team }) {
  const qc = useQueryClient();
  const { toast } = useToast();
  const base = `/api/teams/${encodeURIComponent(team.id)}/agents/isolated`;
  const isAdmin = team.role === "OWNER" || team.role === "ADMIN";

  const [repoListInput, setRepoListInput] = useState("");
  const [maxDurationInput, setMaxDurationInput] = useState("900");
  const [maxBudgetInput, setMaxBudgetInput] = useState("500");
  const [egressInput, setEgressInput] = useState<"none" | "loopback" | "allowlist">("none");
  const [policyInitialized, setPolicyInitialized] = useState(false);

  const [issueId, setIssueId] = useState("");
  const [repository, setRepository] = useState("");
  const [workingBranch, setWorkingBranch] = useState("agent/fix-1");
  const [issuedToken, setIssuedToken] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});

  const policyQuery = useQuery({
    queryKey: ["isolated-policy", team.id],
    queryFn: async () => {
      const p = await apiFetch<IsolatedPolicy>(`${base}/policy`);
      if (!policyInitialized) {
        setRepoListInput(p.allowlistedRepos.join(", "));
        setMaxDurationInput(String(p.maxDurationSeconds));
        setMaxBudgetInput(String(p.maxBudgetCents));
        setEgressInput(p.networkEgress);
        if (!repository && p.allowlistedRepos[0]) {
          setRepository(p.allowlistedRepos[0]);
        }
        setPolicyInitialized(true);
      }
      return p;
    },
  });

  const runsQuery = useQuery({
    queryKey: ["isolated-runs", team.id],
    queryFn: () => apiFetch<{ runs: IsolatedRun[] }>(`${base}/runs`),
  });

  const savePolicy = useMutation({
    mutationFn: (override?: Partial<IsolatedPolicy>) =>
      apiFetch<IsolatedPolicy & { canceledActiveRuns?: number }>(`${base}/policy`, {
        method: "PUT",
        body: JSON.stringify(
          override ?? {
            allowlistedRepos: repoListInput
              .split(/[,\s]+/)
              .map((s) => s.trim())
              .filter(Boolean),
            maxDurationSeconds: Number(maxDurationInput) || 900,
            maxBudgetCents: Number(maxBudgetInput) || 0,
            networkEgress: egressInput,
          },
        ),
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["isolated-policy", team.id] });
      void qc.invalidateQueries({ queryKey: ["isolated-runs", team.id] });
      toast({
        title: res.emergencyDisabled
          ? `Emergency stop enabled (${res.canceledActiveRuns ?? 0} active runs canceled)`
          : "Isolated runner policy updated",
        tone: res.emergencyDisabled ? "warning" : "success",
      });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const startRun = useMutation({
    mutationFn: () =>
      apiFetch<{ id: string; taskToken: string }>(`${base}/runs`, {
        method: "POST",
        body: JSON.stringify({
          issueId: issueId.trim(),
          repository: repository.trim(),
          workingBranch: workingBranch.trim(),
        }),
      }),
    onSuccess: (res) => {
      setIssuedToken(res.taskToken);
      setIssueId("");
      void qc.invalidateQueries({ queryKey: ["isolated-runs", team.id] });
      toast({ title: "Isolated coding run created", tone: "success" });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const decideRun = useMutation({
    mutationFn: ({ id, decision, reason }: { id: string; decision: "approve" | "reject"; reason?: string }) =>
      apiFetch(`${base}/runs/${encodeURIComponent(id)}/decide`, {
        method: "POST",
        body: JSON.stringify({ decision, reason }),
      }),
    onSuccess: (_, vars) => {
      void qc.invalidateQueries({ queryKey: ["isolated-runs", team.id] });
      toast({
        title: vars.decision === "approve" ? "Patch approved for human review handoff" : "Run rejected",
        tone: vars.decision === "approve" ? "success" : "warning",
      });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const cancelRun = useMutation({
    mutationFn: (id: string) =>
      apiFetch(`${base}/runs/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        body: JSON.stringify({ reason: "Canceled from Coding agents" }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["isolated-runs", team.id] });
      toast({ title: "Run canceled and task credential revoked", tone: "warning" });
    },
    onError: (e) => toast({ title: userMessage(e), tone: "danger" }),
  });

  const policy = policyQuery.data;
  const runs = runsQuery.data?.runs ?? [];

  return (
    <section className="space-y-4 rounded-xl border border-separator bg-overlay p-4 shadow-card">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-[14px] font-semibold text-foreground">Isolated coding jobs</h2>
          <p className="mt-0.5 text-[12px] text-muted">
            Disposable workspaces restricted to allowlisted repositories and unprotected branches.
            Agents never merge or deploy; an independent reviewer must approve validated patches.
          </p>
        </div>
        {isAdmin && policy && (
          <Button
            size="sm"
            variant={policy.emergencyDisabled ? "secondary" : "danger"}
            loading={savePolicy.isPending}
            onClick={() =>
              savePolicy.mutate({ emergencyDisabled: !policy.emergencyDisabled })
            }
          >
            {policy.emergencyDisabled ? "Re-enable isolated jobs" : "Emergency kill switch"}
          </Button>
        )}
      </div>

      {policyQuery.isError && <LoadError query={policyQuery} />}
      {policy?.emergencyDisabled && (
        <div
          role="alert"
          className="rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-[12px] text-danger"
        >
          Workspace kill switch is active. New isolated runs are blocked and all leased task
          credentials have been revoked.
        </div>
      )}

      {isAdmin && policy && (
        <details className="rounded-lg border border-separator bg-background p-3">
          <summary className="cursor-pointer text-[12px] font-medium text-foreground">
            Runner policy ({policy.allowlistedRepos.length} allowlisted repos · egress:{" "}
            {policy.networkEgress} · max {policy.maxDurationSeconds}s)
          </summary>
          <form
            className="mt-3 grid gap-3 sm:grid-cols-2"
            onSubmit={(e) => {
              e.preventDefault();
              savePolicy.mutate(undefined);
            }}
          >
            <label className="block text-[12px] text-muted sm:col-span-2">
              Allowlisted repositories (owner/repo, comma-separated)
              <input
                className={`${field} mt-1 w-full font-mono`}
                placeholder="acme/web, acme/api"
                value={repoListInput}
                onChange={(e) => setRepoListInput(e.target.value)}
              />
            </label>
            <label className="block text-[12px] text-muted">
              Max duration (seconds)
              <input
                type="number"
                min={30}
                max={7200}
                className={`${field} mt-1 w-full`}
                value={maxDurationInput}
                onChange={(e) => setMaxDurationInput(e.target.value)}
              />
            </label>
            <label className="block text-[12px] text-muted">
              Max spend per run (cents)
              <input
                type="number"
                min={0}
                className={`${field} mt-1 w-full`}
                value={maxBudgetInput}
                onChange={(e) => setMaxBudgetInput(e.target.value)}
              />
            </label>
            <label className="block text-[12px] text-muted">
              Network egress policy
              <select
                className={`${field} mt-1 w-full`}
                value={egressInput}
                onChange={(e) =>
                  setEgressInput(e.target.value as "none" | "loopback" | "allowlist")
                }
              >
                <option value="none">Blocked (none)</option>
                <option value="loopback">Loopback only</option>
                <option value="allowlist">Repository allowlist</option>
              </select>
            </label>
            <div className="flex items-end">
              <Button type="submit" size="sm" variant="primary" loading={savePolicy.isPending}>
                Save runner policy
              </Button>
            </div>
          </form>
        </details>
      )}

      {/* Launch run */}
      <form
        className="flex flex-wrap items-end gap-2 rounded-lg border border-separator bg-background p-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (issueId.trim() && repository.trim() && workingBranch.trim()) {
            startRun.mutate();
          }
        }}
      >
        <label className="text-[12px] text-muted">
          Issue key or ID
          <input
            required
            className={`${field} mt-1 block w-36 font-mono`}
            placeholder="ENG-12"
            value={issueId}
            onChange={(e) => setIssueId(e.target.value)}
          />
        </label>
        <label className="text-[12px] text-muted">
          Repository
          <input
            required
            list={`repos-${team.id}`}
            className={`${field} mt-1 block w-48 font-mono`}
            placeholder="owner/repo"
            value={repository}
            onChange={(e) => setRepository(e.target.value)}
          />
          <datalist id={`repos-${team.id}`}>
            {(policy?.allowlistedRepos ?? []).map((r) => (
              <option key={r} value={r} />
            ))}
          </datalist>
        </label>
        <label className="text-[12px] text-muted">
          Working branch
          <input
            required
            className={`${field} mt-1 block w-44 font-mono`}
            placeholder="agent/eng-12"
            value={workingBranch}
            onChange={(e) => setWorkingBranch(e.target.value)}
          />
        </label>
        <Button
          type="submit"
          size="sm"
          variant="primary"
          disabled={Boolean(policy?.emergencyDisabled)}
          loading={startRun.isPending}
        >
          Launch isolated run
        </Button>
      </form>

      {issuedToken && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent/40 bg-accent/10 px-3 py-2 text-[12px]">
          <span className="font-medium text-foreground">
            Short-lived task credential (shown once):
          </span>
          <code className="rounded-md bg-background px-2 py-0.5 font-mono text-[11px] text-foreground">
            {issuedToken}
          </code>
          <CopyButton label="Copy token" value={issuedToken} />
          <Button size="xs" variant="ghost" onClick={() => setIssuedToken(null)}>
            Dismiss
          </Button>
        </div>
      )}

      {/* Runs list */}
      {runsQuery.isError ? (
        <LoadError query={runsQuery} />
      ) : runs.length === 0 ? (
        <p className="text-[12px] text-muted">No isolated coding runs recorded yet.</p>
      ) : (
        <div className="space-y-2">
          {runs.map((run) => (
            <article
              key={run.id}
              className="space-y-2 rounded-lg border border-separator bg-background p-3 text-[12px]"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono font-semibold text-foreground">{run.repository}</span>
                  <span className="font-mono text-muted">
                    {run.baseBranch} ← {run.workingBranch}
                  </span>
                  <Badge tone={statusTone(run.status)} mono>
                    {run.status}
                  </Badge>
                </div>
                <span className="text-[11px] text-muted">
                  Created {new Date(run.createdAt).toLocaleString(regionalLocale)} · Spend{" "}
                  {(run.spentCents / 100).toFixed(2)}/{(run.budgetCents / 100).toFixed(2)}
                </span>
              </div>

              {run.validationLog && (
                <pre className="verk-scroll-thin max-h-28 overflow-auto rounded-md border border-separator bg-surface p-2 font-mono text-[11px] text-foreground">
                  {run.validationLog}
                </pre>
              )}

              {run.decisionReason && (
                <p className="text-[11px] text-muted">Decision note: {run.decisionReason}</p>
              )}

              <div className="flex flex-wrap items-center gap-2">
                {run.reviewId && (
                  <Link
                    to={`/t/${team.slug}/reviews`}
                    className="text-[12px] font-medium text-accent hover:underline"
                  >
                    Open linked code review →
                  </Link>
                )}
                {["queued", "running", "validating", "awaiting_review"].includes(run.status) && (
                  <Button
                    size="xs"
                    variant="ghost"
                    loading={cancelRun.isPending}
                    onClick={() => cancelRun.mutate(run.id)}
                  >
                    Cancel run
                  </Button>
                )}
                {run.status === "awaiting_review" && (run.canApprove ?? (isAdmin && !run.own)) && (
                  <>
                    <Button
                      size="xs"
                      variant="primary"
                      loading={decideRun.isPending}
                      onClick={() =>
                        decideRun.mutate({ id: run.id, decision: "approve" })
                      }
                    >
                      Approve patch
                    </Button>
                    <input
                      aria-label="Rejection reason"
                      className={`${field} w-44`}
                      placeholder="Rejection reason…"
                      value={rejectReason[run.id] ?? ""}
                      onChange={(e) =>
                        setRejectReason((prev) => ({ ...prev, [run.id]: e.target.value }))
                      }
                    />
                    <Button
                      size="xs"
                      variant="danger"
                      disabled={!(rejectReason[run.id] ?? "").trim()}
                      loading={decideRun.isPending}
                      onClick={() =>
                        decideRun.mutate({
                          id: run.id,
                          decision: "reject",
                          reason: rejectReason[run.id],
                        })
                      }
                    >
                      Reject
                    </Button>
                  </>
                )}
                {run.status === "awaiting_review" && !(run.canApprove ?? (isAdmin && !run.own)) && (
                  <span className="text-[11px] text-muted">
                    Awaiting approval from a different administrator.
                  </span>
                )}
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}