/**
 * app/api/teams/[teamId]/uploads
 *
 * POST — Upload a file before its issue exists (members and above; 10 MB; real
 *      bytes must match the type). Body: multipart `file`. The response
 *      `{ id, url, name, size, contentType }`: pass `id` in `createIssue.attachmentIds`
 *      and reference `url` from the description.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  createPendingUpload,
  sweepPendingUploads,
} from "@/lib/services/pending-uploads";

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    const form = await request.formData();
    const file = form.get("file");

    if (!(file instanceof File)) {
      return Response.json({ error: "file required" }, { status: 400 });
    }
    // Abandoned uploads are swept lazily, by the next person who needs the table.
    void sweepPendingUploads().catch(() => undefined);
    const upload = await createPendingUpload(teamId, auth.user.id!, file);

    return Response.json(
      {
        id: upload.id,
        url: upload.url,
        name: upload.name,
        size: upload.size,
        contentType: upload.contentType,
      },
      { status: 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
