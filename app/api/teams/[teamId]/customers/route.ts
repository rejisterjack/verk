import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  listCustomers,
  saveCustomerAccount,
} from "@/lib/services/customer-requests";
type Context = { params: Promise<{ teamId: string }> };
export async function GET(request: NextRequest, context: Context) {
  try {
    const { teamId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(
      await listCustomers(
        teamId,
        actor,
        request.nextUrl.searchParams.get("includeArchived") === "true",
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
export async function POST(request: NextRequest, context: Context) {
  try {
    const { teamId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(
      await saveCustomerAccount(teamId, null, actor, await request.json()),
      { status: 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
