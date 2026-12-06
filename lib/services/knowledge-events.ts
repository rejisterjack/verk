import { emitDomainEvent } from "@/lib/services/domain-events";

/**
 * Knowledge domain events. Best-effort by design: a failed event write must never fail
 * the user's action, and handlers are isolated downstream. Payloads carry ids and
 * metadata only — never page bodies or passcodes.
 */

export async function noteKnowledgeEvent(input: {
  teamId: string;
  userId: string;
  type: string;
  pageId?: string;
  spaceId?: string;
  payload?: Record<string, unknown>;
}) {
  if (!input.teamId) return;

  await emitDomainEvent(
    {
      teamId: input.teamId,
      type: input.type,
      actorId: input.userId,
      resourceType: "document",
      resourceId: input.pageId,
      payload: {
        pageId: input.pageId,
        spaceId: input.spaceId,
        ...input.payload,
      },
    },
    { bestEffort: true },
  );
}
