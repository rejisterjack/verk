import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";
import {
  createKnowledgePage,
  listSpacePages,
} from "@/lib/services/knowledge-pages";

type Context = { params: Promise<{ workspaceId: string; spaceId: string }> };

/** The space's page tree, filtered to what the caller may view. */
export async function GET(_request: NextRequest, context: Context) {
  try {
    const { spaceId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const pages = await listSpacePages(spaceId, principal);

    return Response.json({ pages });
  } catch (error) {
    return jsonError(error);
  }
}

/** Create a page in the space (requires EDIT on the space). */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { spaceId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as Record<string, unknown>;
    const page = await createKnowledgePage(principal.userId, principal, {
      spaceId,
      title: String(body.title ?? ""),
      body: typeof body.body === "string" ? body.body : "",
      parentId:
        typeof body.parentId === "string" && body.parentId.length
          ? body.parentId
          : null,
    });

    return Response.json(page, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
