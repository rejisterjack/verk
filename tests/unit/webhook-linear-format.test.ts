import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  webhook: { findMany: vi.fn() },
  webhookDelivery: {
    create: vi.fn(),
    findUnique: vi.fn(),
    update: vi.fn(),
    findMany: vi.fn(),
  },
  team: { findUnique: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/audit", () => ({ recordAudit: vi.fn() }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }));

import { dispatchWebhooks, webhookSchema } from "@/lib/services/webhooks";
import {
  buildLinearEnvelope,
  linearData,
  linearEvent,
  parseWebhookFormat,
  updatedFromOf,
} from "@/lib/webhook-envelope";

const issue = {
  id: "i7",
  number: 7,
  title: "Seven",
  status: "IN_PROGRESS",
  priority: "HIGH",
  estimate: "FIVE",
};

describe("Linear webhook envelope", () => {
  it("maps Verk events to Linear's action and type", () => {
    expect(linearEvent("issue.created")).toEqual({ action: "create", type: "Issue" });
    expect(linearEvent("issue.updated")).toEqual({ action: "update", type: "Issue" });
    expect(linearEvent("issue.deleted")).toEqual({ action: "remove", type: "Issue" });
    expect(linearEvent("comment.created")).toEqual({ action: "create", type: "Comment" });
    expect(linearEvent("cycle.advanced")).toEqual({ action: "update", type: "Cycle" });
    expect(linearEvent("knowledge.page.created")).toBeNull();
    expect(linearEvent("phase.updated")).toBeNull();
  });

  it("builds Linear's envelope", () => {
    const now = new Date("2026-12-17T10:00:00.000Z");
    const envelope = buildLinearEnvelope({
      event: "issue.updated",
      data: { id: "i7" },
      url: "https://verk.example/acme/issue/ENG-7",
      organizationId: "w1",
      webhookId: "h1",
      now,
    });

    expect(envelope).toEqual({
      action: "update",
      type: "Issue",
      data: { id: "i7" },
      url: "https://verk.example/acme/issue/ENG-7",
      createdAt: "2026-12-17T10:00:00.000Z",
      organizationId: "w1",
      webhookTimestamp: now.getTime(),
      webhookId: "h1",
    });
  });

  it("has no envelope for an event Linear lacks", () => {
    expect(
      buildLinearEnvelope({
        event: "phase.updated",
        data: {},
        url: null,
        organizationId: null,
        webhookId: "h1",
      }),
    ).toBeNull();
  });

  it("adds Linear's issue fields and keeps the stored ones", () => {
    const data = linearData(
      issue,
      { priorityValue: 2, priorityLabel: "High", estimateValue: 5, stateType: "started" },
      "ENG-7",
    ) as Record<string, unknown>;

    expect(data).toMatchObject({
      id: "i7",
      identifier: "ENG-7",
      priority: 2,
      priorityLabel: "High",
      estimate: 5,
      state: { type: "started" },
      status: "IN_PROGRESS",
      verkPriority: "HIGH",
    });
  });

  it("reads a format, with verk as the default", () => {
    expect(parseWebhookFormat("linear")).toBe("linear");
    expect(parseWebhookFormat("verk")).toBe("verk");
    expect(parseWebhookFormat("nope")).toBe("verk");
    expect(parseWebhookFormat(undefined)).toBe("verk");
    expect(webhookSchema.parse({ url: "https://x.example/h" }).format).toBe("verk");
    expect(
      webhookSchema.parse({ url: "https://x.example/h", format: "linear" }).format,
    ).toBe("linear");
    expect(() => webhookSchema.parse({ url: "https://x.example/h", format: "xml" })).toThrow();
  });
});

describe("dispatchWebhooks per-hook format", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.AUTH_URL = "https://verk.example";
    db.team.findUnique.mockResolvedValue({
      slug: "acme-engineering",
      key: "ENG",
      workspaceId: "w1",
      workspace: { slug: "acme" },
    });
    db.webhookDelivery.create.mockImplementation(
      async ({ data }: { data: { body: string } }) => ({ id: "d1", ...data }),
    );
    // attemptDelivery stops at once: no stored delivery to send.
    db.webhookDelivery.findUnique.mockResolvedValue(null);
    db.webhookDelivery.findMany.mockResolvedValue([]);
  });

  const bodies = () =>
    db.webhookDelivery.create.mock.calls.map(
      (call) => JSON.parse(call[0].data.body) as Record<string, unknown>,
    );

  it("keeps the original body for a verk hook", async () => {
    db.webhook.findMany.mockResolvedValue([{ id: "h1", format: "verk" }]);
    await dispatchWebhooks("t1", "issue.updated", issue);

    expect(bodies()).toEqual([{ event: "issue.updated", payload: issue, teamId: "t1" }]);
    expect(db.team.findUnique).not.toHaveBeenCalled();
  });

  it("sends Linear's envelope to a linear hook, each with its own webhookId", async () => {
    db.webhook.findMany.mockResolvedValue([
      { id: "h1", format: "linear" },
      { id: "h2", format: "verk" },
      { id: "h3", format: "linear" },
    ]);
    await dispatchWebhooks("t1", "issue.updated", issue);

    const [first, second, third] = bodies();

    expect(first).toMatchObject({
      action: "update",
      type: "Issue",
      url: "https://verk.example/acme/issue/ENG-7",
      organizationId: "w1",
      webhookId: "h1",
      data: { identifier: "ENG-7", priority: 2, state: { type: "started" } },
    });
    expect(second).toEqual({ event: "issue.updated", payload: issue, teamId: "t1" });
    expect(third).toMatchObject({ webhookId: "h3" });
    expect(db.team.findUnique).toHaveBeenCalledTimes(1);
  });

  it("falls back to the verk body for an event Linear has no twin for", async () => {
    db.webhook.findMany.mockResolvedValue([{ id: "h1", format: "linear" }]);
    await dispatchWebhooks("t1", "phase.updated", { phaseId: "p1" });

    expect(bodies()).toEqual([
      { event: "phase.updated", payload: { phaseId: "p1" }, teamId: "t1" },
    ]);
  });
});

