import { useState, type FormEvent } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, userMessage, type Team } from "../lib/api";
import { locale as regionalLocale } from "../lib/localization";
import { useReportError, useToast } from "./Toast";
import { Badge, Button, CopyButton, Switch } from "./UI";

export type PullRequestCard = {
  provider?: string;
  referenceId: string;
  pullRequestId: string;
  repositoryId: string;
  repositoryFullName: string;
  privateRepo: boolean;
  number: number;
  title: string;
  htmlUrl: string;
  state: string;
  draft: boolean;
  headRef: string;
  headSha: string;
  baseRef: string;
  isFork: boolean;
  authorLogin: string;
  authorType: string;
  merged: boolean;
  mergedAt: string | null;
  providerUpdatedAt: string;
  reviewSummaryState: string;
  reviewApprovedCount: number;
  reviewChangesRequestedCount: number;
  reviewStale: boolean;
  checkSummaryState: string;
  checkTotalCount: number;
  checkPassingCount: number;
  checkFailingCount: number;
  checkPendingCount: number;
  checksStale: boolean;
  checks: Array<{ name: string; kind: string; status: string; conclusion: string | null }>;
  reviews: Array<{ reviewer: string; state: string; currentHead: boolean }>;
  provenance: string;
  status: string;
  isPrimary: boolean;
  isRequired: boolean;
  lastSyncedAt: string;
};

export type IssueDevelopmentData = {
  issueId: string;
  issueIdentifier: string;
  suggestedBranch: string;
  automationOptedOut: boolean;
  connected: boolean;
  connectionState: string;
  connectedProviders?: string[];
  mappedRepositories: Array<{
    id: string;
    provider?: string;
    fullName: string;
    private: boolean;
    defaultBranch: string;
  }>;
  linkedPullRequests: PullRequestCard[];
  suggestedPullRequests: PullRequestCard[];
  deliverySignals: Array<{
    id: string;
    kind: string;
    name: string;
    sha: string | null;
    environment: string | null;
    state: string;
    htmlUrl: string;
    providerUpdatedAt: string;
  }>;
  lastSyncAt: string | null;
  stale: boolean;
};

function safeScmUrl(raw: string): string | null {
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === "https:" && !parsed.username && !parsed.password) {
      return parsed.href;
    }
    return null;
  } catch {
    return null;
  }
}

function providerDisplay(provider?: string): { label: string; prefix: string } {
  switch (provider) {
    case "gitlab":
      return { label: "GitLab", prefix: "!" };
    case "bitbucket":
      return { label: "Bitbucket", prefix: "#" };
    case "azure_devops":
      return { label: "Azure DevOps", prefix: "#" };
    default:
      return { label: "GitHub", prefix: "#" };
  }
}

function detectUrlProvider(raw: string): "github" | "gitlab" | "bitbucket" | "azure_devops" {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.toLowerCase();
    if (host === "github.com") return "github";
    if (host === "bitbucket.org" || path.includes("/pull-requests/")) return "bitbucket";
    if (host === "dev.azure.com" || host.endsWith(".visualstudio.com") || path.includes("/_git/")) {
      return "azure_devops";
    }
    if (host.includes("gitlab") || path.includes("/merge_requests/")) return "gitlab";
  } catch {
    // fallback
  }
  return "github";
}

function prStateTone(pr: PullRequestCard): "success" | "accent" | "warning" | "neutral" | "danger" {
  if (pr.merged || pr.state === "merged") return "success";
  if (pr.draft) return "neutral";
  if (pr.state === "open") return "accent";
  return "danger";
}

function prStateLabel(pr: PullRequestCard): string {
  if (pr.merged || pr.state === "merged") return "Merged";
  if (pr.draft) return "Draft PR";
  if (pr.state === "open") return "Open";
  return "Closed (unmerged)";
}

function reviewBadge(pr: PullRequestCard): { label: string; tone: "success" | "danger" | "warning" | "neutral" } {
  if (pr.reviewStale) return { label: "Reviews stale (new head)", tone: "warning" };
  switch (pr.reviewSummaryState) {
    case "approved":
      return {
        label: pr.reviewApprovedCount > 1 ? `Approved (${pr.reviewApprovedCount})` : "Approved",
        tone: "success",
      };
    case "changes_requested":
      return { label: "Changes requested", tone: "danger" };
    case "commented":
      return { label: "Commented", tone: "neutral" };
    case "pending":
      return { label: "Review pending", tone: "warning" };
    default:
      return { label: "No reviews", tone: "neutral" };
  }
}

