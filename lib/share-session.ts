import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Share-link sessions. Solving a passcode mints a short-lived signed cookie so the
 * passcode travels exactly once (a POST body) and never rides along in page URLs.
 * The cookie is `{linkId}.{expiresAt}.{signature}` HMAC-SHA256'd with a key derived
 * from AUTH_SECRET — the same sealing pattern the rest of the app uses.
 */

export const SHARE_SESSION_COOKIE = "verk_share";

/** Solved passcodes are remembered for at most an hour, or until the link expires. */
export const SHARE_SESSION_MAX_AGE_SECONDS = 60 * 60;

function key(): Buffer {
  const secret = process.env.AUTH_SECRET;

  if (!secret) {
    throw new Error("AUTH_SECRET is required to seal share sessions");
  }

  return createHash("sha256").update(`verk:share-session:${secret}`).digest();
}

function sign(payload: string): string {
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

/** Cookie lifetime in seconds: an hour, capped by the link's own expiry. */
export function shareSessionMaxAge(
  linkExpiresAt: Date | null,
  now = new Date(),
): number {
  if (!linkExpiresAt) return SHARE_SESSION_MAX_AGE_SECONDS;
  const remaining = Math.floor(
    (linkExpiresAt.getTime() - now.getTime()) / 1000,
  );

  return Math.max(0, Math.min(remaining, SHARE_SESSION_MAX_AGE_SECONDS));
}

/** The sealed cookie value proving this browser solved the link's passcode. */
export function sealShareSession(
  linkId: string,
  linkExpiresAt: Date | null,
  now = new Date(),
): string {
  const maxAge = shareSessionMaxAge(linkExpiresAt, now);
  const payload = `${linkId}.${Math.floor(now.getTime() / 1000) + maxAge}`;

  return `${payload}.${sign(payload)}`;
}

/** True when the cookie is intact, unexpired, and sealed for exactly this link. */
export function openShareSession(
  value: string | undefined,
  linkId: string,
  now = new Date(),
): boolean {
  if (!value) return false;
  const parts = value.split(".");

  if (parts.length !== 3) return false;
  const [sealedId, expiresAt, signature] = parts as [string, string, string];
  const expected = sign(`${sealedId}.${expiresAt}`);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);

  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return false;
  }
  if (sealedId !== linkId) return false;
  const expiresMs = Number(expiresAt) * 1000;

  return Number.isFinite(expiresMs) && expiresMs > now.getTime();
}
