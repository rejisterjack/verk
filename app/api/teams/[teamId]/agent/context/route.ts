import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { agentContextEnabled } from "@/lib/feature-flags";
import { rateLimitShared } from "@/lib/rate-limit";
import { buildContextSnapshot } from "@/lib/services/agent-context";

type Context = { params: Promise<{ teamId: string }> };

/**
 * Build a context snapshot for any target. Body: `{ kind, targetId, tokenBudget?,
 * allowDrafts? }`. Strict budget: required/pinned content that cannot fit answers 422
 * CONTEXT_BUDGET_EXCEEDED naming the oversized items — nothing is silently omitted.
 */
export async function POST(request: NextRequest, context: Context) {
  try {
    if (!agentContextEnabled()) {
      return Response.json(
        { error: "Agent context is disabled" },
        { status: 404 },
      );
    }
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");

    // Context packs assemble several queries per build; throttle per caller so a
    // misbehaving agent cannot turn this into a database amplifier.
    const contextLimit = await rateLimitShared(
      `agent:context:${auth.user.id}`,
      10,
      60_000,
    );

    if (!contextLimit.ok) {
      return Response.json({ error: "Too many requests" }, { status: 429 });
    }
    const body = (await request.json()) as {
      kind?: string;
      targetId?: string;
      tokenBudget?: number;
      allowDrafts?: boolean;
    };
    const kind = body.kind ?? "issue";

    if (
      !["issue", "feature", "phase", "project", "workspace"].includes(kind) ||
      !body.targetId
    ) {
      return Response.json(
        {
          error:
            "kind (issue|feature|phase|project|workspace) and targetId are required",
        },
        { status: 400 },
      );
    }
    const pack = await buildContextSnapshot(
      { kind, id: body.targetId } as never,
      { type: "user", userId: auth.user.id! },
      {
        createdById: auth.user.id!,
        tokenBudget: body.tokenBudget,
        allowDrafts: body.allowDrafts,
        strictBudget: true,
      },
    );

    return Response.json(
      {
        snapshotId: pack.snapshotId,
        uri: `verk://context/${pack.snapshotId}`,
        hash: pack.contentHash,
        tokenEstimate: pack.tokenEstimate,
        tokenBudget: pack.tokenBudget,
        markdown: pack.markdown,
        manifest: pack.manifest,
      },
      { status: 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
