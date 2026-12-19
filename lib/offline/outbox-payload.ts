/** Pure helpers for offline outbox payloads (unit-testable without IndexedDB). */

export type CreateIssueLocalInput = {
  title: string;
  workflowStatusId?: string;
  milestoneId?: string;
  draftId?: string;
  description?: string;
  status?: string;
  priority?: string;
  estimate?: string;
  startDate?: string | null;
  dueDate?: string | null;
  assigneeId?: string | null;
  cycleId?: string | null;
  projectId?: string | null;
  labelIds?: string[];
  creatorId?: string;
  parentId?: string | null;
};

export type UpdateIssueLocalPatch = {
  title?: string;
  description?: string;
  status?: string;
  workflowStatusId?: string | null;
  priority?: string;
  estimate?: string;
  startDate?: string | null;
  dueDate?: string | null;
  assigneeId?: string | null;
  cycleId?: string | null;
  projectId?: string | null;
  order?: number;
};

export function normalizeDueDate(
  raw: string | null | undefined,
): string | null {
  if (raw == null || raw === "") return null;
  const d = new Date(raw);

  if (Number.isNaN(d.getTime())) return null;

  return d.toISOString();
}

export function buildCreateOutboxPayload(
  input: CreateIssueLocalInput,
  clientMutationId: string,
): Record<string, unknown> {
  const dueDate = normalizeDueDate(input.dueDate ?? null);

  return {
    title: input.title,
    ...(input.startDate
      ? { startDate: normalizeDueDate(input.startDate) }
      : {}),
    ...(input.workflowStatusId
      ? { workflowStatusId: input.workflowStatusId }
      : {}),
    ...(input.milestoneId ? { milestoneId: input.milestoneId } : {}),
    ...(input.draftId ? { draftId: input.draftId } : {}),
    description: input.description ?? "",
    status: input.status ?? "BACKLOG",
    priority: input.priority ?? "NONE",
    estimate: input.estimate ?? "NONE",
    dueDate,
    assigneeId: input.assigneeId ?? null,
    cycleId: input.cycleId ?? null,
    projectId: input.projectId ?? null,
    labelIds: input.labelIds ?? [],
    parentId: input.parentId ?? null,
    clientMutationId,
  };
}

export function buildUpdateOutboxPayload(
  patch: UpdateIssueLocalPatch,
): Record<string, unknown> {
  const out: Record<string, unknown> = { ...patch };

  if ("dueDate" in patch) {
    out.dueDate = normalizeDueDate(patch.dueDate ?? null);
  }

  return out;
}

// ---- state-based additive ops (Month 5) ---------------------------------------------------
// Each payload carries the DESIRED state, so replaying a queued op after a crash can
// never flip a toggle the wrong way.

export function buildReactionPayload(input: {
  commentId: string;
  emoji: string;
  active: boolean;
}): Record<string, unknown> {
  return {
    commentId: input.commentId,
    emoji: input.emoji,
    active: input.active,
  };
}

export function buildRelationPayload(input: {
  action: "add" | "remove";
  type: string;
  toIssueId: string;
  relationId?: string | null;
}): Record<string, unknown> {
  return {
    action: input.action,
    type: input.type,
    toIssueId: input.toIssueId,
    relationId: input.relationId ?? null,
  };
}

export function buildSubscriptionPayload(input: {
  subscribed: boolean;
}): Record<string, unknown> {
  return { subscribed: input.subscribed };
}

export function buildSubIssuePayload(input: {
  parentId: string | null;
}): Record<string, unknown> {
  return { parentId: input.parentId };
}

export function buildDocumentSavePayload(input: {
  title: string;
  body: string;
  /** The body this edit started from — the server merges against it. */
  baseBody: string | null;
  projectId?: string | null;
  initiativeId?: string | null;
  /** Set for workspace knowledge pages: the op targets the workspace route. */
  workspaceId?: string | null;
}): Record<string, unknown> {
  return {
    workspaceId: input.workspaceId ?? null,
    title: input.title,
    body: input.body,
    baseBody: input.baseBody,
    projectId: input.projectId ?? null,
    initiativeId: input.initiativeId ?? null,
  };
}
