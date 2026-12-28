import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ScmProvidersPanel, type ScmStatusResponse } from "./ScmProvidersPanel";
import { IssueDevelopmentPanel, type IssueDevelopmentData } from "./IssueDevelopmentPanel";
import { ToastProvider } from "./Toast";
import type { Team } from "../lib/api";

const TEAM: Team = {
  id: "team_1",
  name: "Platform",
  slug: "platform",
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

function emptyScmStatus(
  provider: "gitlab" | "bitbucket" | "azure_devops",
  configured: boolean,
): ScmStatusResponse {
  return {
    provider,
    displayName:
      provider === "gitlab"
        ? "GitLab"
        : provider === "bitbucket"
          ? "Bitbucket"
          : "Azure DevOps",
    changeRequestLabel: provider === "gitlab" ? "Merge Request" : "Pull Request",
    configured,
    supportsDeviceFlow: provider !== "bitbucket",
    defaultInstanceUrl:
      provider === "gitlab"
        ? "https://gitlab.com"
        : provider === "bitbucket"
          ? "https://bitbucket.org"
          : "https://dev.azure.com",
    revokeUrl: "https://example.com/revoke",
    connection: null,
    repositories: [],
    syncHealth: {
      lastSuccessAt: null,
      nextRunAt: null,
      rateLimitRemaining: null,
      openChangeRequests: 0,
      suggestedLinks: 0,
      stale: false,
    },
    legacySuggestions: [],
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

it("switches across GitHub, GitLab, Bitbucket, and Azure DevOps tabs and starts Azure DevOps device flow", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith("/integrations/github")) {
        return Promise.resolve(
          jsonResp({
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
          }),
        );
      }
      if (url.endsWith("/integrations/scm/gitlab")) {
        return Promise.resolve(jsonResp(emptyScmStatus("gitlab", false)));
      }
      if (url.endsWith("/integrations/scm/bitbucket")) {
        return Promise.resolve(jsonResp(emptyScmStatus("bitbucket", false)));
      }
      if (url.endsWith("/integrations/scm/azure_devops")) {
        return Promise.resolve(jsonResp(emptyScmStatus("azure_devops", true)));
      }
      if (url.endsWith("/integrations/scm/azure_devops/attempts") && init?.method === "POST") {
        return Promise.resolve(
          jsonResp({
            attemptId: "scm_ado_1",
            provider: "azure_devops",
            authMode: "device_code",
            status: "pending",
            authorizeUrl: "https://microsoft.com/devicelogin",
            userCode: "ADO9-8765",
            verificationUri: "https://microsoft.com/devicelogin",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
            intervalSecs: 60,
            nextPollInSecs: 60,
            account: null,
            message: "Enter this code on Azure DevOps in your browser.",
          }),
        );
      }
      return Promise.resolve(jsonResp({ teams: [], projects: [], statuses: [] }));
    }),
  );

  render(wrap(<ScmProvidersPanel team={TEAM} />));

  // Switch to GitLab
  fireEvent.click(screen.getByRole("tab", { name: "GitLab" }));
  await screen.findByText(/VERK_GITLAB_CLIENT_ID/);

  // Switch to Bitbucket
  fireEvent.click(screen.getByRole("tab", { name: "Bitbucket" }));
  await screen.findByText(/VERK_BITBUCKET_CLIENT_ID/);

  // Switch to Azure DevOps, fill org name, start device code flow
  fireEvent.click(screen.getByRole("tab", { name: "Azure DevOps" }));
  const orgInput = await screen.findByPlaceholderText("my-organization");
  fireEvent.change(orgInput, { target: { value: "acmeorg" } });
  fireEvent.click(screen.getByRole("button", { name: "Connect Azure DevOps" }));

  await screen.findByText("ADO9-8765");
});

