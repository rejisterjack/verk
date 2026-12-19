import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { shareProgress } from "@/lib/services/customer-requests";
type Context = {
  params: Promise<{ teamId: string; customerId: string; requestId: string }>;
};
export async function POST(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId, requestId } = await context.params;
    const session = await authenticateRequest(request, teamId, "ADMIN");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(
      await shareProgress(
        teamId,
        customerId,
        requestId,
        actor,
        (await request.json()).days,
      ),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
