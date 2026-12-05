import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { teamDiagnostics } from "@/lib/services/diagnostics";

/**
 * `GET` — queue, domain-event, webhook-delivery, database and configuration health for
 * one team. Admins and owners only. Never includes a credential value.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId, "ADMIN");

    return Response.json(await teamDiagnostics(teamId));
  } catch (error) {
    return jsonError(error);
  }
}
