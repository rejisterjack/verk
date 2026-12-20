import type { NextRequest } from "next/server";
import { prisma } from "@/lib/db";
import { authenticateRequest, jsonError } from "@/lib/api-auth";
import {
  cycleHistoryAnalytics,
  ensureCycleScopeBackfilled,
  readCycleScopeEvents,
} from "@/lib/services/cycle-history";
import { AuthError } from "@/lib/errors";
type Context = { params: Promise<{ teamId: string; cycleId: string }> };

/**
 * app/api/teams/[teamId]/cycles/[cycleId]/history
 *
 * GET — The cycle's scope history as it was recorded: every scope event, the rollover
 * decision taken at its boundary, and the burndown, workload and completion replayed from them.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */
export async function GET(request: NextRequest, context: Context) {
  try {
    const { teamId, cycleId } = await context.params;

    await authenticateRequest(request, teamId);
    const cycle = await prisma.cycle.findFirst({
      where: { id: cycleId, teamId },
      select: {
        id: true,
        name: true,
        startDate: true,
        endDate: true,
        exceptionDates: true,
        scopeBackfilledAt: true,
      },
    });

    if (!cycle) throw new AuthError("Cycle not found", "NOT_FOUND", 404);
    await ensureCycleScopeBackfilled(cycle.id);
    const [events, rollover, analytics] = await Promise.all([
      readCycleScopeEvents(cycle.id),
      prisma.cycleRollover.findUnique({
        where: { sourceCycleId: cycle.id },
        select: {
          id: true,
          kind: true,
          policy: true,
          at: true,
          targetCycleId: true,
          carriedIssueIds: true,
          droppedIssueIds: true,
          closedIssueIds: true,
        },
      }),
      cycleHistoryAnalytics(cycle),
    ]);
    const carriedFrom = await prisma.cycleRollover.findMany({
      where: { targetCycleId: cycle.id },
      select: { id: true, sourceCycleId: true, kind: true, at: true, carriedIssueIds: true },
    });

    return Response.json({
      cycle,
      events,
      rollover,
      carriedFrom,
      analytics,
    });
  } catch (error) {
    return jsonError(error);
  }
}
