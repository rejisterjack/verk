import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  customerAccount,
  saveCustomerAccount,
} from "@/lib/services/customer-requests";
type Context = { params: Promise<{ teamId: string; customerId: string }> };
export async function GET(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(await customerAccount(teamId, customerId, actor), {
      headers: { "Cache-Control": "private, no-store" },
    });
  } catch (error) {
    return jsonError(error);
  }
}
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(
      await saveCustomerAccount(
        teamId,
        customerId,
        actor,
        await request.json(),
      ),
      { status: 200 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
