/**
 * Linear's webhook body, built from a Verk event (ADR 0017). A webhook chooses its format when it
 * is created: `verk` keeps the original `{ event, payload, teamId }` body byte for byte, `linear`
 * sends Linear's envelope so a receiver written for Linear works unchanged. Pure.
 */

export const WEBHOOK_FORMATS = ["verk", "linear"] as const;

export type WebhookFormat = (typeof WEBHOOK_FORMATS)[number];

export function parseWebhookFormat(value: unknown): WebhookFormat {
  return value === "linear" ? "linear" : "verk";
}

type LinearAction = "create" | "update" | "remove";

/** Verk event name to Linear's `action` and `type`. Events Linear has no twin for are absent. */
const EVENT_MAP: Record<string, { action: LinearAction; type: string }> = {
  "issue.created": { action: "create", type: "Issue" },
  "issue.updated": { action: "update", type: "Issue" },
  "issue.archived": { action: "update", type: "Issue" },
  "issue.restored": { action: "update", type: "Issue" },
  "issue.deleted": { action: "remove", type: "Issue" },
  "comment.created": { action: "create", type: "Comment" },
  "comment.updated": { action: "update", type: "Comment" },
  "comment.deleted": { action: "remove", type: "Comment" },
  "attachment.created": { action: "create", type: "Attachment" },
  "attachment.deleted": { action: "remove", type: "Attachment" },
  "release.created": { action: "create", type: "Release" },
  "release.updated": { action: "update", type: "Release" },
  "release.deleted": { action: "remove", type: "Release" },
  "releaseNote.created": { action: "create", type: "ReleaseNote" },
  "releaseNote.updated": { action: "update", type: "ReleaseNote" },
  "initiativeUpdate.created": { action: "create", type: "InitiativeUpdate" },
  "initiativeUpdate.updated": { action: "update", type: "InitiativeUpdate" },
  "projectUpdate.created": { action: "create", type: "ProjectUpdate" },
  "projectUpdate.updated": { action: "update", type: "ProjectUpdate" },
  "project.updated": { action: "update", type: "Project" },
  "cycle.advanced": { action: "update", type: "Cycle" },
};

export const WEBHOOK_RESOURCES = [
  "Issue",
  "Comment",
  "Attachment",
  "Project",
  "ProjectUpdate",
  "Release",
  "ReleaseNote",
  "InitiativeUpdate",
  "Cycle",
] as const;
export type WebhookResource = (typeof WEBHOOK_RESOURCES)[number];
export function eventsForResources(resources: readonly WebhookResource[]) {
  const selected = new Set<string>(resources);

  return Object.entries(EVENT_MAP)
    .filter(([, value]) => selected.has(value.type))
    .map(([key]) => key);
}

/** Full event streams only. A legacy hook for issue.created alone does not receive all Issue events. */
export function completeResources(events: readonly string[]) {
  return WEBHOOK_RESOURCES.filter((type) =>
    eventsForResources([type]).every((event) => events.includes(event)),
  );
}

/** The event as Linear names it, or `null` when Linear has no equivalent. */
export function linearEvent(
  event: string,
): { action: LinearAction; type: string } | null {
  return Object.hasOwn(EVENT_MAP, event) ? (EVENT_MAP[event] ?? null) : null;
}

type Json = Record<string, unknown>;

/**
 * The `type` of a stored Linear-shaped body (`Issue`, `Comment`, ...), or `null` for a body that
 * is not one (a Verk body has no `type`). Used for the `Linear-Event` header on a retry, where
 * only the stored text is at hand.
 */
export function bodyType(body: string): string | null {
  try {
    const parsed: unknown = JSON.parse(body);

    return typeof parsed === "object" &&
      parsed !== null &&
      typeof (parsed as Json).type === "string" &&
      typeof (parsed as Json).action === "string"
      ? ((parsed as Json).type as string)
      : null;
  } catch {
    return null;
  }
}

const same = (a: unknown, b: unknown) => {
  if (a instanceof Date || b instanceof Date) {
    return (
      (a instanceof Date ? a.getTime() : a) ===
      (b instanceof Date ? b.getTime() : b)
    );
  }

  return a === b;
};

/**
 * Linear's `updatedFrom`: the previous value of each field this update actually changed. `before`
 * is the row as it was, `changes` is what the caller submitted; a submitted value equal to the old
 * one is not a change and is left out. Returns `null` when nothing changed, so the key is omitted.
 */
export function updatedFromOf(
  before: Json | null | undefined,
  changes: Json | null | undefined,
): Json | null {
  if (!before || !changes) return null;
  const out: Json = {};

  for (const [field, next] of Object.entries(changes)) {
    // Bookkeeping that is not a change to the issue itself.
    if (field === "revision" || field === "clientMutationId") continue;
    if (!(field in before)) continue;
    if (!same(before[field], next)) out[field] = before[field];
  }

  return Object.keys(out).length ? out : null;
}

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * The `data` of a Linear envelope: the payload's issue (or the payload itself), with Linear's
 * fields added next to Verk's. An issue gets `identifier`, `priority` (0 to 4), `priorityLabel`,
 * `estimate` and `state.type`; the stored `status` stays so nothing is lost.
 */
export function linearData(
  payload: unknown,
  priority: {
    priorityValue: number;
    priorityLabel: string;
    estimateValue: number | null;
    stateType: string;
  } | null,
  identifier: string | null,
): unknown {
  if (!isObject(payload) || !priority) return payload;

  return {
    ...payload,
    ...(identifier ? { identifier } : {}),
    priority: priority.priorityValue,
    priorityLabel: priority.priorityLabel,
    estimate: priority.estimateValue,
    state: { type: priority.stateType },
    ...(typeof payload.priority === "string"
      ? { verkPriority: payload.priority }
      : {}),
  };
}

export type LinearEnvelope = {
  action: LinearAction;
  type: string;
  data: unknown;
  url: string | null;
  createdAt: string;
  organizationId: string | null;
  webhookTimestamp: number;
  webhookId: string;
  actor?: Json | null;
  updatedFrom?: Json;
};

/**
 * Wraps a Verk event in Linear's envelope. `updatedFrom` carries the previous values of the
 * fields an update changed, when the payload has them. Returns `null` for an event Linear has no
 * equivalent for, so the caller can fall back to the Verk body instead of sending nothing.
 */
export function buildLinearEnvelope(input: {
  event: string;
  data: unknown;
  url: string | null;
  organizationId: string | null;
  webhookId: string;
  now?: Date;
  actor?: Json | null;
  updatedFrom?: Json;
}): LinearEnvelope | null {
  const mapped = linearEvent(input.event);

  if (!mapped) return null;
  const now = input.now ?? new Date();

  return {
    action: mapped.action,
    type: mapped.type,
    data: input.data,
    url: input.url,
    createdAt: now.toISOString(),
    organizationId: input.organizationId,
    webhookTimestamp: now.getTime(),
    webhookId: input.webhookId,
    ...(input.actor !== undefined ? { actor: input.actor } : {}),
    ...(input.updatedFrom ? { updatedFrom: input.updatedFrom } : {}),
  };
}
