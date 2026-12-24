import { beforeEach, describe, it, expect, vi } from "vitest";
import { executeLinear } from "@/lib/graphql/linear/execute";
import { completeResources, eventsForResources } from "@/lib/webhook-envelope";
import {
  createWebhook,
  updateWebhook,
  webhookView,
  DEFAULT_WEBHOOK_EVENTS,
} from "@/lib/services/webhooks";

const db = vi.hoisted(() => ({
  membership: { findMany: vi.fn() },
  team: { findMany: vi.fn(async () => [{ id: "t", name: "T", slug: "t", key: "T" }, { id: "other", name: "Other", slug: "other", key: "OTH" }]) },
  webhook: {
    findFirst: vi.fn(),
    findMany: vi.fn(),
    create: vi.fn(),
    update: vi.fn(),
    updateMany: vi.fn(),
    delete: vi.fn(),
  },
}));
const audit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/audit", () => ({ recordAudit: audit }));
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }));
vi.mock("@/lib/services/issues", () => ({}));
vi.mock("@/lib/services/comments", () => ({}));
const url = "https://example.com/hook";
const row = {
  id: "h",
  teamId: "t",
  createdById: "u",
  url,
  createdAt: new Date(0),
  updatedAt: null,
  disabledAt: null,
  format: "linear",
  events: ["comment.created"],
  resourceTypes: [],
};
const query = async (query: string, readOnly = false) => {
  const response = await executeLinear(
    new Request("http://localhost:23817/api/graphql", {
      method: "POST",
      body: JSON.stringify({ query }),
    }),
    { userId: "u", workspaceId: "w", readOnly },
  );
  return response.json();
};
beforeEach(() => {
  vi.resetAllMocks();
  db.membership.findMany.mockResolvedValue(
    ["ADMIN", "MEMBER"].map((role, index) => ({
      role,
      guestProjectIds: [],
      team: { id: index ? "other" : "t", workspace: { id: "w" } },
    })),
  );
  db.webhook.findMany.mockResolvedValue([row]);
  db.webhook.findFirst.mockResolvedValue(row);
  db.webhook.create.mockImplementation(({ data }) => ({ ...row, ...data }));
  db.webhook.update.mockImplementation(({ data }) => ({ ...row, ...data }));
  db.webhook.updateMany.mockResolvedValue({ count: 1 });
});
describe("webhook subscriptions", () => {
  it("maps all five streams, retaining granular legacy events", async () => {
    expect(
      eventsForResources([
        "Issue",
        "Cycle",
        "Comment",
        "Attachment",
        "Project",
      ]).sort(),
    ).toEqual(
      [
        ...DEFAULT_WEBHOOK_EVENTS,
        // The Comment stream is granular: it carries every comment event,
        // two more than the legacy default subscription lists.
        "comment.updated",
        "comment.deleted",
      ].sort(),
    );
    // A resource counts only when every one of its events is subscribed, so a
    // hook for comment.created alone is not the full Comment stream.
    expect(completeResources(["issue.created", "comment.created"])).toEqual([]);
    expect(
      completeResources(["comment.created", "comment.updated", "comment.deleted"]),
    ).toEqual(["Comment"]);
    const hook = await createWebhook("t", "u", {
      url,
      events: ["issue.updated"],
    });
    expect(hook.events).toEqual(["issue.updated"]);
    expect(hook.format).toEqual("verk");
    expect((await createWebhook("t", "u", { url })).events).toEqual([
      ...DEFAULT_WEBHOOK_EVENTS,
    ]);
  });
  it("rejects mixed, unsupported and empty selections before storing", async () => {
    for (const input of [
      { events: ["issue.unknown"] },
      { resourceTypes: ["Unknown"] },
      { resourceTypes: [] },
      { events: ["issue.created"], resourceTypes: ["Comment"] },
    ])
      await expect(
        createWebhook("t", "u", { url, ...input }),
      ).rejects.toThrow();
    expect(db.webhook.create).not.toHaveBeenCalled();
  });
  it("replaces subscriptions together with the enabled state and scopes changes to the team", async () => {
    const updated = await updateWebhook("t", "h", {
      resourceTypes: ["Attachment", "Attachment"],
      enabled: false,
    });
    expect(updated.events).toEqual([
      "attachment.created",
      "attachment.deleted",
    ]);
    expect(updated.disabledAt).toBeInstanceOf(Date);
    expect(updated.resourceTypes).toEqual(["Attachment"]);
    expect(db.webhook.update.mock.calls[0][0]).toMatchObject({
      where: { id: "h", teamId: "t" },
      select: webhookView,
    });
    expect(webhookView).not.toHaveProperty("secret");
    db.webhook.findFirst.mockResolvedValueOnce(null);
    await expect(
      updateWebhook("other", "h", { enabled: false }),
    ).rejects.toThrow(/not found/);
    expect(db.webhook.update).toHaveBeenCalledTimes(1);
  });
  it("restricts GraphQL reads to administered teams and never returns the stored secret", async () => {
    const result = await query(
      "{ webhooks(first:1){ nodes{id resourceTypes secret enabled updatedAt} } }",
    );
    expect(result.data.webhooks.nodes).toEqual([
      {
        id: "h",
        // The stored row lists comment.created only, which is not the whole
        // Comment stream, so no complete resource is reported.
        resourceTypes: [],
        secret: null,
        enabled: true,
        updatedAt: new Date(0).toISOString(),
      },
    ]);
    expect(db.webhook.findMany.mock.calls[0][0].where.teamId).toEqual({
      in: ["t"],
    });
  });
  it("creates, pauses, rotates and deletes using the shared service", async () => {
    const created = await query(
      'mutation {webhookCreate(input:{url:"https://example.com/hook",teamId:"t",resourceTypes:["Issue"]}){webhook{id resourceTypes secret}}}',
    );
    const secret = created.data.webhookCreate.webhook.secret;
    expect(secret).toBeTruthy();
    expect(db.webhook.create.mock.calls[0][0].data.format).toBe("linear");
    const paused = await query(
      'mutation{webhookUpdate(id:"h",input:{enabled:false}){webhook{enabled secret}}}',
    );
    expect(paused.data.webhookUpdate.webhook).toEqual({
      enabled: false,
      secret: null,
    });
    expect(db.webhook.update.mock.calls[0][0].data).not.toHaveProperty(
      "events",
    );
    const rotated = await query(
      'mutation{webhookRotateSecret(id:"h"){secret}}',
    );
    expect(rotated.data.webhookRotateSecret.secret).not.toBe(secret);
    expect(JSON.stringify(audit.mock.calls)).not.toContain(secret);
    expect(JSON.stringify(audit.mock.calls)).not.toContain(
      rotated.data.webhookRotateSecret.secret,
    );
    const deleted = await query(
      'mutation{webhookDelete(id:"h"){success entityId}}',
    );
    expect(deleted.data.webhookDelete).toEqual({
      success: true,
      entityId: "h",
    });
  });
  it("denies an unadministered team, an unsupported global hook and a read-only mutation", async () => {
    for (const scope of ['teamId:"other"', "allPublicTeams:true"]) {
      const blocked = await query(
        'mutation{webhookCreate(input:{url:"https://example.com/h",resourceTypes:["Issue"],' +
          scope +
          "}){success}}",
      );
      expect(blocked.errors).toBeTruthy();
    }
    expect(db.webhook.create).not.toHaveBeenCalled();
    await query('mutation{webhookDelete(id:"h"){success}}', true);
    expect(db.webhook.delete).not.toHaveBeenCalled();
  });
});