/**
 * app/api/cron/jobs
 *
 * Drains due background jobs and webhook retries (bearer CRON_SECRET). Not scheduled by vercel.json — see docs/deployment.md.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import {
  REQUEST_ID_HEADER,
  newRequestId,
  runWithContext,
  sanitizeRequestId,
} from "@/lib/request-context";
import { wakeInbox } from "@/lib/services/notifications";
import { processTriage } from "@/lib/services/triage-queue";
import { runDueJobs } from "@/lib/services/jobs";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;

  if (!secret) return new Response(null, { status: 404 });
  if (request.headers.get("authorization") !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  // The invocation's id prefixes every job log line this run writes.
  const requestId =
    sanitizeRequestId(request.headers.get(REQUEST_ID_HEADER)) ??
    `cron-${newRequestId()}`;

  const result = await runWithContext({ requestId }, () =>
    runDueJobs({ maxJobs: 100, budgetMs: 20_000 }),
  );

  await wakeInbox();
  const triage = await processTriage();
  return Response.json({...result,triage}, { headers: { [REQUEST_ID_HEADER]: requestId } });
}