function checksBadge(pr: PullRequestCard): { label: string; tone: "success" | "danger" | "warning" | "neutral" } {
  if (pr.checksStale) return { label: "Checks stale (new head)", tone: "warning" };
  switch (pr.checkSummaryState) {
    case "passing":
      return { label: `Checks passing (${pr.checkPassingCount}/${pr.checkTotalCount})`, tone: "success" };
    case "failing":
      return { label: `Checks failing (${pr.checkFailingCount}/${pr.checkTotalCount})`, tone: "danger" };
    case "pending":
      return { label: `Checks pending (${pr.checkPendingCount}/${pr.checkTotalCount})`, tone: "warning" };
    case "unknown":
      return { label: "Checks unknown", tone: "warning" };
    default:
      return { label: "No checks", tone: "neutral" };
  }
}

export function IssueDevelopmentPanel({
  team,
  issueId,
  editable,
}: {
  team: Team;
  issueId: string;
  editable: boolean;
}) {
  const base = `/api/teams/${encodeURIComponent(team.id)}/issues/${encodeURIComponent(issueId)}/development`;
  const qc = useQueryClient();
  const reportError = useReportError();
  const { toast } = useToast();
  const [manualUrl, setManualUrl] = useState("");
  const [showManualForm, setShowManualForm] = useState(false);

  const devQ = useQuery({
    queryKey: ["issue-development", team.id, issueId],
    queryFn: () => apiFetch<IssueDevelopmentData>(base),
    retry: false,
  });

  const invalidate = () => qc.invalidateQueries({ queryKey: ["issue-development", team.id, issueId] });

  const linkMut = useMutation({
    mutationFn: (url: string) => {
      const detected = detectUrlProvider(url);
      const endpoint =
        detected === "github" ? `${base}/link` : `${base}/scm/${detected}/link`;
      return apiFetch<IssueDevelopmentData>(endpoint, {
        method: "POST",
        body: JSON.stringify({ url }),
      });
    },
    onSuccess: (data) => {
      qc.setQueryData(["issue-development", team.id, issueId], data);
      setManualUrl("");
      setShowManualForm(false);
      toast({ title: "Change request linked", tone: "success" });
    },
    onError: reportError,
  });

  const refActionMut = useMutation({
    mutationFn: ({
      provider,
      referenceId,
      action,
      body,
    }: {
      provider?: string;
      referenceId: string;
      action: "confirm" | "ignore" | "unlink" | "flags";
      body?: Record<string, boolean>;
    }) => {
      const isScm = provider && provider !== "github";
      const refPath = isScm
        ? `${base}/scm/references/${encodeURIComponent(referenceId)}`
        : `${base}/references/${encodeURIComponent(referenceId)}`;
      if (action === "confirm") return apiFetch<IssueDevelopmentData>(`${refPath}/confirm`, { method: "POST" });
      if (action === "ignore") return apiFetch<IssueDevelopmentData>(`${refPath}/ignore`, { method: "POST" });
      if (action === "unlink") return apiFetch<IssueDevelopmentData>(refPath, { method: "DELETE" });
      return apiFetch<IssueDevelopmentData>(refPath, {
        method: "PATCH",
        body: JSON.stringify(body ?? {}),
      });
    },
    onSuccess: (data) => {
      qc.setQueryData(["issue-development", team.id, issueId], data);
      void invalidate();
    },
    onError: reportError,
  });

  const optOutMut = useMutation({
    mutationFn: (optedOut: boolean) =>
      apiFetch<IssueDevelopmentData>(`${base}/opt-out`, {
        method: "PUT",
        body: JSON.stringify({ optedOut }),
      }),
    onSuccess: (data) => {
      qc.setQueryData(["issue-development", team.id, issueId], data);
    },
    onError: reportError,
  });

  // Guests or non-owners without private GitHub metadata access stay quietly clean.
  if (devQ.isError) {
    return null;
  }
  if (devQ.isPending || !devQ.data) {
    return null;
  }

  const data = devQ.data;
  const openExternal = async (url: string) => {
    const safe = safeScmUrl(url);
    if (!safe) return;
    if ((await invokeTauri("open_external_link", { url: safe })) === null) {
      window.open(safe, "_blank", "noopener,noreferrer");
    }
  };

  const onSubmitManual = (e: FormEvent) => {
    e.preventDefault();
    if (!manualUrl.trim() || linkMut.isPending) return;
    linkMut.mutate(manualUrl.trim());
  };

  return (
    <section
      aria-label="Development"
      className="mt-3 space-y-2.5 border-t border-separator pt-3 text-[12px]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            Development
          </h3>
          {data.stale && <Badge tone="warning">Stale sync</Badge>}
          {data.connectionState === "paused" && <Badge tone="warning">GitHub paused</Badge>}
          {data.connectionState === "reconnect_required" && (
            <Badge tone="danger">Reconnect GitHub</Badge>
          )}
        </div>
        {data.lastSyncAt && (
          <span className="text-[11px] text-muted">
            Synced {new Date(data.lastSyncAt).toLocaleTimeString(regionalLocale)}
          </span>
        )}
      </div>

      {/* Copy branch name (never mutates issue status) */}
      <div className="flex items-center justify-between gap-2 rounded-md border border-separator bg-surface px-2.5 py-1.5">
        <div className="min-w-0">
          <span className="block text-[11px] text-muted">Suggested branch</span>
          <code className="block truncate font-mono text-[12px] text-foreground">
            {data.suggestedBranch}
          </code>
        </div>
        <CopyButton label="Copy branch" value={data.suggestedBranch} />
      </div>

      {/* Linked Pull Requests */}
      {data.linkedPullRequests.length > 0 && (
        <div className="space-y-2">
          {data.linkedPullRequests.map((pr) => {
            const rev = reviewBadge(pr);
            const chk = checksBadge(pr);
            const safeUrl = safeScmUrl(pr.htmlUrl);
            const prov = providerDisplay(pr.provider);
            return (
              <article
                key={pr.referenceId}
                className="space-y-2 rounded-lg border border-separator bg-overlay p-2.5 shadow-card"
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge tone="neutral">{prov.label}</Badge>
                      <Badge tone={prStateTone(pr)}>{prStateLabel(pr)}</Badge>
                      <span className="font-mono text-[11px] text-muted">
                        {pr.repositoryFullName}
                        {prov.prefix}
                        {pr.number}
                      </span>
                      {pr.isPrimary && <Badge tone="accent">Primary</Badge>}
                      {pr.isRequired && <Badge tone="neutral">Required</Badge>}
                      {pr.isFork && <Badge tone="warning">Fork</Badge>}
                    </div>
                    {safeUrl ? (
                      <a
                        href={safeUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={(e) => {
                          if ("__TAURI_INTERNALS__" in window) {
                            e.preventDefault();
                            void openExternal(safeUrl);
                          }
                        }}
                        className="mt-1 block break-words font-medium text-foreground hover:text-accent hover:underline"
                      >
                        {pr.title}
                      </a>
                    ) : (
                      <p className="mt-1 break-words font-medium text-foreground">{pr.title}</p>
                    )}
                    <p className="mt-0.5 truncate font-mono text-[11px] text-muted">
                      {pr.headRef} → {pr.baseRef} · @{pr.authorLogin}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <Badge tone={rev.tone}>{rev.label}</Badge>
                  <Badge tone={chk.tone}>{chk.label}</Badge>
                  {pr.merged && pr.mergedAt && (
                    <span className="text-[11px] text-muted">
                      Merged {new Date(pr.mergedAt).toLocaleDateString(regionalLocale)}
                    </span>
                  )}
                </div>

                {pr.checks.length > 0 && (
                  <details className="text-[11px]">
                    <summary className="cursor-pointer text-muted">
                      Check details ({pr.checks.length})
                    </summary>
                    <ul className="mt-1 space-y-0.5 pl-2">
                      {pr.checks.map((c, idx) => (
                        <li key={`${c.name}-${idx}`} className="flex items-center justify-between gap-2">
                          <span className="truncate text-foreground">{c.name}</span>
                          <span
                            className={
                              c.status === "passing"
                                ? "text-success"
                                : c.status === "failing"
                                  ? "text-danger"
                                  : "text-warning"
                            }
                          >
                            {c.conclusion || c.status}
                          </span>
                        </li>
                      ))}
                    </ul>
                  </details>
                )}

                {editable && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-separator/70 pt-1.5 text-[11px]">
                    <button
                      type="button"
                      disabled={refActionMut.isPending}
                      className="font-medium text-accent hover:underline"
                      onClick={() =>
                        refActionMut.mutate({
                          provider: pr.provider,
                          referenceId: pr.referenceId,
                          action: "flags",
                          body: { isPrimary: !pr.isPrimary },
                        })
                      }
                    >
                      {pr.isPrimary ? "Unset primary" : "Set as primary"}
                    </button>
                    <button
                      type="button"
                      disabled={refActionMut.isPending}
                      className="text-muted hover:text-foreground hover:underline"
                      onClick={() =>
                        refActionMut.mutate({
                          provider: pr.provider,
                          referenceId: pr.referenceId,
                          action: "flags",
                          body: { isRequired: !pr.isRequired },
                        })
                      }
                    >
                      {pr.isRequired ? "Optional" : "Mark required"}
                    </button>
                    <button
                      type="button"
                      disabled={refActionMut.isPending}
                      className="ml-auto text-danger hover:underline"
                      onClick={() =>
                        refActionMut.mutate({
                          provider: pr.provider,
                          referenceId: pr.referenceId,
                          action: "unlink",
                        })
                      }
                    >
                      Unlink
                    </button>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}

      {/* Suggested Pull Requests (require explicit confirmation) */}
      {data.suggestedPullRequests.length > 0 && (
        <div className="space-y-1.5 rounded-lg border border-separator bg-surface p-2.5">
          <div className="text-[11px] font-medium text-muted">
            Suggested links (confirm before linking)
          </div>
          {data.suggestedPullRequests.map((pr) => {
            const prov = providerDisplay(pr.provider);
            return (
              <div
                key={pr.referenceId}
                className="flex items-center justify-between gap-2 rounded-md border border-separator bg-overlay px-2.5 py-1.5"
              >
                <div className="min-w-0">
                  <div className="truncate font-medium text-foreground">
                    [{prov.label}] {pr.repositoryFullName}
                    {prov.prefix}
                    {pr.number}: {pr.title}
                  </div>
                  <div className="text-[11px] text-muted">
                    {pr.isFork ? "Fork suggestion" : "Mentioned in description"} · @{pr.authorLogin}
                  </div>
                </div>
                {editable && (
                  <div className="flex shrink-0 items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="primary"
                      disabled={refActionMut.isPending}
                      onClick={() =>
                        refActionMut.mutate({
                          provider: pr.provider,
                          referenceId: pr.referenceId,
                          action: "confirm",
                        })
                      }
                    >
                      Link
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={refActionMut.isPending}
                      onClick={() =>
                        refActionMut.mutate({
                          provider: pr.provider,
                          referenceId: pr.referenceId,
                          action: "ignore",
                        })
                      }
                    >
                      Ignore
                    </Button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Delivery Signals */}
      {data.deliverySignals.length > 0 && (
        <div className="space-y-1">
          <span className="text-[11px] font-medium text-muted">Deployments & releases</span>
          {data.deliverySignals.map((sig) => (
            <div
              key={sig.id}
              className="flex items-center justify-between gap-2 rounded-md border border-separator bg-surface px-2.5 py-1"
            >
              <span className="truncate text-foreground">
                {sig.environment || sig.name} ({sig.kind})
              </span>
              <Badge tone={sig.state === "success" ? "success" : "neutral"}>{sig.state}</Badge>
            </div>
          ))}
        </div>
      )}

      {/* Manual linking & opt-out */}
      {editable && data.connected && (
        <div className="space-y-2 pt-1">
          {!showManualForm ? (
            <button
              type="button"
              className="text-[12px] font-medium text-accent hover:underline"
              onClick={() => setShowManualForm(true)}
            >
              + Link pull or merge request
            </button>
          ) : (
            <form onSubmit={onSubmitManual} className="space-y-1.5">
              <input
                type="url"
                aria-label="Pull or merge request URL"
                placeholder="GitHub, GitLab, Bitbucket, or Azure DevOps PR/MR URL"
                className="h-8 w-full rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
                value={manualUrl}
                onChange={(e) => setManualUrl(e.target.value)}
                required
              />
              {linkMut.isError && (
                <p role="alert" className="text-[11px] text-danger">
                  {userMessage(linkMut.error)}
                </p>
              )}
              <div className="flex items-center gap-2">
                <Button size="xs" variant="primary" type="submit" loading={linkMut.isPending}>
                  Link PR
                </Button>
                <Button
                  size="xs"
                  variant="secondary"
                  type="button"
                  onClick={() => {
                    setShowManualForm(false);
                    setManualUrl("");
                  }}
                >
                  Cancel
                </Button>
              </div>
            </form>
          )}

          <div className="border-t border-separator/70 pt-2">
            <Switch
              checked={data.automationOptedOut}
              id={`gh-optout-${issueId}`}
              label="Opt out of GitHub status automation"
              description="Keep PR activity visible without moving this issue automatically."
              onChange={(next) => optOutMut.mutate(next)}
            />
          </div>
        </div>
      )}

      {!data.connected && data.linkedPullRequests.length === 0 && (
        <p className="text-[11px] text-muted">
          Connect GitHub, GitLab, Bitbucket, or Azure DevOps in Settings → Integrations to link
          pull/merge requests, reviews, and checks.
        </p>
      )}
    </section>
  );
}