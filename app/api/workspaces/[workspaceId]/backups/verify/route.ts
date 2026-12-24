import { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { verifyRestore, type BackupManifest } from "@/lib/services/backup-integrity";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

/**
 * POST — Reads a restored target back against the manifest of the backup it came from.
 *
 * The body is the manifest file the backup script wrote (`<dump>.json`). Run this on an
 * isolated target right after the restore and before anything writes to it. It changes
 * nothing: it compares the counts by table, checks the schema is not older than the backup's,
 * and looks for every stored object the database points at.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;

    await authenticateWorkspaceRequest(request, workspaceId, "ADMIN");
    const manifest = (await request.json().catch(() => null)) as Partial<BackupManifest> | null;

    if (!manifest || manifest.version !== 2 || !manifest.counts)
      return Response.json(
        {
          error:
            "Send the version 2 manifest of a backup as the request body",
          },
        { status: 400 },
      );
    return Response.json(
      await verifyRestore(manifest as BackupManifest, {
        storage: request.nextUrl.searchParams.get("storage") !== "0",
      }),
    );
  } catch (error) {
    return jsonError(error);
  }
}
