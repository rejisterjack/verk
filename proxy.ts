import type { NextFetchEvent, NextRequest } from "next/server";

import NextAuth from "next-auth";

import { authConfig } from "@/lib/auth.config";
import {
  REQUEST_ID_HEADER,
  newRequestId,
  sanitizeRequestId,
} from "@/lib/request-context";

/**
 * `auth` is typed as a bag of overloads, but called with a request and a Next fetch event
 * it is the inline middleware form (see next-auth/lib/index.js), which always answers with
 * a Response: the next response, a redirect, or the one the `authorized` callback returned.
 */
type InlineAuth = (
  request: NextRequest,
  event: NextFetchEvent,
) => Promise<Response>;

const auth = NextAuth(authConfig).auth as unknown as InlineAuth;

/**
 * Session gate for app pages. Each page request also carries a request id: a well-formed
 * incoming `x-request-id` is kept, anything else gets a fresh one, and it is echoed back so
 * a report from the browser can be matched to the server logs that served it.
 */
export default async function proxy(
  request: NextRequest,
  event: NextFetchEvent,
) {
  const requestId =
    sanitizeRequestId(request.headers.get(REQUEST_ID_HEADER)) ?? newRequestId();
  const response = await auth(request, event);

  response.headers.set(REQUEST_ID_HEADER, requestId);

  return response;
}

export const config = {
  matcher: [
    "/t",
    "/t/:path*",
    "/w",
    "/w/:path*",
    "/onboarding",
    "/account",
    "/account/:path*",
    "/login",
    "/register",
  ],
};
