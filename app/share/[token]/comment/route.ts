import { NextRequest } from "next/server";

import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { rateLimitShared } from "@/lib/rate-limit";
import { getLiveShareLink } from "@/lib/services/knowledge-governance";

/**
 * Commenting through a share link. The link must be live AND scoped to COMMENT;
 * the commenter must be a signed-in user (identified by name in the thread), and
 * attempts are throttled. Nothing here grants page access — the comment lands on
 * the page and the reader keeps exactly the share link's scope.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  try {
    const { token } = await context.params;
    const session = await auth();

    if (!session?.user?.id) {
      return Response.json({ error: "Sign in to comment" }, { status: 401 });
    }
    const limit = await rateLimitShared(
      `share:comment:${session.user.id}`,
      10,
      60_000,
    );

    if (!limit.ok) {
      return Response.json({ error: "Too many requests" }, { status: 429 });
    }
    const link = await getLiveShareLink(token);

    if (!link || link.scope !== "COMMENT") {
      throw new AuthError(
        "This link does not allow comments",
        "FORBIDDEN",
        403,
      );
    }
    const form = await request.formData();
    const body = String(form.get("body") ?? "").trim();

    if (!body || body.length > 10_000) {
      throw new AuthError("Comment is empty or too long", "BAD_REQUEST", 400);
    }
    await prisma.documentComment.create({
      data: {
        documentId: link.documentId,
        authorId: session.user.id,
        body,
      },
    });

    return Response.redirect(
      new URL(`/share/${encodeURIComponent(token)}`, request.url),
      303,
    );
  } catch (error) {
    return Response.json(
      {
        error: error instanceof Error ? error.message : "Comment failed",
        code: (error as { code?: string })?.code ?? "BAD_REQUEST",
      },
      { status: (error as { status?: number })?.status ?? 400 },
    );
  }
}
