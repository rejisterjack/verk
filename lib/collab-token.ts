import { createHash, createHmac, timingSafeEqual } from "node:crypto";

/**
 * Collaboration tokens. A client obtains one from an authorized endpoint (the knowledge
 * policy decides EDIT); the Hocuspocus server verifies the HMAC before admitting the
 * socket. Payload: `{pageId}.{subjectId}.{expiresAt}.{signature}` — short-lived, scoped
 * to one page, never reusable for another document.
 */

const COLLAB_TOKEN_MAX_AGE_SECONDS = 60 * 60;

function key(): Buffer {
  const secret = process.env.AUTH_SECRET;

  if (!secret) {
    throw new Error("AUTH_SECRET is required to seal collaboration tokens");
  }

  return createHash("sha256").update(`verk:collab:${secret}`).digest();
}

function sign(payload: string): string {
  return createHmac("sha256", key()).update(payload).digest("base64url");
}

export function sealCollabToken(
  pageId: string,
  userId: string,
  now = new Date(),
): string {
  const payload = `${pageId}.${userId}.${Math.floor(now.getTime() / 1000) + COLLAB_TOKEN_MAX_AGE_SECONDS}`;

  return `${payload}.${sign(payload)}`;
}

export function openCollabToken(
  value: string | undefined,
  pageId: string,
  now = new Date(),
): { userId: string } | null {
  if (!value) return null;
  const parts = value.split(".");

  if (parts.length !== 4) return null;
  const [sealedPage, userId, expiresAt, signature] = parts as [
    string,
    string,
    string,
    string,
  ];
  const expected = sign(`${sealedPage}.${userId}.${expiresAt}`);
  const given = Buffer.from(signature);
  const wanted = Buffer.from(expected);

  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return null;
  }
  if (sealedPage !== pageId) return null;
  const expiresMs = Number(expiresAt) * 1000;

  if (!Number.isFinite(expiresMs) || expiresMs <= now.getTime()) return null;

  return { userId };
}
