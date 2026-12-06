import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  deleteDocumentAsset,
  resolveDocumentAsset,
} from "@/lib/services/knowledge-assets";
import {
  knowledgePrincipalFromRequest,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";

type Context = {
  params: Promise<{ workspaceId: string; pageId: string; assetId: string }>;
};

/** Authorized download: VIEW on the page, then a redirect to the stored bytes. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, assetId } = await context.params;
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);
    const asset = await resolveDocumentAsset(assetId, principal);
    const download = new URL(request.url).searchParams.get("download") === "1";
    const name = new URL(request.url).searchParams.get("name") ?? asset.name;

    return Response.redirect(
      `${asset.url}${download ? `?download=${encodeURIComponent(name)}` : ""}`,
      302,
    );
  } catch (error) {
    return jsonError(error);
  }
}

/** Delete an asset (uploader or MANAGE). */
export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { workspaceId, assetId } = await context.params;
    const principal = await sessionKnowledgePrincipal();

    // The service re-checks page binding through the asset's document + policy.
    void workspaceId;
    await deleteDocumentAsset(principal.userId, principal, assetId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
