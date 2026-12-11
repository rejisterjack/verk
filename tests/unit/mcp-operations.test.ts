import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

const webhooks = vi.hoisted(() => ({
  listWebhooks: vi.fn(async () => [{ id: "w1" }]),
  createWebhook: vi.fn(async () => ({
    id: "w2",
    url: "https://example.com/new",
    secret: "s3cret",
  })),
  setWebhookDisabled: vi.fn(async () => ({
    id: "w1",
    secret: "s3cret",
    disabledAt: null,
  })),
  deleteWebhook: vi.fn(async () => undefined),
  listDeliveries: vi.fn(async () => [{ id: "d1", status: "failed" }]),
  retryDelivery: vi.fn(async () => ({ id: "d1", status: "queued" })),
}));

vi.mock("@/lib/services/webhooks", async () => {
  const { z } = await import("zod");

  return {
    ...webhooks,
    webhookSchema: {
      shape: { url: z.string().url(), events: z.array(z.string()).optional() },
    },
  };
});

const automations = vi.hoisted(() => ({
  createAutomation: vi.fn(async () => ({ id: "a1" })),
  setAutomationEnabled: vi.fn(async () => ({ id: "a1", enabled: false })),
  deleteAutomation: vi.fn(async () => undefined),
}));

vi.mock("@/lib/services/automations", () => automations);
vi.mock("@/lib/automations", async () => {
  const { z } = await import("zod");

  return {
    automationInputSchema: z.object({
      name: z.string(),
      trigger: z.string(),
      actions: z.array(z.object({ type: z.string() })),
    }),
  };
});

const jobs = vi.hoisted(() => ({
  jobHealth: vi.fn(async () => ({ queued: 1, running: 0, failed: 0 })),
  listJobs: vi.fn(async () => [{ id: "j1", kind: "webhook.retry_due" }]),
}));

vi.mock("@/lib/services/jobs", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/services/jobs")>()),
  ...jobs,
}));

vi.mock("@/lib/services/diagnostics", () => ({
  teamDiagnostics: vi.fn(async () => ({ database: { ok: true } })),
}));

import { createVerkMcpServer } from "@/lib/mcp/server";

type Result = { structuredContent?: unknown };
type Registered = Record<
  string,
  { handler: (args: unknown) => Promise<Result> }
>;

const registered = createVerkMcpServer({
  teamId: "t1",
  userId: "u1",
  role: "ADMIN",
}) as unknown as { _registeredTools: Registered };

describe("operations tools", () => {
  it("creates a webhook under the settings page's own rules", async () => {
    const created = await registered._registeredTools.create_webhook!.handler({
      url: "https://example.com/new",
      events: ["issue.created"],
    });

    expect(webhooks.createWebhook).toHaveBeenCalledWith("t1", "u1", {
      url: "https://example.com/new",
      events: ["issue.created"],
    });
    // The signing secret comes back once, at creation: the list never shows it.
    expect(created.structuredContent).toMatchObject({ secret: "s3cret" });
  });

  it("turns a webhook off and on without showing its secret", async () => {
    const off = await registered._registeredTools.set_webhook_enabled!.handler({
      id: "w1",
      enabled: false,
    });

    expect(webhooks.setWebhookDisabled).toHaveBeenCalledWith("t1", "w1", true);
    expect(off.structuredContent).toEqual({ id: "w1", disabledAt: null });
  });

  it("deletes a webhook and an automation rule", async () => {
    const hook = await registered._registeredTools.delete_webhook!.handler({
      id: "w1",
    });
    const rule = await registered._registeredTools.delete_automation!.handler({
      id: "a1",
    });

    expect(webhooks.deleteWebhook).toHaveBeenCalledWith("t1", "w1");
    expect(automations.deleteAutomation).toHaveBeenCalledWith(
      "t1",
      "a1",
      "ADMIN",
    );
    expect(hook.structuredContent).toEqual({ deleted: true });
    expect(rule.structuredContent).toEqual({ deleted: true });
  });

  it("shows the queue beside the team's recent jobs", async () => {
    const result = await registered._registeredTools.list_jobs!.handler({
      take: 5,
    });

    expect(jobs.listJobs).toHaveBeenCalledWith("t1", 5);
    expect(result.structuredContent).toMatchObject({
      health: { queued: 1, running: 0, failed: 0 },
      jobs: [{ id: "j1", kind: "webhook.retry_due" }],
    });
  });

  it("creates an automation rule through the service's own validation", async () => {
    const rule = {
      name: "Bugs come first",
      trigger: "issue.created",
      actions: [{ type: "set_priority", priority: "HIGH" }],
    };

    await registered._registeredTools.create_automation!.handler(rule);

    expect(automations.createAutomation).toHaveBeenCalledWith(
      "t1",
      "u1",
      rule,
      "ADMIN",
    );
  });

  it("lists deliveries and sends one again", async () => {
    const list =
      await registered._registeredTools.list_webhook_deliveries!.handler({
        take: 10,
      });
    const again =
      await registered._registeredTools.retry_webhook_delivery!.handler({
        deliveryId: "d1",
      });

    expect(webhooks.listDeliveries).toHaveBeenCalledWith("t1", 10);
    expect(list.structuredContent).toEqual({
      deliveries: [{ id: "d1", status: "failed" }],
    });
    expect(again.structuredContent).toEqual({
      delivery: { id: "d1", status: "queued" },
    });
  });

  it("reports the team's health without reaching for a credential", async () => {
    const result = await registered._registeredTools.get_diagnostics!.handler(
      {},
    );

    expect(result.structuredContent).toEqual({ database: { ok: true } });
  });
});
