import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import * as surface from "@/lib/services/surface";

/**
 * `PUT` — save a document. The body carries `baseBody` (what this edit started from);
 * the server three-way merges it with any save made in between, and answers 409 with
 * the current row only when the same lines truly conflict. This is the endpoint the
 * offline outbox's documentSave op targets, so a queued save lands exactly like an
 * online one.
 */
export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; documentId: string }> },
) {
  try {
    const { teamId, documentId } = await context.params;
    const auth = await authenticateRequest(request, teamId);
    const body = (await request.json()) as Record<string, unknown>;
    const doc = await surface.saveDocument(
      teamId,
      auth.user.id!,
      body,
      documentId,
    );

    return Response.json({
      id: doc.id,
      title: doc.title,
      body: doc.body,
      updatedAt: doc.updatedAt.toISOString(),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; documentId: string }> },
) {
  try {
    const { teamId, documentId } = await context.params;

    await authenticateRequest(request, teamId);
    await surface.deleteDocument(teamId, documentId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; documentId: string }> },
) {
  try {
    const { teamId, documentId } = await context.params;

    await authenticateRequest(request, teamId, "GUEST");
    const doc = await prisma.document.findFirst({
      where: { id: documentId, teamId },
      select: {
        id: true,
        title: true,
        body: true,
        projectId: true,
        initiativeId: true,
        updatedAt: true,
      },
    });

    if (!doc) {
      return Response.json({ error: "Document not found" }, { status: 404 });
    }

    return Response.json({
      id: doc.id,
      title: doc.title,
      body: doc.body,
      projectId: doc.projectId,
      initiativeId: doc.initiativeId,
      updatedAt: doc.updatedAt.toISOString(),
    });
  } catch (error) {
    return jsonError(error);
  }
}
