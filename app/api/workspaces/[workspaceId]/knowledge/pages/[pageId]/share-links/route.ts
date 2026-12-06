import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import {
  createPageShareLink,
  revokePageShareLink,
} from "@/lib/services/knowledge-governance";
import { requirePageInWorkspace } from "@/lib/services/knowledge-pages";
import {
  knowledgePrincipalFromRequest,
  requireDocumentCapability,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

const PROPOSAL_GATE = "Service accounts change knowledge through proposals";

function assertSessionWrite(request: NextRequest) {
  if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
    throw new AuthError(PROPOSAL_GATE, "PROPOSAL_REQUIRED", 403);
  }
}

/** The page's share links (MANAGE; full tokens are never stored or returned again). */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    await requireDocumentCapability(pageId, principal, "MANAGE");
    const links = await prisma.documentShareLink.findMany({
      where: { documentId: pageId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        tokenPrefix: true,
        scope: true,
        expiresAt: true,
        revokedAt: true,
        accessCount: true,
        lastAccessAt: true,
        createdAt: true,
      },
    });

    return Response.json({ links });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create a share link. The full token is returned exactly once. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    assertSessionWrite(request);
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as {
      scope?: "VIEW" | "COMMENT";
      passcode?: string;
      expiresAt?: string | null;
    };
    const link = await createPageShareLink(
      principal.userId,
      principal,
      pageId,
      {
        scope: body.scope,
        passcode: body.passcode,
        expiresAt: body.expiresAt ? new Date(body.expiresAt) : null,
      },
    );

    return Response.json(link, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    assertSessionWrite(request);
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as { linkId?: string };

    if (!body.linkId) {
      return Response.json({ error: "linkId is required" }, { status: 400 });
    }
    await revokePageShareLink(principal, pageId, body.linkId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
