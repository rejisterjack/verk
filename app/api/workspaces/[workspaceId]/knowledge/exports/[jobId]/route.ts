import { NextRequest } from "next/server";

import { prisma } from "@/lib/db";
import { AuthError } from "@/lib/errors";
import { jsonError } from "@/lib/http-error";
import { openObject, streamedObjectResponse } from "@/lib/object-storage";
import { sessionKnowledgePrincipal } from "@/lib/services/knowledge-policy";

type Context = { params: Promise<{ workspaceId: string; jobId: string }> };

/**
 * Authorized download for an asynchronous space export. The completed job row is
 * the record: only the user who requested the export may fetch it, the stored
 * blob URL is never exposed directly (authorized redirect, like page assets),
 * and availability ends when completed job rows are pruned (~14 days).
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { workspaceId, jobId } = await context.params;
    const principal = await sessionKnowledgePrincipal();
    const job = await prisma.backgroundJob.findFirst({
      where: { id: jobId, kind: "knowledge.export_space" },
    });

    if (!job || (job.workspaceId && job.workspaceId !== workspaceId)) {
      return Response.json({ error: "Export not found" }, { status: 404 });
    }
    const payload = (job.payload ?? {}) as Record<string, unknown>;

    if (payload.requestedById !== principal.userId) {
      throw new AuthError(
        "This export belongs to someone else",
        "FORBIDDEN",
        403,
      );
    }
    if (job.status === "queued" || job.status === "running") {
      return Response.json({ status: job.status }, { status: 202 });
    }
    if (job.status === "failed") {
      return Response.json(
        { error: "Export failed", status: "failed" },
        { status: 410 },
      );
    }
    const blobUrl =
      typeof payload.blobUrl === "string" ? payload.blobUrl : null;

    if (!blobUrl) {
      return Response.json({ error: "Export not found" }, { status: 404 });
    }
    const name = `knowledge-export-${String(payload.spaceId ?? "space")}.zip`;
    const object = await openObject(blobUrl);

    if (object) {
      return object.ok
        ? streamedObjectResponse(object, {
            fileName: name,
            download: true,
            cacheControl: "private, no-store",
          })
        : Response.json({ error: "Export not found" }, { status: 404 });
    }

    return Response.redirect(
      `${blobUrl}?download=${encodeURIComponent(name)}`,
      302,
    );
  } catch (error) {
    return jsonError(error);
  }
}
