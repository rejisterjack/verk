import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as surface from "@/lib/services/surface";

function docShape(doc: {
  id: string;
  title: string;
  body: string;
  projectId: string | null;
  initiativeId: string | null;
  updatedAt: Date;
}) {
  return {
    id: doc.id,
    title: doc.title,
    body: doc.body,
    projectId: doc.projectId,
    initiativeId: doc.initiativeId,
    updatedAt: doc.updatedAt.toISOString(),
  };
}

/** The team's documents — also what an offline client caches for reading offline. */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");
    // Every legacy doc is a knowledge page now: filter through the policy so a
    // member without access to a restricted space never sees (or caches offline)
    // pages they cannot open. The knowledge policy answers 404-shaped silence.
    const { listTeamDocumentsForPrincipal } =
      await import("@/lib/services/knowledge-pages");
    const docs = await listTeamDocumentsForPrincipal(teamId, {
      type: "user",
      userId: auth.user.id!,
    });

    return Response.json({ documents: docs.map(docShape) });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create a document. */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId);
    const body = (await request.json()) as Record<string, unknown>;
    const doc = await surface.saveDocument(teamId, auth.user.id!, body);

    return Response.json(docShape(doc), { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
