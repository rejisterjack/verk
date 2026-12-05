import { prisma } from "@/lib/db";
import {
  REQUEST_ID_HEADER,
  newRequestId,
  sanitizeRequestId,
} from "@/lib/request-context";

export const dynamic = "force-dynamic";

/** Liveness plus a database round trip. Echoes the caller's request id when well-formed. */
export async function GET(request: Request) {
  const started = Date.now();
  const requestId =
    sanitizeRequestId(request.headers.get(REQUEST_ID_HEADER)) ?? newRequestId();
  const headers = { [REQUEST_ID_HEADER]: requestId };

  try {
    await prisma.$queryRaw`SELECT 1`;

    return Response.json(
      {
        ok: true,
        status: "healthy",
        demo: process.env.DEMO_MODE === "true",
        latencyMs: Date.now() - started,
      },
      { headers },
    );
  } catch {
    return Response.json(
      {
        ok: false,
        status: "unhealthy",
        latencyMs: Date.now() - started,
      },
      { status: 503, headers },
    );
  }
}
