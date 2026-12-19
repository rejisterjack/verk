import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  changeRequest,
  deleteCustomerRequest,
} from "@/lib/services/customer-requests";
type Context = {
  params: Promise<{ teamId: string; customerId: string; requestId: string }>;
};
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId, requestId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(
      await changeRequest(
        teamId,
        customerId,
        requestId,
        actor,
        await request.json(),
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId, requestId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    await deleteCustomerRequest(teamId, requestId, actor, customerId);
    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