it("renders unified multi-provider Development cards (GitLab MR + Bitbucket PR + Azure DevOps PR) and unlinks via SCM endpoint", async () => {
  const baseCard = {
    repositoryId: "repo_1",
    privateRepo: true,
    state: "open",
    draft: false,
    headRef: "feat/VRK-1",
    headSha: "sha1",
    baseRef: "main",
    isFork: false,
    authorLogin: "dev",
    authorType: "User",
    merged: false,
    mergedAt: null,
    providerUpdatedAt: new Date().toISOString(),
    reviewSummaryState: "approved",
    reviewApprovedCount: 1,
    reviewChangesRequestedCount: 0,
    reviewStale: false,
    checkSummaryState: "passing",
    checkTotalCount: 1,
    checkPassingCount: 1,
    checkFailingCount: 0,
    checkPendingCount: 0,
    checksStale: false,
    checks: [],
    reviews: [],
    provenance: "auto_branch",
    status: "confirmed",
    isPrimary: false,
    isRequired: false,
    lastSyncedAt: new Date().toISOString(),
  };

  let devData: IssueDevelopmentData = {
    issueId: "iss_1",
    issueIdentifier: "VRK-1",
    suggestedBranch: "feat/VRK-1-multi",
    automationOptedOut: false,
    connected: true,
    connectionState: "disconnected",
    connectedProviders: ["gitlab", "bitbucket", "azure_devops"],
    mappedRepositories: [],
    linkedPullRequests: [
      {
        ...baseCard,
        provider: "gitlab",
        referenceId: "scm_ref_gl",
        pullRequestId: "cr_gl",
        repositoryFullName: "acme/core-api",
        number: 12,
        title: "GitLab MR title",
        htmlUrl: "https://gitlab.com/acme/core-api/-/merge_requests/12",
      },
      {
        ...baseCard,
        provider: "bitbucket",
        referenceId: "scm_ref_bb",
        pullRequestId: "cr_bb",
        repositoryFullName: "acme-ws/verk-bb",
        number: 7,
        title: "Bitbucket PR title",
        htmlUrl: "https://bitbucket.org/acme-ws/verk-bb/pull-requests/7",
      },
      {
        ...baseCard,
        provider: "azure_devops",
        referenceId: "scm_ref_ado",
        pullRequestId: "cr_ado",
        repositoryFullName: "acmeorg/MainProj/verk-ado",
        number: 305,
        title: "Azure DevOps PR title",
        htmlUrl: "https://dev.azure.com/acmeorg/MainProj/_git/verk-ado/pullrequest/305",
      },
    ],
    suggestedPullRequests: [],
    deliverySignals: [],
    lastSyncAt: new Date().toISOString(),
    stale: false,
  };

  vi.stubGlobal(
    "fetch",
    vi.fn().mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith("/development/scm/references/scm_ref_gl") && init?.method === "DELETE") {
        devData = {
          ...devData,
          linkedPullRequests: devData.linkedPullRequests.filter(
            (p) => p.referenceId !== "scm_ref_gl",
          ),
        };
        return Promise.resolve(jsonResp(devData));
      }
      return Promise.resolve(jsonResp(devData));
    }),
  );

  render(wrap(<IssueDevelopmentPanel team={TEAM} issueId="iss_1" editable />));

  await screen.findByText("GitLab MR title");
  expect(screen.getByText("Bitbucket PR title")).toBeInTheDocument();
  expect(screen.getByText("Azure DevOps PR title")).toBeInTheDocument();
  expect(screen.getByText("acme/core-api!12")).toBeInTheDocument();
  expect(screen.getByText("acme-ws/verk-bb#7")).toBeInTheDocument();
  expect(screen.getByText("acmeorg/MainProj/verk-ado#305")).toBeInTheDocument();

  const unlinkButtons = screen.getAllByRole("button", { name: "Unlink" });
  fireEvent.click(unlinkButtons[0]!);
  await waitFor(() => {
    expect(screen.queryByText("GitLab MR title")).not.toBeInTheDocument();
  });
});