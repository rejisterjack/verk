import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team } from "../lib/api";
import { locale as regionalLocale } from "../lib/localization";
import { GitHubIntegrationPanel } from "./GitHubIntegrationPanel";
import { useReportError, useToast } from "./Toast";
import { Badge, Button, CopyButton, LoadError, Switch } from "./UI";

export type ScmProviderId = "github" | "gitlab" | "bitbucket" | "azure_devops";
type NonGitHubProvider = "gitlab" | "bitbucket" | "azure_devops";

export type ScmStatusResponse = {
  provider: NonGitHubProvider;
  displayName: string;
  changeRequestLabel: string;
  configured: boolean;
  supportsDeviceFlow: boolean;
  defaultInstanceUrl: string;
  revokeUrl: string;
  connection: {
    id: string;
    provider: string;
    instanceUrl: string;
    organizationName: string | null;
    externalUserId: string;
    externalLogin: string;
    externalDisplayName: string | null;
    state: "connected" | "paused" | "reconnect_required" | "disconnected" | "error";
    generation: number;
    lastValidatedAt: string | null;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    updatedAt: string;
  } | null;
  repositories: Array<{
    id: string;
    provider: string;
    externalRepoId: string;
    ownerNamespace: string;
    name: string;
    fullName: string;
    private: boolean;
    defaultBranch: string;
    htmlUrl: string;
    teamId: string;
    teamName: string;
    projectId: string | null;
    projectName: string | null;
    enabled: boolean;
    pausedReason: string | null;
    backfillDays: number;
    muted: boolean;
    lastSyncAt: string | null;
    nextRunAt: string | null;
    lastErrorMessage: string | null;
    stale: boolean;
  }>;
  syncHealth: {
    lastSuccessAt: string | null;
    nextRunAt: string | null;
    rateLimitRemaining: number | null;
    openChangeRequests: number;
    suggestedLinks: number;
    stale: boolean;
  };
  legacySuggestions: Array<{
    teamId: string;
    teamName: string;
    teamKey: string;
    repository: string;
  }>;
};

type ScmAttempt = {
  attemptId: string;
  provider: string;
  authMode: string;
  status: string;
  authorizeUrl: string | null;
  userCode: string | null;
  verificationUri: string | null;
  expiresAt: string;
  intervalSecs: number;
  nextPollInSecs: number;
  account: { id: string; login: string; displayName: string | null } | null;
  message: string | null;
};

type DiscoveredRepo = {
  externalRepoId: string;
  ownerNamespace: string;
  name: string;
  fullName: string;
  private: boolean;
  defaultBranch: string;
  htmlUrl: string;
  mapped: boolean;
  mappedRepositoryId: string | null;
  mappedTeamId: string | null;
  mappedProjectId: string | null;
};

type MappingPreview = {
  fullName: string;
  private: boolean;
  defaultBranch: string;
  teamName: string;
  projectName: string | null;
  initialSyncRange: string;
  willReplaceScope: boolean;
  plaintextDisclosure: string;
};

type ScmTeamPolicy = {
  teamId: string;
  provider: string;
  killSwitch: boolean;
  ruleVersion: number;
  enableDevelopmentStarted: boolean;
  developmentStartedStatusId: string | null;
  enableReviewReady: boolean;
  reviewReadyStatusId: string | null;
  enableMergedCompletion: boolean;
  mergedCompletionStatusId: string | null;
  completionMode: string;
  allowedTargetBranches: string[];
  excludeBots: boolean;
  excludeForks: boolean;
  recentEffects: Array<{
    id: string;
    issueId: string;
    ruleKind: string;
    outcome: string;
    reason: string;
    appliedAt: string;
  }>;
};

type PolicyPreview = {
  totalEvaluated: number;
  wouldApply: number;
  items: Array<{
    issueId: string;
    issueIdentifier: string;
    changeRequestNumber: number;
    repositoryFullName: string;
    outcome: string;
    reason: string;
  }>;
};

const PROVIDER_META: Record<
  NonGitHubProvider,
  {
    label: string;
    envVar: string;
    permissions: string;
    crPlural: string;
  }
> = {
  gitlab: {
    label: "GitLab",
    envVar: "VERK_GITLAB_CLIENT_ID",
    permissions: "Read-only API access (read_api): projects, merge requests, approvals, and pipelines.",
    crPlural: "merge requests",
  },
  bitbucket: {
    label: "Bitbucket",
    envVar: "VERK_BITBUCKET_CLIENT_ID",
    permissions:
      "Read-only OAuth scopes (account, repository, pullrequest): repositories, pull requests, approvals, and commit build statuses.",
    crPlural: "pull requests",
  },
  azure_devops: {
    label: "Azure DevOps",
    envVar: "VERK_AZURE_DEVOPS_CLIENT_ID",
    permissions:
      "Read-only Entra ID scopes (vso.code, vso.build): git repositories, pull requests, reviewer votes, and PR statuses.",
    crPlural: "pull requests",
  },
};

