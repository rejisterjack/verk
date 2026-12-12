/**
 * app/api/cron/demo-reset
 *
 * Daily demo-host reset (bearer CRON_SECRET). Scheduled by vercel.json; DEMO_MODE hosts only.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { isDemoMode } from "@/lib/utils";

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;

  if (!secret) return new Response(null, { status: 404 });

  const header = request.headers.get("authorization");

  if (header !== `Bearer ${secret}`) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  if (!isDemoMode()) {
    return Response.json({ ok: true, skipped: true });
  }

  const { seedDemo } = await import("@/prisma/seed");

  await seedDemo();

  return Response.json({ ok: true });
}
