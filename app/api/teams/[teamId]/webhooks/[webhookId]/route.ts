/**
 * app/api/teams/[teamId]/webhooks/[webhookId]
 *
 * PATCH — Enable or disable a webhook (ADMIN)
 *
 * DELETE — Delete a webhook (ADMIN)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as webhooksService from "@/lib/services/webhooks";

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; webhookId: string }> },
) {
  try {
    const { teamId, webhookId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const body = await request.json().catch(() => null);

    if (!body || typeof body !== "object" || Array.isArray(body))
      return Response.json(
        { error: "Invalid webhook update" },
        { status: 400 },
      );
    const { disabled, ...input } = body;

    if (disabled !== undefined) {
      if (typeof disabled !== "boolean" || input.enabled !== undefined)
        return Response.json(
          { error: "Invalid delivery state" },
          { status: 400 },
        );
      input.enabled = !disabled;
    }

    return Response.json(
      await webhooksService.updateWebhook(teamId, webhookId, input, {
        id: auth.user.id!,
        name: auth.user.name,
        email: auth.user.email,
      }),
    );
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; webhookId: string }> },
) {
  try {
    const { teamId, webhookId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "ADMIN");

    await webhooksService.deleteWebhook(teamId, webhookId, {
      id: auth.user.id!,
      name: auth.user.name,
      email: auth.user.email,
    });

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
