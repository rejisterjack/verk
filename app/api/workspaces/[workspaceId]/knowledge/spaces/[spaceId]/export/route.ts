import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { objectStorageConfigured } from "@/lib/object-storage";
import { rateLimitShared } from "@/lib/rate-limit";
import { exportSpaceMarkdown } from "@/lib/services/knowledge-export";
import { listSpacePages } from "@/lib/services/knowledge-pages";
import {
  knowledgePrincipalFromRequest,
  requireSpaceCapability,
} from "@/lib/services/knowledge-policy";
import { prisma } from "@/lib/db";

type Context = { params: Promise<{ workspaceId: string; spaceId: string }> };

/** Deterministic Markdown ZIP of the pages the caller may view. */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, spaceId } = await context.params;
    const space = await prisma.knowledgeSpace.findFirst({
      where: { id: spaceId, workspaceId },
      select: { id: true },
    });

    if (!space) {
      return Response.json({ error: "Space not found" }, { status: 404 });
    }
    const principal = await knowledgePrincipalFromRequest(request, workspaceId);

    // Exports zip every visible page; throttle per subject (user or service
    // account) so repeated downloads cannot become a database amplifier.
    const exportSubject =
      principal.type === "user"
        ? principal.userId
        : principal.type === "serviceAccount"
          ? principal.serviceAccountId
          : "anonymous";
    const exportLimit = await rateLimitShared(
      `knowledge:export:${exportSubject}`,
      10,
      60 * 60_000,
    );

    if (!exportLimit.ok) {
      return Response.json({ error: "Too many requests" }, { status: 429 });
    }

    await requireSpaceCapability(spaceId, principal, "VIEW");
    const visible = await listSpacePages(spaceId, principal);

    // Large exports move to the durable queue: a serverless request should not
    // zip hundreds of pages inline. The completed job row becomes the authorized
    // download record (see …/knowledge/exports/{jobId}).
    if (objectStorageConfigured() && principal.type === "user") {
      const { ASYNC_EXPORT_MIN_PAGES } =
        await import("@/lib/services/knowledge-maintenance");

      if (visible.length >= ASYNC_EXPORT_MIN_PAGES) {
        const { enqueueJob } = await import("@/lib/services/jobs");
        const anchorTeam = await prisma.team.findFirst({
          where: { workspaceId },
          orderBy: { createdAt: "asc" },
          select: { id: true },
        });
        const job = await enqueueJob({
          kind: "knowledge.export_space",
          teamId: anchorTeam?.id ?? null,
          workspaceId,
          payload: {
            spaceId,
            workspaceId,
            pageIds: visible.map((page) => page.id),
            requestedById: principal.userId,
          },
        });

        return Response.json(
          { jobId: job.id, status: "queued", pages: visible.length },
          { status: 202 },
        );
      }
    }
    const zip = await exportSpaceMarkdown(
      spaceId,
      visible.map((page) => page.id),
    );

    // Audited export: ids only — never content. Anchored to the space's home team or
    // the workspace's first team.
    const anchor = await prisma.team.findFirst({
      where: { workspaceId },
      orderBy: { createdAt: "asc" },
      select: { id: true },
    });

    if (anchor) {
      const { noteKnowledgeEvent } =
        await import("@/lib/services/knowledge-events");

      await noteKnowledgeEvent({
        teamId: anchor.id,
        userId: principal.type === "user" ? principal.userId : "",
        type: "knowledge.export.taken",
        spaceId,
        payload: { pages: visible.length },
      });
    }

    return new Response(Buffer.from(zip), {
      headers: {
        "content-type": "application/zip",
        "content-disposition": `attachment; filename="knowledge-export.zip"`,
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}
