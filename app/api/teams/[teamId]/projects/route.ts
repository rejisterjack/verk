/**
 * app/api/teams/[teamId]/projects
 *
 * GET — The team's projects (with rolled-up progress and health)
 *
 * POST — Create a project with optional startDate/targetDate (start after target is rejected)
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { archivedPlanningRecords } from "@/lib/services/planning-archive";
import { NextRequest } from "next/server";

import { authenticateRequest, jsonError } from "@/lib/api-auth";
import * as projectsService from "@/lib/services/projects";

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ teamId: string }> },
) {
  try {
    const { teamId } = await context.params;
    if (request.nextUrl.searchParams.get("archived") === "1") {
      const actor = await authenticateRequest(request, teamId, "MEMBER");
      return Response.json({
        projects: await archivedPlanningRecords(teamId, "project", actor.role),
      });
    }

    const auth = await authenticateRequest(request, teamId);

    return Response.json({
      projects: await projectsService.listProjects(teamId, auth.user.id),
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

    const actor = await authenticateRequest(request, teamId, "MEMBER");
    const body = await request.json();
    const project = await projectsService.createProject(
      teamId,
      body,
      actor.role,
    );

    return Response.json(project, { status: 201 });
  } catch (error) {
    return jsonError(error);
  }
}
