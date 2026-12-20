import type { NextAuthRequest } from "next-auth";
import type { NextFetchEvent, NextRequest } from "next/server";

import NextAuth from "next-auth";
import { NextResponse, after } from "next/server";

import { renderableShape } from "@/lib/canonical-urls";
import { canonicalUrlResponse } from "@/lib/canonical-redirects";
import { authConfig } from "@/lib/auth.config";
import {
  canonicalUrlsEnabled,
  knowledgeWorkspaceEnabled,
} from "@/lib/feature-flags";
import {
  REQUEST_ID_HEADER,
  newRequestId,
  runWithContext,
  sanitizeRequestId,
} from "@/lib/request-context";
import { buildContentSecurityPolicy } from "@/lib/security-headers.mjs";

/**
 * `auth` is typed as a bag of overloads, but called with a request and a Next fetch event
 * it is the inline middleware form (see next-auth/lib/index.js), which always answers with
 * a Response: the next response, a redirect, or the one the `authorized` callback returned.
 */
type InlineAuth = (
  request: NextRequest,
  event: NextFetchEvent,
) => Promise<Response>;

/** The wrapped form: the gate, then the handler with `request.auth` set, which may decline. */
type GatedAuth = (
  request: NextRequest,
  event: NextFetchEvent,
) => Promise<Response | undefined>;

const nextAuth = NextAuth(authConfig).auth;
const auth = nextAuth as unknown as InlineAuth;

const canonicalUrls = canonicalUrlsEnabled();

/**
 * With canonical URLs on (ADR 0024), the session gate doubles as the canonical-URL handler's
 * session read: one token check serves the redirect decision and the page. Off, the gate is
 * the inline form it always was.
 */
const gated: GatedAuth = canonicalUrls
  ? ((nextAuth as unknown as (fn: typeof gatedMiddleware) => GatedAuth)(
      gatedMiddleware,
    ))
  : async () => undefined;

/** Where Auth.js sends a signed-out visitor: the sign-in page, back to the same URL. */
function signInUrl(request: NextRequest) {
  const url = request.nextUrl.clone();

  url.pathname = authConfig.pages.signIn;
  url.searchParams.set("callbackUrl", request.nextUrl.href);

  return url;
}

/**
 * Auth.js runs a wrapped handler even when `authorized` answered `false` — it expects the
 * handler to look at `request.auth` itself — so the gate's own verdict is applied here, exactly
 * as the inline form would have, before the canonical-URL handler gets a turn.
 */
async function gatedMiddleware(request: NextAuthRequest) {
  const verdict = await authConfig.callbacks.authorized?.({
    request,
    auth: request.auth,
  });

  if (verdict && typeof verdict === "object") return verdict as Response;
  if (verdict === false) return NextResponse.redirect(signInUrl(request));

  return canonicalUrlResponse(request, request.auth?.user?.id);
}

const isDev = process.env.NODE_ENV === "development";

/** Pages behind the session gate. API routes authenticate themselves. */
const PROTECTED_PAGES = [
  "/t",
  "/w",
  "/onboarding",
  "/account",
  "/login",
  "/register",
];

function isProtectedPage(pathname: string) {
  return PROTECTED_PAGES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

/**
 * API families and app pages whose writes may queue a background job or a webhook
 * delivery. The MCP endpoint is not here: nearly all of its calls are reads, so
 * lib/mcp/http.ts queues the drain itself, only after a request that wrote.
 */
const QUEUEING_PATHS = [
  "/api/teams/",
  "/api/workspaces/",
  // Server actions post to the page they are rendered on.
  "/t/",
  "/w/",
];

function writeMayQueueWork(pathname: string, method: string) {
  if (method === "GET" || method === "HEAD" || method === "OPTIONS") {
    return false;
  }

  return QUEUEING_PATHS.some((prefix) => pathname.startsWith(prefix));
}

/** A fresh nonce per document: base64 of 16 random bytes, header- and attribute-safe. */
function newNonce() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));

  return btoa(String.fromCharCode(...bytes));
}

/**
 * Auth.js answers with a bare `NextResponse.next()` (or a redirect), which forwards no
 * request headers. Re-attach the ones the page render reads — the nonce — exactly the
 * way `NextResponse.next({ request: { headers } })` does, so the two scripts that are
 * ours (the pre-paint appearance script and the theme provider's) can carry it.
 */
