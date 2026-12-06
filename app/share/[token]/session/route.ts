import { NextRequest, NextResponse } from "next/server";

import { rateLimitShared } from "@/lib/rate-limit";
import {
  SHARE_SESSION_COOKIE,
  sealShareSession,
  shareSessionMaxAge,
} from "@/lib/share-session";
import {
  getLiveShareLink,
  recordShareAccess,
  verifySharePasscode,
} from "@/lib/services/knowledge-governance";

/**
 * Passcode check for a protected share link. The passcode arrives in a POST body — never
 * a query string — and a successful guess mints a short-lived, HttpOnly, Secure,
 * SameSite=Lax session cookie scoped to this link. Every failure redirects with the same
 * generic message: a wrong passcode, an unknown token and a dead link are indistinguishable.
 */
export async function POST(
  request: NextRequest,
  context: { params: Promise<{ token: string }> },
) {
  const { token } = await context.params;
  const ip =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "unknown";

  // Throttle guesses before touching the database — brute force stays expensive even
  // against tokens that do not exist.
  const limited = await rateLimitShared(
    `share-passcode:${token.slice(0, 12)}:${ip}`,
    10,
    10 * 60_000,
  );
  const pageUrl = new URL(`/share/${encodeURIComponent(token)}`, request.url);

  if (!limited.ok) {
    return NextResponse.redirect(pageUrl, 303);
  }
  let passcode: string | null = null;

  try {
    const form = await request.formData();

    passcode =
      typeof form.get("passcode") === "string"
        ? String(form.get("passcode"))
        : null;
  } catch {
    passcode = null;
  }
  const link = await getLiveShareLink(token);

  if (!link || !(await verifySharePasscode(link, passcode))) {
    pageUrl.searchParams.set("error", "passcode");

    return NextResponse.redirect(pageUrl, 303);
  }
  await recordShareAccess(link.id);
  const response = NextResponse.redirect(pageUrl, 303);

  response.cookies.set({
    name: SHARE_SESSION_COOKIE,
    value: sealShareSession(link.id, link.expiresAt),
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: `/share/${encodeURIComponent(token)}`,
    maxAge: shareSessionMaxAge(link.expiresAt),
  });

  return response;
}
