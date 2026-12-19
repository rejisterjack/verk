/**
 * app/api/teams/[teamId]/issues
 *
 * GET — A page of issues; filter=<json> takes the same filter tree as saved views
 *
 * POST — Create an issue (members and above)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import { withLinearFields } from "@/lib/priority";
import { consumeDraft } from "@/lib/services/drafts";
import * as issuesService from "@/lib/services/issues";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const auth = await authenticateRequest(request, teamId);
    const url = new URL(request.url);
    const status = url.searchParams.getAll("status");
    const triageRaw = url.searchParams.get("triage");
    const result = await issuesService.listIssues(
      teamId,
      {
        status:
          status.length === 1 ? status[0] : status.length ? status : undefined,
        priority: url.searchParams.get("priority") ?? undefined,
        cycleId: url.searchParams.get("cycleId") ?? undefined,
        assigneeId: url.searchParams.get("assigneeId") ?? undefined,
        projectId: url.searchParams.get("projectId") ?? undefined,
        number: url.searchParams.get("number") ?? undefined,
        triage: triageRaw == null ? undefined : triageRaw,
        archived: url.searchParams.get("archived") ?? undefined,
        parentId: url.searchParams.get("parentId") ?? undefined,
        topLevel: url.searchParams.get("topLevel") ?? undefined,
        filter: url.searchParams.get("filter") ?? undefined,
        search: url.searchParams.get("search") ?? undefined,
        cursor: url.searchParams.get("cursor") ?? undefined,
        take: url.searchParams.get("take") ?? undefined,
      },
      {
        userId: auth.user.id,
        access: {
          role: auth.role,
          guestProjectIds: auth.guestProjectIds,
        },
      },
    );

    return Response.json({
      ...result,
      issues: result.issues.map(withLinearFields),
    });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    const authResult = await authenticateRequest(request, teamId);
    let body: Record<string, unknown>;

    try {
      const parsed = await request.json();

      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return Response.json(
          { error: "Invalid JSON", code: "VALIDATION" },
          { status: 400 },
        );
      }
      body = parsed as Record<string, unknown>;
    } catch {
      return Response.json(
        { error: "Invalid JSON", code: "VALIDATION" },
        { status: 400 },
      );
    }
    const { draftId, ...input } = body;
    const issue = await issuesService.createIssue(
      teamId,
      authResult.user.id!,
      input,
      ...(typeof draftId === "string" && draftId
        ? [consumeDraft(teamId, authResult.user.id!, draftId)]
        : []),
    );

    return Response.json(withLinearFields(issue), { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
