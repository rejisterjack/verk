import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createWorkspaceInvite,
  listWorkspaceInvites,
} from "@/lib/services/workspaces";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

function requestOrigin(request: NextRequest) {
  return (
    process.env.AUTH_URL ??
    `${request.headers.get("x-forwarded-proto") ?? "http"}://${
      request.headers.get("x-forwarded-host") ??
      request.headers.get("host") ??
      "localhost:23817"
    }`
  );
}

/** Outstanding invites. Admin-only: the list carries email addresses. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;

    await authenticateWorkspaceRequest(request, workspaceId, "ADMIN");
    const invites = await listWorkspaceInvites(workspaceId);

    return Response.json({
      invites: invites.map((invite) => ({
        id: invite.id,
        email: invite.email,
        role: invite.role,
        expiresAt: invite.expiresAt.toISOString(),
      })),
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
    const auth = await authenticateWorkspaceRequest(
      request,
      workspaceId,
      "ADMIN",
    );
    const body = (await request.json()) as { email?: string; role?: string };
    const result = await createWorkspaceInvite(
      workspaceId,
      auth.user.id,
      { email: String(body.email ?? ""), role: String(body.role ?? "MEMBER") },
      auth.role,
      requestOrigin(request),
    );

    return Response.json(
      {
        id: result.invite.id,
        email: result.invite.email,
        role: result.invite.role,
        // The raw invite URL is shown exactly once, like team invites.
        inviteUrl: result.inviteUrl,
        emailSent: result.emailSent,
      },
      { status: 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
