/**
 * Verk TypeScript SDK — a single-file, zero-dependency client for the Verk REST API.
 * Copy this file into a project; there is nothing to install. See sdk/README.md for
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
    private readonly token: string,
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
          Accept: "application/json",
          Authorization: `Bearer ${this.token}`,
          ...(init.body ? { "Content-Type": "application/json" } : {}),
          ...init.headers,
        },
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

      return (await response.json()) as T;
    } catch (error) {
      throw timeoutError ?? error;
    } finally {
      if (timeout !== undefined) clearTimeout(timeout);
      options.signal?.removeEventListener("abort", abort);
    }
  }

  listIssues(
    teamId: string,
    query: { limit?: number; offset?: number; search?: string } = {},
    options: VerkRequestOptions = {},
  ) {
    const params = new URLSearchParams();

    if (query.limit) params.set("limit", String(query.limit));
    if (query.offset) params.set("offset", String(query.offset));
    if (query.search) params.set("search", query.search);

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

  search(
    teamId: string,
    query: string,
    limit?: number,
    options: VerkRequestOptions = {},
  ) {
    const params = new URLSearchParams({ q: query });

    if (limit) params.set("limit", String(limit));

    return this.request<{
      results: Array<Record<string, unknown>>;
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
      allowDrafts?: boolean;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<VerkContextPack>(
      `/api/teams/${encodeURIComponent(teamId)}/agent/context`,
      { method: "POST", body: JSON.stringify(input) },
      options,
    );
  }

  getPhaseReport(
    teamId: string,
    _projectId: string,
    phaseId: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<Record<string, unknown>>(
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

  revokeShareLink(
    workspaceId: string,
    pageId: string,
    linkId: string,
    options: VerkRequestOptions = {},
  ) {
    return this.request<void>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}/share-links`,
      { method: "DELETE", body: JSON.stringify({ id: linkId }) },
      options,
    );
  }

  listPhaseTemplates(workspaceId: string, options: VerkRequestOptions = {}) {
    return this.request<{ templates: Array<{ id: string; name: string }> }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates`,
      {},
      options,
    );
  }

  createPhaseTemplate(
    workspaceId: string,
    input: {
      name: string;
      description?: string;
      phases: Array<{ name: string; goal?: string }>;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{ id: string }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates`,
      { method: "POST", body: JSON.stringify(input) },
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
      idempotencyKey?: string;
      snapshotId?: string;
    },
    options: VerkRequestOptions = {},
  ) {
    return this.request<{
      id: string;
      status: VerkProposalStatus;
      kind: string;
    }>(
      `/api/teams/${encodeURIComponent(teamId)}/proposals`,
      {
        method: "POST",
        body: JSON.stringify({
          kind: input.kind,
          payload: input.payload,
          reason: input.reason,
          idempotencyKey: input.idempotencyKey,
          snapshotId: input.snapshotId,
        }),
      },
      options,
    );
  }
}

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

export type VerkContextTargetKind =
  "issue" | "feature" | "phase" | "project" | "workspace";

export type VerkContextPack = {
  snapshotId: string;
  uri: string;
  hash: string;
  tokenEstimate: number;
  tokenBudget: number;
  markdown: string;
  manifest: Record<string, unknown>;
};

export type VerkChangeProposalKind =
  | "issue.create"
  | "issue.update"
  | "issue.archive"
  | "knowledge.createPage"
  | "knowledge.updatePage"
  | "knowledge.submitReview"
  | "knowledge.approve"
  | "knowledge.deprecate"
  | "phase.updateScope"
  | "phase.editRequirements"
  | "phase.transition"
  | "context.pin";

export type VerkProposalStatus =
  "PENDING" | "APPROVED" | "REJECTED" | "APPLIED" | "FAILED";
