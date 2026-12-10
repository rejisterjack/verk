import { NextRequest } from "next/server";

import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import { rateLimitShared } from "@/lib/rate-limit";
import {
  importMarkdownBundle,
  previewMarkdownImport,
} from "@/lib/services/knowledge-export";
import { createKnowledgePage } from "@/lib/services/knowledge-pages";
import {
  requireSpaceCapability,
  sessionKnowledgePrincipal,
} from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; spaceId: string }> };

/**
 * Import a Markdown ZIP bundle. `?dryRun=1` validates and previews without changing
 * anything; a plain POST creates the pages as drafts.
 */
export async function POST(request: NextRequest, context: Context) {
  try {
    const { workspaceId, spaceId } = await context.params;
    const space = await prisma.knowledgeSpace.findFirst({
      where: { id: spaceId, workspaceId },
      select: { id: true },
    });

    if (!space) {
      return Response.json({ error: "Space not found" }, { status: 404 });
    }
    if (request.headers.get("authorization")?.startsWith("Bearer vksa_")) {
      throw new AuthError(
        "Service accounts change knowledge through proposals",
        "PROPOSAL_REQUIRED",
        403,
      );
    }
    const principal = await sessionKnowledgePrincipal();

    await requireSpaceCapability(spaceId, principal, "EDIT");

    // Imports unzip, hash and page-create per file; throttle per user.
    const importLimit = await rateLimitShared(
      `knowledge:import:${principal.userId}`,
      10,
      60 * 60_000,
    );

    if (!importLimit.ok) {
      return Response.json({ error: "Too many requests" }, { status: 429 });
    }
    const zipBytes = new Uint8Array(await request.arrayBuffer());
    const dryRun = new URL(request.url).searchParams.get("dryRun") === "1";

    // Duplicate detection: same id + same content hash as an existing page → skipped.
    const existingPages = await prisma.document.findMany({
      where: { spaceId, archivedAt: null },
      select: { id: true, body: true },
    });
    const { sha256 } = await import("@/lib/utils");
    const existing = await Promise.all(
      existingPages.map(async (page) => ({
        id: page.id,
        bodyHash: await sha256(page.body),
      })),
    );

    if (dryRun) {
      return Response.json(previewMarkdownImport(zipBytes, existing));
    }
    const result = await importMarkdownBundle(
      spaceId,
      zipBytes,
      async (input) =>
        createKnowledgePage(principal.userId, principal, {
          spaceId: input.spaceId,
          title: input.title,
          body: input.body,
          source: input.source,
        }),
      existing,
    );

    return Response.json(result, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
