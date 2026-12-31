import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { GitHubIntegrationPanel, type GitHubStatusResponse } from "./GitHubIntegrationPanel";
import { IssueDevelopmentPanel, type IssueDevelopmentData } from "./IssueDevelopmentPanel";
import { ToastProvider } from "./Toast";
import type { Team } from "../lib/api";

const TEAM: Team = {
  id: "team_1",
  name: "Verk Core",
  slug: "verk-core",
  key: "VRK",
  workspaceId: "ws_1",
  role: "OWNER",
  triageEnabled: true,
  cyclesEnabled: true,
  estimateScale: "fibonacci",
};

function wrap(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={qc}>
      <ToastProvider>{ui}</ToastProvider>
    </QueryClientProvider>
  );
}

function jsonResp(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("renders cleanly when GitHub App registration is not configured and supports Skip", async () => {
  const onSkip = vi.fn();
  const status: GitHubStatusResponse = {
    configured: false,
    appSlug: "verk-desktop",
    installAppUrl: "https://github.com/apps/verk-desktop/installations/new",
    manageAccessUrl: "https://github.com/settings/installations",
    revokeUrl: "https://github.com/settings/connections/applications",
    connection: null,
    installations: [],
    repositories: [],
    syncHealth: {
      lastSuccessAt: null,
      nextRunAt: null,
      rateLimitRemaining: null,
      rateLimitResetAt: null,
      openPullRequests: 0,
      suggestedLinks: 0,
      stale: false,
    },
    legacySuggestions: [],
  };

  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation(() => Promise.resolve(jsonResp(status))),
  );

  render(
    wrap(
      <GitHubIntegrationPanel
        team={TEAM}
        compactOnboarding
        onSkipOnboarding={onSkip}
      />,
    ),
  );

  await screen.findByText(/connect coding agents in MCP Hub/i);
  expect(screen.queryByText(/VERK_GITHUB_APP_CLIENT_ID/)).toBeNull();
  expect(screen.getByRole("button", { name: "Connect GitHub" })).toBeDisabled();
  fireEvent.click(screen.getByRole("button", { name: "Skip for now" }));
  expect(onSkip).toHaveBeenCalledOnce();
});

it("runs device code connect flow and displays user code with permission disclosure", async () => {
  const status: GitHubStatusResponse = {
    configured: true,
    appSlug: "verk-desktop",
    installAppUrl: "https://github.com/apps/verk-desktop/installations/new",
    manageAccessUrl: "https://github.com/settings/installations",
    revokeUrl: "https://github.com/settings/connections/applications",
    connection: null,
    installations: [],
    repositories: [],
    syncHealth: {
      lastSuccessAt: null,
      nextRunAt: null,
      rateLimitRemaining: null,
      rateLimitResetAt: null,
      openPullRequests: 0,
      suggestedLinks: 0,
      stale: false,
    },
    legacySuggestions: [],
  };

  const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    if (url.endsWith("/integrations/github") && (!init?.method || init.method === "GET")) {
      return Promise.resolve(jsonResp(status));
    }
    if (url.endsWith("/integrations/github/attempts") && init?.method === "POST") {
      return Promise.resolve(
        jsonResp({
          attemptId: "ghdev_1",
          userCode: "ABCD-1234",
          verificationUri: "https://github.com/login/device",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          intervalSecs: 60,
        }),
      );
    }
    if (url.includes("/api/teams")) {
      return Promise.resolve(jsonResp({ teams: [{ id: "team_1", name: "Verk Core", key: "VRK" }] }));
    }
    if (url.includes("/projects")) return Promise.resolve(jsonResp({ projects: [] }));
    if (url.includes("/workflow")) return Promise.resolve(jsonResp({ statuses: [] }));
    return Promise.resolve(jsonResp({}));
  });
  vi.stubGlobal("fetch", fetchMock);

  render(wrap(<GitHubIntegrationPanel team={TEAM} />));

  await screen.findByText(/Read-only repository permissions/i);
  fireEvent.click(screen.getByRole("button", { name: "Connect GitHub" }));

  await screen.findByText("ABCD-1234");
  expect(screen.getByRole("button", { name: "Open GitHub" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Cancel" })).toBeInTheDocument();
});

it("displays issue Development panel with suggested branch, PR review/check badges, and manual link", async () => {
  const devData: IssueDevelopmentData = {
    issueId: "iss_1",
    issueIdentifier: "VRK-142",
    suggestedBranch: "feat/VRK-142-login",
    automationOptedOut: false,
    connected: true,
    connectionState: "connected",
    mappedRepositories: [
      { id: "repo_1", fullName: "acme/verk", private: true, defaultBranch: "main" },
    ],
    linkedPullRequests: [
      {
        referenceId: "ref_1",
        pullRequestId: "pr_1",
        repositoryId: "repo_1",
        repositoryFullName: "acme/verk",
        privateRepo: true,
        number: 284,
        title: "Fix login flow",
        htmlUrl: "https://github.com/acme/verk/pull/284",
        state: "open",
        draft: false,
        headRef: "feat/VRK-142-login",
        headSha: "abc1234",
        baseRef: "main",
        isFork: false,
        authorLogin: "octodev",
        authorType: "User",
        merged: false,
        mergedAt: null,
        providerUpdatedAt: new Date().toISOString(),
        reviewSummaryState: "approved",
        reviewApprovedCount: 1,
        reviewChangesRequestedCount: 0,
        reviewStale: false,
        checkSummaryState: "failing",
        checkTotalCount: 2,
        checkPassingCount: 1,
        checkFailingCount: 1,
        checkPendingCount: 0,
        checksStale: false,
        checks: [{ name: "cargo test", kind: "check_run", status: "failing", conclusion: "failure" }],
        reviews: [],
        provenance: "auto_branch",
        status: "confirmed",
        isPrimary: true,
        isRequired: false,
        lastSyncedAt: new Date().toISOString(),
      },
    ],
    suggestedPullRequests: [],
    deliverySignals: [],
    lastSyncAt: new Date().toISOString(),
    stale: false,
  };

  let unlinked = false;
  const fetchMock = vi.fn().mockImplementation((url: string, init?: RequestInit) => {
    if (url.endsWith("/development/references/ref_1") && init?.method === "DELETE") {
      unlinked = true;
      return Promise.resolve(jsonResp({ ...devData, linkedPullRequests: [] }));
    }
    return Promise.resolve(jsonResp(unlinked ? { ...devData, linkedPullRequests: [] } : devData));
  });
  vi.stubGlobal("fetch", fetchMock);

  render(wrap(<IssueDevelopmentPanel team={TEAM} issueId="iss_1" editable />));

  await screen.findByText("feat/VRK-142-login");
  expect(screen.getByText("Fix login flow")).toBeInTheDocument();
  expect(screen.getByText("Approved")).toBeInTheDocument();
  expect(screen.getByText("Checks failing (1/2)")).toBeInTheDocument();

  fireEvent.click(screen.getByRole("button", { name: "Unlink" }));
  await waitFor(() => {
    expect(screen.queryByText("Fix login flow")).not.toBeInTheDocument();
  });
});