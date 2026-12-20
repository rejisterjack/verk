import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as draftsService from "@/lib/services/drafts";

/**
 * Your own drafts in this team (drafts are private to their author).
 * `?context=<key>` returns the one draft kept for the place the composer was
 * opened from (a project, a cycle, a parent issue), so it can be resumed there.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    const contextKey = request.nextUrl.searchParams.get("context");

    if (contextKey) {
      const draft = await draftsService.findContextDraft(
        teamId,
        auth.user.id!,
        contextKey,
      );

      return Response.json({ drafts: draft ? [draft] : [] });
    }

    return Response.json({
      drafts: await draftsService.listDrafts(teamId, auth.user.id!),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/**
 * Save a draft: `{ fields, draftId?, contextKey? }`. The offline queue uses this
 * to sync drafts; a `contextKey` keeps one live draft per place the composer opens from.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    const body = (await request.json()) as {
      fields?: unknown;
      draftId?: string | null;
      contextKey?: string | null;
    };
    const draft = await draftsService.saveDraft(
      teamId,
      auth.user.id!,
      body.fields ?? {},
      body.draftId ?? null,
      body.contextKey ?? null,
    );

    return Response.json({ id: draft.id }, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
