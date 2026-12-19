import type { NextRequest } from "next/server";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { deleteContact, saveContact } from "@/lib/services/customer-requests";
type Context = {
  params: Promise<{ teamId: string; customerId: string; contactId: string }>;
};
export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId, contactId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    return Response.json(
      await saveContact(teamId, customerId, actor, {
        ...(await request.json()),
        id: contactId,
      }),
      { headers: { "Cache-Control": "private, no-store" } },
    );
  } catch (error) {
    return jsonError(error);
  }
}
export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { teamId, customerId, contactId } = await context.params;
    const session = await authenticateRequest(request, teamId, "MEMBER");
    const actor = { userId: session.user.id!, role: session.role };
    await deleteContact(teamId, customerId, contactId, actor);
    return new Response(null, { status: 204 });
  } catch (error) {
    return jsonError(error);
  }
}
