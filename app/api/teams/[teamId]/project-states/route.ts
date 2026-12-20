import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { AuthError } from "@/lib/errors";
import * as states from "@/lib/services/project-states";

type Ctx = { params: Promise<{ teamId: string }> };

async function body(request: NextRequest) {
  try {
    return await request.json();
  } catch {
    throw new AuthError("Body must be valid JSON", "BAD_REQUEST", 400);
  }
}

/**
 * The workspace's project statuses in flow order. `?includeArchived=true` adds the archived ones,
 * so a project that still has one can show its name.
 */
export async function GET(request: NextRequest, context: Ctx) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId, "GUEST");
    const includeArchived =
      request.nextUrl.searchParams.get("includeArchived") === "true";

    return Response.json({
      states: await states.listProjectStates(teamId, { includeArchived }),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create a project status. Body: `{ name, type, color?, description?, indefinite? }`. Admins only. */
export async function POST(request: NextRequest, context: Ctx) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const created = await states.createProjectState(
      teamId,
      await body(request),
      auth.role,
    );

    return Response.json(created, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

/** Reorder. Body: `{ order: string[] }`, every active status id once, types kept grouped. Admins only. */
export async function PUT(request: NextRequest, context: Ctx) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "ADMIN");
    const input = (await body(request)) as { order?: unknown };

    if (!Array.isArray(input.order)) {
      throw new AuthError(
        "order must be a list of project status ids",
        "BAD_REQUEST",
        400,
      );
    }
    await states.reorderProjectStates(
      teamId,
      input.order.map(String),
      auth.role,
    );

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
