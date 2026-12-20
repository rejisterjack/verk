/**
 * app/api/teams/[teamId]/issues/[issueId]/links
 *
 * GET — External links (GitHub/GitLab pull requests, Sentry)
 *
 * POST — Attach an external link
 *
 * DELETE — Remove a link (?id=)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError, readableIssue } from "@/lib/api-auth";
import {
  addIssueLink,
  deleteIssueLink,
  listIssueLinks,
} from "@/lib/services/surface";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");

    await readableIssue(teamId, issueId, auth);
    return Response.json({ links: await listIssueLinks(teamId, issueId) });
  } catch (error) {
    return jsonError(error);
  }
}

export async function POST(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "MEMBER");

    await readableIssue(teamId, issueId, auth);
    const link = await addIssueLink(teamId, issueId, await request.json());

    return Response.json(link, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function DELETE(
  request: NextRequest,
  context: { params: Promise<{ teamId: string; issueId: string }> },
) {
  try {
    const { teamId, issueId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "MEMBER");
    const body = (await request.json()) as { id?: string };

    if (!body.id) {
      return Response.json({ error: "id required" }, { status: 400 });
    }
    await readableIssue(teamId, issueId, auth);
    await deleteIssueLink(teamId, issueId, body.id);

    return Response.json({ ok: true });
  } catch (error) {
    return jsonError(error);
  }
}
