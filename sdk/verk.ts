/**
 * Verk TypeScript SDK — a zero-runtime-dependency client for the Verk REST API.
 * Copy this file and generated-types.ts into a project; there is nothing to install. See sdk/README.md for
 * usage, and GET /api/openapi on a Verk host for the full machine-readable catalog.
 */

import type { CreateIssueInput, IssueDto, UpdateIssueInput } from "./generated-types";

export type VerkIssue = IssueDto;
export type IssueInput = CreateIssueInput;

export type VerkRequestOptions = {
  /** Cancels this request when the signal aborts. */
  signal?: AbortSignal;
  /** Request timeout in milliseconds. Use 0 to disable the timeout. */
  timeoutMs?: number;
};

export type VerkClientOptions = {
  /** Default request timeout in milliseconds. Defaults to 30 seconds; use 0 to disable. */
  timeoutMs?: number;
};

export class VerkApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
    public readonly currentRevision?: number,
  ) {
    super(message);
  }
}

export class VerkTimeoutError extends Error {
  readonly name = "VerkTimeoutError";

  constructor(public readonly timeoutMs: number) {
    super(`Verk API request timed out after ${timeoutMs}ms`);
  }
}

export class VerkClient {
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(
    baseUrl: string,
    private readonly token: string | null,
    private readonly fetcher: typeof fetch = fetch,
    options: VerkClientOptions = {},
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
    this.timeoutMs = this.validateTimeout(options.timeoutMs ?? 30_000);
  }

  private validateTimeout(timeoutMs: number) {
    if (!Number.isFinite(timeoutMs) || timeoutMs < 0) {
      throw new RangeError("timeoutMs must be a finite, non-negative number");
    }
    return timeoutMs;
  }

