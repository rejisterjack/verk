import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { AuthError } from "@/lib/errors";
import { rateLimitShared } from "@/lib/rate-limit";
import {
  startLinearExport,
  listLinearExports,
} from "@/lib/services/linear-export-jobs";
import { recordAudit } from "@/lib/audit";
import { buildLinearExport } from "@/lib/services/linear-export";

/**
 * `GET ?archived=1`. Members and above; guests can't export. A ZIP download in Linear's shape:
 * `issues.csv` in Linear's CSV columns, project documents as Markdown, attached files as files.
 * Capped at 20,000 issues like the CSV export; `X-Truncated: 1` says when the cap was hit.
 */
export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    if (request.nextUrl.searchParams.get("runs") === "1") {
      if (auth.type !== "session")
        throw new AuthError("Sign in to manage background exports");
      return Response.json(await listLinearExports(teamId, auth.user.id!), {
        headers: { "Cache-Control": "private, no-store" },
      });
    }
    const includeArchived =
      new URL(request.url).searchParams.get("archived") === "1";
    const { bytes, summary } = await buildLinearExport(teamId, auth.team.slug, {
      includeArchived,
      userId: auth.user.id,
      access: {
        role: auth.role,
        guestProjectIds: auth.type === "apiKey" ? auth.guestProjectIds : [],
      },
      origin: (process.env.AUTH_URL ?? "").replace(/\/$/, ""),
    });
    const stamp = new Date().toISOString().slice(0, 10);

    await recordAudit({
      teamId,
      actor: {
        id: auth.user.id!,
        name: auth.user.name,
        email: auth.user.email,
      },
      action: "export.downloaded",
      targetType: "linear",
      summary: `Exported ${summary.issues} issues in Linear's shape`,
      metadata: { format: "zip", ...summary, includeArchived },
    });

    return new Response(bytes, {
      headers: {
        "Content-Type": "application/zip",
        "Content-Disposition": `attachment; filename="${auth.team.slug}-linear-${stamp}.zip"`,
        "X-Truncated": summary.truncated ? "1" : "0",
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const auth = await authenticateRequest(request, teamId, "MEMBER");
    if (auth.type !== "session")
      throw new AuthError("Sign in to manage background exports");
    if (
      !(
        await rateLimitShared(
          `linear-export:${teamId}:${auth.user.id}`,
          4,
          60000,
        )
      ).ok
    )
      throw new AuthError(
        "Too many export requests. Try again later.",
        "RATE_LIMITED",
        429,
      );
    const run = await startLinearExport(
      teamId,
      auth.user.id!,
      request.nextUrl.searchParams.get("archived") === "1",
    );
    return Response.json(run, {
      status: 202,
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return jsonError(error);
  }
}
