/**
 * app/api/teams/[teamId]/issues/sync
 *
 * GET — Incremental pull for offline clients (issues changed since a cursor)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";
import { z } from "zod";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as issuesService from "@/lib/services/issues";

const stamp=z.iso.datetime().transform(value=>new Date(value));
const key=z.string().min(1).max(160);
const page=z.object({since:stamp,through:stamp.optional(),after:z.object({at:stamp,id:key}).optional(),
  cachedIds:z.array(key).max(500).default([])}).strict();

export async function POST(request:NextRequest,context:{params:Promise<{teamId:string}>}){
  try{
    const {teamId}=await context.params;
    const actor=await authenticateRequest(request,teamId,"GUEST");
    const cursor=page.parse(await request.json());
    return Response.json(await issuesService.pullIssuePage(teamId,actor.user.id!,actor.role,cursor),{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){return jsonError(error);}
}

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");
    const since = new URL(request.url).searchParams.get("since");

    if (!since) {
      return Response.json(
        { error: "since query param required", code: "BAD_REQUEST" },
        { status: 400 },
      );
    }

    const result = await issuesService.syncIssues(teamId, since, auth.user.id);

    return Response.json(result);
  } catch (error) {
    return jsonError(error);
  }
}