  private async request<T>(
    path: string,
    init: RequestInit = {},
    options: VerkRequestOptions = {},
    binary = false,
  ): Promise<T> {
    const timeoutMs = this.validateTimeout(options.timeoutMs ?? this.timeoutMs);
    const controller = new AbortController();
    let timeoutError: VerkTimeoutError | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const abort = () => controller.abort(options.signal?.reason);

    if (options.signal?.aborted) {
      abort();
    } else {
      options.signal?.addEventListener("abort", abort, { once: true });
    }
    if (timeoutMs > 0) {
      timeout = setTimeout(() => {
        timeoutError = new VerkTimeoutError(timeoutMs);
        controller.abort(timeoutError);
      }, timeoutMs);
    }

    try {
      const response = await this.fetcher(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          Accept: binary ? "application/zip" : "application/json",
          ...(this.token === null ? {} : { Authorization: `Bearer ${this.token}` }),
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
        credentials: this.token === null ? "same-origin" : "omit",
        redirect: "error",
        signal: controller.signal,
      });

      if (!response.ok) {
        const error = (await response.json().catch(() => ({}))) as {
          error?: string;
          code?: string;
          details?: unknown;
          currentRevision?: number;
        };

        throw new VerkApiError(
          error.error ?? `Verk API returned ${response.status}`,
          response.status,
          error.code,
          error.details,
          error.currentRevision,
        );
      }
      if (response.status === 204) return undefined as T;

      if (binary) return (await response.arrayBuffer()) as T;
      return (await response.json()) as T;
    } catch (error) {
      throw timeoutError ?? error;
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
    }
  }

  private teamOperation<T>(
    teamId: string,
    path: string,
    method: "GET" | "PUT" | "POST" | "PATCH",
    body: unknown,
    options: VerkRequestOptions,
  ) {
    return this.request<T>(
      "/api/teams/" + encodeURIComponent(teamId) + "/" + path,
      { method, body: body === undefined ? undefined : JSON.stringify(body) },
      options,
    );
  }

  triage(teamId: string, snoozed = false, options: VerkRequestOptions = {}) {
    return this.teamOperation<{ issues: VerkTriageItem[] }>(
      teamId,
      "triage?snoozed=" + snoozed,
      "GET",
      undefined,
      options,
    );
  }

  decideTriage(
    teamId: string,
    issueId: string,
    input: {
      revision: number;
      decision: "accept" | "decline" | "duplicate" | "wake" | "snooze";
      snoozeUntilMs?: number;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.teamOperation<{ ok: boolean; issueId: string; decision: string; revision: number }>(
      teamId,
      "triage/" + encodeURIComponent(issueId),
      "POST",
      input,
      options,
    );
  }

  triagePolicy(teamId: string, options: VerkRequestOptions = {}) {
    return this.teamOperation<{
      policy: VerkTriagePolicy;
      onCall: string | null;
      members: Array<{ userId: string; role: string; name: string | null; email: string }>;
    }>(teamId, "triage/policy", "GET", undefined, options);
  }

  saveTriagePolicy(teamId: string, policy: VerkTriagePolicy, options: VerkRequestOptions = {}) {
    return this.teamOperation<VerkTriagePolicy>(teamId, "triage/policy", "PUT", policy, options);
  }

  cycleCapacity(teamId: string, cycleId: string, options: VerkRequestOptions = {}) {
    return this.teamOperation<VerkCapacity>(
      teamId,
      "cycles/" + encodeURIComponent(cycleId) + "/capacity",
      "GET",
      undefined,
      options,
    );
  }

  saveCycleCapacity(
    teamId: string,
    cycleId: string,
    plan: VerkCapacityInput,
    options: VerkRequestOptions = {},
  ) {
    return this.teamOperation<VerkCapacity>(
      teamId,
      "cycles/" + encodeURIComponent(cycleId) + "/capacity",
      "PUT",
      plan,
      options,
    );
  }

  previewCleanup(teamId: string, policy?: VerkCleanupPolicy, options: VerkRequestOptions = {}) {
    return this.teamOperation<VerkCleanupPreview>(
      teamId,
      "issue-lifecycle",
      policy ? "POST" : "GET",
      policy,
      options,
    );
  }

  saveCleanupPolicy(teamId: string, policy: VerkCleanupPolicy, options: VerkRequestOptions = {}) {
    return this.teamOperation<VerkCleanupPreview>(teamId, "issue-lifecycle", "PUT", policy, options);
  }

  scanReview(teamId: string, reviewId: string, expectedHeadSha: string, options: VerkRequestOptions = {}) {
    return this.teamOperation<{ id: string; replayed: boolean }>(
      teamId,
      "reviews/" + encodeURIComponent(reviewId) + "/scan",
      "POST",
      { expectedHeadSha },
      options,
    );
  }

  delegatedWork(teamId: string, options: VerkRequestOptions = {}) {
    return this.teamOperation<VerkDelegation>(teamId, "agent/runs", "GET", undefined, options);
  }

  setSkillGrant(
    teamId: string,
    input: { version: string } & ({ days: number } | { revokeId: string }),
    options: VerkRequestOptions = {},
  ) {
    return this.teamOperation<{ id: string }>(teamId, "agent/grant", "PUT", input, options);
  }

  queueDeliveryChecklist(
    teamId: string,
    input: { grantId: string; issue: string; revision: number; requestId: string },
    options: VerkRequestOptions = {},
  ) {
    return this.teamOperation<{ id: string; status: "queued" }>(
      teamId,
      "agent/runs",
      "POST",
      input,
      options,
    );
  }

  updateRun(
    teamId: string,
    id: string,
    input:
      | { action: "approve" | "cancel" | "resume"; reason?: string }
      | { action: "reject"; reason: string },
    options: VerkRequestOptions = {},
  ) {
    return this.teamOperation<{ id: string; status: VerkDelegatedRun["status"] }>(
      teamId,
      "agent/runs/" + encodeURIComponent(id),
      "PATCH",
      input,
      options,
    );
  }

  graphql<T>(
    query: string,
    variables: Record<string, unknown> = {},
    options: VerkRequestOptions & { workspaceId?: string } = {},
  ) {
    return this.request<{
      data?: T | null;
      errors?: Array<{ message: string; path?: (string | number)[] }>;
    }>(
      "/api/graphql/linear",
      {
        method: "POST",
        headers: options.workspaceId ? { "X-Verk-Workspace-Id": options.workspaceId } : {},
        body: JSON.stringify({ query, variables }),
      },
      options,
    );
  }

  restoreArchive(
    teamId: string,
    zip: ArrayBuffer,
    previewSha256?: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<VerkRestoreReport>(
      "/api/teams/" + encodeURIComponent(teamId) + "/import/archive",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/zip",
          ...(previewSha256 ? { "X-Verk-Restore-Sha256": previewSha256 } : {}),
        },
        body: zip,
      },
      options,
    );
  }

  simulateAutomation(
    teamId: string,
    input: { issueId: string; trigger: string; conditions?: unknown; actions: Record<string, unknown>[] },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{
      matched: boolean;
      identifier: string;
      preview: unknown;
      actions: Record<string, unknown>[];
    }>(
      "/api/teams/" + encodeURIComponent(teamId) + "/automations/simulate",
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  orderAutomations(teamId: string, ids: string[], options: VerkRequestOptions = {}) {
    return this.request<{ updated: boolean }>(
      "/api/teams/" + encodeURIComponent(teamId) + "/automations/order",
      { method: "PUT", body: JSON.stringify(ids) },
      options,
    );
  }

  listIssues(teamId: string, query: VerkIssueFilters = {}, options: VerkRequestOptions = {}) {
    const params = new URLSearchParams();

    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined) params.set(key, String(value));
    }

    return this.request<{ issues: VerkIssue[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/issues?${params}`,
      {},
      options,
    );
  }

  getIssue(teamId: string, issueId: string, options: VerkRequestOptions = {}) {
    return this.request<{ issue: VerkIssue }>(
      `/api/teams/${encodeURIComponent(teamId)}/issues/${encodeURIComponent(issueId)}`,
      {},
      options,
    ).then(({ issue }) => issue);
  }

  createIssue(teamId: string, input: IssueInput, options: VerkRequestOptions = {}) {
    return this.request<{ issue: VerkIssue }>(
      `/api/teams/${encodeURIComponent(teamId)}/issues`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    ).then(({ issue }) => issue);
  }

  updateIssue(
    teamId: string,
    issueId: string,
    patch: UpdateIssueInput,
    revision: number,
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ issue: VerkIssue }>(
      `/api/teams/${encodeURIComponent(teamId)}/issues/${encodeURIComponent(issueId)}`,
      {
        method: "PATCH",
        headers: { "If-Match": `"${revision}"` },
        body: JSON.stringify(patch),
      },
      options,
    ).then(({ issue }) => issue);
  }

  search(teamId: string, query: string, limit?: number, options: VerkRequestOptions = {}) {
    const params = new URLSearchParams({ q: query });

    if (limit) params.set("limit", String(limit));

    return this.request<{
      results: VerkSearchHit[];
    }>(`/api/teams/${encodeURIComponent(teamId)}/search?${params}`, {}, options);
  }

  // ---- Phases, context packs, and expanded proposals (stage 3/4 operations) -------------

  listPhases(teamId: string, projectId: string, options: VerkRequestOptions = {}) {
    return this.request<{ phases: VerkPhase[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases`,
      {},
      options,
    );
  }

  createPhase(
    teamId: string,
    projectId: string,
    input: {
      name: string;
      goal?: string;
      startDate?: string;
      endDate?: string;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ phase: VerkPhase }>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    ).then(({ phase }) => phase);
  }

  transitionPhase(
    teamId: string,
    projectId: string,
    phaseId: string,
    input: { to: VerkPhaseStatus; reason?: string; override?: boolean },
    options: VerkRequestOptions = {},
  ) {
    return this.request(
      `/api/teams/${encodeURIComponent(teamId)}/phases/${encodeURIComponent(phaseId)}/transition`,
      {
        method: "POST",
        body: JSON.stringify({ action: "transition", ...input }),
      },
      options,
    );
  }

  requestContext(
    teamId: string,
    input: {
      kind: VerkContextTargetKind;
      targetId: string;
      tokenBudget?: number;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<VerkContextPack>(
      `/api/teams/${encodeURIComponent(teamId)}/agent/context`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  getContextSnapshot(teamId: string, snapshotId: string, options: VerkRequestOptions = {}) {
    return this.request<
      VerkContextPack & {
        items: (VerkContextSource & { reason: string; content: string })[];
      }
    >(
      `/api/teams/${encodeURIComponent(teamId)}/agent/context/${encodeURIComponent(snapshotId)}`,
      {},
      options,
    );
  }

  getPhaseReport(teamId: string, _projectId: string, phaseId: string, options: VerkRequestOptions = {}) {
    return this.request<VerkPhaseReport>(
      `/api/teams/${encodeURIComponent(teamId)}/phases/${encodeURIComponent(phaseId)}/evaluate`,
      {},
      options,
    );
  }

  // ---- Knowledge governance ----------------------------------------------------------------

  /** The token is shown once in the response; it is stored hashed server-side. */
  createShareLink(
    workspaceId: string,
    pageId: string,
    input: {
      scope?: "VIEW" | "COMMENT";
      expiresAt?: string;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{
      id: string;
      token: string;
      prefix: string;
      scope: "VIEW" | "COMMENT";
      expiresAt: string | null;
    }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}/share-links`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  revokeShareLink(workspaceId: string, pageId: string, linkId: string, options: VerkRequestOptions = {}) {
    return this.request<void>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}/share-links`,
      { method: "DELETE", body: JSON.stringify({ id: linkId }) },
      options,
    );
  }

  listPhaseTemplates(workspaceId: string, options: VerkRequestOptions = {}) {
    return this.request<{ templates: PhaseTemplate[] }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates`,
      {},
      options,
    );
  }

  createPhaseTemplate(workspaceId: string, input: TemplateInput, options: VerkRequestOptions = {}) {
    return this.request<{ template: PhaseTemplate }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    ).then(({ template }) => template);
  }

  updatePhaseTemplate(
    workspaceId: string,
    templateId: string,
    input: Partial<TemplateInput>,
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ template: PhaseTemplate }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates/${encodeURIComponent(templateId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
      options,
    ).then(({ template }) => template);
  }

  deletePhaseTemplate(workspaceId: string, templateId: string, options: VerkRequestOptions = {}) {
    return this.request<{ deleted: boolean }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates/${encodeURIComponent(templateId)}`,
      { method: "DELETE" },
      options,
    );
  }

  instantiatePhaseTemplate(
    teamId: string,
    projectId: string,
    templateId: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ phaseIds: string[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases/from-template`,
      { method: "POST", body: JSON.stringify({ templateId }) },
      options,
    );
  }

  createProtectedProposal(
    teamId: string,
    input: {
      kind: VerkChangeProposalKind;
      payload: Record<string, unknown>;
      reason?: string;
      baseRevision?: number;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{
      id: string;
      status: "PENDING";
      kind: VerkChangeProposalKind;
      baseRevision: number;
      createdAt: string;
    }>(
      `/api/teams/${encodeURIComponent(teamId)}/proposals`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  listProposals(teamId: string, status?: VerkProposalStatus, options: VerkRequestOptions = {}) {
    const params = new URLSearchParams();
    if (status) params.set("status", status);
    return this.request<{ proposals: IssueProposal[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/proposals?${params}`,
      {},
      options,
    );
  }

  reviewProposal(
    teamId: string,
    proposalId: string,
    decision: "APPROVED" | "REJECTED",
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ id: string; status: "APPLIED" | "FAILED" | "REJECTED"; error?: string | null }>(
      `/api/teams/${encodeURIComponent(teamId)}/proposals/${encodeURIComponent(proposalId)}`,
      { method: "PATCH", body: JSON.stringify({ decision }) },
      options,
    );
  }

  getIssueSchedule(teamId: string, issueId: string, options: VerkRequestOptions = {}) {
    return this.request<IssueSchedule>(
      `/api/teams/${encodeURIComponent(teamId)}/issues/${encodeURIComponent(issueId)}/schedule`,
      {},
      options,
    );
  }

  updateIssueSchedule(
    teamId: string,
    issueId: string,
    input: ScheduleAction,
    options: VerkRequestOptions = {},
  ) {
    return this.request<IssueSchedule>(
      `/api/teams/${encodeURIComponent(teamId)}/issues/${encodeURIComponent(issueId)}/schedule`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  applyPhaseTemplate(
    teamId: string,
    projectId: string,
    input: { templateId: string },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{
      templateId: string;
      phaseIds: string[];
      phases: Pick<VerkPhase, "id" | "name" | "goal" | "status" | "position" | "slug">[];
    }>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases/from-template`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  previewCsv(teamId: string, input: CsvSource, options: VerkRequestOptions = {}) {
    return this.request<CsvPreview>(
      `/api/teams/${encodeURIComponent(teamId)}/import/csv/preview`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  importCsv(teamId: string, input: CsvSource, options: VerkRequestOptions = {}) {
    return this.request<
      CsvPreview | { runId: string; created: number; skipped: number; checkpointId: string }
    >(
      `/api/teams/${encodeURIComponent(teamId)}/import/csv`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  listImportRuns(teamId: string, options: VerkRequestOptions = {}) {
    return this.request<{
      runs: Array<{
        id: string;
        source: string;
        stage: string;
        status: string;
        counts: Record<string, number> | null;
        error: string | null;
      }>;
    }>(`/api/teams/${encodeURIComponent(teamId)}/import/runs`, {}, options);
  }

  startLinearImport(
    teamId: string,
    input: { sourceTeamId: string; apiKey: string },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ id: string }>(
      `/api/teams/${encodeURIComponent(teamId)}/import/runs`,
      { method: "POST", body: JSON.stringify({ ...input, source: "linear" }) },
      options,
    );
  }

  controlLinearImport(
    teamId: string,
    runId: string,
    action: "pause" | "resume" | "cancel" | "retry",
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ ok: boolean }>(
      `/api/teams/${encodeURIComponent(teamId)}/import/runs/${encodeURIComponent(runId)}/control`,
      { method: "POST", body: JSON.stringify({ action }) },
      options,
    );
  }

  startTeamExport(teamId: string, options: VerkRequestOptions = {}) {
    return this.request<{ runId: string; jobId: string; expiresAt: string }>(
      `/api/teams/${encodeURIComponent(teamId)}/export/linear`,
      { method: "POST" },
      options,
    );
  }

  listTeamExports(teamId: string, options: VerkRequestOptions = {}) {
    return this.request<{ exports: TeamExport[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/export/linear`,
      {},
      options,
    );
  }

  downloadTeamExport(teamId: string, runId: string, options: VerkRequestOptions = {}) {
    return this.request<ArrayBuffer>(
      `/api/teams/${encodeURIComponent(teamId)}/export/linear/${encodeURIComponent(runId)}`,
      {},
      options,
      true,
    );
  }

  listCustomers(teamId: string, options: VerkRequestOptions = {}) {
    return this.request<{ customers: CustomerSummary[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/customers`,
      {},
      options,
    );
  }

  getCustomer(teamId: string, customerId: string, options: VerkRequestOptions = {}) {
    return this.request<{
      customer: CustomerSummary & {
        revision: number;
        contacts: CustomerContact[];
        requests: CustomerRequest[];
      };
    }>(`/api/teams/${encodeURIComponent(teamId)}/customers/${encodeURIComponent(customerId)}`, {}, options);
  }

  listCustomerContacts(teamId: string, customerId: string, options: VerkRequestOptions = {}) {
    return this.request<{ contacts: CustomerContact[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/customers/${encodeURIComponent(customerId)}/contacts`,
      {},
      options,
    );
  }

  getCustomerRequest(
    teamId: string,
    customerId: string,
    requestId: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<CustomerRequest & { updates: CustomerUpdate[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/customers/${encodeURIComponent(customerId)}/requests/${encodeURIComponent(requestId)}`,
      {},
      options,
    );
  }

  listCustomerRequestUpdates(
    teamId: string,
    customerId: string,
    requestId: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ updates: CustomerUpdate[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/customers/${encodeURIComponent(customerId)}/requests/${encodeURIComponent(requestId)}/updates`,
      {},
      options,
    );
  }

  updateCustomerRequest(
    teamId: string,
    customerId: string,
    requestId: string,
    input: { updateBody?: string; published?: boolean; status?: string; body?: string },
    revision: number,
    options: VerkRequestOptions = {},
  ) {
    return this.request<CustomerRequest & { updates: CustomerUpdate[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/customers/${encodeURIComponent(customerId)}/requests/${encodeURIComponent(requestId)}`,
      { method: "PATCH", headers: { "If-Match": `"${revision}"` }, body: JSON.stringify(input) },
      options,
    );
  }

  archiveCustomerRequest(
    teamId: string,
    customerId: string,
    requestId: string,
    revision: number,
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ id: string; archivedAt: string; revision: number }>(
      `/api/teams/${encodeURIComponent(teamId)}/customers/${encodeURIComponent(customerId)}/requests/${encodeURIComponent(requestId)}`,
      { method: "DELETE", headers: { "If-Match": `"${revision}"` } },
      options,
    );
  }

  getIsolatedRunPolicy(teamId: string, options: VerkRequestOptions = {}) {
    return this.request<IsolatedRunPolicy>(
      `/api/teams/${encodeURIComponent(teamId)}/agents/isolated/policy`,
      { method: "GET" },
      options,
    );
  }

  updateIsolatedRunPolicy(
    teamId: string,
    input: Partial<Omit<IsolatedRunPolicy, "workspaceId" | "updatedAt">>,
    options: VerkRequestOptions = {},
  ) {
    return this.request<IsolatedRunPolicy & { canceledActiveRuns?: number }>(
      `/api/teams/${encodeURIComponent(teamId)}/agents/isolated/policy`,
      { method: "PUT", body: JSON.stringify(input) },
      options,
    );
  }

  listIsolatedRuns(teamId: string, options: VerkRequestOptions = {}) {
    return this.request<{ runs: IsolatedCodingRun[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/agents/isolated/runs`,
      { method: "GET" },
      options,
    );
  }

  createIsolatedRun(
    teamId: string,
    input: {
      issueId: string;
      repository: string;
      baseBranch?: string;
      workingBranch: string;
      budgetCents?: number;
      maxDurationSeconds?: number;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<IsolatedCodingRun & { taskToken: string }>(
      `/api/teams/${encodeURIComponent(teamId)}/agents/isolated/runs`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  submitIsolatedRunValidation(
    teamId: string,
    runId: string,
    input: {
      baseSha: string;
      headSha: string;
      diffText: string;
      validationPassed: boolean;
      validationLog?: string;
      spentCents?: number;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{
      id: string;
      status: string;
      validationPassed: boolean;
      reviewId: string | null;
      spentCents: number;
    }>(
      `/api/teams/${encodeURIComponent(teamId)}/agents/isolated/runs/${encodeURIComponent(runId)}/validate`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  decideIsolatedRun(
    teamId: string,
    runId: string,
    input: { decision: "approve" | "reject"; reason?: string },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{
      id: string;
      status: string;
      reviewId: string | null;
      decisionById: string;
      decidedAt: string;
    }>(
      `/api/teams/${encodeURIComponent(teamId)}/agents/isolated/runs/${encodeURIComponent(runId)}/decide`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  cancelIsolatedRun(
    teamId: string,
    runId: string,
    reason?: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ id: string; status: string }>(
      `/api/teams/${encodeURIComponent(teamId)}/agents/isolated/runs/${encodeURIComponent(runId)}/cancel`,
      { method: "POST", body: JSON.stringify({ reason }) },
      options,
    );
  }

  updateDocumentLinks(
    teamId: string,
    docId: string,
    revision: number,
    change:
      | { action: "move"; parent: string | null }
      | { action: "embed" | "remove"; target: string },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ document: VerkDocumentRevision }>(
      `/api/teams/${encodeURIComponent(teamId)}/documents/${encodeURIComponent(docId)}/links`,
      {
        method: "PATCH",
        headers: { "If-Match": `"${revision}"` },
        body: JSON.stringify(change),
      },
      options,
    );
  }

  listReleaseDeployments(
    teamId: string,
    releaseId: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ deployments: VerkDeployment[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/releases/${encodeURIComponent(releaseId)}/deployments`,
      { method: "GET" },
      options,
    );
  }

  recordReleaseDeployment(
    teamId: string,
    releaseId: string,
    input: {
      deliveryId: string;
      sequence: number;
      commitSha: string;
      stageId: string;
      status: VerkDeploymentStatus;
      revision: number;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<VerkDeploymentReceipt>(
      `/api/teams/${encodeURIComponent(teamId)}/releases/${encodeURIComponent(releaseId)}/deployments`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  getTeamAccessPolicy(teamId: string, options: VerkRequestOptions = {}) {
    return this.request<VerkTeamAccess>(
      `/api/teams/${encodeURIComponent(teamId)}/access-policy`,
      { method: "GET" },
      options,
    );
  }

  updateTeamAccessPolicy(
    teamId: string,
    input: {
      revision: number;
      parentId: string | null;
      allowedDomains: string[];
      delegates: string[];
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<VerkTeamAccess>(
      `/api/teams/${encodeURIComponent(teamId)}/access-policy`,
      { method: "PUT", body: JSON.stringify(input) },
      options,
    );
  }

  getCustomerDemand(
    teamId: string,
    query: { tier?: string; status?: string; priority?: string; projectId?: string } = {},
    options: VerkRequestOptions = {},
  ) {
    const qs = new URLSearchParams();
    if (query.tier) qs.set("tier", query.tier);
    if (query.status) qs.set("status", query.status);
    if (query.priority) qs.set("priority", query.priority);
    if (query.projectId) qs.set("projectId", query.projectId);
    const suffix = qs.toString() ? `?${qs.toString()}` : "";
    return this.request<VerkCustomerDemand>(
      `/api/teams/${encodeURIComponent(teamId)}/customer-demand${suffix}`,
      { method: "GET" },
      options,
    );
  }
}

export type VerkSearchHit = {
  id: string;
  kind: string;
  resourceId: string;
  issueId: string | null;
  issueNumber: number | null;
  identifier: string | null;
  title: string;
  snippet: string;
  approximate: boolean;
  archivedAt: string | null;
};

export type VerkPhaseReport = {
  phaseId: string;
  ready: boolean;
  total: number;
  satisfied: number;
  blocking: Array<{ id: string; type: string; label: string }>;
};

export type VerkDocumentRevision = {
  id: string;
  title: string;
  body: string;
  revision: number;
  lifecycle: string;
  updatedAt: string;
};

export type VerkDeploymentStatus = "started" | "failed" | "succeeded" | "rollback";

export type VerkDeployment = {
  id: string;
  deliveryId: string;
  sequence: number;
  commitSha: string;
  stage: string;
  status: VerkDeploymentStatus;
  actorId: string | null;
  applied: boolean;
  createdAt: string;
};

export type VerkDeploymentReceipt =
  | { id: string; replayed: true; applied: boolean }
  | (Pick<VerkDeployment, "id" | "commitSha" | "status" | "sequence" | "applied"> & {
      replayed?: false;
      releaseId: string;
      stageId: string;
    });

export type VerkTeamAccess =
  | { canInvite: boolean }
  | {
      canInvite: true;
      revision: number;
      parentId: string | null;
      allowedDomains: string[];
      delegates: string[];
      members: Array<{ id: string; name: string }>;
    };

export type VerkCustomerDemand = {
  arr: number;
  requests: number;
  customers: number;
  rows: Array<{ id: string; name: string; tier: string; arr: number; requests: number }>;
};

export type IsolatedRunPolicy = {
  workspaceId: string;
  emergencyDisabled: boolean;
  allowlistedRepos: string[];
  protectedBranches: string[];
  maxDurationSeconds: number;
  maxBudgetCents: number;
  networkEgress: "none" | "loopback" | "allowlist";
  updatedAt: string;
};

export type IsolatedCodingRun = {
  id: string;
  issueId: string;
  actorId?: string | null;
  own?: boolean;
  repository: string;
  baseBranch: string;
  workingBranch: string;
  status: string;
  budgetCents: number;
  spentCents: number;
  maxDurationSeconds: number;
  baseSha?: string | null;
  headSha?: string | null;
  validationPassed?: boolean;
  validationLog?: string;
  reviewId?: string | null;
  decisionById?: string | null;
  decisionReason?: string | null;
  leaseExpiresAt: string;
  createdAt: string;
};

export type VerkPhaseStatus = "PLANNED" | "ACTIVE" | "COMPLETED" | "CANCELLED";

export type VerkPhase = {
  id: string;
  projectId: string;
  name: string;
  slug: string;
  goal: string;
  status: VerkPhaseStatus;
  position: number;
  revision: number;
  startDate: string | null;
  endDate: string | null;
  requirementStats: { total: number; satisfied: number };
  issueCount: number;
};

export type VerkContextTargetKind = "issue" | "team" | "project" | "cycle";

export type VerkContextSource = {
  rank: number;
  sourceType: string;
  sourceId: string;
  revision: string | null;
  contentHash: string | null;
  tokenEstimate: number;
  elided: boolean;
};

export type VerkContextPack = {
  id: string;
  kind: VerkContextTargetKind;
  targetId: string;
  contentHash: string;
  tokenEstimate: number;
  tokenBudget: number;
  markdown: string;
  createdAt: string;
  manifest: { kind: VerkContextTargetKind; targetId: string; items: VerkContextSource[] };
};

export type VerkIssueFilters = {
  limit?: number;
  offset?: number;
  search?: string;
  status?: string;
  priority?: string;
  workflowStatusId?: string;
  titleContains?: string;
  titleEquals?: string;
  projectId?: string;
  cycleId?: string;
  assigneeId?: string;
  parentId?: string;
  rootsOnly?: boolean;
  includeArchived?: boolean;
};

export type VerkRestoreReport = {
  applied: boolean;
  replayed?: boolean;
  sha256: string;
  issues: number;
  projects: number;
  cycles: number;
  labels: number;
  comments: number;
  relations: number;
  documents: number;
  attachments: number;
  externalAttachmentsSkipped: number;
  unresolvedReferences: number;
};

export type VerkChangeProposalKind = "issue.update" | "project.update" | "document.update";

export type IssueProposal = {
  id: string;
  kind: VerkChangeProposalKind;
  status: VerkProposalStatus;
  own: boolean;
  target?: { identifier: string; title: string; revision: number };
  issue?: { identifier: string; title: string; revision: number };
  payload: Record<string, unknown>;
  reason: string | null;
  baseRevision: number;
  lastError: string | null;
  createdAt: string;
};

export type VerkProposalStatus = "PENDING" | "APPROVED" | "REJECTED" | "APPLIED" | "FAILED";

export type IssueSchedule = {
  issueId: string;
  reminders: { id: string; note: string; remindAt: string; revision: number }[];
  canRepeat: boolean;
  repeat: null | {
    id: string;
    revision: number;
    userId: string;
    frequency: Frequency;
    every: number;
    nextAt: string;
    endsAt: string | null;
    timeZone: string;
    paused: boolean;
    canManage: boolean;
  };
};
type Frequency = "DAILY" | "WEEKLY" | "MONTHLY" | "YEARLY";
export type ScheduleAction =
  | { action: "remind"; at: string; note?: string }
  | { action: "reschedule"; id: string; revision: number; at: string }
  | { action: "cancel"; id: string }
  | {
      action: "repeat";
      at: string;
      frequency: Frequency;
      every: number;
      timeZone: string;
      endsAt?: string | null;
    }
  | { action: "pause" | "resume" | "stop"; id: string; revision: number };
export type CsvSource = {
  csv: string;
  mapping?: {
    title: string;
    status?: string;
    description?: string;
    priority?: string;
    sourceId?: string;
  };
};
export type CsvPreview = {
  ready: boolean;
  totalRows: number;
  validRows: number;
  headers: string[];
  errors: { row: number; field: string; message: string; code: string }[];
};
export type CustomerSummary = {
  id: string;
  name: string;
  domain: string;
  tier: string;
  arr: number;
  status: string;
};
export type CustomerContact = { id: string; name: string; email: string };
export type CustomerRequest = {
  id: string;
  customerId: string;
  body: string;
  status: string;
  revision: number;
  archivedAt: string | null;
};
export type CustomerUpdate = { id: string; body: string; published: boolean; createdAt: string };

export type TemplateInput = {
  name: string;
  description?: string;
  phases: Array<{ name: string; goal?: string }>;
};
export type PhaseTemplate = {
  id: string;
  name: string;
  description: string;
  phases: Array<{ name: string; goal: string }>;
  createdById: string;
  createdAt: string;
  updatedAt: string;
};
export type TeamExport = {
  id: string;
  status: string;
  createdAt: string;
  expiresAt: string;
  size: number | null;
  sha256: string | null;
};

export type VerkTriageItem = {
  id: string;
  number: number;
  identifier: string;
  title: string;
  status: string;
  priority: string;
  revision: number;
  triageAt: string;
  createdAt: string;
  escalatedAt: string | null;
  assigneeId: string | null;
};
export type VerkTriagePolicy = {
  revision: number;
  rotation: string[];
  holidays: string[];
  slaHours: number | null;
  required: Array<"priority" | "project" | "assignee" | "estimate" | "description" | "label" | "dueDate">;
};
export type VerkCleanupPolicy = { revision: number; closeDays: number | null; archiveDays: number | null };
export type VerkCleanupPreview = {
  policy: VerkCleanupPolicy;
  more: boolean;
  items: Array<{ identifier: string; title: string; action: "Archive" | "Cancel" }>;
};
export type VerkCapacityInput = {
  version: number;
  exceptionDates: string[];
  skipWeeks: number;
  members: Array<{ userId: string; points: number; daysOff: number }>;
};
export type VerkCapacity = Omit<VerkCapacityInput, "members"> & {
  id: string;
  timezone: string;
  closed: boolean;
  workingDays: number;
  capacity: number;
  members: Array<{ userId: string; name: string; points: number | null; daysOff: number }>;
  series: Array<{
    date: string;
    working: boolean;
    remaining: number | null;
    scope: number | null;
    unestimated: number | null;
    ideal: number | null;
  }>;
};
export type VerkDelegation = {
  skill: string;
  version: string;
  scopes: string[];
  enabled: boolean;
  canManage: boolean;
  grant: { id: string; expiresAt: string } | null;
  runs: VerkDelegatedRun[];
};
export type VerkDelegatedRun = {
  id: string;
  actorId: string | null;
  reviewerId: string | null;
  own: boolean;
  reason: string | null;
  issueId: string;
  identifier: string;
  revision: number;
  createdAt: string;
  status: "queued" | "awaiting_approval" | "rejected" | "canceled" | "published";
  evidence: {
    skill: string;
    version: string;
    revision: number;
    requestId?: string;
    append?: string;
    provider: string;
    model: string;
  };
  validation: string;
  spentCents: number;
  budgetCents: number;
};
