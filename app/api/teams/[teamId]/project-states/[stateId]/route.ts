import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { AuthError } from "@/lib/errors";
import * as states from "@/lib/services/project-states";

type Ctx = { params: Promise<{ teamId: string; stateId: string }> };

/** Rename, recolor, explain or retype. Body: `{ name?, type?, color?, description?, indefinite? }`. Admins only. */
export async function PATCH(request: NextRequest, context: Ctx) {
  try {
    const { teamId, stateId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const input = await request.json().catch(() => {
      throw new AuthError("Body must be valid JSON", "BAD_REQUEST", 400);
    });
    const updated = await states.updateProjectState(
      teamId,
      stateId,
      input,
      auth.role,
    );

    return Response.json(updated);
  } catch (error) {
    return jsonError(error);
  }
}

/**
 * Archive a status. `?moveTo=<stateId>` is where its active projects go and is required when
 * it has any; it must be another active status of the same workspace. Admins only.
 */
export async function DELETE(request: NextRequest, context: Ctx) {
  try {
    const { teamId, stateId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const moveTo = new URL(request.url).searchParams.get("moveTo");
    const result = await states.archiveProjectState(
      teamId,
      stateId,
      moveTo,
      auth.role,
    );

    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
