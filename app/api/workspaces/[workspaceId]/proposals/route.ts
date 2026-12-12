/**
 * app/api/workspaces/[workspaceId]/proposals
 *
 * GET — Change proposals, newest first
 *
 * POST — Create a protected change proposal (service accounts change things this way); supports idempotencyKey and an originating snapshotId
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import type { NextRequest } from "next/server";

import { jsonError } from "@/lib/http-error";
import {
  createChangeProposal,
  listChangeProposals,
} from "@/lib/services/change-proposals";
import { authenticateServiceAccount } from "@/lib/services/service-accounts";
import { authenticateWorkspaceRequest } from "@/lib/workspace-auth";

const statuses = new Set([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "APPLIED",
  "FAILED",
]);

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const authorization = request.headers.get("authorization");
    const role = authorization?.startsWith("Bearer vksa_")
      ? (
          await authenticateServiceAccount(
            authorization,
            workspaceId,
            "proposals:read",
          )
        ).role
      : (await authenticateWorkspaceRequest(request, workspaceId)).role;
    const rawStatus = request.nextUrl.searchParams.get("status") ?? undefined;
    const status =
      rawStatus && statuses.has(rawStatus)
        ? (rawStatus as
            "PENDING" | "APPROVED" | "REJECTED" | "APPLIED" | "FAILED")
        : undefined;

    return Response.json({
      proposals: await listChangeProposals(workspaceId, role, status),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ workspaceId: string }> },
) {
  try {
    const { workspaceId } = await context.params;
    const authorization = request.headers.get("authorization");
    const body = (await request.json()) as {
      kind?: string;
      payload?: unknown;
      reason?: string;
      idempotencyKey?: string;
      snapshotId?: string;
      baseRevision?: number;
      teamId?: string;
    };
    // Accept either a flat `{kind, payload, ...}` or the legacy proposal body.
    const proposal =
      body.kind && body.payload !== undefined
        ? {
            kind: body.kind,
            payload: body.payload,
            reason: body.reason,
            ...(body.teamId ? { teamId: body.teamId } : {}),
          }
        : (body as unknown);

    if (authorization?.startsWith("Bearer vksa_")) {
      const serviceAccount = await authenticateServiceAccount(
        authorization,
        workspaceId,
        "proposals:write",
      );

      return Response.json(
        await createChangeProposal({
          workspaceId,
          proposal,
          serviceAccount,
          idempotencyKey: body.idempotencyKey ?? null,
          snapshotId: body.snapshotId ?? null,
          baseRevision: body.baseRevision ?? null,
        }),
        { status: 201 },
      );
    }
    const actor = await authenticateWorkspaceRequest(request, workspaceId);

    return Response.json(
      await createChangeProposal({
        workspaceId,
        proposal,
        proposedById: actor.user.id,
        idempotencyKey: body.idempotencyKey ?? null,
        snapshotId: body.snapshotId ?? null,
        baseRevision: body.baseRevision ?? null,
      }),
      { status: 201 },
    );
  } catch (error) {
    return jsonError(error);
  }
}
