/**
 * app/api/workspaces/[workspaceId]/approval-policies
 *
 * GET — The workspace's approval policies
 *
 * POST — Create a policy (workspace admins)
 *
 * PATCH — Update a policy (?id=; workspace admins)
 *
 * DELETE — Delete a policy (?id=; workspace admins)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createApprovalPolicy,
  deleteApprovalPolicy,
  listApprovalPolicies,
  updateApprovalPolicy,
} from "@/lib/services/approval-policies";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );

    return Response.json({
      policies: await listApprovalPolicies(workspaceId, actor.role),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const policy = await createApprovalPolicy(
      workspaceId,
      actor.user.id,
      actor.role,
      await request.json(),
    );

    return Response.json(policy, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const body = (await request.json()) as Record<string, unknown> & {
      id?: string;
    };

    if (!body.id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    const { id, ...input } = body;

    return Response.json(
      await updateApprovalPolicy(workspaceId, id, actor.role, input),
    );
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const actor = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const id = request.nextUrl.searchParams.get("id");

    if (!id) return Response.json({ error: "id required" }, { status: 400 });
    await deleteApprovalPolicy(workspaceId, id, actor.role);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
