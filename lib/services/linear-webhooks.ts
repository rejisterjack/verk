import type { Prisma } from "@/lib/generated/prisma/client";
import type { WorkspaceAccess } from "./workspace-access";

import {
  createWebhook,
  updateWebhook,
  deleteWebhook,
  rotateWebhookSecret,
  webhookView,
} from "./webhooks";

import { connection, type PageArgs } from "@/lib/graphql/linear/connection";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { completeResources } from "@/lib/webhook-envelope";

type Row = Prisma.WebhookGetPayload<{ select: typeof webhookView }>;
type Patch = {
  enabled?: boolean | null;
  label?: string | null;
  resourceTypes?: string[] | null;
};
type WithId = { id: string };

export function linearWebhooks(
  ctx: WorkspaceAccess,
  team: (id: string) => unknown,
  person: (id: string) => unknown,
) {
  const ids = ctx.teamIds.filter((id) =>
    ["OWNER", "ADMIN"].includes(ctx.teams.get(id)!.role),
  );
  const actor = { id: ctx.userId };

  function authorized(write = false) {
    if (!ids.length || (write && ctx.readOnly))
      throw new AuthError(
        "Webhook administration requires an admin credential",
        "FORBIDDEN",
        403,
      );

    return { teamId: { in: ids } };
  }
  function node(row: Row, secret: string | null = null) {
    return {
      id: row.id,
      label: row.label,
      url: row.url,
      secret,
      enabled: !row.disabledAt,
      allPublicTeams: false,
      team: () => team(row.teamId),
      creator: () => person(row.createdById),
      resourceTypes: row.resourceTypes.length
        ? row.resourceTypes
        : completeResources(row.events),
      createdAt: row.createdAt.toISOString(),
      updatedAt: (row.updatedAt ?? row.createdAt).toISOString(),
      archivedAt: null,
    };
  }
  async function existing(id: string, write = false) {
    const row = await prisma.webhook.findFirst({
      where: { id, ...authorized(write) },
      select: webhookView,
    });

    if (!row) throw new AuthError("Webhook not found", "NOT_FOUND", 404);

    return row;
  }
  const success = () => ({ lastSyncId: Date.now(), success: true });

  return {
    webhook: async ({ id }: WithId) => node(await existing(id)),
    webhooks: (args: PageArgs & { orderBy?: "createdAt" | "updatedAt" }) =>
      connection(
        "Webhook",
        args,
        (page) =>
          prisma.webhook.findMany({
            ...page,
            where: authorized(),
            select: webhookView,
            orderBy:
              args.orderBy === "updatedAt"
                ? [
                    { updatedAt: { sort: "desc", nulls: "last" } },
                    { id: "desc" },
                  ]
                : [{ createdAt: "desc" }, { id: "desc" }],
          }),
        (row) => node(row),
      ),
    webhookCreate: async ({
      input,
    }: {
      input: Patch & { teamId?: string; allPublicTeams?: boolean; url: string };
    }) => {
      authorized(true);
      if (!input.teamId || input.allPublicTeams)
        throw new AuthError(
          "Specify a single team for the webhook",
          "BAD_REQUEST",
          400,
        );
      if (!ids.includes(input.teamId))
        throw new AuthError("Team admin access required", "FORBIDDEN", 403);
      const row = await createWebhook(input.teamId, ctx.userId, {
        format: "linear",
        url: input.url,
        label: input.label,
        enabled: input.enabled ?? true,
        resourceTypes: input.resourceTypes,
      });

      return { ...success(), webhook: node(row, row.secret) };
    },
    webhookUpdate: async ({ id, input }: WithId & { input: Patch }) => {
      const row = await existing(id, true);
      const updated = await updateWebhook(row.teamId, id, input, actor);

      return { ...success(), webhook: node(updated) };
    },
    webhookDelete: async ({ id }: WithId) => {
      const row = await existing(id, true);

      await deleteWebhook(row.teamId, id, actor);

      return { ...success(), entityId: id };
    },
    webhookRotateSecret: async ({ id }: WithId) => {
      const row = await existing(id, true);
      const rotated = await rotateWebhookSecret(row.teamId, id, actor);

      return { ...success(), secret: rotated.secret };
    },
  };
}
