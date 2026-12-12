/**
 * Verk TypeScript SDK — a single-file, zero-dependency client for the Verk REST API.
 * Copy this file into a project; there is nothing to install. See sdk/README.md for
 * usage, and GET /api/openapi on a Verk host for the full machine-readable catalog.
 */

export type VerkIssue = {
  id: string;
  teamId: string;
  number: number;
  title: string;
  description: string;
  status: "BACKLOG" | "TODO" | "IN_PROGRESS" | "DONE" | "CANCELLED";
  priority: "NONE" | "URGENT" | "HIGH" | "MEDIUM" | "LOW";
  revision: number;
  createdAt: string;
  updatedAt: string;
};

export type IssueInput = {
  title: string;
  description?: string;
  status?: VerkIssue["status"];
  priority?: VerkIssue["priority"];
  assigneeId?: string | null;
  cycleId?: string | null;
  projectId?: string | null;
  clientMutationId?: string;
};

export class VerkApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code?: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

export class VerkClient {
  private readonly baseUrl: string;

  constructor(
    baseUrl: string,
    private readonly token: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.baseUrl = baseUrl.replace(/\/$/, "");
  }

  private async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const response = await this.fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${this.token}`,
        ...(init.body ? { "Content-Type": "application/json" } : {}),
        ...init.headers,
      },
    });

    if (!response.ok) {
      const error = (await response.json().catch(() => ({}))) as {
        error?: string;
        code?: string;
        details?: unknown;
      };

      throw new VerkApiError(
        error.error ?? `Verk API returned ${response.status}`,
        response.status,
        error.code,
        error.details,
      );
    }
    if (response.status === 204) return undefined as T;

    return (await response.json()) as T;
  }

  /** Raw response for downloads and 202-queued exports (caller inspects status). */
  private async requestRaw(path: string, init: RequestInit = {}) {
    return this.fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        Authorization: `Bearer ${this.token}`,
        ...init.headers,
      },
    });
  }

  /** Text body (Markdown downloads); non-2xx surfaces as VerkApiError. */
  private async requestText(path: string) {
    const response = await this.requestRaw(path);

    if (!response.ok) {
      throw new VerkApiError(
        `Verk API returned ${response.status}`,
        response.status,
      );
    }

    return response.text();
  }

  listIssues(
    teamId: string,
    query: { take?: number; cursor?: string; search?: string } = {},
  ) {
    const params = new URLSearchParams();

    if (query.take) params.set("take", String(query.take));
    if (query.cursor) params.set("cursor", query.cursor);
    if (query.search) params.set("search", query.search);

    return this.request<{ issues: VerkIssue[]; nextCursor: string | null }>(
      `/api/teams/${encodeURIComponent(teamId)}/issues?${params}`,
    );
  }

  getIssue(teamId: string, issueId: string) {
    return this.request<VerkIssue>(
      `/api/teams/${encodeURIComponent(teamId)}/issues/${encodeURIComponent(issueId)}`,
    );
  }

  createIssue(teamId: string, input: IssueInput) {
    return this.request<VerkIssue>(
      `/api/teams/${encodeURIComponent(teamId)}/issues`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  updateIssue(
    teamId: string,
    issueId: string,
    patch: Partial<IssueInput>,
    revision?: number,
  ) {
    return this.request<VerkIssue>(
      `/api/teams/${encodeURIComponent(teamId)}/issues/${encodeURIComponent(issueId)}`,
      {
        method: "PATCH",
        headers: revision == null ? {} : { "If-Match": `"${revision}"` },
        body: JSON.stringify(patch),
      },
    );
  }

  search(teamId: string, query: string, cursor?: string) {
    const params = new URLSearchParams({ q: query });

    if (cursor) params.set("cursor", cursor);

    return this.request<{
      hits: Array<{ kind: string; id: string; title: string; href: string }>;
      nextCursor: string | null;
    }>(`/api/teams/${encodeURIComponent(teamId)}/search?${params}`);
  }

  // ---- Phases, context packs, and expanded proposals (stage 3/4 operations) -------------

  listPhases(teamId: string, projectId: string) {
    return this.request<{ phases: VerkPhase[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases`,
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
  ) {
    return this.request<VerkPhase>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  transitionPhase(
    teamId: string,
    projectId: string,
    phaseId: string,
    input: { to: VerkPhaseStatus; reason?: string; override?: boolean },
  ) {
    return this.request(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases/${encodeURIComponent(phaseId)}`,
      {
        method: "POST",
        body: JSON.stringify({ action: "transition", ...input }),
      },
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
  ) {
    return this.request<VerkContextPack>(
      `/api/teams/${encodeURIComponent(teamId)}/agent/context`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  getContextSnapshot(teamId: string, snapshotId: string) {
    return this.request<{ snapshot: Record<string, unknown> }>(
      `/api/teams/${encodeURIComponent(teamId)}/agent/context/${encodeURIComponent(snapshotId)}`,
    );
  }

  // ---- Knowledge workspace -----------------------------------------------------------------

  searchKnowledge(
    workspaceId: string,
    query: string,
    filters?: { spaceId?: string; lifecycle?: string },
  ) {
    const params = new URLSearchParams({ q: query });

    if (filters?.spaceId) params.set("spaceId", filters.spaceId);
    if (filters?.lifecycle) params.set("lifecycle", filters.lifecycle);

    return this.request<{
      results: Array<{
        id: string;
        title: string;
        lifecycle: string;
        updatedAt: string;
      }>;
    }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/search?${params}`,
    );
  }

  getKnowledgePage(workspaceId: string, pageId: string) {
    return this.request<{
      id: string;
      title: string;
      body: string;
      lifecycle: string;
      revision: number;
      currentRevisionId: string | null;
      approvedRevisionId: string | null;
    }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}`,
    );
  }

  /**
   * Save a page. Pass baseMarkdown (the Markdown this edit started from) so the
   * server three-way merges instead of overwriting; 412/409 surface as
   * VerkApiError with codes STALE_REVISION / CONFLICT.
   */
  saveKnowledgePage(
    workspaceId: string,
    pageId: string,
    input: {
      title?: string;
      body?: string;
      baseMarkdown?: string;
      revision?: number;
      force?: boolean;
    },
  ) {
    return this.request<{
      id: string;
      title: string;
      body: string;
      revision: number;
      updatedAt: string;
    }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}`,
      { method: "PATCH", body: JSON.stringify(input) },
    );
  }

  /** Single-page Markdown download (bundle-compatible frontmatter). */
  exportKnowledgePageMarkdown(workspaceId: string, pageId: string) {
    return this.requestText(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}/export`,
    );
  }

  /**
   * Export a space as a deterministic Markdown ZIP. Large spaces answer 202 with
   * a jobId — poll `getKnowledgeExport` until it redirects to the archive.
   */
  exportKnowledgeSpace(workspaceId: string, spaceId: string) {
    return this.requestRaw(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/spaces/${encodeURIComponent(spaceId)}/export`,
    ).then(async (response) => {
      if (response.status === 202) {
        return {
          queued: true as const,
          ...(await response.json()),
        };
      }
      if (!response.ok) {
        throw new VerkApiError(
          `Export failed (${response.status})`,
          response.status,
        );
      }

      return { queued: false as const, blob: await response.arrayBuffer() };
    });
  }

  getKnowledgeExport(workspaceId: string, jobId: string) {
    return this.requestRaw(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/exports/${encodeURIComponent(jobId)}`,
    );
  }

  getPhaseReport(teamId: string, projectId: string, phaseId: string) {
    return this.request<{
      phase: Record<string, unknown>;
      evaluation: Record<string, unknown>;
    }>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases/${encodeURIComponent(phaseId)}`,
    );
  }

  // ---- Knowledge governance ----------------------------------------------------------------

  /** The token is shown once in the response; it is stored hashed server-side. */
  createShareLink(
    workspaceId: string,
    pageId: string,
    input: {
      scope?: "VIEW" | "COMMENT";
      passcode?: string;
      expiresAt?: string;
    },
  ) {
    return this.request<{ id: string; url: string }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}/share-links`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  revokeShareLink(workspaceId: string, pageId: string, linkId: string) {
    return this.request<void>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}/share-links`,
      { method: "DELETE", body: JSON.stringify({ id: linkId }) },
    );
  }

  addSpaceGrant(
    workspaceId: string,
    spaceId: string,
    input: {
      subjectType: "USER" | "TEAM" | "PROJECT_GUEST" | "SERVICE_ACCOUNT";
      subjectId: string;
      capability: "VIEW" | "COMMENT" | "EDIT" | "MANAGE";
      expiresAt?: string;
    },
  ) {
    return this.request<{ id: string }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/spaces/${encodeURIComponent(spaceId)}/grants`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  requestPageReview(
    workspaceId: string,
    pageId: string,
    reviewerIds: string[],
  ) {
    return this.request<{ id: string; status: string }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/knowledge/pages/${encodeURIComponent(pageId)}/reviews`,
      { method: "POST", body: JSON.stringify({ reviewerIds }) },
    );
  }

  listPhaseTemplates(workspaceId: string) {
    return this.request<{ templates: Array<{ id: string; name: string }> }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates`,
    );
  }

  createPhaseTemplate(
    workspaceId: string,
    input: {
      name: string;
      description?: string;
      phases: Array<{ name: string; goal?: string }>;
    },
  ) {
    return this.request<{ id: string }>(
      `/api/workspaces/${encodeURIComponent(workspaceId)}/phase-templates`,
      { method: "POST", body: JSON.stringify(input) },
    );
  }

  instantiatePhaseTemplate(
    teamId: string,
    projectId: string,
    templateId: string,
  ) {
    return this.request<{ phaseIds: string[] }>(
      `/api/teams/${encodeURIComponent(teamId)}/projects/${encodeURIComponent(projectId)}/phases/from-template`,
      { method: "POST", body: JSON.stringify({ templateId }) },
    );
  }

  createProtectedProposal(
    workspaceId: string,
    input: {
      kind: VerkChangeProposalKind;
      payload: Record<string, unknown>;
      reason?: string;
      idempotencyKey?: string;
      snapshotId?: string;
    },
  ) {
    return this.request<{
      id: string;
      status: VerkProposalStatus;
      kind: string;
    }>(`/api/workspaces/${encodeURIComponent(workspaceId)}/proposals`, {
      method: "POST",
      body: JSON.stringify({
        kind: input.kind,
        payload: input.payload,
        reason: input.reason,
        idempotencyKey: input.idempotencyKey,
        snapshotId: input.snapshotId,
      }),
    });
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
