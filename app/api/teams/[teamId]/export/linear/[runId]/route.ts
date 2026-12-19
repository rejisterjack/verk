import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { recordAudit } from "@/lib/audit";
import { AuthError } from "@/lib/errors";
import {
  cancelLinearExport,
  downloadLinearExport,
  getLinearExport,
  exportManifest,
} from "@/lib/services/linear-export-jobs";

type Context = { params: Promise<{ teamId: string; runId: string }> };

async function owner(request: NextRequest, context: Context) {
  const { teamId, runId } = await context.params;
  const auth = await authenticateRequest(request, teamId, "MEMBER");
  if (auth.type !== "session")
    throw new AuthError("Sign in to manage background exports");
  return { teamId, runId, userId: auth.user.id!, user: auth.user };
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const { teamId, runId, userId, user } = await owner(request, context);
    const part = request.nextUrl.searchParams.get("part");
    if (request.nextUrl.searchParams.get("manifest") === "1")
      return exportManifest(teamId, userId, runId).catch(jsonError);
    if (part === null)
      return Response.json(await getLinearExport(teamId, userId, runId), {
        headers: { "Cache-Control": "private, no-store" },
      });
    if (!/^[1-9]\d{0,8}$/.test(part))
      throw new AuthError("Invalid part number", "BAD_REQUEST", 400);
    const response = await downloadLinearExport(
      teamId,
      userId,
      runId,
      Number(part),
    );
    await recordAudit({
      teamId,
      actor: { id: userId, name: user.name, email: user.email },
      action: "export.downloaded",
      targetType: "linear",
      targetId: runId,
      summary: `Downloaded Linear export part ${part}`,
      metadata: { format: "zip", part: Number(part) },
    });
    return response;
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { teamId, runId, userId } = await owner(request, context);
    await cancelLinearExport(teamId, userId, runId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
