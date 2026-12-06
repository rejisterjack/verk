import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import {
  approvePageReview,
  listPageReviews,
  rejectPageReview,
  requestPageReview,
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

/** The page's review history (superseded reviews are flagged, never silently dropped). */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    await requireDocumentCapability(pageId, principal, "VIEW");
    const page = await prisma.document.findUnique({
      where: { id: pageId },
      select: { currentRevisionId: true },
    });

    return Response.json({
      reviews: await listPageReviews(pageId, page?.currentRevisionId ?? null),
    });
  } catch (error) {
    return jsonError(error);
  }
}

/** Open a review pinned to the page's current revision. */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    assertSessionWrite(request);
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as { reviewerIds?: string[] };
    const review = await requestPageReview(
      principal.userId,
      principal,
      pageId,
      Array.isArray(body.reviewerIds) ? body.reviewerIds : [],
    );

    return Response.json(review, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { workspaceId, pageId } = await context.params;

    assertSessionWrite(request);
    await requirePageInWorkspace(pageId, workspaceId);
    const principal = await sessionKnowledgePrincipal();
    const body = (await request.json()) as {
      reviewId?: string;
      decision?: "APPROVED" | "REJECTED";
      note?: string;
    };

    if (
      !body.reviewId ||
      (body.decision !== "APPROVED" && body.decision !== "REJECTED")
    ) {
      return Response.json(
        { error: "reviewId and decision are required" },
        { status: 400 },
      );
    }
    const decided =
      body.decision === "APPROVED"
        ? await approvePageReview(
            principal.userId,
            principal,
            pageId,
            body.reviewId,
            body.note,
          )
        : await rejectPageReview(
            principal.userId,
            principal,
            pageId,
            body.reviewId,
            body.note,
          );

    return Response.json(decided);
  } catch (error) {
    return jsonError(error);
  }
}
