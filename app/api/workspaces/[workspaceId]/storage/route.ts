import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import { backupStatus } from "@/lib/services/backup-integrity";
import { storageReport } from "@/lib/services/storage-lifecycle";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

/**
 * GET — Object storage against the database, and how recent the last backup is.
 *
 * `unreferenced` lists objects no attachment, document asset or project file points at: a
 * list to judge, not to delete. `missing` lists rows that point at an object that is gone,
 * which is always a fault. Counts and key names only; no address anyone could open.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;

    await authenticateWorkspaceRequest(request, workspaceId, "ADMIN");
    const withStorage = request.nextUrl.searchParams.get("storage") === "1";
    const backup = await backupStatus();

    return Response.json({
      backup,
      storage: withStorage ? await storageReport() : null,
    });
  } catch (error) {
    return jsonError(error);
  }
}