async function openExternalHttps(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.username || parsed.password) return;
    if ((await invokeTauri("open_external_link", { url: parsed.href })) === null) {
      window.open(parsed.href, "_blank", "noopener,noreferrer");
    }
  } catch {
    // ignore invalid URL
  }
}

function stateTone(state?: string): "success" | "warning" | "danger" | "neutral" {
  if (state === "connected") return "success";
  if (state === "paused") return "warning";
  if (state === "reconnect_required" || state === "error") return "danger";
  return "neutral";
}

export function ScmProvidersPanel({ team }: { team: Team }) {
  const [active, setActive] = useState<ScmProviderId>("github");

  const tabs: Array<{ id: ScmProviderId; label: string }> = [
    { id: "github", label: "GitHub" },
    { id: "gitlab", label: "GitLab" },
    { id: "bitbucket", label: "Bitbucket" },
    { id: "azure_devops", label: "Azure DevOps" },
  ];

  return (
    <div className="space-y-3">
      <div
        role="tablist"
        aria-label="Source code providers"
        className="flex flex-wrap gap-1 rounded-lg border border-separator bg-surface p-1"
      >
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            aria-selected={active === t.id}
            className={`rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors ${
              active === t.id
                ? "bg-background text-foreground shadow-card"
                : "text-muted hover:text-foreground"
            }`}
            onClick={() => setActive(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {active === "github" ? (
        <GitHubIntegrationPanel team={team} />
      ) : (
        <SingleScmProviderPanel key={active} provider={active} team={team} />
      )}
    </div>
  );
}

function SingleScmProviderPanel({
  provider,
  team,
}: {
  provider: NonGitHubProvider;
  team: Team;
}) {
  const meta = PROVIDER_META[provider];
  const workspaceId = team.workspaceId;
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/integrations/scm/${provider}`;
  const qc = useQueryClient();
  const reportError = useReportError();
  const { toast } = useToast();

  const [instanceUrl, setInstanceUrl] = useState("");
  const [organizationName, setOrganizationName] = useState("");
  const [authMode, setAuthMode] = useState<"oauth_pkce" | "device_code">(
    provider === "azure_devops" ? "device_code" : "oauth_pkce",
  );
  const [attempt, setAttempt] = useState<ScmAttempt | null>(null);
  const [disconnectConfirm, setDisconnectConfirm] = useState(false);
  const [disconnectResult, setDisconnectResult] = useState<{ revokeUrl: string; message: string } | null>(
    null,
  );

  // Repo discovery & mapping
  const [repoSearch, setRepoSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<DiscoveredRepo | null>(null);
  const [mapTeamId, setMapTeamId] = useState(team.id);
  const [mapProjectId, setMapProjectId] = useState("");
  const [mapBackfillDays, setMapBackfillDays] = useState(30);
  const [mappingPreview, setMappingPreview] = useState<MappingPreview | null>(null);

  // Policy draft & preview
  const [policyDraft, setPolicyDraft] = useState<Partial<ScmTeamPolicy> | null>(null);
  const [policyPreview, setPolicyPreview] = useState<PolicyPreview | null>(null);

  const statusQ = useQuery({
    queryKey: ["scm-status", workspaceId, provider],
    queryFn: () => apiFetch<ScmStatusResponse>(base),
    retry: false,
  });

  const teamsQ = useQuery({
    queryKey: ["workspace-teams", workspaceId],
    queryFn: () => apiFetch<{ teams: Array<{ id: string; name: string; key: string }> }>("/api/teams"),
  });

  const projectsQ = useQuery({
    queryKey: ["projects", mapTeamId],
    enabled: Boolean(mapTeamId),
    queryFn: () =>
      apiFetch<{ projects: Array<{ id: string; name: string }> }>(
        `/api/teams/${encodeURIComponent(mapTeamId)}/projects`,
      ),
  });

  const workflowQ = useQuery({
    queryKey: ["workflow", team.id],
    queryFn: () =>
      apiFetch<{ statuses: Array<{ id: string; name: string; type: string }> }>(
        `/api/teams/${encodeURIComponent(team.id)}/workflow`,
      ),
  });

  const isConnected = statusQ.data?.connection?.state === "connected";

  const reposQ = useQuery({
    queryKey: ["scm-discover", workspaceId, provider, repoSearch],
    enabled: isConnected,
    queryFn: () =>
      apiFetch<{ repositories: DiscoveredRepo[] }>(
        `${base}/repositories/discover${
          repoSearch.trim() ? `?q=${encodeURIComponent(repoSearch.trim())}` : ""
        }`,
      ),
  });

  const policyQ = useQuery({
    queryKey: ["scm-policy", team.id, provider],
    enabled: isConnected,
    queryFn: () =>
      apiFetch<ScmTeamPolicy>(
        `/api/teams/${encodeURIComponent(team.id)}/integrations/scm/${provider}/policy`,
      ),
    retry: false,
  });

  // Poll active authorization attempt
  useEffect(() => {
    if (!attempt || !["pending", "slow_down"].includes(attempt.status)) return;
    const waitMs = Math.max(2, attempt.nextPollInSecs || attempt.intervalSecs || 3) * 1000;
    const timer = window.setTimeout(async () => {
      try {
        const next = await apiFetch<ScmAttempt>(
          `${base}/attempts/${encodeURIComponent(attempt.attemptId)}`,
        );
        setAttempt(next);
      } catch (err) {
        reportError(err);
      }
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [attempt, base, reportError]);

  const startMut = useMutation({
    mutationFn: () =>
      apiFetch<ScmAttempt>(`${base}/attempts`, {
        method: "POST",
        body: JSON.stringify({
          authMode,
          instanceUrl: instanceUrl.trim() || undefined,
          organizationName: organizationName.trim() || undefined,
        }),
      }),
    onSuccess: (res) => {
      setDisconnectResult(null);
      setAttempt(res);
      if (res.authMode === "oauth_pkce" && res.authorizeUrl) {
        void openExternalHttps(res.authorizeUrl);
      }
    },
    onError: reportError,
  });

  const confirmMut = useMutation({
    mutationFn: (confirm: boolean) =>
      apiFetch<ScmStatusResponse>(
        `${base}/attempts/${encodeURIComponent(attempt!.attemptId)}/confirm`,
        { method: "POST", body: JSON.stringify({ confirm }) },
      ),
    onSuccess: (status, confirm) => {
      setAttempt(null);
      qc.setQueryData(["scm-status", workspaceId, provider], status);
      toast({
        title: confirm ? `${meta.label} connected` : `${meta.label} connection cancelled`,
        tone: confirm ? "success" : "default",
      });
    },
    onError: reportError,
  });

  const cancelMut = useMutation({
    mutationFn: () =>
      apiFetch(`${base}/attempts/${encodeURIComponent(attempt!.attemptId)}`, { method: "DELETE" }),
    onSuccess: () => setAttempt(null),
    onError: reportError,
  });

  const previewMapMut = useMutation({
    mutationFn: (repo: DiscoveredRepo) =>
      apiFetch<MappingPreview>(`${base}/repositories/preview`, {
        method: "POST",
        body: JSON.stringify({
          externalRepoId: repo.externalRepoId,
          fullName: repo.fullName,
          private: repo.private,
          defaultBranch: repo.defaultBranch,
          teamId: mapTeamId,
          projectId: mapProjectId || null,
          backfillDays: mapBackfillDays,
        }),
      }),
    onSuccess: setMappingPreview,
    onError: reportError,
  });

  const saveMapMut = useMutation({
    mutationFn: (repo: DiscoveredRepo) =>
      apiFetch(`${base}/repositories`, {
        method: "PUT",
        body: JSON.stringify({
          externalRepoId: repo.externalRepoId,
          ownerNamespace: repo.ownerNamespace,
          name: repo.name,
          fullName: repo.fullName,
          private: repo.private,
          defaultBranch: repo.defaultBranch,
          htmlUrl: repo.htmlUrl,
          teamId: mapTeamId,
          projectId: mapProjectId || null,
          backfillDays: mapBackfillDays,
          enabled: true,
        }),
      }),
    onSuccess: () => {
      setSelectedRepo(null);
      setMappingPreview(null);
      void qc.invalidateQueries({ queryKey: ["scm-status", workspaceId, provider] });
      void qc.invalidateQueries({ queryKey: ["scm-discover", workspaceId, provider] });
      toast({ title: "Repository mapped", tone: "success" });
    },
    onError: reportError,
  });

  const toggleMuteMut = useMutation({
    mutationFn: (repo: ScmStatusResponse["repositories"][number]) =>
      apiFetch(`${base}/repositories`, {
        method: "PUT",
        body: JSON.stringify({
          externalRepoId: repo.externalRepoId,
          ownerNamespace: repo.ownerNamespace,
          name: repo.name,
          fullName: repo.fullName,
          private: repo.private,
          defaultBranch: repo.defaultBranch,
          htmlUrl: repo.htmlUrl,
          teamId: repo.teamId,
          projectId: repo.projectId,
          backfillDays: repo.backfillDays,
          enabled: repo.enabled,
          muted: !repo.muted,
        }),
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["scm-status", workspaceId, provider] });
    },
    onError: reportError,
  });

  const removeMapMut = useMutation({
    mutationFn: (repositoryId: string) =>
      apiFetch(`${base}/repositories/${encodeURIComponent(repositoryId)}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["scm-status", workspaceId, provider] });
      void qc.invalidateQueries({ queryKey: ["scm-discover", workspaceId, provider] });
      toast({ title: "Repository removed and synced cache cleared", tone: "success" });
    },
    onError: reportError,
  });

  const syncMut = useMutation({
    mutationFn: (repositoryId?: string) =>
      apiFetch<{ repositoriesSynced: number; changeRequestsUpserted: number }>(`${base}/sync`, {
        method: "POST",
        body: JSON.stringify({ repositoryId: repositoryId ?? null }),
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["scm-status", workspaceId, provider] });
      void qc.invalidateQueries({ queryKey: ["issue-development"] });
      toast({
        title: `Synced ${res.repositoriesSynced} repo(s), ${res.changeRequestsUpserted} ${meta.crPlural}`,
        tone: "success",
      });
    },
    onError: reportError,
  });

  const pauseResumeMut = useMutation({
    mutationFn: (action: "pause" | "resume") =>
      apiFetch<ScmStatusResponse>(`${base}/${action}`, { method: "POST" }),
    onSuccess: (status, action) => {
      qc.setQueryData(["scm-status", workspaceId, provider], status);
      toast({
        title: action === "pause" ? `${meta.label} sync paused` : `${meta.label} sync resumed`,
        tone: "success",
      });
    },
    onError: reportError,
  });

  const disconnectMut = useMutation({
    mutationFn: () =>
      apiFetch<{ revokeUrl: string; message: string }>(`${base}/disconnect`, { method: "POST" }),
    onSuccess: (res) => {
      setDisconnectConfirm(false);
      setDisconnectResult(res);
      setAttempt(null);
      void qc.invalidateQueries({ queryKey: ["scm-status", workspaceId, provider] });
      void qc.invalidateQueries({ queryKey: ["issue-development"] });
      toast({ title: `${meta.label} disconnected`, tone: "success" });
    },
    onError: reportError,
  });

  const effectivePolicy = useMemo(() => {
    if (!policyQ.data) return null;
    return { ...policyQ.data, ...(policyDraft ?? {}) };
  }, [policyQ.data, policyDraft]);

  const previewPolicyMut = useMutation({
    mutationFn: (draft: ScmTeamPolicy) =>
      apiFetch<PolicyPreview>(
        `/api/teams/${encodeURIComponent(team.id)}/integrations/scm/${provider}/policy/preview`,
        {
          method: "POST",
          body: JSON.stringify({
            killSwitch: draft.killSwitch,
            enableDevelopmentStarted: draft.enableDevelopmentStarted,
            developmentStartedStatusId: draft.developmentStartedStatusId,
            enableReviewReady: draft.enableReviewReady,
            reviewReadyStatusId: draft.reviewReadyStatusId,
            enableMergedCompletion: draft.enableMergedCompletion,
            mergedCompletionStatusId: draft.mergedCompletionStatusId,
            completionMode: draft.completionMode,
            allowedTargetBranches: draft.allowedTargetBranches,
            excludeBots: draft.excludeBots,
            excludeForks: draft.excludeForks,
          }),
        },
      ),
    onSuccess: setPolicyPreview,
    onError: reportError,
  });

  const savePolicyMut = useMutation({
    mutationFn: (draft: ScmTeamPolicy) =>
      apiFetch<ScmTeamPolicy>(
        `/api/teams/${encodeURIComponent(team.id)}/integrations/scm/${provider}/policy`,
        {
          method: "PUT",
          body: JSON.stringify({
            killSwitch: draft.killSwitch,
            enableDevelopmentStarted: draft.enableDevelopmentStarted,
            developmentStartedStatusId: draft.developmentStartedStatusId,
            enableReviewReady: draft.enableReviewReady,
            reviewReadyStatusId: draft.reviewReadyStatusId,
            enableMergedCompletion: draft.enableMergedCompletion,
            mergedCompletionStatusId: draft.mergedCompletionStatusId,
            completionMode: draft.completionMode,
            allowedTargetBranches: draft.allowedTargetBranches,
            excludeBots: draft.excludeBots,
            excludeForks: draft.excludeForks,
          }),
        },
      ),
    onSuccess: (saved) => {
      setPolicyDraft(null);
      setPolicyPreview(null);
      qc.setQueryData(["scm-policy", team.id, provider], saved);
      toast({ title: `${meta.label} automation policy saved`, tone: "success" });
    },
    onError: reportError,
  });

  if (statusQ.isPending) {
    return (
      <section className="rounded-lg border border-separator bg-background p-5">
        <p role="status" className="text-[12px] text-muted">
          Loading {meta.label} integration status…
        </p>
      </section>
    );
  }

  if (statusQ.isError) {
    return (
      <section className="rounded-lg border border-separator bg-background p-5">
        <h2 className="text-[14px] font-semibold text-foreground">{meta.label}</h2>
        <LoadError query={statusQ} />
      </section>
    );
  }

  const data = statusQ.data;
  const conn = data.connection;
  const isPaused = conn?.state === "paused";
  const needsReconnect = conn?.state === "reconnect_required" || conn?.state === "error";

  return (
    <section
      aria-label={`${meta.label} integration`}
      className="space-y-5 rounded-lg border border-separator bg-background p-5"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold text-foreground">{meta.label}</h2>
            <Badge tone={stateTone(conn?.state)}>
              {conn ? conn.state.replaceAll("_", " ") : "Not connected"}
            </Badge>
            {data.syncHealth.stale && isConnected && <Badge tone="warning">Stale</Badge>}
          </div>
          <p className="mt-1 text-[12px] text-muted">
            Connect {meta.label} with read-only permissions to link {meta.crPlural}, review
            approvals, and CI checks to Verk issues across your trusted computers.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isConnected && !isPaused && (
            <Button
              variant="primary"
              size="sm"
              disabled={!data.configured || startMut.isPending}
              loading={startMut.isPending}
              onClick={() => startMut.mutate()}
            >
              {needsReconnect ? `Reconnect ${meta.label}` : `Connect ${meta.label}`}
            </Button>
          )}
          {isConnected && (
            <>
              <Button
                variant="primary"
                size="sm"
                loading={syncMut.isPending}
                onClick={() => syncMut.mutate(undefined)}
              >
                Sync now
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={pauseResumeMut.isPending}
                onClick={() => pauseResumeMut.mutate("pause")}
              >
                Pause
              </Button>
            </>
          )}
          {isPaused && (
            <Button
              variant="primary"
              size="sm"
              loading={pauseResumeMut.isPending}
              onClick={() => pauseResumeMut.mutate("resume")}
            >
              Resume sync
            </Button>
          )}
          {(isConnected || isPaused || needsReconnect) && (
            <Button variant="secondary" size="sm" onClick={() => setDisconnectConfirm(true)}>
              Disconnect
            </Button>
          )}
        </div>
      </div>

      {!data.configured && (
        <div className="rounded-lg border border-separator bg-surface p-3 text-[12px] text-muted">
          No {meta.label} OAuth client ID is configured for this build (<code>{meta.envVar}</code>).
          All other Verk features remain usable without {meta.label}.
        </div>
      )}

      {/* Provider-specific pre-connect options */}
      {(!conn || conn.state === "disconnected" || needsReconnect) && (
        <div className="space-y-3 rounded-lg border border-separator bg-surface/70 p-3.5 text-[12px]">
          <div className="grid gap-3 sm:grid-cols-2">
            {provider === "gitlab" && (
              <label className="block">
                <span className="text-[11px] text-muted">GitLab instance URL (HTTPS)</span>
                <input
                  type="url"
                  className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground"
                  placeholder={data.defaultInstanceUrl}
                  value={instanceUrl}
                  onChange={(e) => setInstanceUrl(e.target.value)}
                />
              </label>
            )}
            {provider === "azure_devops" && (
              <label className="block">
                <span className="text-[11px] text-muted">Azure DevOps organization name</span>
                <input
                  type="text"
                  className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground"
                  placeholder="my-organization"
                  value={organizationName}
                  onChange={(e) => setOrganizationName(e.target.value)}
                />
              </label>
            )}
            {data.supportsDeviceFlow && (
              <label className="block">
                <span className="text-[11px] text-muted">Authorization method</span>
                <select
                  className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px] text-foreground"
                  value={authMode}
                  onChange={(e) => setAuthMode(e.target.value as "oauth_pkce" | "device_code")}
                >
                  <option value="device_code">Device code flow (no redirect needed)</option>
                  <option value="oauth_pkce">Browser OAuth 2.0 + PKCE</option>
                </select>
              </label>
            )}
          </div>
          <div className="text-muted">
            <strong className="text-foreground">Permissions & storage:</strong> {meta.permissions}{" "}
            Selected metadata is saved in your PostgreSQL database; tokens are encrypted with
            AES-256-GCM and never sent to React or agents. Every status automation rule starts OFF.
          </div>
        </div>
      )}

      {/* Active authorization wizard */}
      {attempt && (
        <div
          role="region"
          aria-label={`${meta.label} authorization`}
          className="space-y-3 rounded-xl border border-accent/30 bg-accent-soft p-4 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-accent-soft-foreground">
              Authorize Verk on {meta.label}
            </span>
            <span className="font-mono text-[11px] text-muted">
              Expires {new Date(attempt.expiresAt).toLocaleTimeString(regionalLocale)}
            </span>
          </div>

          {attempt.status === "pending" || attempt.status === "slow_down" ? (
            <>
              {attempt.userCode ? (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/25 bg-overlay px-3 py-2">
                  <code className="font-mono text-[16px] font-semibold tracking-widest text-foreground">
                    {attempt.userCode}
                  </code>
                  <div className="flex items-center gap-2">
                    <CopyButton label="Copy code" value={attempt.userCode} />
                    {attempt.verificationUri && (
                      <Button
                        size="xs"
                        variant="primary"
                        onClick={() => void openExternalHttps(attempt.verificationUri!)}
                      >
                        Open {meta.label}
                      </Button>
                    )}
                  </div>
                </div>
              ) : (
                attempt.authorizeUrl && (
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="primary"
                      onClick={() => void openExternalHttps(attempt.authorizeUrl!)}
                    >
                      Open {meta.label} in browser
                    </Button>
                  </div>
                )
              )}
              <div className="flex items-center justify-between gap-2">
                <span role="status" className="text-muted">
                  {attempt.message || "Waiting for authorization…"}
                </span>
                <Button
                  size="xs"
                  variant="secondary"
                  loading={cancelMut.isPending}
                  onClick={() => cancelMut.mutate()}
                >
                  Cancel
                </Button>
              </div>
            </>
          ) : attempt.status === "awaiting_confirmation" && attempt.account ? (
            <div className="space-y-2.5">
              <p className="text-foreground">
                Confirm connecting {meta.label} account{" "}
                <strong className="font-mono">@{attempt.account.login}</strong>
                {attempt.account.displayName ? ` (${attempt.account.displayName})` : ""}?
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  loading={confirmMut.isPending}
                  onClick={() => confirmMut.mutate(true)}
                >
                  Confirm @{attempt.account.login}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={confirmMut.isPending}
                  onClick={() => confirmMut.mutate(false)}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <p role="alert" className="font-medium text-danger">
                {attempt.message || `Authorization ended (${attempt.status}).`}
              </p>
              <Button size="xs" variant="secondary" onClick={() => setAttempt(null)}>
                Dismiss
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Disconnect confirmation & post-disconnect revoke link */}
      {disconnectConfirm && (
        <div
          role="alertdialog"
          aria-label={`Confirm disconnect ${meta.label}`}
          className="space-y-2 rounded-xl border border-danger/30 bg-danger-soft p-4 text-[12px]"
        >
          <p className="font-semibold text-danger-soft-foreground">Disconnect {meta.label}?</p>
          <p className="text-foreground">
            Clears the shared encrypted token across all devices, stops background sync, and
            removes synced private {meta.crPlural} and links while keeping your Verk issues and
            activity history intact.
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="danger"
              loading={disconnectMut.isPending}
              onClick={() => disconnectMut.mutate()}
            >
              Disconnect {meta.label}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDisconnectConfirm(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {disconnectResult && (
        <div role="status" className="space-y-1 rounded-lg border border-separator bg-surface p-3 text-[12px]">
          <p className="text-foreground">{disconnectResult.message}</p>
          <button
            type="button"
            className="font-medium text-accent hover:underline"
            onClick={() => void openExternalHttps(disconnectResult.revokeUrl)}
          >
            Revoke Verk on {meta.label} →
          </button>
        </div>
      )}

      {/* Connected account & freshness */}
      {conn && conn.state !== "disconnected" && (
        <div className="grid gap-3 rounded-lg border border-separator bg-surface/60 p-3.5 text-[12px] sm:grid-cols-3">
          <div>
            <div className="text-[11px] text-muted">{meta.label} account</div>
            <div className="mt-0.5 font-mono font-medium text-foreground">
              @{conn.externalLogin}
            </div>
            <div className="truncate text-[11px] text-muted">
              {conn.organizationName ? `${conn.organizationName} · ` : ""}
              {conn.instanceUrl}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted">Sync freshness</div>
            <div className="mt-0.5 text-foreground">
              {data.syncHealth.lastSuccessAt
                ? `Last sync ${new Date(data.syncHealth.lastSuccessAt).toLocaleString(regionalLocale)}`
                : "Not synced yet"}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-muted">Activity</div>
            <div className="mt-0.5 text-foreground">
              {data.syncHealth.openChangeRequests} open · {data.syncHealth.suggestedLinks} suggested
            </div>
          </div>
          {conn.lastErrorMessage && (
            <div className="sm:col-span-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-danger-soft-foreground">
              {conn.lastErrorMessage}
            </div>
          )}
        </div>
      )}

      {/* Repository discovery & mapping */}
      {isConnected && (
        <div className="space-y-3 border-t border-separator pt-4 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-[13px] font-semibold text-foreground">Repositories</h3>
            <input
              type="search"
              aria-label={`Search ${meta.label} repositories`}
              placeholder="Search repositories…"
              className="h-8 w-56 rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
              value={repoSearch}
              onChange={(e) => setRepoSearch(e.target.value)}
            />
          </div>

          {reposQ.isPending ? (
            <p role="status" className="text-muted">
              Discovering accessible repositories…
            </p>
          ) : (reposQ.data?.repositories ?? []).length === 0 ? (
            <p className="text-muted">No matching accessible repositories found.</p>
          ) : (
            <div className="max-h-48 space-y-1.5 overflow-y-auto pr-1">
              {(reposQ.data?.repositories ?? []).map((repo) => (
                <div
                  key={repo.externalRepoId}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 ${
                    selectedRepo?.externalRepoId === repo.externalRepoId
                      ? "border-accent bg-accent-soft"
                      : "border-separator bg-surface/60"
                  }`}
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate font-mono font-medium text-foreground">
                        {repo.fullName}
                      </span>
                      <Badge tone="neutral">{repo.private ? "Private" : "Public"}</Badge>
                      {repo.mapped && <Badge tone="success">Mapped</Badge>}
                    </div>
                    <div className="text-[11px] text-muted">Branch: {repo.defaultBranch}</div>
                  </div>
                  <Button
                    size="xs"
                    variant="secondary"
                    onClick={() => {
                      setSelectedRepo(repo);
                      setMappingPreview(null);
                      if (repo.mappedTeamId) setMapTeamId(repo.mappedTeamId);
                      setMapProjectId(repo.mappedProjectId ?? "");
                    }}
                  >
                    {repo.mapped ? "Edit" : "Select"}
                  </Button>
                </div>
              ))}
            </div>
          )}

          {selectedRepo && (
            <div className="space-y-3 rounded-xl border border-separator bg-overlay p-4">
              <div className="font-semibold text-foreground">Map {selectedRepo.fullName}</div>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="block">
                  <span className="text-[11px] text-muted">Team</span>
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px]"
                    value={mapTeamId}
                    onChange={(e) => {
                      setMapTeamId(e.target.value);
                      setMapProjectId("");
                      setMappingPreview(null);
                    }}
                  >
                    {(teamsQ.data?.teams ?? [{ id: team.id, name: team.name, key: team.key }]).map(
                      (t) => (
                        <option key={t.id} value={t.id}>
                          {t.name} ({t.key})
                        </option>
                      ),
                    )}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-muted">Project (optional)</span>
                  <select
                    className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px]"
                    value={mapProjectId}
                    onChange={(e) => setMapProjectId(e.target.value)}
                  >
                    <option value="">All team issues</option>
                    {(projectsQ.data?.projects ?? []).map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="text-[11px] text-muted">Initial closed range (days)</span>
                  <input
                    type="number"
                    min={1}
                    max={365}
                    className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px]"
                    value={mapBackfillDays}
                    onChange={(e) => setMapBackfillDays(Number(e.target.value) || 30)}
                  />
                </label>
              </div>
              {mappingPreview && (
                <div className="rounded-lg border border-separator bg-surface p-2.5 text-[11px] text-muted">
                  <p>
                    {mappingPreview.fullName} → <strong>{mappingPreview.teamName}</strong>
                    {mappingPreview.projectName ? ` / ${mappingPreview.projectName}` : ""}.{" "}
                    {mappingPreview.initialSyncRange}.
                  </p>
                  <p className="mt-1">{mappingPreview.plaintextDisclosure}</p>
                </div>
              )}
              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant="secondary"
                  loading={previewMapMut.isPending}
                  onClick={() => previewMapMut.mutate(selectedRepo)}
                >
                  Preview mapping
                </Button>
                <Button
                  size="xs"
                  variant="primary"
                  loading={saveMapMut.isPending}
                  onClick={() => saveMapMut.mutate(selectedRepo)}
                >
                  Save mapping
                </Button>
                <Button size="xs" variant="secondary" onClick={() => setSelectedRepo(null)}>
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {data.repositories.length > 0 && (
            <div className="space-y-1.5">
              <h4 className="text-[12px] font-semibold text-foreground">
                Mapped repositories ({data.repositories.length})
              </h4>
              {data.repositories.map((repo) => (
                <div
                  key={repo.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-surface/60 px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-medium text-foreground">{repo.fullName}</span>
                      <Badge tone="accent">{repo.teamName}</Badge>
                      {!repo.enabled && <Badge tone="warning">{repo.pausedReason || "Paused"}</Badge>}
                    </div>
                    <div className="text-[11px] text-muted">
                      Branch: {repo.defaultBranch} ·{" "}
                      {repo.lastSyncAt
                        ? `Synced ${new Date(repo.lastSyncAt).toLocaleString(regionalLocale)}`
                        : "Awaiting baseline sync"}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={toggleMuteMut.isPending}
                      onClick={() => toggleMuteMut.mutate(repo)}
                    >
                      {repo.muted ? "Unmute" : "Mute"}
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={syncMut.isPending}
                      onClick={() => syncMut.mutate(repo.id)}
                    >
                      Sync
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={removeMapMut.isPending}
                      onClick={() => removeMapMut.mutate(repo.id)}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Opt-in Automation Policy */}
      {isConnected && effectivePolicy && (
        <div className="space-y-3 border-t border-separator pt-4 text-[12px]">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold text-foreground">
                Workflow automation ({meta.label} · {team.name})
              </h3>
              <p className="text-[11px] text-muted">
                All status-changing rules start disabled. Preview dry-run outcomes before saving.
              </p>
            </div>
            <Badge tone={effectivePolicy.killSwitch ? "danger" : "neutral"}>
              {effectivePolicy.killSwitch ? "Kill switch active" : `Policy v${effectivePolicy.ruleVersion}`}
            </Badge>
          </div>

          <Switch
            checked={effectivePolicy.killSwitch}
            id={`scm-kill-${provider}`}
            label="Emergency kill switch"
            onChange={(next) => setPolicyDraft({ ...(policyDraft ?? {}), killSwitch: next })}
          />

          <div className="grid gap-2.5 rounded-lg border border-separator bg-surface/60 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Switch
                checked={effectivePolicy.enableDevelopmentStarted}
                id={`scm-dev-${provider}`}
                label={`Draft ${data.changeRequestLabel} → In Progress`}
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), enableDevelopmentStarted: next })
                }
              />
              <select
                aria-label="Development started status"
                className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                value={effectivePolicy.developmentStartedStatusId ?? ""}
                onChange={(e) =>
                  setPolicyDraft({
                    ...(policyDraft ?? {}),
                    developmentStartedStatusId: e.target.value || null,
                  })
                }
              >
                <option value="">Default started status</option>
                {(workflowQ.data?.statuses ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator/70 pt-2.5">
              <Switch
                checked={effectivePolicy.enableReviewReady}
                id={`scm-rev-${provider}`}
                label={`Ready ${data.changeRequestLabel} → In Review`}
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), enableReviewReady: next })
                }
              />
              <select
                aria-label="Review ready status"
                className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                value={effectivePolicy.reviewReadyStatusId ?? ""}
                onChange={(e) =>
                  setPolicyDraft({
                    ...(policyDraft ?? {}),
                    reviewReadyStatusId: e.target.value || null,
                  })
                }
              >
                <option value="">Default started status</option>
                {(workflowQ.data?.statuses ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator/70 pt-2.5">
              <Switch
                checked={effectivePolicy.enableMergedCompletion}
                id={`scm-merge-${provider}`}
                label={`Confirmed merge into allowed branch → Done`}
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), enableMergedCompletion: next })
                }
              />
              <select
                aria-label="Merged completion status"
                className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                value={effectivePolicy.mergedCompletionStatusId ?? ""}
                onChange={(e) =>
                  setPolicyDraft({
                    ...(policyDraft ?? {}),
                    mergedCompletionStatusId: e.target.value || null,
                  })
                }
              >
                <option value="">Default completed status</option>
                {(workflowQ.data?.statuses ?? []).map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="secondary"
              loading={previewPolicyMut.isPending}
              onClick={() => previewPolicyMut.mutate(effectivePolicy)}
            >
              Preview impact (dry run)
            </Button>
            <Button
              size="sm"
              variant="primary"
              loading={savePolicyMut.isPending}
              onClick={() => savePolicyMut.mutate(effectivePolicy)}
            >
              Save policy
            </Button>
          </div>

          {policyPreview && (
            <div className="rounded-lg border border-separator bg-overlay p-3 text-[12px]">
              Dry-run preview: <strong>{policyPreview.wouldApply}</strong> of{" "}
              {policyPreview.totalEvaluated} linked item(s) would transition.
            </div>
          )}
        </div>
      )}
    </section>
  );
}