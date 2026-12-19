/**
 * app/api/teams/[teamId]/initiatives
 *
 * GET — The team's initiatives (nesting, rolled-up projects, health, key results)
 *
 * POST — Create an initiative (members and above)
 *
 * PATCH — Update an initiative (?id=; members and above)
 *
 * DELETE — Delete an initiative (?id=; members and above)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  createInitiative,
  deleteInitiative,
  listInitiatives,
  updateInitiative,
} from "@/lib/services/projects";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const actor=await authenticateRequest(request, teamId, "GUEST");

    return Response.json({ initiatives: await listInitiatives(teamId,{role:actor.role,guestProjectIds:actor.guestProjectIds??[]}) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId, "MEMBER");

    return Response.json(await createInitiative(teamId, await request.json()), {
      status: 201,
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId, "MEMBER");
    const body = (await request.json()) as {
      id?: string;
      name?: string;
      targetDate?: string | null;
      health?: "ON_TRACK" | "AT_RISK" | "OFF_TRACK";
    };

    if (!body.id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    const { id, ...patch } = body;

    return Response.json(await updateInitiative(teamId, id, patch));
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    await authenticateRequest(request, teamId, "MEMBER");
    const id = new URL(request.url).searchParams.get("id");

    if (!id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    await deleteInitiative(teamId, id);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