function forwardRequestHeaders(response: Response, headers: Headers) {
  const names: string[] = [];

  headers.forEach((value, key) => {
    response.headers.set(`x-middleware-request-${key}`, value);
    names.push(key);
  });
  response.headers.set("x-middleware-override-headers", names.join(","));
}

/**
 * Runs for every document, plus the API routes that may queue work. Four jobs:
 *
 * - Content-Security-Policy: a per-request nonce, handed to Next.js through the request
 *   headers so it lands on every script the framework emits (scripts carry no
 *   'unsafe-inline').
 * - The session gate for app pages. Each page request also carries a request id: a
 *   well-formed incoming `x-request-id` is kept, anything else gets a fresh one, and it
 *   is echoed back so a report from the browser can be matched to the logs that served it.
 * - A switched-off knowledge surface answers 404 on its REST routes, exactly like its pages.
 * - With `VERK_CANONICAL_URLS=1`, the Linear-shaped deep links render under their own address
 *   and their legacy `/t/…` twins redirect to them (lib/canonical-redirects.ts).
 * - After a write that may have queued work, the job queue is drained briefly, so
 *   deliveries and reindexing do not wait for the daily cron.
 */
export default async function proxy(
  request: NextRequest,
  event: NextFetchEvent,
) {
  const { pathname } = request.nextUrl;
  const requestId =
    sanitizeRequestId(request.headers.get(REQUEST_ID_HEADER)) ?? newRequestId();
  const isDocument = !pathname.startsWith("/api/");
  const nonce = isDocument ? newNonce() : null;
  const contentSecurityPolicy = nonce
    ? buildContentSecurityPolicy(isDev, nonce)
    : null;

  if (nonce && contentSecurityPolicy) {
    // Next.js reads both back from the request when it renders the document.
    request.headers.set("x-nonce", nonce);
    request.headers.set("Content-Security-Policy", contentSecurityPolicy);
  }

  if (
    !isDocument &&
    !knowledgeWorkspaceEnabled() &&
    pathname.includes("/knowledge/")
  ) {
    return NextResponse.json(
      { error: "Not found", code: "NOT_FOUND" },
      { status: 404 },
    );
  }

  let response: Response;

  if (isProtectedPage(pathname)) {
    // The gate answers with a redirect when the visitor is signed out, or with the canonical
    // redirect (ADR 0024) when the path has one; otherwise it declines and the page renders.
    response =
      (await (canonicalUrls ? gated(request, event) : auth(request, event))) ??
      NextResponse.next({ request: { headers: request.headers } });
    // A response the gate built itself forwards the request headers already.
    if (
      contentSecurityPolicy &&
      !response.headers.has("x-middleware-override-headers")
    ) {
      forwardRequestHeaders(response, request.headers);
    }
  } else if (canonicalUrls && renderableShape(pathname)) {
    // A Linear-shaped URL is not a gated page; only the canonical handler wants a session.
    response =
      (await gated(request, event)) ??
      NextResponse.next({ request: { headers: request.headers } });
  } else {
    response = isDocument
      ? NextResponse.next({ request: { headers: request.headers } })
      : NextResponse.next();
  }

  if (contentSecurityPolicy) {
    response.headers.set("Content-Security-Policy", contentSecurityPolicy);
  }
  if (isDocument) response.headers.set(REQUEST_ID_HEADER, requestId);

  if (writeMayQueueWork(pathname, request.method)) {
    after(async () => {
      try {
        const { runDueJobs } = await import("@/lib/services/jobs");

        await runWithContext({ requestId }, () =>
          runDueJobs({ maxJobs: 10, budgetMs: 3_000, quietWhenIdle: true }),
        );
      } catch {
        // The daily cron still drains the queue; this is only the fast path.
      }
    });
  }

  return response;
}

export const config = {
  matcher: [
    /*
     * Every document, plus the API routes that may queue work. Next's own internal
     * endpoints (`/_next/*`, the Turbopack HMR socket) and the favicon carry no HTML
     * and must not pass through: the dev socket in particular needs the request left
     * exactly as it arrived.
     */
    {
      source: "/((?!_next|turbopack-hmr|favicon.ico).*)",
      missing: [
        { type: "header", key: "next-router-prefetch" },
        { type: "header", key: "purpose", value: "prefetch" },
      ],
    },
  ],
};
