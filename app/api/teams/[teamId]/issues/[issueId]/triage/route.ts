import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError, readableIssue } from "@/lib/api-auth";
import { decideTriage } from "@/lib/services/triage-queue";

export async function POST(request:NextRequest,context:{params:Promise<{teamId:string;issueId:string}>}) {
  try {
    const {teamId,issueId}=await context.params;
    const auth=await authenticateRequest(request,teamId,"MEMBER");
    await readableIssue(teamId,issueId,auth);
    return Response.json(await decideTriage(teamId,issueId,auth.user.id!,auth.role,await request.json()));
  }catch(error){return jsonError(error);}
}
