/**
 * app/api/openapi
 *
 * Internal route; see the documentation for this surface.
 *
 * Part of the surface documented in lib/openapi (served at /api/openapi).
 */

import { openApiDocument } from "@/lib/openapi";

export function GET() {
  return Response.json(openApiDocument, {
    headers: {
      "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    },
  });
}
