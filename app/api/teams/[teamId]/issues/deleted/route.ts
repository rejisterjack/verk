import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as issuesService from "@/lib/services/issues";

type Ctx = { params: Promise<{ teamId: string }> };

/**
 * The team's recently deleted issues: the ones still inside their recovery window, with the
 * days left to restore each. Members and above.
 */
export async function GET(request: NextRequest, context: Ctx) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId);
    const issues = await issuesService.listDeletedIssues(
      teamId,
      auth.role,
      new Date(),
      auth.user.id!,
    );

    return Response.json(issues);
  } catch (error) {
    return jsonError(error);
  }
}
