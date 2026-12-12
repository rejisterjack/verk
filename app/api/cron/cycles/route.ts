/**
 * app/api/cron/cycles
 *
 * Daily cron (bearer CRON_SECRET): cycle rollover and snapshots, and it drains due background jobs. Scheduled by vercel.json.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { runDueJobs } from "@/lib/services/jobs";
import { runDailyMaintenance } from "@/lib/services/maintenance";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;

  if (!secret) return new Response(null, { status: 404 });

  const header = request.headers.get("authorization");

  if (header !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const maintenance = await runDailyMaintenance();
  const jobs = await runDueJobs({ maxJobs: 50, budgetMs: 8_000 });

  return Response.json({
    ...maintenance,
    jobs,
  });
}
