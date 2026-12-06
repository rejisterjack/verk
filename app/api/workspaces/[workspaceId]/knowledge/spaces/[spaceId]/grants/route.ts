import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import {
  listSpaceGrants,
  removeSpaceGrant,
  upsertSpaceGrant,
} from "@/lib/services/knowledge-grants";
import {
  knowledgePrincipalFromRequest,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; spaceId: string }> };

function assertSessionWrite(request: NextRequest) {
  if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
    throw new AuthError(
      "Service accounts change knowledge through proposals",
      "PROPOSAL_REQUIRED",
      403,
    );
  }
}

async function requireSpaceInWorkspace(spaceId: string, workspaceId: string) {
  const space = await prisma.knowledgeSpace.findFirst({
    where: { id: spaceId, workspaceId },
    select: { id: true },
  });

  if (!space) {
    throw new AuthError("Space not found", "NOT_FOUND", 404);
  }
}

/** The space's grants with resolved subject labels (MANAGE only). */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, spaceId } = await context.params;

    await requireSpaceInWorkspace(spaceId, workspaceId);
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    return Response.json({ grants: await listSpaceGrants(spaceId, principal) });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create or update a grant (upsert on spaceId+subjectType+subjectId). */
export async function POST(request: NextRequest, context: Context) {
  try {
    assertSessionWrite(request);
    const { workspaceId, spaceId } = await context.params;

    await requireSpaceInWorkspace(spaceId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as Record<string, unknown>;
    const grant = await upsertSpaceGrant(principal.userId, principal, spaceId, {
      subjectType: body.subjectType as never,
      subjectId: String(body.subjectId ?? ""),
      capability: body.capability as never,
      expiresAt: body.expiresAt ? new Date(String(body.expiresAt)) : null,
    });

    return Response.json(grant, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

/** Revoke a grant. Body: `{ grantId }`. */
export async function DELETE(request: NextRequest, context: Context) {
  try {
    assertSessionWrite(request);
    const { workspaceId, spaceId } = await context.params;

    await requireSpaceInWorkspace(spaceId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json().catch(() => ({}))) as {
      grantId?: string;
    };

    if (!body.grantId) {
      return Response.json({ error: "grantId is required" }, { status: 400 });
    }
    await removeSpaceGrant(principal.userId, principal, spaceId, body.grantId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
