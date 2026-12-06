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
