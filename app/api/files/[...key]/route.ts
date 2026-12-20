/**
 * app/api/files/[...key]
 *
 * GET — A stored attachment's bytes (S3-compatible storage only). The key is
 * `verk/{teamId}/{issueId}/…`; the caller needs the team's session or API key
 * and must be allowed to see the issue. `?download=1` sends it as a download.
 *
 * Document assets and knowledge exports never load from here — only their own
 * authorized routes can stream them — so those prefixes answer 404.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { prisma } from "@/lib/db";
import {
  fileUrlForKey,
  openObject,
  streamedObjectResponse,
} from "@/lib/object-storage";
import { canSeeIssue } from "@/lib/services/guest-scope";

type Context = { params: Promise<{ key: string[] }> };

/** Private classes with their own authorized routes; this one never serves them. */
const PRIVATE_PREFIXES = ["verk-assets/", "verk-exports/"];

const NOT_FOUND = () =>
  Response.json({ error: "Not found", code: "NOT_FOUND" }, { status: 404 });

export async function GET(request: NextRequest, context: Context) {
  try {
    const segments = (await context.params).key;
    const key = segments.join("/");
    // Key shape: verk/{teamId}/{issueId}/{random-suffix-name}
    const teamId = segments[0] === "verk" ? segments[1] : undefined;

    if (!teamId || PRIVATE_PREFIXES.some((prefix) => key.startsWith(prefix))) {
      return NOT_FOUND();
    }

    // Guests may view attachments, so GUEST is the floor.
    const auth = await authenticateRequest(request, teamId, "GUEST");

    // The key's team is not proof of the issue's: the attachment row is.
    if (segments[2] === "projects" && segments[3]) {
      const projectId = segments[3];

      if (
        auth.role === "GUEST" &&
        auth.guestProjectIds.length &&
        !auth.guestProjectIds.includes(projectId)
      )
        return NOT_FOUND();
      const file = await prisma.projectFile.findFirst({
        where: {
          projectId,
          project: { teamId },
          url: fileUrlForKey(key),
          contentHash: { not: null },
        },
        select: { name: true, url: true },
      });

      if (!file) return NOT_FOUND();
      const object = await openObject(file.url);

      if (!object?.ok) return NOT_FOUND();

      return streamedObjectResponse(object, {
        fileName: file.name,
        download: true,
        cacheControl: "private, no-store",
      });
    }
    const attachment = await prisma.attachment.findFirst({
      where: { url: fileUrlForKey(key) },
      select: {
        name: true,
        issue: {
          select: {
            id: true,
            teamId: true,
            projectId: true,
            visibility: true,
            creatorId: true,
            assigneeId: true,
          },
        },
      },
    });

    if (
      !attachment ||
      attachment.issue.teamId !== teamId ||
      !(await canSeeIssue(teamId, auth.user.id, attachment.issue))
    ) {
      // A file uploaded from the composer before its issue exists: only its
      // uploader may read it until `createIssue` links it to an issue.
      const pending = await prisma.pendingUpload.findFirst({
        where: {
          url: fileUrlForKey(key),
          teamId,
          userId: auth.user.id ?? "",
        },
        select: { name: true },
      });

      if (!pending) return NOT_FOUND();
      const pendingObject = await openObject(fileUrlForKey(key));

      if (!pendingObject || !pendingObject.ok) return NOT_FOUND();

      return streamedObjectResponse(pendingObject, {
        fileName: pending.name,
        download: false,
        cacheControl: "private, no-store",
      });
    }
    const object = await openObject(fileUrlForKey(key));

    if (!object || !object.ok) return NOT_FOUND();

    // A key never changes its bytes, so a signed-in browser may keep its copy.
    return streamedObjectResponse(object, {
      fileName: attachment.name,
      download: new URL(request.url).searchParams.get("download") === "1",
      cacheControl: "private, max-age=31536000, immutable",
    });
  } catch (error) {
    return jsonError(error);
  }
}
