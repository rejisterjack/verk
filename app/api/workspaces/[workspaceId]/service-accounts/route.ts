import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createServiceAccount,
  listServiceAccounts,
  revokeServiceAccount,
} from "@/lib/services/service-accounts";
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
      serviceAccounts: await listServiceAccounts(workspaceId, actor.role),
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
    const result = await createServiceAccount(
      workspaceId,
      actor.user.id,
      actor.role,
      await request.json(),
    );

    return Response.json(result, { status: 201 });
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
    await revokeServiceAccount(workspaceId, id, actor.role);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
