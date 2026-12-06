import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import {
  createDocumentAsset,
  listDocumentAssets,
} from "@/lib/services/knowledge-assets";
import { requirePageInWorkspace } from "@/lib/services/knowledge-pages";
import {
  knowledgePrincipalFromRequest,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

/** The page's assets (metadata only — raw storage URLs never leave the server). */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    return Response.json({
      assets: await listDocumentAssets(pageId, principal),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Upload an asset (multipart `file`). EDIT on the page; MIME signature validated. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
      throw new AuthError(
        "Service accounts change knowledge through proposals",
        "PROPOSAL_REQUIRED",
        403,
      );
    }
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const form = await request.formData();
    const file = form.get("file");

    if (!(file instanceof File)) {
      return Response.json({ error: "file is required" }, { status: 400 });
    }
    const asset = await createDocumentAsset(
      principal.userId,
      principal,
      pageId,
      file,
    );

    return Response.json(asset, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
