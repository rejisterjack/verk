import type { NextRequest } from "next/server";

import { NextResponse } from "next/server";

import { legacyRoute, renderableShape, withQuery } from "@/lib/canonical-urls";

/**
 * The two directions of ADR 0024, run from the proxy while `VERK_CANONICAL_URLS=1` (row 7.07).
 *
 * - A Linear-shaped deep link (`/{workspace}/issue/KEY-1`, `/project/…`, `/cycle/…`,
 *   `/view/…`, `/document/…`) is rendered under its own address: the request is rewritten
 *   internally to the `/t/…` page that already implements it, so the address bar, a copied
 *   link and history all show the canonical URL with no page having moved yet.
 * - The legacy `/t/…` twin of exactly those shapes answers with a 307 to the canonical URL.
 *
 * The set is the same on both sides, which is what keeps a visitor from bouncing forever: a
 * rewritten request does not pass through the proxy again. Everything else under `/t/…` — the
 * issue list, inbox, my-issues, settings — answers 200 as before, so in-app navigation and
 * server actions are untouched; the row's `do:` note asks for the legacy routes to stay
 * resolvable, and they do. A resource the actor may not read resolves to nothing here, and
 * the legacy page then answers for itself (a 404, or a redirect to login) — never a redirect
 * that says which.
 *
 * Only reads are touched: a POST to a legacy path is a server action and must reach its page.
 */
export async function canonicalUrlResponse(
  request: NextRequest,
  userId: string | undefined,
): Promise<Response | undefined> {
  if (!userId) return undefined;
  if (request.method !== "GET" && request.method !== "HEAD") return undefined;
  if (request.headers.get("next-action")) return undefined;

  const { pathname, search } = request.nextUrl;
  const renderable = renderableShape(pathname);

  if (renderable) {
    const { resolveLinearShape } =
      await import("@/lib/services/canonical-urls");
    const resolved = await resolveLinearShape(renderable, userId);

    if (resolved.status !== "ok" || !resolved.path.startsWith("/t/")) {
      return undefined;
    }

    return NextResponse.rewrite(
      new URL(withQuery(resolved.path, search), request.url),
      { request: { headers: request.headers } },
    );
  }

  const legacy = legacyRoute(pathname, search);

  if (!legacy) return undefined;

  const { canonicalUrlForLegacy } =
    await import("@/lib/services/canonical-urls");
  const href = await canonicalUrlForLegacy(legacy, userId);

  return href
    ? NextResponse.redirect(new URL(withQuery(href, search), request.url), 307)
    : undefined;
}
