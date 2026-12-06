import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import {
  listDocumentGrants,
  removeDocumentGrant,
  upsertDocumentGrant,
} from "@/lib/services/knowledge-grants";
import {
  knowledgePrincipalFromRequest,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";
import { requirePageInWorkspace } from "@/lib/services/knowledge-pages";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

function assertSessionWrite(request: NextRequest) {
  if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
    throw new AuthError(
      "Service accounts change knowledge through proposals",
      "PROPOSAL_REQUIRED",
      403,
    );
  }
}

/** The page's direct grants with resolved subject labels (MANAGE only). */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    return Response.json({
      grants: await listDocumentGrants(pageId, principal),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create or update a direct page grant. */
export async function POST(request: NextRequest, context: Context) {
  try {
    assertSessionWrite(request);
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as Record<string, unknown>;
    const grant = await upsertDocumentGrant(
      principal.userId,
      principal,
      pageId,
      {
        subjectType: body.subjectType as never,
        subjectId: String(body.subjectId ?? ""),
        capability: body.capability as never,
        expiresAt: body.expiresAt ? new Date(String(body.expiresAt)) : null,
      },
    );

    return Response.json(grant, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

/** Revoke a direct page grant. Body: `{ grantId }`. */
export async function DELETE(request: NextRequest, context: Context) {
  try {
    assertSessionWrite(request);
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json().catch(() => ({}))) as {
      grantId?: string;
    };

    if (!body.grantId) {
      return Response.json({ error: "grantId is required" }, { status: 400 });
    }
    await removeDocumentGrant(
      principal.userId,
      principal,
      pageId,
      body.grantId,
    );

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
