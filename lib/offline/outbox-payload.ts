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

// ---- composer follow-ups: dependency-ordered uploads, schedules, local ids ----------

/** The file's identity rides on the op; its bytes are in the `uploads` store under `uploadId`. */
export function buildAttachmentPayload(input: {
  uploadId: string;
  name: string;
  type: string;
  size: number;
}): Record<string, unknown> {
  return {
    uploadId: input.uploadId,
    name: input.name,
    type: input.type,
    size: input.size,
  };
}

/** A repeat schedule created offline waits for its issue; the body is what the
 * schedule endpoint takes (`action: "repeat"`), exactly as the composer builds it. */
export function buildSchedulePayload(input: {
  frequency: string;
  every: number;
  timeZone: string;
  /** ISO local date-time (`YYYY-MM-DDTHH:mm`) — the server parses it in `timeZone`. */
  at: string;
  endsAt: string | null;
}): Record<string, unknown> {
  return {
    action: "repeat",
    frequency: input.frequency,
    every: input.every,
    timeZone: input.timeZone,
    at: input.at,
    endsAt: input.endsAt,
  };
}

export function buildDraftPayload(input: {
  fields: Record<string, unknown>;
  draftId?: string | null;
  contextKey?: string | null;
}): Record<string, unknown> {
  return {
    fields: input.fields,
    draftId: input.draftId ?? null,
    contextKey: input.contextKey ?? null,
  };
}

/**
 * Every local id (`tmp_…`) a payload refers to, wherever it hides: a parent id,
 * a relation target, a value nested in an array. Strings are inspected only, so a
 * description that merely mentions "tmp_" counts as a reference only when the
 * whole string is a local id.
 */
export function localIdRefs(value: unknown, out: Set<string> = new Set()): Set<string> {
  if (typeof value === "string") {
    if (isLocalId(value)) out.add(value);

    return out;
  }
  if (Array.isArray(value)) {
    for (const item of value) localIdRefs(item, out);

    return out;
  }
  if (value && typeof value === "object") {
    for (const item of Object.values(value)) localIdRefs(item, out);
  }

  return out;
}

export function isLocalId(value: string): boolean {
  return value.startsWith("tmp_");
}

/**
 * Replaces every local id in the payload with its server id. `resolve` answers
 * null for an id that has not landed yet, which leaves it untouched; the caller
 * treats any remaining local id as "not ready".
 */
export function resolveLocalIds(
  payload: Record<string, unknown>,
  resolve: (localId: string) => string | null,
): { payload: Record<string, unknown>; unresolved: string[] } {
  const unresolved = new Set<string>();

  function walk(value: unknown): unknown {
    if (typeof value === "string") {
      if (!isLocalId(value)) return value;
      const server = resolve(value);

      if (server) return server;
      unresolved.add(value);

      return value;
    }
    if (Array.isArray(value)) return value.map(walk);
    if (value && typeof value === "object") {
      const out: Record<string, unknown> = {};

      for (const [key, item] of Object.entries(value))
        out[key] = walk(item);

      return out;
    }

    return value;
  }

  return { payload: walk(payload) as Record<string, unknown>, unresolved: [...unresolved] };
}
