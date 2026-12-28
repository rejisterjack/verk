import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, invokeTauri, type Team } from "../lib/api";
import { locale as regionalLocale } from "../lib/localization";
import { useReportError, useToast } from "./Toast";
import { Badge, Button, CopyButton, LoadError, Switch } from "./UI";

export type GitHubStatusResponse = {
  configured: boolean;
  appSlug: string;
  installAppUrl: string;
  manageAccessUrl: string;
  revokeUrl: string;
  connection: {
    id: string;
    githubUserId: number;
    githubLogin: string;
    githubName: string | null;
    githubAvatarUrl: string | null;
    appId: string;
    appSlug: string;
    state: "connected" | "paused" | "reconnect_required" | "disconnected" | "error";
    generation: number;
    accessTokenExpiresAt: string | null;
    lastValidatedAt: string | null;
    lastErrorCode: string | null;
    lastErrorMessage: string | null;
    updatedAt: string;
  } | null;
  installations: Array<{
    id: string;
    installationId: number;
    accountId: number;
    accountLogin: string;
    accountType: string;
    repositorySelection: string;
    permissions: Record<string, string>;
    suspendedAt: string | null;
    approvalPending: boolean;
    lastVerifiedAt: string | null;
  }>;
  repositories: Array<{
    id: string;
    installationId: string;
    githubRepoId: number;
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
    ownerTransferPending: boolean;
    mappingGeneration: number;
    baselineCompletedAt: string | null;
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
    rateLimitResetAt: string | null;
    openPullRequests: number;
    suggestedLinks: number;
    stale: boolean;
  };
  legacySuggestions: Array<{
    teamId: string;
    teamName: string;
    teamKey: string;
    githubRepo: string;
    legacyMergeCompletes: boolean;
  }>;
};

type DeviceAttemptState = {
  attemptId: string;
  status: string;
  userCode: string;
  verificationUri: string;
  expiresAt: string;
  intervalSecs: number;
  nextPollInSecs: number;
  githubAccount: { id: number; login: string; name: string | null } | null;
  message: string | null;
};

type AccessibleRepo = {
  githubRepoId: number;
  ownerId: number;
  ownerLogin: string;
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
  statusAutomationEnabled: boolean;
  willReplaceScope: boolean;
  plaintextDisclosure: string;
};

type TeamPolicy = {
  teamId: string;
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
  teamId: string;
  killSwitch: boolean;
  totalEvaluated: number;
  wouldApply: number;
  items: Array<{
    issueId: string;
    issueIdentifier: string;
    issueTitle: string;
    currentStatus: string;
    pullRequestNumber: number;
    repositoryFullName: string;
    ruleKind: string;
    outcome: string;
    proposedStatusName: string | null;
    reason: string;
  }>;
};

type DashboardData = {
  windowDays: number;
  openPullRequests: Array<{
    pullRequestId: string;
    repositoryFullName: string;
    number: number;
    title: string;
    htmlUrl: string;
    reviewSummaryState: string;
    checkSummaryState: string;
  }>;
  failingChecks: Array<{
    pullRequestId: string;
    repositoryFullName: string;
    number: number;
    title: string;
  }>;
  needsReview: Array<{
    pullRequestId: string;
    repositoryFullName: string;
    number: number;
    title: string;
  }>;
  metrics: {
    mergedSampleSize: number;
    measuredMergeTimes: number;
    missingMeasurements: number;
    averageMergeTimeHours: number | null;
    note: string;
  };
};

type ImportPreview = {
  repositoryId: string;
  repositoryFullName: string;
  skippedPullRequests: number;
  alreadyImported: number;
  toCreate: number;
  items: Array<{
    githubIssueNumber: number;
    title: string;
    state: string;
    alreadyImported: boolean;
    action: string;
  }>;
};

async function openExternal(url: string) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" || parsed.hostname.toLowerCase() !== "github.com") return;
    if ((await invokeTauri("open_external_link", { url: parsed.href })) === null) {
      window.open(parsed.href, "_blank", "noopener,noreferrer");
    }
  } catch {
    // ignore malformed URL
  }
}

function connectionTone(state?: string): "success" | "warning" | "danger" | "neutral" {
  switch (state) {
    case "connected":
      return "success";
    case "paused":
      return "warning";
    case "reconnect_required":
    case "error":
      return "danger";
    default:
      return "neutral";
  }
}

