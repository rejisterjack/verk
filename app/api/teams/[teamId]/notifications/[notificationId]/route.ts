/**
 * app/api/teams/[teamId]/notifications/[notificationId]
 *
 * PATCH — Mark read or snooze (read, snoozedUntil)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { z } from "zod";
import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as notifications from "@/lib/services/notifications";

export async function PATCH(
  request: NextRequest,
  context: {
    params: Promise<{ teamId: string; notificationId: string }>;
  },
) {
  try {
    const { teamId, notificationId } = await context.params;
    const authResult = await authenticateRequest(request, teamId);
    const body = z
      .object({
        read: z.boolean().optional(),
        snoozedUntil: z
          .string()
          .datetime({ offset: true })
          .nullable()
          .optional(),
      })
      .strict()
      .parse(await request.json().catch(() => null));
    const until = body.snoozedUntil ? new Date(body.snoozedUntil) : undefined;

    if (
      (body.read === undefined && body.snoozedUntil === undefined) ||
      (until && until.getTime() <= Date.now())
    ) {
      return Response.json(
        { error: "Choose read state or a valid snooze time" },
        { status: 400 },
      );
    }
    const result = await notifications.updateInbox(
      authResult.user.id!,
      authResult.team.workspaceId,
      [notificationId],
      until
        ? "snooze"
        : body.snoozedUntil === null
          ? "wake"
          : body.read
            ? "read"
            : "unread",
      until,
      { teamId, roleCap: authResult.role },
      body.read,
    );

    if (!result.count)
      return Response.json(
        { error: "Notification not found" },
        { status: 404 },
      );

    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
