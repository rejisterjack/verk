import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";

/**
 * Tracked JWT sessions. Auth.js stays on stateless JWTs (the roadmap keeps that), but every
 * sign-in also writes a row here: the device that signed in, when it was last seen, and
 * whether it has been revoked. The JWT carries the row id, and the `jwt` callback refuses
 * any claim whose row is missing or revoked — that is what makes "sign out everywhere"
 * real. Tokens minted before this table existed carry no claim and are accepted until
 * they expire on their own, so nobody is signed out by the upgrade itself.
 */

/** Mirrors Auth.js's default session maxAge so rows live exactly as long as their tokens. */
export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

/** How long a revoked or expired row is kept before the daily maintenance prunes it. */
const PRUNE_GRACE_MS = 7 * 86_400_000;

/** `lastSeenAt` is refreshed at most this often, so reads stay read-mostly. */
const TOUCH_INTERVAL_MS = 5 * 60_000;

export type ParsedUserAgent = {
  browser: string;
  os: string;
  deviceType: "mobile" | "tablet" | "desktop";
};

/** Best-effort user-agent breakdown for the sessions list. Never throws. */
export function parseUserAgent(userAgent: string): ParsedUserAgent {
  const ua = userAgent || "";

  const browser =
    /Edg(?:e|A|iOS)?\/([\d.]+)/.exec(ua)?.[1] !== undefined
      ? "Edge"
      : /OPR\/([\d.]+)/.exec(ua)?.[1] !== undefined
        ? "Opera"
        : /Firefox\/([\d.]+)/.exec(ua)?.[1] !== undefined
          ? "Firefox"
          : /Chrome\/([\d.]+)/.exec(ua)?.[1] !== undefined
            ? "Chrome"
            : /Safari\/([\d.]+)/.exec(ua)?.[1] !== undefined
              ? "Safari"
              : "";

  const os = /Windows NT/.test(ua)
    ? "Windows"
    : /iPhone|iPad|iPod/.test(ua)
      ? "iOS"
      : /Mac OS X|Macintosh/.test(ua)
        ? "macOS"
        : /Android/.test(ua)
          ? "Android"
          : /CrOS/.test(ua)
            ? "Chrome OS"
            : /Linux/.test(ua)
              ? "Linux"
              : "";

  const deviceType = /iPad|Tablet/.test(ua)
    ? "tablet"
    : /Mobi|iPhone|Android/.test(ua)
      ? "mobile"
      : "desktop";

  return { browser, os, deviceType };
}

/** Record the sign-in. Best effort: a tracking failure must never block the sign-in. */
export async function createTrackedSession(input: {
  userId: string;
  userAgent?: string | null;
  ip?: string | null;
}) {
  const { browser, os, deviceType } = parseUserAgent(input.userAgent ?? "");
  const now = Date.now();

  try {
    return await prisma.trackedSession.create({
      data: {
        userId: input.userId,
        userAgent: (input.userAgent ?? "").slice(0, 500),
        browser,
        os,
        deviceType,
        ip: (input.ip ?? "").slice(0, 64),
        expiresAt: new Date(now + SESSION_MAX_AGE_SECONDS * 1000),
      },
    });
  } catch (error) {
    // An untracked session still works (like a legacy token); the account page just
    // cannot show or revoke it.
    logger.warn("session.track_failed", { userId: input.userId }, error);

    return null;
  }
}

/** Is this JWT's session still allowed? No row (legacy token) is the caller's decision. */
export async function isSessionActive(sessionId: string) {
  const row = await prisma.trackedSession.findFirst({
    where: { id: sessionId, revokedAt: null, expiresAt: { gt: new Date() } },
    select: { id: true },
  });

  return Boolean(row);
}

/** Refresh `lastSeenAt`, at most once per interval, without a read first. */
export async function touchTrackedSession(sessionId: string) {
  try {
    await prisma.trackedSession.updateMany({
      where: {
        id: sessionId,
        revokedAt: null,
        lastSeenAt: { lt: new Date(Date.now() - TOUCH_INTERVAL_MS) },
      },
      data: { lastSeenAt: new Date() },
    });
  } catch {
    // Purely cosmetic; never fail a request over it.
  }
}

/** The sessions the account page shows: active only, newest activity first. */
export async function listActiveSessions(userId: string) {
  return prisma.trackedSession.findMany({
    where: { userId, revokedAt: null, expiresAt: { gt: new Date() } },
    orderBy: { lastSeenAt: "desc" },
  });
}

/** Revoke one session. Returns true when a live row belonged to this user. */
export async function revokeSession(userId: string, sessionId: string) {
  const result = await prisma.trackedSession.updateMany({
    where: { id: sessionId, userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  return result.count > 0;
}

/**
 * Revoke every live session, optionally keeping one (the current device). Returns the
 * number of sessions that ended; that is what the account page reports.
 */
export async function revokeAllSessions(
  userId: string,
  keepSessionId?: string,
) {
  const result = await prisma.trackedSession.updateMany({
    where: {
      userId,
      revokedAt: null,
      ...(keepSessionId ? { NOT: { id: keepSessionId } } : {}),
    },
    data: { revokedAt: new Date() },
  });

  return result.count;
}

/** Daily maintenance: forget rows whose token expired or was revoked a week ago. */
export async function pruneTrackedSessions(now = new Date()) {
  const cutoff = new Date(now.getTime() - PRUNE_GRACE_MS);
  const result = await prisma.trackedSession.deleteMany({
    where: {
      OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }],
    },
  });

  return result.count;
}