export function GitHubIntegrationPanel({
  team,
  compactOnboarding = false,
  onSkipOnboarding,
  onFinishOnboarding,
}: {
  team: Team;
  compactOnboarding?: boolean;
  onSkipOnboarding?: () => void;
  onFinishOnboarding?: () => void;
}) {
  const workspaceId = team.workspaceId;
  const base = `/api/workspaces/${encodeURIComponent(workspaceId)}/integrations/github`;
  const qc = useQueryClient();
  const reportError = useReportError();
  const { toast } = useToast();

  // Device flow state
  const [attempt, setAttempt] = useState<DeviceAttemptState | null>(null);
  const [disconnectConfirm, setDisconnectConfirm] = useState(false);
  const [disconnectResult, setDisconnectResult] = useState<{ revokeUrl: string; message: string } | null>(
    null,
  );

  // Installation & repo mapping state
  const [selectedInstallationId, setSelectedInstallationId] = useState<string>("");
  const [repoSearch, setRepoSearch] = useState("");
  const [selectedRepo, setSelectedRepo] = useState<AccessibleRepo | null>(null);
  const [mapTeamId, setMapTeamId] = useState(team.id);
  const [mapProjectId, setMapProjectId] = useState("");
  const [mapBackfillDays, setMapBackfillDays] = useState(30);
  const [mappingPreview, setMappingPreview] = useState<MappingPreview | null>(null);

  // Policy preview & import state
  const [policyPreview, setPolicyPreview] = useState<PolicyPreview | null>(null);
  const [importRepoId, setImportRepoId] = useState("");
  const [importPreview, setImportPreview] = useState<ImportPreview | null>(null);
  const [showDashboard, setShowDashboard] = useState(false);
  const [showImport, setShowImport] = useState(false);

  const statusQ = useQuery({
    queryKey: ["github-status", workspaceId],
    queryFn: () => apiFetch<GitHubStatusResponse>(base),
    retry: false,
  });

  const teamsQ = useQuery({
    queryKey: ["workspace-teams", workspaceId],
    enabled: !compactOnboarding,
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
    enabled: !compactOnboarding,
    queryFn: () =>
      apiFetch<{ statuses: Array<{ id: string; name: string; type: string }> }>(
        `/api/teams/${encodeURIComponent(team.id)}/workflow`,
      ),
  });

  const policyQ = useQuery({
    queryKey: ["github-policy", team.id],
    enabled: !compactOnboarding && statusQ.data?.connection?.state === "connected",
    queryFn: () =>
      apiFetch<TeamPolicy>(`/api/teams/${encodeURIComponent(team.id)}/integrations/github/policy`),
    retry: false,
  });

  const dashboardQ = useQuery({
    queryKey: ["github-dashboard", workspaceId, team.id],
    enabled: showDashboard && statusQ.data?.connection?.state === "connected",
    queryFn: () =>
      apiFetch<DashboardData>(`${base}/dashboard?teamId=${encodeURIComponent(team.id)}&windowDays=30`),
  });

  const activeInstId = selectedInstallationId || statusQ.data?.installations[0]?.id || "";
  const reposQ = useQuery({
    queryKey: ["github-inst-repos", workspaceId, activeInstId, repoSearch],
    enabled: Boolean(activeInstId) && statusQ.data?.connection?.state === "connected",
    queryFn: () =>
      apiFetch<{ repositories: AccessibleRepo[] }>(
        `${base}/installations/${encodeURIComponent(activeInstId)}/repositories${
          repoSearch.trim() ? `?q=${encodeURIComponent(repoSearch.trim())}` : ""
        }`,
      ),
  });

  // Poll device flow attempt automatically while pending / slow_down
  useEffect(() => {
    if (!attempt || !["pending", "slow_down"].includes(attempt.status)) return;
    const waitMs = Math.max(2, attempt.nextPollInSecs || attempt.intervalSecs || 5) * 1000;
    const timer = window.setTimeout(async () => {
      try {
        const next = await apiFetch<DeviceAttemptState>(
          `${base}/attempts/${encodeURIComponent(attempt.attemptId)}`,
        );
        setAttempt(next);
      } catch (err) {
        reportError(err);
      }
    }, waitMs);
    return () => window.clearTimeout(timer);
  }, [attempt, base, reportError]);

  const startDeviceMut = useMutation({
    mutationFn: () =>
      apiFetch<{
        attemptId: string;
        userCode: string;
        verificationUri: string;
        expiresAt: string;
        intervalSecs: number;
      }>(`${base}/attempts`, { method: "POST" }),
    onSuccess: (res) => {
      setDisconnectResult(null);
      setAttempt({
        attemptId: res.attemptId,
        status: "pending",
        userCode: res.userCode,
        verificationUri: res.verificationUri,
        expiresAt: res.expiresAt,
        intervalSecs: res.intervalSecs,
        nextPollInSecs: res.intervalSecs,
        githubAccount: null,
        message: "Enter this code on GitHub in your browser, then return here.",
      });
    },
    onError: reportError,
  });

  const confirmAttemptMut = useMutation({
    mutationFn: (confirm: boolean) =>
      apiFetch<GitHubStatusResponse>(
        `${base}/attempts/${encodeURIComponent(attempt!.attemptId)}/confirm`,
        { method: "POST", body: JSON.stringify({ confirm }) },
      ),
    onSuccess: (status, confirm) => {
      setAttempt(null);
      qc.setQueryData(["github-status", workspaceId], status);
      toast({
        title: confirm ? "GitHub connected" : "GitHub connection cancelled",
        tone: confirm ? "success" : "default",
      });
      if (confirm && compactOnboarding && onFinishOnboarding) {
        onFinishOnboarding();
      }
    },
    onError: reportError,
  });

  const cancelAttemptMut = useMutation({
    mutationFn: () =>
      apiFetch(`${base}/attempts/${encodeURIComponent(attempt!.attemptId)}`, { method: "DELETE" }),
    onSuccess: () => setAttempt(null),
    onError: reportError,
  });

  const refreshInstMut = useMutation({
    mutationFn: () => apiFetch(`${base}/installations/refresh`, { method: "POST" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["github-status", workspaceId] });
      void qc.invalidateQueries({ queryKey: ["github-inst-repos", workspaceId] });
      toast({ title: "GitHub installations refreshed", tone: "success" });
    },
    onError: reportError,
  });

  const previewMapMut = useMutation({
    mutationFn: (repo: AccessibleRepo) =>
      apiFetch<MappingPreview>(`${base}/repositories/preview`, {
        method: "POST",
        body: JSON.stringify({
          installationId: activeInstId,
          githubRepoId: repo.githubRepoId,
          fullName: repo.fullName,
          private: repo.private,
          defaultBranch: repo.defaultBranch,
          teamId: mapTeamId,
          projectId: mapProjectId || null,
          backfillDays: mapBackfillDays,
        }),
      }),
    onSuccess: (preview) => setMappingPreview(preview),
    onError: reportError,
  });

  const saveMapMut = useMutation({
    mutationFn: (repo: AccessibleRepo) =>
      apiFetch(`${base}/repositories`, {
        method: "PUT",
        body: JSON.stringify({
          installationId: activeInstId,
          githubRepoId: repo.githubRepoId,
          ownerId: repo.ownerId,
          ownerLogin: repo.ownerLogin,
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
      void qc.invalidateQueries({ queryKey: ["github-status", workspaceId] });
      void qc.invalidateQueries({ queryKey: ["github-inst-repos", workspaceId] });
      toast({ title: "Repository mapped", tone: "success" });
    },
    onError: reportError,
  });

  const removeMapMut = useMutation({
    mutationFn: (repositoryId: string) =>
      apiFetch(`${base}/repositories/${encodeURIComponent(repositoryId)}`, { method: "DELETE" }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["github-status", workspaceId] });
      void qc.invalidateQueries({ queryKey: ["github-inst-repos", workspaceId] });
      toast({ title: "Repository removed and synced cache cleared", tone: "success" });
    },
    onError: reportError,
  });

  const toggleMuteOrConfirmMut = useMutation({
    mutationFn: ({
      repo,
      muted,
      confirmOwnerTransfer,
    }: {
      repo: GitHubStatusResponse["repositories"][number];
      muted?: boolean;
      confirmOwnerTransfer?: boolean;
    }) => {
      const [ownerLogin, name] = repo.fullName.split("/");
      return apiFetch(`${base}/repositories`, {
        method: "PUT",
        body: JSON.stringify({
          installationId: repo.installationId,
          githubRepoId: repo.githubRepoId,
          ownerId: 0,
          ownerLogin: ownerLogin || repo.fullName,
          name: name || repo.fullName,
          fullName: repo.fullName,
          private: repo.private,
          defaultBranch: repo.defaultBranch,
          htmlUrl: repo.htmlUrl,
          teamId: repo.teamId,
          projectId: repo.projectId,
          backfillDays: repo.backfillDays,
          enabled: true,
          muted: muted ?? repo.muted,
          confirmOwnerTransfer: confirmOwnerTransfer ?? false,
        }),
      });
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ["github-status", workspaceId] });
      toast({ title: "Repository settings updated", tone: "success" });
    },
    onError: reportError,
  });

  const syncNowMut = useMutation({
    mutationFn: (repositoryId?: string) =>
      apiFetch<{ repositoriesSynced: number; pullRequestsUpserted: number }>(`${base}/sync`, {
        method: "POST",
        body: JSON.stringify({ repositoryId: repositoryId ?? null }),
      }),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ["github-status", workspaceId] });
      void qc.invalidateQueries({ queryKey: ["issue-development"] });
      toast({
        title: `Synced ${res.repositoriesSynced} repo(s), ${res.pullRequestsUpserted} PR(s)`,
        tone: "success",
      });
    },
    onError: reportError,
  });

  const pauseResumeMut = useMutation({
    mutationFn: (action: "pause" | "resume") =>
      apiFetch<GitHubStatusResponse>(`${base}/${action}`, { method: "POST" }),
    onSuccess: (status, action) => {
      qc.setQueryData(["github-status", workspaceId], status);
      toast({
        title: action === "pause" ? "GitHub sync paused" : "GitHub sync resumed",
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
      void qc.invalidateQueries({ queryKey: ["github-status", workspaceId] });
      void qc.invalidateQueries({ queryKey: ["issue-development"] });
      toast({ title: "GitHub disconnected", tone: "success" });
    },
    onError: reportError,
  });

  // Policy draft state derived from loaded policy
  const [policyDraft, setPolicyDraft] = useState<Partial<TeamPolicy> | null>(null);
  const effectivePolicy = useMemo(() => {
    if (!policyQ.data) return null;
    return { ...policyQ.data, ...(policyDraft ?? {}) };
  }, [policyQ.data, policyDraft]);

  const updatePolicyMut = useMutation({
    mutationFn: (draft: TeamPolicy) =>
      apiFetch<TeamPolicy>(`/api/teams/${encodeURIComponent(team.id)}/integrations/github/policy`, {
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
      }),
    onSuccess: (saved) => {
      setPolicyDraft(null);
      setPolicyPreview(null);
      qc.setQueryData(["github-policy", team.id], saved);
      toast({ title: "GitHub automation policy saved", tone: "success" });
    },
    onError: reportError,
  });

  const previewPolicyMut = useMutation({
    mutationFn: (draft: TeamPolicy) =>
      apiFetch<PolicyPreview>(
        `/api/teams/${encodeURIComponent(team.id)}/integrations/github/policy/preview`,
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
    onSuccess: (preview) => setPolicyPreview(preview),
    onError: reportError,
  });

  const importPreviewMut = useMutation({
    mutationFn: (repositoryId: string) =>
      apiFetch<ImportPreview>(`${base}/import/preview`, {
        method: "POST",
        body: JSON.stringify({ repositoryId, state: "open" }),
      }),
    onSuccess: (res) => setImportPreview(res),
    onError: reportError,
  });

  const importRunMut = useMutation({
    mutationFn: (repositoryId: string) =>
      apiFetch<{ created: number; skippedExisting: number; skippedPullRequests: number }>(
        `${base}/import/run`,
        {
          method: "POST",
          body: JSON.stringify({ repositoryId, state: "open" }),
        },
      ),
    onSuccess: (res) => {
      setImportPreview(null);
      toast({
        title: `Imported ${res.created} issue(s) (${res.skippedExisting} already imported, ${res.skippedPullRequests} PRs skipped)`,
        tone: "success",
      });
    },
    onError: reportError,
  });

  if (statusQ.isPending) {
    return (
      <section className="rounded-lg border border-separator bg-background p-5">
        <p role="status" className="text-[12px] text-muted">
          Loading GitHub integration status…
        </p>
      </section>
    );
  }

  if (statusQ.isError) {
    return (
      <section className="rounded-lg border border-separator bg-background p-5">
        <h2 className="text-[14px] font-semibold text-foreground">GitHub for Verk Desktop</h2>
        <p className="mt-1 text-[12px] text-muted">
          Only the workspace owner can manage GitHub connections and private repository sync.
        </p>
        {!compactOnboarding && <LoadError query={statusQ} />}
        {compactOnboarding && onSkipOnboarding && (
          <div className="mt-3">
            <Button variant="secondary" size="sm" onClick={onSkipOnboarding}>
              Skip for now
            </Button>
          </div>
        )}
      </section>
    );
  }

  const data = statusQ.data;
  const conn = data.connection;
  const isConnected = conn?.state === "connected";
  const isPaused = conn?.state === "paused";
  const needsReconnect = conn?.state === "reconnect_required" || conn?.state === "error";

  return (
    <section
      aria-label="GitHub integration"
      className="space-y-5 rounded-lg border border-separator bg-background p-5"
    >
      {/* Header & Permission Disclosure */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-[14px] font-semibold text-foreground">GitHub</h2>
            <Badge tone={connectionTone(conn?.state)}>
              {conn ? conn.state.replaceAll("_", " ") : "Not connected"}
            </Badge>
            {data.syncHealth.stale && isConnected && <Badge tone="warning">Stale</Badge>}
          </div>
          <p className="mt-1 text-[12px] text-muted">
            Connect a read-only GitHub App to link pull requests, reviews, and CI checks to Verk
            issues across your trusted computers. Google remains your Verk sign-in and recovery
            identity.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!isConnected && !isPaused && (
            <Button
              variant="primary"
              size="sm"
              disabled={!data.configured || startDeviceMut.isPending}
              loading={startDeviceMut.isPending}
              onClick={() => startDeviceMut.mutate()}
            >
              {needsReconnect ? "Reconnect GitHub" : "Connect GitHub"}
            </Button>
          )}
          {compactOnboarding && onSkipOnboarding && (
            <Button variant="secondary" size="sm" onClick={onSkipOnboarding}>
              Skip for now
            </Button>
          )}
          {isConnected && (
            <>
              <Button
                variant="primary"
                size="sm"
                loading={syncNowMut.isPending}
                onClick={() => syncNowMut.mutate(undefined)}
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
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setDisconnectConfirm(true)}
            >
              Disconnect
            </Button>
          )}
        </div>
      </div>

      {/* Unconfigured registration notice (never blocks Verk setup or normal work) */}
      {!data.configured && (
        <div className="rounded-lg border border-separator bg-surface p-3 text-[12px] text-muted">
          No GitHub App client ID is configured for this build (<code>VERK_GITHUB_APP_CLIENT_ID</code>).
          All existing Verk features remain fully usable without GitHub.
        </div>
      )}

      {/* Exact Read-Only Permission Disclosure */}
      {(!conn || conn.state === "disconnected") && (
        <div className="rounded-lg border border-separator bg-surface/70 p-3.5 text-[12px]">
          <div className="font-medium text-foreground">Exact permissions & saved data</div>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted">
            <li>
              <strong>Read-only repository permissions:</strong> Metadata, Pull requests, Checks,
              and Commit statuses. No write permissions, webhooks, or code uploads.
            </li>
            <li>
              <strong>Saved data:</strong> Selected repository metadata, PR titles, branch names,
              review summaries, and check summaries in your PostgreSQL database. Anyone with direct
              PostgreSQL access can read stored plaintext metadata.
            </li>
            <li>
              <strong>Default behavior:</strong> Links and displays development activity only.
              Every status-changing rule starts disabled.
            </li>
          </ul>
        </div>
      )}

      {/* Device Flow Authorization Wizard */}
      {attempt && (
        <div
          role="region"
          aria-label="GitHub device authorization"
          className="space-y-3 rounded-xl border border-accent/30 bg-accent-soft p-4 text-[12px]"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-accent-soft-foreground">
              Authorize Verk on GitHub
            </span>
            <span className="font-mono text-[11px] text-muted">
              Expires {new Date(attempt.expiresAt).toLocaleTimeString(regionalLocale)}
            </span>
          </div>

          {attempt.status === "pending" || attempt.status === "slow_down" ? (
            <>
              <p className="text-foreground">
                Open GitHub in your system browser and enter this short code. Your Google and
                GitHub email addresses can differ.
              </p>
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-accent/25 bg-overlay px-3 py-2">
                <code className="font-mono text-[16px] font-semibold tracking-widest text-foreground">
                  {attempt.userCode}
                </code>
                <div className="flex items-center gap-2">
                  <CopyButton label="Copy code" value={attempt.userCode} />
                  <Button
                    size="xs"
                    variant="primary"
                    onClick={() => void openExternal(attempt.verificationUri)}
                  >
                    Open GitHub
                  </Button>
                </div>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span role="status" className="text-muted">
                  {attempt.message || "Waiting for authorization…"}
                </span>
                <Button
                  size="xs"
                  variant="secondary"
                  loading={cancelAttemptMut.isPending}
                  onClick={() => cancelAttemptMut.mutate()}
                >
                  Cancel
                </Button>
              </div>
            </>
          ) : attempt.status === "awaiting_confirmation" && attempt.githubAccount ? (
            <div className="space-y-3">
              <p className="text-foreground">
                Confirm connecting GitHub account{" "}
                <strong className="font-mono">@{attempt.githubAccount.login}</strong>
                {attempt.githubAccount.name ? ` (${attempt.githubAccount.name})` : ""} to this Verk
                workspace?
              </p>
              <div className="flex items-center gap-2">
                <Button
                  size="sm"
                  variant="primary"
                  loading={confirmAttemptMut.isPending}
                  onClick={() => confirmAttemptMut.mutate(true)}
                >
                  Confirm @{attempt.githubAccount.login}
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={confirmAttemptMut.isPending}
                  onClick={() => confirmAttemptMut.mutate(false)}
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
              <div className="flex items-center gap-2">
                <Button size="xs" variant="primary" onClick={() => startDeviceMut.mutate()}>
                  Try again
                </Button>
                <Button size="xs" variant="secondary" onClick={() => setAttempt(null)}>
                  Dismiss
                </Button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Disconnect confirmation & post-disconnect GitHub revoke guidance */}
      {disconnectConfirm && (
        <div
          role="alertdialog"
          aria-label="Confirm disconnect GitHub"
          className="space-y-2 rounded-xl border border-danger/30 bg-danger-soft p-4 text-[12px]"
        >
          <p className="font-semibold text-danger-soft-foreground">Disconnect GitHub?</p>
          <p className="text-foreground">
            This clears the shared GitHub token pair across all devices, stops background sync, and
            removes synced private PR cache and links. Your Verk issues, comments, and completed
            activity history stay intact.
          </p>
          <div className="flex items-center gap-2">
            <Button
              size="sm"
              variant="danger"
              loading={disconnectMut.isPending}
              onClick={() => disconnectMut.mutate()}
            >
              Disconnect GitHub
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setDisconnectConfirm(false)}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {disconnectResult && (
        <div role="status" className="space-y-1.5 rounded-lg border border-separator bg-surface p-3 text-[12px]">
          <p className="text-foreground">{disconnectResult.message}</p>
          <button
            type="button"
            className="font-medium text-accent hover:underline"
            onClick={() => void openExternal(disconnectResult.revokeUrl)}
          >
            Revoke or uninstall Verk on GitHub →
          </button>
        </div>
      )}

      {/* Connected Account Summary & Freshness */}
      {conn && conn.state !== "disconnected" && (
        <div className="grid gap-3 rounded-lg border border-separator bg-surface/60 p-3.5 text-[12px] sm:grid-cols-3">
          <div>
            <div className="text-[11px] text-muted">GitHub account</div>
            <div className="mt-0.5 font-mono font-medium text-foreground">@{conn.githubLogin}</div>
            {conn.githubName && <div className="text-[11px] text-muted">{conn.githubName}</div>}
          </div>
          <div>
            <div className="text-[11px] text-muted">Sync freshness</div>
            <div className="mt-0.5 text-foreground">
              {data.syncHealth.lastSuccessAt
                ? `Last sync ${new Date(data.syncHealth.lastSuccessAt).toLocaleString(regionalLocale)}`
                : "Not synced yet"}
            </div>
            {data.syncHealth.nextRunAt && isConnected && (
              <div className="text-[11px] text-muted">
                Next poll {new Date(data.syncHealth.nextRunAt).toLocaleTimeString(regionalLocale)}
              </div>
            )}
          </div>
          <div>
            <div className="text-[11px] text-muted">Activity & quota</div>
            <div className="mt-0.5 text-foreground">
              {data.syncHealth.openPullRequests} open PR(s) · {data.syncHealth.suggestedLinks}{" "}
              suggested link(s)
            </div>
            {data.syncHealth.rateLimitRemaining !== null && (
              <div className="text-[11px] text-muted">
                API quota remaining: {data.syncHealth.rateLimitRemaining}
              </div>
            )}
          </div>
          {conn.lastErrorMessage && (
            <div className="sm:col-span-3 rounded-md border border-danger/30 bg-danger-soft px-3 py-2 text-danger-soft-foreground">
              {conn.lastErrorMessage}
            </div>
          )}
        </div>
      )}

      {/* Installations & Repository Mapping */}
      {isConnected && (
        <div className="space-y-4 border-t border-separator pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold text-foreground">
                Installations & repository access
              </h3>
              <p className="text-[11px] text-muted">
                Choose repositories on GitHub, then map each selected repository to one Verk team.
                Organization installations may require an org admin to approve access.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Button
                size="xs"
                variant="secondary"
                onClick={() => void openExternal(data.installAppUrl)}
              >
                Manage access on GitHub
              </Button>
              <Button
                size="xs"
                variant="secondary"
                loading={refreshInstMut.isPending}
                onClick={() => refreshInstMut.mutate()}
              >
                Refresh access
              </Button>
            </div>
          </div>

          {data.installations.length === 0 ? (
            <div className="rounded-lg border border-separator bg-surface p-3.5 text-[12px] text-muted">
              No accessible GitHub App installations found yet. Install the Verk app on your
              personal account or request organization approval on GitHub, then click{" "}
              <strong>Refresh access</strong>.
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2">
                <label className="text-[12px] text-muted" htmlFor="gh-inst-select">
                  Installation
                </label>
                <select
                  id="gh-inst-select"
                  className="h-8 rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground focus:border-accent focus:outline-none"
                  value={activeInstId}
                  onChange={(e) => {
                    setSelectedInstallationId(e.target.value);
                    setSelectedRepo(null);
                    setMappingPreview(null);
                  }}
                >
                  {data.installations.map((inst) => (
                    <option key={inst.id} value={inst.id}>
                      {inst.accountLogin} ({inst.accountType})
                      {inst.suspendedAt ? " — Suspended" : ""}
                    </option>
                  ))}
                </select>
                <input
                  type="search"
                  aria-label="Search repositories by owner or name"
                  placeholder="Search owner/repo…"
                  className="h-8 flex-1 min-w-44 rounded-md border border-separator bg-field-background px-2.5 text-[12px] text-foreground placeholder:text-muted focus:border-accent focus:outline-none"
                  value={repoSearch}
                  onChange={(e) => setRepoSearch(e.target.value)}
                />
              </div>

              {reposQ.isPending ? (
                <p role="status" className="text-[12px] text-muted">
                  Loading accessible repositories…
                </p>
              ) : (reposQ.data?.repositories ?? []).length === 0 ? (
                <p className="text-[12px] text-muted">
                  No matching repositories found in this installation.
                </p>
              ) : (
                <div className="max-h-52 space-y-1.5 overflow-y-auto pr-1">
                  {(reposQ.data?.repositories ?? []).map((repo) => {
                    const picked = selectedRepo?.githubRepoId === repo.githubRepoId;
                    return (
                      <div
                        key={repo.githubRepoId}
                        className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[12px] ${
                          picked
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
                          <div className="text-[11px] text-muted">
                            Default branch: {repo.defaultBranch}
                          </div>
                        </div>
                        <Button
                          size="xs"
                          variant={picked ? "primary" : "secondary"}
                          onClick={() => {
                            setSelectedRepo(repo);
                            setMappingPreview(null);
                            if (repo.mappedTeamId) setMapTeamId(repo.mappedTeamId);
                            setMapProjectId(repo.mappedProjectId ?? "");
                          }}
                        >
                          {repo.mapped ? "Edit mapping" : "Select"}
                        </Button>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Selected repository mapping & preview */}
              {selectedRepo && (
                <div className="space-y-3 rounded-xl border border-separator bg-overlay p-4 text-[12px]">
                  <div className="font-semibold text-foreground">
                    Map {selectedRepo.fullName}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-3">
                    <label className="block">
                      <span className="text-[11px] text-muted">Team</span>
                      <select
                        className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px] text-foreground"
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
                        className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px] text-foreground"
                        value={mapProjectId}
                        onChange={(e) => {
                          setMapProjectId(e.target.value);
                          setMappingPreview(null);
                        }}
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
                      <span className="text-[11px] text-muted">Initial closed PR range (days)</span>
                      <input
                        type="number"
                        min={1}
                        max={365}
                        className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px] text-foreground"
                        value={mapBackfillDays}
                        onChange={(e) => setMapBackfillDays(Number(e.target.value) || 30)}
                      />
                    </label>
                  </div>

                  {mappingPreview && (
                    <div className="space-y-1 rounded-lg border border-separator bg-surface p-3 text-[11px] text-muted">
                      <div className="font-medium text-foreground">Mapping preview</div>
                      <p>
                        {mappingPreview.fullName} ({mappingPreview.private ? "Private" : "Public"},{" "}
                        default branch <code>{mappingPreview.defaultBranch}</code>) →{" "}
                        <strong>{mappingPreview.teamName}</strong>
                        {mappingPreview.projectName ? ` / ${mappingPreview.projectName}` : ""}.
                      </p>
                      <p>{mappingPreview.initialSyncRange}. Status automation stays OFF during import.</p>
                      {mappingPreview.willReplaceScope && (
                        <p className="text-warning">
                          Changing team/project scope removes derived PR links from the old scope
                          and rebuilds the baseline cleanly.
                        </p>
                      )}
                      <p>{mappingPreview.plaintextDisclosure}</p>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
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
                    <Button
                      size="xs"
                      variant="secondary"
                      onClick={() => {
                        setSelectedRepo(null);
                        setMappingPreview(null);
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Legacy Team.githubRepo suggestions */}
          {data.legacySuggestions.length > 0 && (
            <div className="rounded-lg border border-separator bg-surface/60 p-3 text-[11px] text-muted">
              <strong className="text-foreground">Legacy team repository settings found:</strong>{" "}
              {data.legacySuggestions
                .map((s) => `${s.teamName} (${s.githubRepo})`)
                .join(", ")}
              . Map them above after verifying access; automation remains opt-in.
            </div>
          )}

          {/* Mapped Repositories List */}
          {data.repositories.length > 0 && (
            <div className="space-y-2">
              <h4 className="text-[12px] font-semibold text-foreground">
                Mapped repositories ({data.repositories.length})
              </h4>
              {data.repositories.map((repo) => (
                <div
                  key={repo.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-separator bg-surface/60 px-3 py-2.5 text-[12px]"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono font-medium text-foreground">{repo.fullName}</span>
                      <Badge tone="neutral">{repo.private ? "Private" : "Public"}</Badge>
                      <Badge tone="accent">{repo.teamName}</Badge>
                      {repo.projectName && <Badge tone="neutral">{repo.projectName}</Badge>}
                      {!repo.enabled && (
                        <Badge tone="warning">{repo.pausedReason || "Paused"}</Badge>
                      )}
                      {repo.stale && <Badge tone="warning">Stale</Badge>}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted">
                      Branch: {repo.defaultBranch} ·{" "}
                      {repo.lastSyncAt
                        ? `Synced ${new Date(repo.lastSyncAt).toLocaleString(regionalLocale)}`
                        : "Awaiting baseline sync"}
                    </div>
                    {repo.lastErrorMessage && (
                      <div className="mt-0.5 text-[11px] text-danger">{repo.lastErrorMessage}</div>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5">
                    {repo.ownerTransferPending && (
                      <Button
                        size="xs"
                        variant="primary"
                        disabled={toggleMuteOrConfirmMut.isPending}
                        onClick={() =>
                          toggleMuteOrConfirmMut.mutate({ repo, confirmOwnerTransfer: true })
                        }
                      >
                        Confirm transfer
                      </Button>
                    )}
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={toggleMuteOrConfirmMut.isPending}
                      onClick={() =>
                        toggleMuteOrConfirmMut.mutate({ repo, muted: !repo.muted })
                      }
                    >
                      {repo.muted ? "Unmute" : "Mute"}
                    </Button>
                    <Button
                      size="xs"
                      variant="secondary"
                      disabled={syncNowMut.isPending}
                      onClick={() => syncNowMut.mutate(repo.id)}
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

      {/* Opt-in Team Workflow Automation Rules */}
      {!compactOnboarding && isConnected && effectivePolicy && (
        <div className="space-y-3 border-t border-separator pt-4 text-[12px]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-[13px] font-semibold text-foreground">
                Workflow automation ({team.name})
              </h3>
              <p className="text-[11px] text-muted">
                Every status-changing rule is opt-in and starts disabled. Preview proposed
                transitions against real linked issues before saving.
              </p>
            </div>
            <Badge tone={effectivePolicy.killSwitch ? "danger" : "neutral"}>
              {effectivePolicy.killSwitch ? "Kill switch active" : `Policy v${effectivePolicy.ruleVersion}`}
            </Badge>
          </div>

          <Switch
            checked={effectivePolicy.killSwitch}
            id="gh-policy-kill"
            label="Emergency kill switch"
            description="Immediately pause all automatic GitHub issue status changes for this team."
            onChange={(next) => setPolicyDraft({ ...(policyDraft ?? {}), killSwitch: next })}
          />

          <div className="grid gap-3 rounded-lg border border-separator bg-surface/60 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Switch
                checked={effectivePolicy.enableDevelopmentStarted}
                id="gh-rule-dev"
                label="Draft PR moves Backlog/Todo → In Progress"
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), enableDevelopmentStarted: next })
                }
              />
              <select
                aria-label="Development started workflow status"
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

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator/70 pt-3">
              <Switch
                checked={effectivePolicy.enableReviewReady}
                id="gh-rule-review"
                label="Ready-for-review PR moves issue → In Review"
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), enableReviewReady: next })
                }
              />
              <select
                aria-label="Review ready workflow status"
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

            <div className="flex flex-wrap items-center justify-between gap-2 border-t border-separator/70 pt-3">
              <Switch
                checked={effectivePolicy.enableMergedCompletion}
                id="gh-rule-merged"
                label="Confirmed merge into allowed branch → Done"
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), enableMergedCompletion: next })
                }
              />
              <select
                aria-label="Merged completion workflow status"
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

            <div className="grid gap-3 border-t border-separator/70 pt-3 sm:grid-cols-2">
              <label className="block">
                <span className="text-[11px] text-muted">Multi-PR completion rule</span>
                <select
                  className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px]"
                  value={effectivePolicy.completionMode}
                  onChange={(e) =>
                    setPolicyDraft({ ...(policyDraft ?? {}), completionMode: e.target.value })
                  }
                >
                  <option value="primary_or_single">Primary or single linked PR</option>
                  <option value="all_required">All required linked PRs merged</option>
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] text-muted">
                  Allowed target branches (comma-separated, blank = default branch)
                </span>
                <input
                  type="text"
                  className="mt-1 h-8 w-full rounded-md border border-separator bg-field-background px-2 text-[12px]"
                  placeholder="main"
                  value={effectivePolicy.allowedTargetBranches.join(", ")}
                  onChange={(e) =>
                    setPolicyDraft({
                      ...(policyDraft ?? {}),
                      allowedTargetBranches: e.target.value
                        .split(",")
                        .map((s) => s.trim())
                        .filter(Boolean),
                    })
                  }
                />
              </label>
            </div>

            <div className="flex flex-wrap gap-6 border-t border-separator/70 pt-3">
              <Switch
                checked={effectivePolicy.excludeForks}
                id="gh-exclude-forks"
                label="Exclude fork PRs"
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), excludeForks: next })
                }
              />
              <Switch
                checked={effectivePolicy.excludeBots}
                id="gh-exclude-bots"
                label="Exclude bot authors"
                onChange={(next) =>
                  setPolicyDraft({ ...(policyDraft ?? {}), excludeBots: next })
                }
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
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
              loading={updatePolicyMut.isPending}
              onClick={() => updatePolicyMut.mutate(effectivePolicy)}
            >
              Save policy
            </Button>
          </div>

          {policyPreview && (
            <div className="space-y-2 rounded-lg border border-separator bg-overlay p-3 text-[12px]">
              <div className="font-medium text-foreground">
                Dry-run preview: {policyPreview.wouldApply} of {policyPreview.totalEvaluated} linked
                item(s) would transition
              </div>
              {policyPreview.items.length === 0 ? (
                <p className="text-muted">No linked pull requests to evaluate yet.</p>
              ) : (
                <ul className="space-y-1">
                  {policyPreview.items.slice(0, 15).map((item, idx) => (
                    <li
                      key={`${item.issueId}-${item.pullRequestNumber}-${idx}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-separator/70 bg-surface px-2.5 py-1.5"
                    >
                      <span className="truncate">
                        <strong className="font-mono">{item.issueIdentifier}</strong> (
                        {item.repositoryFullName}#{item.pullRequestNumber})
                      </span>
                      <span className="text-[11px] text-muted">{item.reason}</span>
                      <Badge tone={item.outcome === "would_apply" ? "accent" : "neutral"}>
                        {item.outcome.replaceAll("_", " ")}
                      </Badge>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          {effectivePolicy.recentEffects.length > 0 && (
            <details className="text-[12px]">
              <summary className="cursor-pointer text-muted">
                Recent automation decisions ({effectivePolicy.recentEffects.length})
              </summary>
              <ul className="mt-2 space-y-1">
                {effectivePolicy.recentEffects.slice(0, 10).map((eff) => (
                  <li
                    key={eff.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-separator bg-surface px-2.5 py-1.5 text-[11px]"
                  >
                    <span className="truncate text-foreground">{eff.reason}</span>
                    <Badge tone={eff.outcome === "applied" ? "success" : "neutral"}>
                      {eff.outcome.replaceAll("_", " ")}
                    </Badge>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}

      {/* Phase 5 & 6: Development Dashboard & One-Way Issues Import */}
      {!compactOnboarding && isConnected && data.repositories.length > 0 && (
        <div className="space-y-3 border-t border-separator pt-4 text-[12px]">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="xs"
              variant="secondary"
              onClick={() => setShowDashboard((v) => !v)}
            >
              {showDashboard ? "Hide development dashboard" : "Open development dashboard"}
            </Button>
            <Button size="xs" variant="secondary" onClick={() => setShowImport((v) => !v)}>
              {showImport ? "Hide GitHub Issues import" : "One-way GitHub Issues import"}
            </Button>
          </div>

          {showDashboard && dashboardQ.data && (
            <div className="space-y-3 rounded-lg border border-separator bg-surface/60 p-3.5">
              <div className="grid gap-2 sm:grid-cols-3">
                <div className="rounded-md border border-separator bg-overlay p-2.5">
                  <div className="text-[11px] text-muted">Needs review</div>
                  <div className="mt-0.5 text-[16px] font-semibold text-foreground">
                    {dashboardQ.data.needsReview.length}
                  </div>
                </div>
                <div className="rounded-md border border-separator bg-overlay p-2.5">
                  <div className="text-[11px] text-muted">Failing checks</div>
                  <div className="mt-0.5 text-[16px] font-semibold text-danger">
                    {dashboardQ.data.failingChecks.length}
                  </div>
                </div>
                <div className="rounded-md border border-separator bg-overlay p-2.5">
                  <div className="text-[11px] text-muted">
                    Avg merge time ({dashboardQ.data.windowDays}d sample:{" "}
                    {dashboardQ.data.metrics.measuredMergeTimes})
                  </div>
                  <div className="mt-0.5 text-[16px] font-semibold text-foreground">
                    {dashboardQ.data.metrics.averageMergeTimeHours != null
                      ? `${dashboardQ.data.metrics.averageMergeTimeHours}h`
                      : "Insufficient sample"}
                  </div>
                </div>
              </div>
              <p className="text-[11px] text-muted">{dashboardQ.data.metrics.note}</p>
            </div>
          )}

          {showImport && (
            <div className="space-y-2.5 rounded-lg border border-separator bg-surface/60 p-3.5">
              <div className="font-medium text-foreground">One-way GitHub Issues import</div>
              <p className="text-[11px] text-muted">
                Requires <code>Issues: read</code> permission on your GitHub App registration.
                Pull requests are separated automatically and retries never overwrite local Verk
                edits.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <select
                  aria-label="Repository to import issues from"
                  className="h-8 rounded-md border border-separator bg-field-background px-2 text-[12px]"
                  value={importRepoId || data.repositories[0]?.id || ""}
                  onChange={(e) => {
                    setImportRepoId(e.target.value);
                    setImportPreview(null);
                  }}
                >
                  {data.repositories.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.fullName} ({r.teamName})
                    </option>
                  ))}
                </select>
                <Button
                  size="xs"
                  variant="secondary"
                  loading={importPreviewMut.isPending}
                  onClick={() => importPreviewMut.mutate(importRepoId || data.repositories[0]!.id)}
                >
                  Preview import
                </Button>
                {importPreview && importPreview.toCreate > 0 && (
                  <Button
                    size="xs"
                    variant="primary"
                    loading={importRunMut.isPending}
                    onClick={() => importRunMut.mutate(importPreview.repositoryId)}
                  >
                    Import {importPreview.toCreate} issue(s)
                  </Button>
                )}
              </div>
              {importPreview && (
                <div className="rounded-md border border-separator bg-overlay p-2.5 text-[11px] text-muted">
                  Ready to create <strong>{importPreview.toCreate}</strong> issue(s);{" "}
                  {importPreview.alreadyImported} already imported;{" "}
                  {importPreview.skippedPullRequests} PR(s) excluded.
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}