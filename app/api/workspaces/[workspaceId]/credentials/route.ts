/**
 * app/api/workspaces/[workspaceId]/credentials
 *
 * GET — Stored integration credentials — names, providers and rotation metadata only, never a value (needs CREDENTIAL_ENCRYPTION_KEY)
 *
 * POST — Store or rotate a credential value (AES-256-GCM at rest; stamps rotatedAt)
 *
 * DELETE — Delete a credential (?id=)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  deleteIntegrationCredential,
  listIntegrationCredentials,
  putIntegrationCredential,
} from "@/lib/services/integration-credentials";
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
      credentials: await listIntegrationCredentials(workspaceId, actor.role),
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
    const credential = await putIntegrationCredential(
      workspaceId,
      actor.user.id,
      actor.role,
      await request.json(),
    );

    return Response.json(credential, { status: 201 });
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
    await deleteIntegrationCredential(workspaceId, id, actor.role);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
