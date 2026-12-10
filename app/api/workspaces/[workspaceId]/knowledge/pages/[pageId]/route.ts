import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import { rateLimitShared } from "@/lib/rate-limit";
import {
  archiveKnowledgePage,
  getKnowledgePage,
  moveKnowledgePage,
  requirePageInWorkspace,
  updateKnowledgePage,
} from "@/lib/services/knowledge-pages";
import {
  knowledgePrincipalFromRequest,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";

type Context = { params: Promise<{ workspaceId: string; pageId: string }> };

/** Service accounts change knowledge through proposals, never direct writes. */
function assertSessionWrite(request: NextRequest) {
  if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
    throw new AuthError(
      "Service accounts change knowledge through proposals",
      "PROPOSAL_REQUIRED",
      403,
    );
  }
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);
    const detail = await getKnowledgePage(pageId, principal);

    return Response.json({
      id: detail.page.id,
      title: detail.page.title,
      body: detail.page.body,
      slug: detail.page.slug,
      parentId: detail.page.parentId,
      lifecycle: detail.page.lifecycle,
      inheritAccess: detail.page.inheritAccess,
      revision: detail.page.revision,
      currentRevisionId: detail.page.currentRevisionId,
      approvedRevisionId: detail.page.approvedRevisionId,
      archivedAt: detail.page.archivedAt,
      updatedAt: detail.page.updatedAt,
      space: detail.page.space,
      access: detail.access,
      headings: detail.headings,
      backlinks: detail.backlinks,
      revisions: detail.revisions,
    });
  } catch (error) {
    return jsonError(error);
  }
}

/**
 * Save a page. `baseMarkdown` enables the three-way merge; `revision` (or the If-Match
 * header) is the optimistic concurrency precondition — a stale value answers 412
 * STALE_REVISION and a true merge conflict answers 409 CONFLICT. `force: true` writes
 * the body as-is (explicit keep-local conflict resolution). `parentId`/`position` move
 * the page inside its space; `inheritAccess`/`ownerId` are metadata edits.
 */
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    assertSessionWrite(request);
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();

    // Saves are throttled per user independently of the global API limits so a
    // runaway client (or replaying outbox) cannot hammer revision writes.
    const saveLimit = await rateLimitShared(
      `knowledge:save:${principal.userId}`,
      60,
      60_000,
    );

    if (!saveLimit.ok) {
      return Response.json({ error: "Too many requests" }, { status: 429 });
    }
    const body = (await request.json()) as Record<string, unknown>;
    const ifMatch = request.headers.get("if-match");
    const headerRevision = ifMatch
      ? Number.parseInt(ifMatch.replace(/"/g, ""), 10)
      : NaN;

    // Moves are structural edits handled by their own service.
    if (body.parentId !== undefined || body.position !== undefined) {
      const moved = await moveKnowledgePage(
        principal.userId,
        principal,
        pageId,
        {
          ...(body.parentId !== undefined
            ? {
                parentId: body.parentId === null ? null : String(body.parentId),
              }
            : {}),
          ...(typeof body.position === "number"
            ? { position: body.position }
            : {}),
        },
      );

      return Response.json(moved);
    }

    const page = await updateKnowledgePage(
      principal.userId,
      principal,
      pageId,
      {
        ...(body.title !== undefined ? { title: String(body.title) } : {}),
        ...(body.body !== undefined ? { body: String(body.body) } : {}),
        ...(body.baseMarkdown !== undefined
          ? { baseMarkdown: String(body.baseMarkdown) }
          : {}),
        ...(typeof body.revision === "number"
          ? { revision: body.revision }
          : Number.isFinite(headerRevision)
            ? { revision: headerRevision }
            : {}),
        ...(body.force === true ? { force: true } : {}),
        ...(typeof body.inheritAccess === "boolean"
          ? { inheritAccess: body.inheritAccess }
          : {}),
        ...(body.ownerId !== undefined
          ? { ownerId: body.ownerId === null ? null : String(body.ownerId) }
          : {}),
      },
    );

    return Response.json({
      id: page.id,
      title: page.title,
      body: page.body,
      revision: page.revision,
      inheritAccess: page.inheritAccess,
      currentRevisionId: page.currentRevisionId,
      updatedAt: page.updatedAt,
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Archive a page (soft delete; revisions and history are kept). */
export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    assertSessionWrite(request);
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();

    await archiveKnowledgePage(principal.userId, principal, pageId);

    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
