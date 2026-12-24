import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { editProgress } from "@/lib/services/customer-requests";

export async function PATCH(request:NextRequest,context:{params:Promise<{teamId:string;customerId:string;requestId:string;updateId:string}>}) {
  try {
    const {teamId,customerId,requestId,updateId}=await context.params;
    const session=await authenticateRequest(request,teamId,"MEMBER");
    return Response.json(await editProgress(teamId,customerId,requestId,updateId,{userId:session.user.id!,role:session.role},await request.json()),{headers:{"Cache-Control":"private, no-store"}});
  }catch(error){return jsonError(error);}
}
