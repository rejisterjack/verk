import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { addCustomerRequest } from "@/lib/services/customer-requests";
type Context = { params: Promise<{ teamId: string; customerId: string }> };
export async function POST(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(
      await addCustomerRequest(teamId, customerId, await request.json(), actor),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