describe("webhook headers", () => {
  const input = {
    secret: "s3cret",
    body: '{"action":"update","type":"Issue"}',
    event: "issue.updated",
    deliveryId: "d1",
  };

  it("gives a verk hook only the X-Verk headers", async () => {
    const { webhookHeaders } = await import("@/lib/webhook-sign");
    const headers = webhookHeaders({ ...input, format: "verk" });

    expect(Object.keys(headers).sort()).toEqual([
      "Content-Type",
      "X-Verk-Delivery",
      "X-Verk-Event",
      "X-Verk-Signature",
    ]);
  });

  it("adds Linear's delivery headers for a linear hook, signed over the raw body", async () => {
    const { createHmac } = await import("node:crypto");
    const { webhookHeaders } = await import("@/lib/webhook-sign");
    const headers = webhookHeaders({
      ...input,
      format: "linear",
      linearType: "Issue",timestamp:123456,
    });
    expect(headers["Linear-Timestamp"]).toBe("123456");
    const hex = createHmac("sha256", input.secret).update(input.body).digest("hex");

    expect(headers["Linear-Signature"]).toBe(hex);
    expect(headers["Linear-Delivery"]).toBe("d1");
    expect(headers["Linear-Event"]).toBe("Issue");
    // The Verk headers stay, so a receiver of either family keeps working.
    expect(headers["X-Verk-Signature"]).toBe(`sha256=${hex}`);
  });

  it("leaves Linear-Event out when the body is not an envelope", async () => {
    const { webhookHeaders } = await import("@/lib/webhook-sign");
    const headers = webhookHeaders({ ...input, format: "linear", linearType: null });

    expect(headers["Linear-Event"]).toBeUndefined();
    expect(headers["Linear-Signature"]).toBeDefined();
  });

  it("reads the type of a stored envelope, and nothing from a Verk body", async () => {
    const { bodyType } = await import("@/lib/webhook-envelope");

    expect(bodyType('{"action":"create","type":"Comment","data":{}}')).toBe("Comment");
    expect(bodyType('{"event":"issue.updated","payload":{},"teamId":"t"}')).toBeNull();
    expect(bodyType("not json")).toBeNull();
    expect(bodyType("null")).toBeNull();
  });
});

describe("updatedFrom", () => {
  const before = {
    id: "i7",
    title: "Old",
    priority: "NONE",
    status: "TODO",
    dueDate: new Date("2026-12-01T00:00:00.000Z"),
    assigneeId: null,
  };

  it("keeps the previous value of each field that really changed", () => {
    expect(
      updatedFromOf(before, { title: "New", priority: "HIGH", status: "TODO" }),
    ).toEqual({ title: "Old", priority: "NONE" });
  });

  it("compares dates by time, not identity", () => {
    expect(
      updatedFromOf(before, { dueDate: new Date("2026-12-01T00:00:00.000Z") }),
    ).toBeNull();
    expect(updatedFromOf(before, { dueDate: new Date("2026-12-09T00:00:00.000Z") })).toEqual({
      dueDate: before.dueDate,
    });
  });

  it("ignores bookkeeping, fields the row does not have, and no-op writes", () => {
    expect(
      updatedFromOf(before, { revision: 3, clientMutationId: "m1", nope: 1, title: "Old" }),
    ).toBeNull();
    expect(updatedFromOf(null, { title: "x" })).toBeNull();
    expect(updatedFromOf(before, undefined)).toBeNull();
  });

  it("records a change from empty", () => {
    expect(updatedFromOf(before, { assigneeId: "u1" })).toEqual({ assigneeId: null });
  });

  it("is put in a Linear envelope and left out of a Verk body", async () => {
    vi.clearAllMocks();
    process.env.AUTH_URL = "https://verk.example";
    db.team.findUnique.mockResolvedValue({
      slug: "acme",
      key: "ENG",
      workspaceId: "w1",
      workspace: { slug: "acme" },
    });
    db.webhookDelivery.create.mockImplementation(
      async ({ data }: { data: { body: string } }) => ({ id: "d1", ...data }),
    );
    db.webhookDelivery.findUnique.mockResolvedValue(null);
    db.webhookDelivery.findMany.mockResolvedValue([]);
    db.webhook.findMany.mockResolvedValue([
      { id: "h1", format: "linear" },
      { id: "h2", format: "verk" },
    ]);
    await dispatchWebhooks("t1", "issue.updated", issue, {
      updatedFrom: { priority: "NONE" },
    });

    const [linear, verk] = db.webhookDelivery.create.mock.calls.map(
      (call) => JSON.parse(call[0].data.body) as Record<string, unknown>,
    );

    expect(linear).toMatchObject({ updatedFrom: { priority: "NONE" } });
    expect(verk).toEqual({ event: "issue.updated", payload: issue, teamId: "t1" });
  });
});
