import { registerEventHandlers } from "@/lib/services/event-handlers";
import { WEBHOOK_EVENTS } from "@/lib/services/webhooks";

/**
 * Webhook delivery for knowledge, phase, and agent-control-plane events. Issue
 * events dispatch from issue-event-handlers; this module gives the newer event
 * families the same treatment. Payloads ship exactly as recorded — ids and
 * metadata only, never page bodies, passcodes, or storage URLs — and hooks must
 * opt in (the default subscription stays issue-centric).
 */

const COVERED = WEBHOOK_EVENTS.filter((type) =>
  /^(knowledge|phase|agent)\./.test(type),
);

for (const type of COVERED) {
  registerEventHandlers(type, [
    {
      name: "webhooks",
      run: async ({ event }) => {
        const { dispatchWebhooks } = await import("@/lib/services/webhooks");

        await dispatchWebhooks(event.teamId, event.type, event.payload);
      },
    },
  ]);
}
