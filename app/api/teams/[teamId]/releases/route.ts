/**
 * app/api/teams/[teamId]/releases
 *
 * GET — The team's pipelines, ordered stages and releases
 *
 * POST — Create a release (members and above)
 *
 * PUT — Assign or clear the release on an issue
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as releases from "@/lib/services/releases";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const auth = await authenticateRequest(request, teamId, "GUEST");
    const actor = { userId: auth.user.id!, role: auth.role };
    const issueId = new URL(request.url).searchParams.get("issueId");
    const pipelines = await releases.listPipelines(teamId);
    const [list, selected] = await Promise.all([
      releases.listReleases(
        teamId,
        actor,
        request.nextUrl.searchParams.get("includeArchived") === "true",
      ),
      issueId
        ? releases.listIssueRelease(teamId, issueId, actor)
        : Promise.resolve(null),
    ]);

    return Response.json({
      releases: list.map((release) => ({
        id: release.id,
        name: release.name,
        pipelineId: release.pipelineId,
        stageId: release.stageId,
        owner: release.owner,
        description: release.description,
        targetDate: release.targetDate,
        completedAt: release.completedAt,
        version: release.version,
        revision: release.revision,
        archivedAt: release.archivedAt,
        issueCount: release.issues.length,
      })),
      pipelines: pipelines.map((pipeline) => ({
        id: pipeline.id,
        name: pipeline.name,
        type: pipeline.type,
        stages: pipeline.stages.map((stage) => ({
          id: stage.id,
          name: stage.name,
        })),
      })),
      selectedId: selected?.releaseId ?? null,
      stageId: selected?.stageId ?? null,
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

    const auth = await authenticateRequest(request, teamId);
    const body = await request.json();
    const release = await releases.createRelease(teamId, body, {
      userId: auth.user.id!,
      role: auth.role,
    });

    return Response.json(release, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}

export async function PUT(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;

    const auth = await authenticateRequest(request, teamId);
    const body = (await request.json()) as {
      issueId?: string;
      releaseId?: string | null;
      stageId?: string | null;
    };

    if (!("releaseId" in body))
      return Response.json(
        { error: "Supply a release id or null to clear" },
        { status: 400 },
      );
    if (!body.issueId) {
      return Response.json({ error: "issueId required" }, { status: 400 });
    }
    const selected = await releases.setIssueRelease(
      teamId,
      body.issueId,
      body.releaseId ?? null,
      body.stageId,
      { userId: auth.user.id!, role: auth.role },
    );

    return Response.json({ selected });
  } catch (error) {
    return jsonError(error);
  }
}
