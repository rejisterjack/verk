import { logger } from "@/lib/logger";

type Bucket = { count: number; resetAt: number };

const buckets = new Map<string, Bucket>();
const MAX_BUCKETS = 10_000;

function pruneExpiredBuckets(now: number) {
  for (const [key, bucket] of buckets.entries()) {
    if (bucket.resetAt <= now) {
      buckets.delete(key);
    }
  }
}

/** Simple in-memory IP throttle with bounded memory growth. Per instance only. */
export function rateLimit(
  key: string,
  limit = 20,
  windowMs = 60_000,
): { ok: boolean; remaining: number } {
  const now = Date.now();

  if (buckets.size > MAX_BUCKETS) {
    pruneExpiredBuckets(now);
  }

  const existing = buckets.get(key);

  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });

    return { ok: true, remaining: limit - 1 };
  }
  if (existing.count >= limit) {
    return { ok: false, remaining: 0 };
  }
  existing.count += 1;

  return { ok: true, remaining: limit - existing.count };
}

/** Clear all buckets (for testing and manual reset). */
export function resetRateLimits(): void {
  buckets.clear();
}

/** MCP budgets, per minute. Agents call in loops, so the real budget is the key's. */
export const MCP_PER_IP_PER_MINUTE = 600;
export const MCP_PER_KEY_PER_MINUTE = 240;

function envLimit(name: string, fallback: number) {
  const value = Number(process.env[name]);

  return Number.isInteger(value) && value > 0 ? value : fallback;
}

/**
 * The two MCP budgets. The address bucket only stops a flood from one place;
 * the key's is the budget an agent works within, so a team of agents behind one
 * address does not share it. Either can be changed by environment.
 */
export function mcpLimits() {
  return {
    perIp: envLimit("MCP_RATE_LIMIT_PER_IP", MCP_PER_IP_PER_MINUTE),
    perKey: envLimit("MCP_RATE_LIMIT_PER_KEY", MCP_PER_KEY_PER_MINUTE),
  };
}

/** What a throttled MCP call gets. When to come back is the useful part. */
export function mcpTooManyRequests(bucket: "address" | "key") {
  return Response.json(
    {
      error:
        bucket === "key"
          ? "Rate limit reached for this API key"
          : "Too many requests from this address",
      code: "RATE_LIMITED",
      retryAfterSeconds: 60,
    },
    { status: 429, headers: { "Retry-After": "60" } },
  );
}

/**
 * The GraphQL budgets of the Linear-shaped endpoint, per minute. Linear limits a client by the
 * person behind it, so a credential's budget is its own: a team key, a workspace key, an OAuth
 * token and a service account each have one, and a signed-in session is budgeted by its user.
 * The address bucket only stops a flood from one place.
 */
export const LINEAR_PER_IP_PER_MINUTE = 1200;
export const LINEAR_PER_CREDENTIAL_PER_MINUTE = 600;
export const LINEAR_RATE_WINDOW_SECONDS = 60;

export function linearLimits() {
  return {
    perIp: envLimit("LINEAR_RATE_LIMIT_PER_IP", LINEAR_PER_IP_PER_MINUTE),
    perCredential: envLimit(
      "LINEAR_RATE_LIMIT_PER_CREDENTIAL",
      LINEAR_PER_CREDENTIAL_PER_MINUTE,
    ),
  };
}

/**
 * What a throttled GraphQL request gets: HTTP 429 with a typed error in the body, in the
 * Linear-shaped endpoint's one error shape, so an SDK that reads errors and a client that reads
 * the status are both told when to come back.
 */
export function linearTooManyRequests() {
  return Response.json(
    {
      errors: [
        {
          message: "Rate limit exceeded",
          extensions: {
            code: "RATE_LIMITED",
            type: "RateLimitExceededError",
            retryAfterSeconds: LINEAR_RATE_WINDOW_SECONDS,
          },
        },
      ],
    },
    {
      status: 429,
      headers: {
        "Retry-After": String(LINEAR_RATE_WINDOW_SECONDS),
        "Cache-Control": "no-store",
      },
    },
  );
}

/** The one statement `rateLimitShared` runs. Exported so tests can assert its shape. */
export const SHARED_BUCKET_SQL = `
INSERT INTO "RateLimitBucket" ("key", "count", "resetAt")
VALUES ($1, 1, $2)
ON CONFLICT ("key") DO UPDATE SET
  "count" = CASE WHEN "RateLimitBucket"."resetAt" <= $3 THEN 1 ELSE "RateLimitBucket"."count" + 1 END,
  "resetAt" = CASE WHEN "RateLimitBucket"."resetAt" <= $3 THEN $2 ELSE "RateLimitBucket"."resetAt" END
RETURNING "count"
`;

/** Roughly 1 in 50 calls also deletes expired rows, so the table stays small. */
const PRUNE_ONE_IN = 50;

type SharedDb = {
  $queryRawUnsafe: (sql: string, ...values: unknown[]) => Promise<unknown>;
  rateLimitBucket: {
    deleteMany: (args: {
      where: { resetAt: { lt: Date } };
    }) => Promise<unknown>;
  };
};

/**
 * Rate limit shared across every serverless instance, backed by Postgres.
 * One atomic upsert-and-increment, so concurrent instances cannot undercount.
 * Fails OPEN: if the database errors, it falls back to the per-instance limiter
 * rather than taking every route down.
 */
export async function rateLimitShared(
  key: string,
  limit = 20,
  windowMs = 60_000,
  deps: { db?: SharedDb; now?: () => number; random?: () => number } = {},
): Promise<{ ok: boolean; remaining: number }> {
  const now = (deps.now ?? Date.now)();
  const random = deps.random ?? Math.random;

  try {
    const db =
      deps.db ?? ((await import("@/lib/db")).prisma as unknown as SharedDb);
    const rows = (await db.$queryRawUnsafe(
      SHARED_BUCKET_SQL,
      key,
      new Date(now + windowMs),
      new Date(now),
    )) as { count: number | bigint }[];
    const count = Number(rows[0]?.count ?? 1);

    if (random() < 1 / PRUNE_ONE_IN) {
      void db.rateLimitBucket
        .deleteMany({ where: { resetAt: { lt: new Date(now) } } })
        .catch(() => undefined);
    }

    return { ok: count <= limit, remaining: Math.max(0, limit - count) };
  } catch (error) {
    // Fail open to the per-instance limiter, but never silently: a broken shared
    // limiter should show up in the logs, not look like "no limit".
    logger.error("rate_limit.shared_fallback", { key }, error);

    return rateLimit(key, limit, windowMs);
  }
}
