import type { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { restoreProjectState } from "@/lib/services/project-states";

type Ctx = { params: Promise<{ teamId: string; stateId: string }> };

/** Bring an archived project status back. Its name must be free. Admins only. */
export async function POST(request: NextRequest, context: Ctx) {
  try {
    const { teamId, stateId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const restored = await restoreProjectState(teamId, stateId, auth.role);

    return Response.json(restored);
  } catch (error) {
    return jsonError(error);
  }
}
