import { beforeEach, describe, expect, it, vi } from "vitest";

const dispatch = vi.hoisted(() => vi.fn(async () => {}));

vi.mock("@/lib/services/webhooks", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/services/webhooks")>();

  return { ...actual, dispatchWebhooks: dispatch };
});

// Loading the module registers the handlers — that import IS the behavior.
import "@/lib/services/knowledge-event-handlers";

import { registeredEventHandlers } from "@/lib/services/event-handlers";
import {
  DEFAULT_WEBHOOK_EVENTS,
  WEBHOOK_EVENTS,
} from "@/lib/services/webhooks";

beforeEach(() => {
  dispatch.mockClear();
});

describe("knowledge webhook events", () => {
  it("advertises the knowledge/phase/agent families in the catalog", () => {
    for (const type of [
      "knowledge.page.created",
      "knowledge.review.approved",
      "phase.transitioned",
      "phase.gate.blocked",
      "agent.claim.compensated",
    ]) {
      expect(WEBHOOK_EVENTS).toContain(type);
    }
  });

  it("keeps the default subscription issue-centric (new families are opt-in)", () => {
    const knowledgeish = DEFAULT_WEBHOOK_EVENTS.filter((type) =>
      /^(knowledge|phase|agent)\./.test(type),
    );

    expect(knowledgeish).toEqual([]);
  });

  it("registers a webhooks handler for every covered event type", () => {
    const covered = WEBHOOK_EVENTS.filter((type) =>
      /^(knowledge|phase|agent)\./.test(type),
    );

    expect(covered.length).toBeGreaterThan(0);
    for (const type of covered) {
      expect(
        registeredEventHandlers(type).map((handler) => handler.name),
      ).toContain("webhooks");
    }
  });

  it("ships the recorded payload untouched", async () => {
    const [handler] = registeredEventHandlers("phase.transitioned");
    const payload = { phaseId: "phase-1", from: "PLANNED", to: "ACTIVE" };

    await handler.run({
      event: { id: "evt-1", teamId: "team-1", type: "phase.transitioned", payload },
      snapshot: null,
      cache: new Map(),
    } as never);

    expect(dispatch).toHaveBeenCalledWith("team-1", "phase.transitioned", payload);
  });
});